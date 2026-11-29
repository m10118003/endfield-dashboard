import { describe, expect, it } from 'vitest'
import {
  ANDON_ISSUES,
  SUMMARY_DISPLAY_MS,
  calcDowntimeMs,
  catchUp,
  createDemoScenario,
  createShiftState,
  getTotalActual,
  transition,
  type LineEvent,
  type LineState,
} from './lineStateMachine'
import { resolveShift } from './shiftCalendar'
import { calcCumulativeTarget } from './trajectory'

const tpe = (isoLocal: string): number => Date.parse(`${isoLocal}+08:00`)
const at = (hhmm: string, date = '2026-11-30') => tpe(`${date}T${hhmm}:00.000`)
const MIN = 60_000

const DAY_SHIFT = resolveShift(at('09:00'))
const GX = 'GX-EAGLE-TRANS' // 10s
const RED = 'RED-AXS-RD' // 15s

function run(state: LineState, ...events: LineEvent[]): LineState {
  return events.reduce(transition, state)
}

const running = () =>
  run(createShiftState(DAY_SHIFT), { type: 'START_PRODUCTION', at: at('08:25'), modelId: GX })

describe('ANDON_ISSUES — 6 大工廠異常', () => {
  it('嚴重度與預設停線設定符合規格', () => {
    expect(ANDON_ISSUES).toEqual({
      LINE_STOP: { severity: 'CRITICAL', defaultStopsLine: true },
      EQUIPMENT_FAULT: { severity: 'CRITICAL', defaultStopsLine: true },
      MATERIAL_SHORTAGE: { severity: 'WARNING', defaultStopsLine: false },
      QUALITY_HOLD: { severity: 'HIGH', defaultStopsLine: false },
      CHANGEOVER_TOOLING: { severity: 'INFO', defaultStopsLine: true },
      SAFETY_EHS: { severity: 'URGENT', defaultStopsLine: true },
    })
  })
})

describe('createShiftState — 開班前待命', () => {
  it('STANDBY，含一段從班別開始的 STANDBY 區段', () => {
    const s = createShiftState(DAY_SHIFT)
    expect(s.status).toBe('STANDBY')
    expect(s.ctx.segments).toEqual([
      { id: '2026-11-30#DAY#1', kind: 'STANDBY', startTime: at('08:00'), endTime: null },
    ])
    expect(s.ctx.downtimeMs).toBe(0)
    expect(s.ctx.changeoverCount).toBe(0)
    expect(s.ctx.activeAlerts).toEqual([])
  })
})

describe('START_PRODUCTION', () => {
  it('STANDBY → RUNNING，封存待命段並以機型預設節拍開線', () => {
    const s = running()
    expect(s.status).toBe('RUNNING')
    if (s.status !== 'RUNNING') throw new Error('narrow')
    expect(s.current).toEqual({ modelId: GX, modelName: 'GX Eagle Transmission', cycleSeconds: 10 })
    expect(s.ctx.segments.map((x) => [x.kind, x.startTime, x.endTime])).toEqual([
      ['STANDBY', at('08:00'), at('08:25')],
      ['PRODUCTION', at('08:25'), null],
    ])
  })

  it('可覆寫節拍', () => {
    const s = run(createShiftState(DAY_SHIFT), {
      type: 'START_PRODUCTION',
      at: at('08:00'),
      modelId: GX,
      cycleSeconds: 30,
    })
    expect(s.ctx.segments.at(-1)!.cycleSeconds).toBe(30)
  })

  it.each([
    ['未知機型', { modelId: 'NOPE' }],
    ['不合法節拍', { modelId: GX, cycleSeconds: 7 }],
  ])('%s → 回傳原狀態參考', (_l, extra) => {
    const s = createShiftState(DAY_SHIFT)
    const next = transition(s, { type: 'START_PRODUCTION', at: at('08:10'), ...extra } as LineEvent)
    expect(next).toBe(s)
  })

  it('RUNNING 時再次開線為非法轉移', () => {
    const s = running()
    expect(transition(s, { type: 'START_PRODUCTION', at: at('09:00'), modelId: RED })).toBe(s)
  })
})

