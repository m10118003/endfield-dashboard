import { describe, expect, it } from 'vitest'
import { SHIFT_SECONDS, resolveShift } from './shiftCalendar'
import {
  CYCLE_OPTIONS,
  PRODUCT_MODELS,
  appendSegment,
  buildTrajectoryPoints,
  calcAchievementRate,
  calcCumulativeTarget,
  calcSegmentTarget,
  calcUnitsPerHour,
  clampCount,
  findProductModel,
  isCycleSeconds,
  type ProductionSegment,
} from './trajectory'

const tpe = (isoLocal: string): number => Date.parse(`${isoLocal}+08:00`)
const D = '2026-11-30'
const at = (hhmm: string) => tpe(`${D}T${hhmm}:00.000`)

const prod = (
  id: string,
  start: number,
  end: number | null,
  cycleSeconds: 5 | 10 | 15 | 30 | 60,
  modelName = 'Model',
): ProductionSegment => ({
  id,
  kind: 'PRODUCTION',
  startTime: start,
  endTime: end,
  modelId: modelName,
  modelName,
  cycleSeconds,
})

/** 早班真實軌跡：延遲開班 → GX 10s → 換線 → Red AXS 15s（進行中） */
const SEGMENTS: ProductionSegment[] = [
  { id: 's1', kind: 'STANDBY', startTime: at('08:00'), endTime: at('08:25') },
  prod('s2', at('08:25'), at('11:20'), 10, 'GX Eagle Transmission'),
  { id: 's3', kind: 'CHANGEOVER', startTime: at('11:20'), endTime: at('11:30') },
  prod('s4', at('11:30'), null, 15, 'Red AXS Derailleur'),
]

describe('節拍選項與內建機型', () => {
  it('CYCLE_OPTIONS = 5/10/15/30/60 且全部整除 8 小時（B3-A）', () => {
    expect(CYCLE_OPTIONS).toEqual([5, 10, 15, 30, 60])
    for (const c of CYCLE_OPTIONS) expect(SHIFT_SECONDS % c).toBe(0)
  })

  it('isCycleSeconds 型別守衛', () => {
    expect(isCycleSeconds(15)).toBe(true)
    expect(isCycleSeconds(7)).toBe(false)
    expect(isCycleSeconds('10')).toBe(false)
  })

  it('calcUnitsPerHour：15s/件 → 240 件/h', () => {
    expect(calcUnitsPerHour(15)).toBe(240)
    expect(calcUnitsPerHour(5)).toBe(720)
  })

  it('內建自行車零組件機型涵蓋所有節拍，id 唯一', () => {
    const cycles = new Set(PRODUCT_MODELS.map((m) => m.defaultCycleSeconds))
    expect([...cycles].sort((a, b) => a - b)).toEqual([...CYCLE_OPTIONS])
    expect(new Set(PRODUCT_MODELS.map((m) => m.id)).size).toBe(PRODUCT_MODELS.length)
    expect(PRODUCT_MODELS.map((m) => m.name)).toEqual(
      expect.arrayContaining([
        'GX Eagle Transmission',
        'Red AXS Derailleur',
        'X0 Eagle Cassette',
        'Force AXS Crankset',
      ]),
    )
  })

  it('findProductModel 依 id 查找，找不到回傳 undefined', () => {
    const first = PRODUCT_MODELS[0]!
    expect(findProductModel(first.id)).toBe(first)
    expect(findProductModel('nope')).toBeUndefined()
  })
})

