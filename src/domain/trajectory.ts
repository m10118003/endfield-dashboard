/**
 * trajectory — 分段生產軌跡（Segmented Production Trajectory，決策 D10 / Q2-C / Q8-A / Q12-A）。
 *
 * - 班內以半開區間 [startTime, endTime) 的 ProductionSegment[] 記錄 STANDBY / PRODUCTION / CHANGEOVER。
 * - 目標量只由時間戳推導（抗背景分頁節流漂移），STANDBY 與 CHANGEOVER 增量為 0。
 * - 安燈異常（ALERT）不會切斷 PRODUCTION 區段，因此停線期間目標線照常爬升（Q8-A）。
 * - 班中換型以 appendSegment 封存舊段、開啟新段，不回溯覆寫歷史。
 * - 真實產能上限由後端控管（Single Source of Truth），前端僅做防呆收斂。
 */
import { formatLocalTime, type ShiftInfo } from './shiftCalendar'

// ─── 節拍與機型 ────────────────────────────────────────────────────────

export const CYCLE_OPTIONS = [5, 10, 15, 30, 60] as const
export type CycleSeconds = (typeof CYCLE_OPTIONS)[number]

export function isCycleSeconds(value: unknown): value is CycleSeconds {
  return typeof value === 'number' && (CYCLE_OPTIONS as readonly number[]).includes(value)
}

/** 每小時理想產出（區段斜率），例如 15s/件 → 240 件/h */
export function calcUnitsPerHour(cycleSeconds: CycleSeconds): number {
  return Math.floor(3600 / cycleSeconds)
}

export interface ProductModel {
  id: string
  name: string
  defaultCycleSeconds: CycleSeconds
}

/** 內建自行車零組件機型（Demo 用） */
export const PRODUCT_MODELS: readonly ProductModel[] = [
  { id: 'FORCE-AXS-CRANK', name: 'Force AXS Crankset', defaultCycleSeconds: 5 },
  { id: 'GX-EAGLE-TRANS', name: 'GX Eagle Transmission', defaultCycleSeconds: 10 },
  { id: 'RED-AXS-RD', name: 'Red AXS Derailleur', defaultCycleSeconds: 15 },
  { id: 'X0-EAGLE-CASS', name: 'X0 Eagle Cassette', defaultCycleSeconds: 30 },
  { id: 'XX-SL-POWERTRAIN', name: 'XX SL Powertrain Kit', defaultCycleSeconds: 60 },
]

export function findProductModel(id: string): ProductModel | undefined {
  return PRODUCT_MODELS.find((m) => m.id === id)
}

// ─── 區段 ──────────────────────────────────────────────────────────────

export type SegmentKind = 'STANDBY' | 'PRODUCTION' | 'CHANGEOVER'

export interface ProductionSegment {
  id: string
  kind: SegmentKind
  /** epoch ms，半開區間 [startTime, endTime) */
  startTime: number
  /** null 表示進行中，計算時以查詢時間截斷 */
  endTime: number | null
  /** 僅 PRODUCTION 有值 */
  modelId?: string
  modelName?: string
  cycleSeconds?: CycleSeconds
}

export type SegmentDraft = Omit<ProductionSegment, 'startTime' | 'endTime'>

/** 單一區段截至 at 的目標量：floor([startTime, min(at, endTime)) 秒數 / cycleSeconds) */
export function calcSegmentTarget(segment: ProductionSegment, at: number): number {
  if (segment.kind !== 'PRODUCTION' || !segment.cycleSeconds || !Number.isFinite(at)) return 0
  const effectiveEnd = Math.min(at, segment.endTime ?? Number.POSITIVE_INFINITY)
  const elapsedSec = Math.max(0, (effectiveEnd - segment.startTime) / 1000)
  return Math.floor(elapsedSec / segment.cycleSeconds)
}

/** 分段累計目標 = Σ 各區段目標 */
export function calcCumulativeTarget(segments: readonly ProductionSegment[], at: number): number {
  return segments.reduce((sum, seg) => sum + calcSegmentTarget(seg, at), 0)
}

/**
 * 封存進行中區段（endTime = at）並開啟新區段；不修改輸入、不回溯更早的歷史區段。
 * @throws RangeError 當 at 早於最後一段的開始時間
 */
export function appendSegment(
  segments: readonly ProductionSegment[],
  draft: SegmentDraft,
  at: number,
): ProductionSegment[] {
  const last = segments.at(-1)
  if (last && at < last.startTime) {
    throw new RangeError('appendSegment: cannot rewrite history before the current segment')
  }
  const closed = segments.map((seg, i) =>
    i === segments.length - 1 && seg.endTime === null ? { ...seg, endTime: at } : seg,
  )
  return [...closed, { ...draft, startTime: at, endTime: null }]
}