describe('PRODUCE — 實際產量', () => {
  it('累加到目前區段並記錄累計樣本', () => {
    const s = run(running(), { type: 'PRODUCE', at: at('08:35'), quantity: 50 })
    expect(getTotalActual(s.ctx)).toBe(50)
    expect(s.ctx.actualSeries).toEqual([{ timestamp: at('08:35'), cumulative: 50 }])
  })

  it('防呆：區段實際不超過該段物理最大產能（10 分鐘 @10s = 60）', () => {
    const s = run(running(), { type: 'PRODUCE', at: at('08:35'), quantity: 999 })
    expect(getTotalActual(s.ctx)).toBe(60)
  })

  it('STANDBY 或數量不合法時忽略', () => {
    const standby = createShiftState(DAY_SHIFT)
    expect(transition(standby, { type: 'PRODUCE', at: at('08:10'), quantity: 5 })).toBe(standby)
    const r = running()
    expect(transition(r, { type: 'PRODUCE', at: at('08:30'), quantity: 0 })).toBe(r)
    expect(transition(r, { type: 'PRODUCE', at: at('08:30'), quantity: Number.NaN })).toBe(r)
  })
})

describe('CHANGE_MODEL — 班中換型（Q7-A）', () => {
  it('IMMEDIATE：無縫切換新機型，歷史目標不回溯', () => {
    const before = running()
    const s = run(before, { type: 'CHANGE_MODEL', at: at('10:00'), modelId: RED, mode: 'IMMEDIATE' })
    expect(s.status).toBe('RUNNING')
    expect(s.ctx.changeoverCount).toBe(1)
    expect(calcCumulativeTarget(s.ctx.segments, at('10:00'))).toBe(
      calcCumulativeTarget(before.ctx.segments, at('10:00')),
    )
    expect(calcCumulativeTarget(s.ctx.segments, at('11:00'))).toBe(570 + 240)
  })

  it('CHANGEOVER：進入換線整備（目標水平），完成後以新機型開線', () => {
    const co = run(running(), { type: 'CHANGE_MODEL', at: at('10:00'), modelId: RED, mode: 'CHANGEOVER' })
    expect(co.status).toBe('CHANGEOVER')
    if (co.status !== 'CHANGEOVER') throw new Error('narrow')
    expect(co.pending.modelId).toBe(RED)
    expect(calcCumulativeTarget(co.ctx.segments, at('10:09'))).toBe(570)

    const done = run(co, { type: 'COMPLETE_CHANGEOVER', at: at('10:10') })
    expect(done.status).toBe('RUNNING')
    if (done.status !== 'RUNNING') throw new Error('narrow')
    expect(done.current.cycleSeconds).toBe(15)
    expect(done.ctx.segments.map((x) => x.kind)).toEqual([
      'STANDBY',
      'PRODUCTION',
      'CHANGEOVER',
      'PRODUCTION',
    ])
  })

  it('同機型同節拍、非 RUNNING 或未完成換線的非法事件回傳原狀態', () => {
    const r = running()
    expect(transition(r, { type: 'CHANGE_MODEL', at: at('09:00'), modelId: GX, mode: 'IMMEDIATE' })).toBe(r)
    expect(transition(r, { type: 'COMPLETE_CHANGEOVER', at: at('09:00') })).toBe(r)
    const standby = createShiftState(DAY_SHIFT)
    expect(
      transition(standby, { type: 'CHANGE_MODEL', at: at('09:00'), modelId: RED, mode: 'IMMEDIATE' }),
    ).toBe(standby)
  })
})

