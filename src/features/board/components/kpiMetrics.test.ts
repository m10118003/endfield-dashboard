import { describe, expect, it } from 'vitest'
import { createDemoScenario, createShiftState, transition } from '@/domain/lineStateMachine'
import { resolveShift } from '@/domain/shiftCalendar'
import { deriveKpiMetrics, formatDowntime } from './kpiMetrics'

const tpe = (isoLocal: string) => Date.parse(`${isoLocal}+08:00`)

describe('formatDowntime', () => {
  it('格式化停機時間為防抖易讀文字', () => {
    expect(formatDowntime(0)).toBe('0m 00s')
    expect(formatDowntime(45_000)).toBe('0m 45s')
    expect(formatDowntime(15 * 60_000)).toBe('15m 00s')
    expect(formatDowntime(75 * 60_000 + 5_000)).toBe('1h 15m 05s')
  })
})

describe('deriveKpiMetrics — 新版 3 張 KPI 卡片指標推導', () => {
  it('早班 12:30 Demo 範本：產出分段目標、實際、差值、換型次數、達成率與預警燈號（amber）', () => {
    const { state, simNow } = createDemoScenario('2026-11-30')
    const kpi = deriveKpiMetrics(state, simNow)

    expect(kpi.targetNow).toBe(1290)
    expect(kpi.actual).toBeLessThan(1290)
    expect(kpi.variance).toBe(kpi.actual - kpi.targetNow)
    expect(kpi.modelName).toBe('Red AXS Derailleur')
    expect(kpi.cycleSeconds).toBe(15)
    expect(kpi.unitsPerHour).toBe(240)
    expect(kpi.changeoverCount).toBe(1)
    expect(kpi.downtimeMs).toBe(15 * 60_000)
    expect(kpi.activeAlertCount).toBe(1)
    expect(kpi.lamp).toBe('amber')
  })

  it('停線異常（ALERT）時安燈燈號為 rose', () => {
    const { state, simNow } = createDemoScenario('2026-11-30')
    const stopped = transition(state, {
      type: 'RAISE_ALERT',
      at: simNow + 60_000,
      alertId: 'stop-1',
      code: 'LINE_STOP',
    })
    const kpi = deriveKpiMetrics(stopped, simNow + 120_000)
    expect(kpi.lamp).toBe('rose')
    expect(kpi.downtimeMs).toBe(16 * 60_000)
  })

  it('正常達標（無異常且達成率 >= 95%）時安燈燈號為 emerald', () => {
    const shift = resolveShift(tpe('2026-11-30T08:00:00.000'))
    let s = createShiftState(shift)
    s = transition(s, {
      type: 'START_PRODUCTION',
      at: tpe('2026-11-30T08:00:00.000'),
      modelId: 'GX-EAGLE-TRANS',
    })
    s = transition(s, {
      type: 'PRODUCE',
      at: tpe('2026-11-30T09:00:00.000'),
      quantity: 350, // 350 / 360 = 97.2%
    })
    const kpi = deriveKpiMetrics(s, tpe('2026-11-30T09:00:00.000'))
    expect(kpi.lamp).toBe('emerald')
    expect(kpi.achievementRate).toBeCloseTo(350 / 360)
  })

  it('STANDBY 尚未開班：目標為 0、達成率為 null、無機型、燈號為 emerald', () => {
    const shift = resolveShift(tpe('2026-11-30T08:00:00.000'))
    const s = createShiftState(shift)
    const kpi = deriveKpiMetrics(s, tpe('2026-11-30T08:15:00.000'))
    expect(kpi.targetNow).toBe(0)
    expect(kpi.achievementRate).toBeNull()
    expect(kpi.modelName).toBeNull()
    expect(kpi.cycleSeconds).toBeNull()
    expect(kpi.lamp).toBe('emerald')
  })

  it('CHANGEOVER 換線整備中顯示即將開線的機型與節拍', () => {
    const shift = resolveShift(tpe('2026-11-30T08:00:00.000'))
    let s = createShiftState(shift)
    s = transition(s, {
      type: 'START_PRODUCTION',
      at: tpe('2026-11-30T08:00:00.000'),
      modelId: 'GX-EAGLE-TRANS',
    })
    s = transition(s, {
      type: 'CHANGE_MODEL',
      at: tpe('2026-11-30T09:00:00.000'),
      modelId: 'RED-AXS-RD',
      mode: 'CHANGEOVER',
    })
    const kpi = deriveKpiMetrics(s, tpe('2026-11-30T09:05:00.000'))
    expect(kpi.status).toBe('CHANGEOVER')
    expect(kpi.modelName).toBe('Red AXS Derailleur')
    expect(kpi.cycleSeconds).toBe(15)
  })
})
