/**
 * legacyCapacity — v1 單一節拍整班產能公式（過渡相容層，供尚未改版的 v1 UI / Chart / MockAdapter 使用）。
 * 將於 Batch 2B（ECharts 分段軌跡圖改造）與 Batch 2D 完成後移除。
 */
import { SHIFT_SECONDS } from './shiftCalendar'
import { clampCount, CYCLE_OPTIONS, isCycleSeconds, type CycleSeconds } from './trajectory'

function assertCycle(cycleSeconds: number): asserts cycleSeconds is CycleSeconds {
  if (!isCycleSeconds(cycleSeconds)) {
    throw new RangeError(
      `cycleSeconds must be one of ${CYCLE_OPTIONS.join('/')}, received ${String(cycleSeconds)}`,
    )
  }
}

/** 動態班別物理上限：Math.floor(SHIFT_SECONDS / cycleSeconds) */
export function calcMaxCap(cycleSeconds: CycleSeconds): number {
  assertCycle(cycleSeconds)
  return Math.floor(SHIFT_SECONDS / cycleSeconds)
}

/** 班內已經過秒數，限制在 [0, SHIFT_SECONDS] */
export function calcElapsedSeconds(shiftStartTime: number, simNow: number): number {
  if (!Number.isFinite(shiftStartTime) || !Number.isFinite(simNow)) return 0
  return Math.min(SHIFT_SECONDS, Math.max(0, (simNow - shiftStartTime) / 1000))
}

export function calcRemainingSeconds(shiftStartTime: number, simNow: number): number {
  return SHIFT_SECONDS - calcElapsedSeconds(shiftStartTime, simNow)
}

/** 時間漂移校準：理論產量 = floor(經過秒數 / 節拍)，並以 maxCap 防呆 */
export function calcTheoreticalOutput(
  shiftStartTime: number,
  simNow: number,
  cycleSeconds: CycleSeconds,
): number {
  const elapsed = calcElapsedSeconds(shiftStartTime, simNow)
  return Math.min(Math.floor(elapsed / cycleSeconds), calcMaxCap(cycleSeconds))
}

/** 班末預估：目前實際 + 剩餘時間全速產出，仍不得超過 maxCap */
export function calcProjectedEndOfShift(
  actualCount: number,
  shiftStartTime: number,
  simNow: number,
  cycleSeconds: CycleSeconds,
): number {
  const cap = calcMaxCap(cycleSeconds)
  const remaining = calcRemainingSeconds(shiftStartTime, simNow)
  return clampCount(clampCount(actualCount, cap) + Math.floor(remaining / cycleSeconds), cap)
}
