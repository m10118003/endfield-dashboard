/**
 * shiftCalendar — 三班制班別日曆（純函式，無副作用）。
 *
 * 由 v1 `src/utils/shiftCalculator.ts` 遷移（決策 B3-A）。
 * - 「8 小時」只在這裡定義一次：SHIFT_SECONDS。
 * - 以固定時區偏移計算（預設 +08:00，Q6-A），與執行環境時區無關；區間一律半開 [start, end)。
 * - 生產日（businessDate）從 08:00 起算：晚班 00:00–08:00 歸屬前一日（Q1-A）。
 */

export const SHIFT_HOURS = 8
export const SHIFT_SECONDS = SHIFT_HOURS * 60 * 60
export const SHIFT_MS = SHIFT_SECONDS * 1000

export type ShiftId = 'DAY' | 'SWING' | 'NIGHT'

export const SHIFT_LABELS: Readonly<Record<ShiftId, string>> = {
  NIGHT: '晚班',
  DAY: '早班',
  SWING: '中班',
}

/** 一天切成三段，索引 = floor(本地時間毫秒 / 8h)：0 → 晚班 00–08、1 → 早班 08–16、2 → 中班 16–24 */
const SHIFT_ORDER: readonly ShiftId[] = ['NIGHT', 'DAY', 'SWING']

/** 預設 Asia/Taipei（UTC+8，無日光節約） */
export const DEFAULT_TZ_OFFSET_MINUTES = 8 * 60

const BUSINESS_DAY_START_MS = 8 * 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000

export interface ShiftInfo {
  shiftId: ShiftId
  label: string
  /** epoch ms，含 */
  shiftStartTime: number
  /** epoch ms，不含（半開區間） */
  shiftEndTime: number
  /** YYYY-MM-DD，生產日 */
  businessDate: string
  /** `${businessDate}#${shiftId}`，班別唯一鍵 */
  shiftKey: string
}

function toLocalMs(epochMs: number, tzOffsetMinutes: number): number {
  return epochMs + tzOffsetMinutes * 60_000
}

/** 格式化為本地 HH:mm（以位移後的 UTC 格式化，與執行環境時區無關） */
export function formatLocalTime(
  epochMs: number,
  tzOffsetMinutes: number = DEFAULT_TZ_OFFSET_MINUTES,
): string {
  return new Date(toLocalMs(epochMs, tzOffsetMinutes)).toISOString().slice(11, 16)
}

/** 判斷任一時間點所屬班別（含跨日、跨月、跨年 00:00 邊界） */
export function resolveShift(
  epochMs: number,
  tzOffsetMinutes: number = DEFAULT_TZ_OFFSET_MINUTES,
): ShiftInfo {
  if (!Number.isFinite(epochMs)) {
    throw new RangeError(`epochMs must be a finite number, received ${String(epochMs)}`)
  }
  const localMs = toLocalMs(epochMs, tzOffsetMinutes)
  const localDayStart = Math.floor(localMs / DAY_MS) * DAY_MS
  const index = Math.floor((localMs - localDayStart) / SHIFT_MS)
  const shiftId = SHIFT_ORDER[index] as ShiftId

  const localStart = localDayStart + index * SHIFT_MS
  const shiftStartTime = localStart - tzOffsetMinutes * 60_000
  const businessDate = new Date(localStart - BUSINESS_DAY_START_MS).toISOString().slice(0, 10)

  return {
    shiftId,
    label: SHIFT_LABELS[shiftId],
    shiftStartTime,
    shiftEndTime: shiftStartTime + SHIFT_MS,
    businessDate,
    shiftKey: `${businessDate}#${shiftId}`,
  }
}

/** 下一班：從本班結束時間（半開區間的第一個不屬於本班的毫秒）重新判斷 */
export function getNextShift(
  shift: ShiftInfo,
  tzOffsetMinutes: number = DEFAULT_TZ_OFFSET_MINUTES,
): ShiftInfo {
  return resolveShift(shift.shiftEndTime, tzOffsetMinutes)
}

/** 兩個時間點之間是否跨越班別邊界（例如 23:59:59.999 → 00:00:00.000） */
export function hasCrossedShiftBoundary(
  previousMs: number,
  nextMs: number,
  tzOffsetMinutes: number = DEFAULT_TZ_OFFSET_MINUTES,
): boolean {
  return (
    resolveShift(previousMs, tzOffsetMinutes).shiftKey !==
    resolveShift(nextMs, tzOffsetMinutes).shiftKey
  )
}