/** 找出時間 t 所在的區段（半開區間；進行中區段視為無限延伸） */
export function findSegmentAt(
  segments: readonly ProductionSegment[],
  t: number,
): ProductionSegment | undefined {
  return segments.find(
    (seg) => seg.startTime <= t && t < (seg.endTime ?? Number.POSITIVE_INFINITY),
  )
}

// ─── 防呆與 KPI ────────────────────────────────────────────────────────

/** NaN / Infinity / 負數 / 小數 / 超過上限一律收斂到 [0, cap] 的整數 */
export function clampCount(count: number, cap: number): number {
  if (!Number.isFinite(count) || !Number.isFinite(cap) || cap <= 0) return 0
  return Math.max(0, Math.min(Math.floor(count), Math.floor(cap)))
}

/** 達成率（0–1+）；目標為 0 時回傳 null（畫面顯示「—」） */
export function calcAchievementRate(actual: number, target: number): number | null {
  if (!Number.isFinite(target) || target <= 0) return null
  return Math.max(0, actual) / target
}

// ─── 軌跡點 ────────────────────────────────────────────────────────────

export interface ActualSample {
  timestamp: number
  /** 截至 timestamp 的實際累計產量 */
  cumulative: number
}

export interface TrajectoryPoint {
  timestamp: number
  /** 'HH:mm'（+08:00） */
  label: string
  segmentKind: SegmentKind
  modelName: string | null
  cycleSeconds: number | null
  /** 截至該時間點之分段累計目標；未來點為「沿目前區段延伸」的預估值 */
  targetCumulative: number
  /** 未來時間點為 null */
  actualCumulative: number | null
  /** actual − target；未來點為 null */
  variance: number | null
  /** true = 晚於 simNow，圖表以淡色預估虛線呈現（Q12-A） */
  isProjection: boolean
}

export interface BuildTrajectoryOptions {
  /** 強制納入的時間點（例如異常回報時間） */
  markers?: readonly number[]
  /** 取樣間隔（分鐘），預設 15 */
  stepMinutes?: number
}

function actualAt(series: readonly ActualSample[], t: number): number {
  let value = 0
  for (const sample of series) {
    if (sample.timestamp > t) break
    value = sample.cumulative
  }
  return Math.max(0, value)
}

/**
 * 產出整班（[shiftStart, shiftEnd]）的分鐘級軌跡序列，
 * 並強制保留開班／換型轉折點、異常標記點與 simNow。
 */
export function buildTrajectoryPoints(
  shift: Pick<ShiftInfo, 'shiftStartTime' | 'shiftEndTime'>,
  segments: readonly ProductionSegment[],
  actualSeries: readonly ActualSample[],
  now: number,
  options: BuildTrajectoryOptions = {},
): TrajectoryPoint[] {
  const { shiftStartTime: start, shiftEndTime: end } = shift
  const stepMs = Math.max(1, options.stepMinutes ?? 15) * 60_000
  const inShift = (t: number) => Number.isFinite(t) && t >= start && t <= end

  const times = new Set<number>()
  for (let t = start; t < end; t += stepMs) times.add(t)
  times.add(end)
  for (const seg of segments) {
    times.add(seg.startTime)
    if (seg.endTime !== null) times.add(seg.endTime)
  }
  for (const m of options.markers ?? []) times.add(m)
  times.add(now)

  const sortedSeries = [...actualSeries].sort((a, b) => a.timestamp - b.timestamp)

  return [...times]
    .filter(inShift)
    .sort((a, b) => a - b)
    .map((t): TrajectoryPoint => {
      const seg = findSegmentAt(segments, t)
      const isProjection = t > now
      const targetCumulative = calcCumulativeTarget(segments, t)
      const actualCumulative = isProjection ? null : actualAt(sortedSeries, t)
      return {
        timestamp: t,
        label: formatLocalTime(t),
        segmentKind: seg?.kind ?? 'STANDBY',
        modelName: seg?.kind === 'PRODUCTION' ? (seg.modelName ?? null) : null,
        cycleSeconds: seg?.kind === 'PRODUCTION' ? (seg.cycleSeconds ?? null) : null,
        targetCumulative,
        actualCumulative,
        variance: actualCumulative === null ? null : actualCumulative - targetCumulative,
        isProjection,
      }
    })
}