describe('calcSegmentTarget — 單一區段目標', () => {
  it('STANDBY 與 CHANGEOVER 增量為 0', () => {
    expect(calcSegmentTarget(SEGMENTS[0]!, at('12:00'))).toBe(0)
    expect(calcSegmentTarget(SEGMENTS[2]!, at('12:00'))).toBe(0)
  })

  it('PRODUCTION：1 小時 @10s → 360', () => {
    expect(calcSegmentTarget(prod('p', at('08:00'), null, 10), at('09:00'))).toBe(360)
  })

  it('未滿一個節拍不計件：9.999s @5s → 1', () => {
    expect(calcSegmentTarget(prod('p', at('08:00'), null, 5), at('08:00') + 9_999)).toBe(1)
  })

  it('查詢時間早於區段開始為 0（不會負值）', () => {
    expect(calcSegmentTarget(prod('p', at('09:00'), null, 10), at('08:00'))).toBe(0)
  })

  it('已封存區段以 endTime 截斷，之後不再成長', () => {
    const seg = SEGMENTS[1]!
    expect(calcSegmentTarget(seg, at('11:20'))).toBe(1050)
    expect(calcSegmentTarget(seg, at('15:00'))).toBe(1050)
  })

  it('非有限時間或缺少節拍時為 0', () => {
    expect(calcSegmentTarget(SEGMENTS[1]!, Number.NaN)).toBe(0)
    const broken: ProductionSegment = { id: 'x', kind: 'PRODUCTION', startTime: 0, endTime: null }
    expect(calcSegmentTarget(broken, 10_000_000)).toBe(0)
  })
})

describe('calcCumulativeTarget — 分段累計目標', () => {
  it('延遲開班期間目標為 0（不誤判掉拍）', () => {
    expect(calcCumulativeTarget(SEGMENTS, at('08:20'))).toBe(0)
  })

  it('換線期間目標線水平', () => {
    expect(calcCumulativeTarget(SEGMENTS, at('11:20'))).toBe(1050)
    expect(calcCumulativeTarget(SEGMENTS, at('11:29') + 59_999)).toBe(1050)
  })

  it('12:30 = GX 1050 + Red AXS 240 = 1290', () => {
    expect(calcCumulativeTarget(SEGMENTS, at('12:30'))).toBe(1290)
  })

  it('只依賴時間戳：一次跳躍與逐秒累加結果相同（抗背景分頁節流）', () => {
    const jumped = calcCumulativeTarget(SEGMENTS, at('13:00'))
    let stepped = 0
    for (let t = at('08:00'); t <= at('13:00'); t += 1000) stepped = calcCumulativeTarget(SEGMENTS, t)
    expect(stepped).toBe(jumped)
  })
})

describe('appendSegment — 班中換型封存舊段、不回溯歷史', () => {
  const base: ProductionSegment[] = [prod('a', at('08:00'), null, 10)]

  it('封存進行中區段於 at，並開啟新區段', () => {
    const next = appendSegment(base, { id: 'b', kind: 'CHANGEOVER' }, at('09:00'))
    expect(next).toHaveLength(2)
    expect(next[0]!.endTime).toBe(at('09:00'))
    expect(next[1]).toEqual({ id: 'b', kind: 'CHANGEOVER', startTime: at('09:00'), endTime: null })
  })

  it('不修改輸入陣列，換型前的歷史目標完全不變', () => {
    const before = calcCumulativeTarget(base, at('09:00'))
    const next = appendSegment(base, prod('b', 0, null, 60), at('09:00'))
    expect(base[0]!.endTime).toBeNull()
    expect(calcCumulativeTarget(next, at('09:00'))).toBe(before)
    expect(calcCumulativeTarget(next, at('10:00'))).toBe(before + 60)
  })

  it('已封存的更早區段保持同一參考', () => {
    const first = appendSegment(base, { id: 'b', kind: 'CHANGEOVER' }, at('09:00'))
    const second = appendSegment(first, prod('c', 0, null, 15), at('09:10'))
    expect(second[0]).toBe(first[0])
  })

  it('空陣列直接開啟第一段', () => {
    expect(appendSegment([], { id: 'z', kind: 'STANDBY' }, at('08:00'))).toEqual([
      { id: 'z', kind: 'STANDBY', startTime: at('08:00'), endTime: null },
    ])
  })

  it('at 早於目前區段開始（回溯）時拋出 RangeError', () => {
    expect(() => appendSegment(base, { id: 'b', kind: 'STANDBY' }, at('07:59'))).toThrow(RangeError)
  })
})

describe('clampCount / calcAchievementRate', () => {
  it.each([
    [120, 100, 100],
    [-3, 100, 0],
    [12.7, 100, 12],
    [Number.NaN, 100, 0],
    [5, 0, 0],
  ])('clampCount(%s, %s) → %s', (count, cap, expected) => {
    expect(clampCount(count, cap)).toBe(expected)
  })

  it('達成率：目標為 0 時回傳 null', () => {
    expect(calcAchievementRate(645, 1290)).toBe(0.5)
    expect(calcAchievementRate(10, 0)).toBeNull()
  })
})