describe('安燈異常（B1-A：多筆並發、僅停線異常進入 ALERT）', () => {
  it('停線異常 → ALERT；目標照常爬升（Q8-A）；停線期間忽略產量', () => {
    const s = run(running(), {
      type: 'RAISE_ALERT',
      at: at('09:00'),
      alertId: 'a1',
      code: 'EQUIPMENT_FAULT',
    })
    expect(s.status).toBe('ALERT')
    if (s.status !== 'ALERT') throw new Error('narrow')
    expect(s.stoppingAlerts.map((a) => a.alertId)).toEqual(['a1'])
    expect(calcCumulativeTarget(s.ctx.segments, at('09:30'))).toBe(390)
    expect(transition(s, { type: 'PRODUCE', at: at('09:10'), quantity: 5 })).toBe(s)
    expect(calcDowntimeMs(s.ctx, at('09:20'))).toBe(20 * MIN)
  })

  it('解除後回到 RUNNING 並累加停機時間', () => {
    const s = run(
      running(),
      { type: 'RAISE_ALERT', at: at('09:00'), alertId: 'a1', code: 'LINE_STOP', note: '急停' },
      { type: 'RESOLVE_ALERT', at: at('09:15'), alertId: 'a1' },
    )
    expect(s.status).toBe('RUNNING')
    expect(s.ctx.downtimeMs).toBe(15 * MIN)
    expect(s.ctx.alertLog).toEqual([
      { alertId: 'a1', code: 'LINE_STOP', raisedAt: at('09:00'), resolvedAt: at('09:15'), carriedOver: false },
    ])
  })

  it('非停線預警（缺料）維持 RUNNING，不計停機', () => {
    const s = run(running(), {
      type: 'RAISE_ALERT',
      at: at('09:00'),
      alertId: 'm1',
      code: 'MATERIAL_SHORTAGE',
    })
    expect(s.status).toBe('RUNNING')
    expect(s.ctx.activeAlerts).toHaveLength(1)
    expect(s.ctx.activeAlerts[0]).toMatchObject({ severity: 'WARNING', stopsLine: false })
    expect(calcDowntimeMs(s.ctx, at('10:00'))).toBe(0)
  })

  it('可勾選「已停線」覆寫預設', () => {
    const s = run(running(), {
      type: 'RAISE_ALERT',
      at: at('09:00'),
      alertId: 'q1',
      code: 'QUALITY_HOLD',
      stopsLine: true,
    })
    expect(s.status).toBe('ALERT')
  })

  it('多筆停線異常重疊時停機不重複計算', () => {
    const s = run(
      running(),
      { type: 'RAISE_ALERT', at: at('09:00'), alertId: 'a', code: 'LINE_STOP' },
      { type: 'RAISE_ALERT', at: at('09:10'), alertId: 'b', code: 'SAFETY_EHS' },
      { type: 'RESOLVE_ALERT', at: at('09:20'), alertId: 'a' },
    )
    expect(s.status).toBe('ALERT')
    const done = transition(s, { type: 'RESOLVE_ALERT', at: at('09:30'), alertId: 'b' })
    expect(done.status).toBe('RUNNING')
    expect(done.ctx.downtimeMs).toBe(30 * MIN)
  })

  it('換線期間停線異常 → ALERT，解除後回到 CHANGEOVER', () => {
    const s = run(
      running(),
      { type: 'CHANGE_MODEL', at: at('10:00'), modelId: RED, mode: 'CHANGEOVER' },
      { type: 'RAISE_ALERT', at: at('10:05'), alertId: 't', code: 'CHANGEOVER_TOOLING' },
    )
    expect(s.status).toBe('ALERT')
    expect(transition(s, { type: 'COMPLETE_CHANGEOVER', at: at('10:06') })).toBe(s)
    expect(transition(s, { type: 'RESOLVE_ALERT', at: at('10:20'), alertId: 't' }).status).toBe('CHANGEOVER')
  })

  it('重複 alertId 或解除不存在的異常回傳原狀態', () => {
    const s = run(running(), { type: 'RAISE_ALERT', at: at('09:00'), alertId: 'a', code: 'LINE_STOP' })
    expect(transition(s, { type: 'RAISE_ALERT', at: at('09:01'), alertId: 'a', code: 'LINE_STOP' })).toBe(s)
    expect(transition(s, { type: 'RESOLVE_ALERT', at: at('09:01'), alertId: 'zzz' })).toBe(s)
  })
})