describe('buildTrajectoryPoints — 整班分鐘級軌跡（Q12-A）', () => {
  const shift = resolveShift(at('09:00'))
  const now = at('12:30') + 20_000
  const actualSeries = [
    { timestamp: at('09:00'), cumulative: 200 },
    { timestamp: at('11:00'), cumulative: 900 },
    { timestamp: at('12:30'), cumulative: 1150 },
  ]
  const points = buildTrajectoryPoints(shift, SEGMENTS, actualSeries, now, {
    markers: [at('11:50'), at('17:00')],
  })
  const find = (t: number) => points.find((p) => p.timestamp === t)

  it('X 軸涵蓋整班 08:00–16:00', () => {
    expect(points[0]!.timestamp).toBe(shift.shiftStartTime)
    expect(points[0]!.label).toBe('08:00')
    expect(points.at(-1)!.timestamp).toBe(shift.shiftEndTime)
    expect(points.at(-1)!.label).toBe('16:00')
  })

  it('時間嚴格遞增、無重複', () => {
    for (let i = 1; i < points.length; i++) {
      expect(points[i]!.timestamp).toBeGreaterThan(points[i - 1]!.timestamp)
    }
  })

  it('預設每 15 分鐘取樣', () => {
    expect(find(at('08:15'))).toBeDefined()
    expect(find(at('08:10'))).toBeUndefined()
  })

  it('強制保留開班／換型轉折點、異常時間點與 simNow', () => {
    for (const t of [at('08:25'), at('11:20'), at('11:30'), at('11:50'), now]) {
      expect(find(t)).toBeDefined()
    }
  })

  it('班別範圍外的異常標記被忽略', () => {
    expect(points.every((p) => p.timestamp <= shift.shiftEndTime)).toBe(true)
  })

  it('延遲開班點：STANDBY、目標 0、無機型', () => {
    expect(find(at('08:15'))).toMatchObject({
      segmentKind: 'STANDBY',
      modelName: null,
      cycleSeconds: null,
      targetCumulative: 0,
    })
  })

  it('換線點為 CHANGEOVER，換型後帶新機型與節拍', () => {
    expect(find(at('11:20'))).toMatchObject({ segmentKind: 'CHANGEOVER', targetCumulative: 1050 })
    expect(find(at('11:30'))).toMatchObject({
      segmentKind: 'PRODUCTION',
      modelName: 'Red AXS Derailleur',
      cycleSeconds: 15,
    })
  })

  it('simNow 點：實際取最近樣本、variance = actual − target', () => {
    const p = find(now)!
    expect(p.isProjection).toBe(false)
    expect(p.actualCumulative).toBe(1150)
    expect(p.targetCumulative).toBe(1291)
    expect(p.variance).toBe(1150 - 1291)
  })

  it('首個樣本前的實際累計為 0', () => {
    expect(find(at('08:30'))!.actualCumulative).toBe(0)
  })

  it('未來點：無實際值、標記為預估，目標沿目前節拍延伸至班末', () => {
    const end = points.at(-1)!
    expect(end.isProjection).toBe(true)
    expect(end.actualCumulative).toBeNull()
    expect(end.variance).toBeNull()
    expect(end.targetCumulative).toBe(1050 + (4.5 * 3600) / 15)
  })

  it('simNow 超過班末時不產生班外點，且全部為實際點', () => {
    const late = buildTrajectoryPoints(shift, SEGMENTS, actualSeries, at('18:00'))
    expect(late.at(-1)!.timestamp).toBe(shift.shiftEndTime)
    expect(late.every((p) => !p.isProjection)).toBe(true)
  })

  it('stepMinutes 可調整取樣密度', () => {
    const hourly = buildTrajectoryPoints(shift, [], [], shift.shiftStartTime, { stepMinutes: 60 })
    expect(hourly.map((p) => p.label)).toEqual([
      '08:00', '09:00', '10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00',
    ])
  })
})