describe('時間防呆', () => {
  it('早於目前區段開始（回溯）或已超過班末的事件被拒絕', () => {
    const r = running()
    expect(transition(r, { type: 'PRODUCE', at: at('08:20'), quantity: 1 })).toBe(r)
    expect(transition(r, { type: 'PRODUCE', at: at('16:00'), quantity: 1 })).toBe(r)
    expect(transition(r, { type: 'RAISE_ALERT', at: Number.NaN, alertId: 'x', code: 'LINE_STOP' })).toBe(r)
  })
})

describe('TICK → SHIFT_ENDED 與 ShiftSummary', () => {
  const busy = () =>
    run(
      running(),
      { type: 'PRODUCE', at: at('09:00'), quantity: 200 },
      { type: 'CHANGE_MODEL', at: at('10:00'), modelId: RED, mode: 'IMMEDIATE' },
      { type: 'PRODUCE', at: at('11:00'), quantity: 220 },
      { type: 'RAISE_ALERT', at: at('15:30'), alertId: 'late', code: 'EQUIPMENT_FAULT' },
    )

  it('班末前 TICK 不改變狀態', () => {
    const s = busy()
    expect(transition(s, { type: 'TICK', at: at('15:59') })).toBe(s)
  })

  it('TICK at shiftEnd（半開區間）→ SHIFT_ENDED，含各分段機型明細', () => {
    const s = transition(busy(), { type: 'TICK', at: at('16:00') })
    expect(s.status).toBe('SHIFT_ENDED')
    if (s.status !== 'SHIFT_ENDED') throw new Error('narrow')
    expect(s.endedAt).toBe(at('16:00'))
    const { summary } = s
    expect(summary.shiftKey).toBe('2026-11-30#DAY')
    expect(summary.segments).toEqual([
      expect.objectContaining({ kind: 'STANDBY', modelName: null, target: 0, actual: 0 }),
      expect.objectContaining({ kind: 'PRODUCTION', modelName: 'GX Eagle Transmission', cycleSeconds: 10, target: 570, actual: 200, endTime: at('10:00') }),
      expect.objectContaining({ kind: 'PRODUCTION', modelName: 'Red AXS Derailleur', cycleSeconds: 15, target: 1440, actual: 220, endTime: at('16:00') }),
    ])
    expect(summary.totalActual).toBe(420)
    expect(summary.totalTarget).toBe(2010)
    expect(summary.achievementRate).toBeCloseTo(420 / 2010)
    // 跨班未解除的停線異常：停機在邊界切斷計入本班
    expect(summary.downtimeMs).toBe(30 * MIN)
    expect(summary.alertCount).toBe(1)
    expect(summary.changeoverCount).toBe(1)
    expect(summary.carriedOverAlerts.map((a) => a.alertId)).toEqual(['late'])
  })

  it('全班待命時達成率為 null', () => {
    const s = transition(createShiftState(DAY_SHIFT), { type: 'TICK', at: at('16:00') })
    if (s.status !== 'SHIFT_ENDED') throw new Error('narrow')
    expect(s.summary.totalTarget).toBe(0)
    expect(s.summary.achievementRate).toBeNull()
  })

  it('SHIFT_ENDED 忽略生產事件', () => {
    const s = transition(busy(), { type: 'TICK', at: at('16:00') })
    expect(transition(s, { type: 'PRODUCE', at: at('15:00'), quantity: 1 })).toBe(s)
    expect(transition(s, { type: 'TICK', at: at('17:00') })).toBe(s)
  })
})

describe('ADVANCE_SHIFT — 進入下一班（Q3-A / Q9-A）', () => {
  it('下一班從 STANDBY 開始', () => {
    const ended = transition(running(), { type: 'TICK', at: at('16:00') })
    const next = transition(ended, { type: 'ADVANCE_SHIFT' })
    expect(next.status).toBe('STANDBY')
    expect(next.ctx.shift.shiftKey).toBe('2026-11-30#SWING')
    expect(next.ctx.segments[0]!.startTime).toBe(at('16:00'))
  })

  it('未解除安燈帶入下一班（carriedOver: true），停線異常使新班進入 ALERT', () => {
    const ended = run(
      running(),
      { type: 'RAISE_ALERT', at: at('15:30'), alertId: 'late', code: 'EQUIPMENT_FAULT' },
      { type: 'TICK', at: at('16:00') },
    )
    const next = transition(ended, { type: 'ADVANCE_SHIFT' })
    expect(next.status).toBe('ALERT')
    expect(next.ctx.activeAlerts[0]).toMatchObject({ alertId: 'late', carriedOver: true })
    expect(calcDowntimeMs(next.ctx, at('16:10'))).toBe(10 * MIN)
    const resolved = transition(next, { type: 'RESOLVE_ALERT', at: at('16:20'), alertId: 'late' })
    expect(resolved.status).toBe('STANDBY')
    expect(resolved.ctx.downtimeMs).toBe(20 * MIN)
  })

  it('非 SHIFT_ENDED 時為非法轉移', () => {
    const r = running()
    expect(transition(r, { type: 'ADVANCE_SHIFT' })).toBe(r)
  })
})

describe('catchUp — 抗分頁休眠', () => {
  it('班內不變', () => {
    const r = running()
    expect(catchUp(r, at('12:00'))).toEqual({ state: r, summaries: [] })
  })

  it('剛過班末（10 秒內）停留在結算畫面', () => {
    const { state, summaries } = catchUp(running(), at('16:00') + SUMMARY_DISPLAY_MS - 1)
    expect(state.status).toBe('SHIFT_ENDED')
    expect(summaries).toHaveLength(1)
  })

  it('結算顯示 10 秒後自動進入下一班 STANDBY', () => {
    const { state } = catchUp(running(), at('16:00') + SUMMARY_DISPLAY_MS)
    expect(state.status).toBe('STANDBY')
    expect(state.ctx.shift.shiftId).toBe('SWING')
  })

  it('長時間休眠跨日：逐班結算直到追上 simNow', () => {
    const simNow = at('03:00', '2026-12-01')
    const { state, summaries } = catchUp(running(), simNow)
    expect(summaries.map((s) => s.shiftKey)).toEqual(['2026-11-30#DAY', '2026-11-30#SWING'])
    expect(state.ctx.shift.shiftKey).toBe('2026-11-30#NIGHT')
    expect(state.status).toBe('STANDBY')
  })
})

describe('assertNever — 窮舉檢查', () => {
  it('未知事件型別拋出錯誤', () => {
    expect(() => transition(running(), { type: 'BOGUS', at: 0 } as unknown as LineEvent)).toThrow(
      /Unexpected/,
    )
  })
})

describe('createDemoScenario — 早班 12:30 多機型真實軌跡範本（Q9-A）', () => {
  const { state, simNow } = createDemoScenario()

  it('simNow 為早班 12:30，狀態 RUNNING（僅品質預警未停線）', () => {
    expect(simNow).toBe(at('12:30'))
    expect(state.ctx.shift.shiftKey).toBe('2026-11-30#DAY')
    expect(state.status).toBe('RUNNING')
    expect(state.ctx.activeAlerts.map((a) => a.code)).toEqual(['QUALITY_HOLD'])
  })

  it('延遲開班 → GX → 換線 → Red AXS', () => {
    expect(state.ctx.segments.map((s) => s.kind)).toEqual([
      'STANDBY',
      'PRODUCTION',
      'CHANGEOVER',
      'PRODUCTION',
    ])
    expect(state.ctx.segments[1]!.startTime).toBe(at('08:25'))
    expect(state.ctx.segments[3]!.startTime).toBe(at('11:30'))
    expect(state.ctx.changeoverCount).toBe(1)
  })

  it('含 15 分鐘機台異常停機並出現掉拍', () => {
    expect(state.ctx.downtimeMs).toBe(15 * MIN)
    const target = calcCumulativeTarget(state.ctx.segments, simNow)
    expect(target).toBe(1290)
    expect(getTotalActual(state.ctx)).toBeLessThan(target)
  })
})
