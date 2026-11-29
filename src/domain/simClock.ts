/**
 * simClock — 錨點式模擬時鐘（findings §4.5）。
 *
 * simNow = simAnchor + (realNow - realAnchor) × speed
 * 切換倍率時重新錨定，因此不會跳時；狀態可序列化給其他分頁共用。
 */

export const SIM_SPEEDS = [1, 10, 30, 60] as const
export type SimSpeed = (typeof SIM_SPEEDS)[number]

export interface ClockState {
  realAnchor: number
  simAnchor: number
  speed: SimSpeed
}

export function isSimSpeed(value: unknown): value is SimSpeed {
  return typeof value === 'number' && (SIM_SPEEDS as readonly number[]).includes(value)
}

function assertSpeed(speed: number): asserts speed is SimSpeed {
  if (!isSimSpeed(speed)) {
    throw new RangeError(`speed must be one of ${SIM_SPEEDS.join('/')}, received ${String(speed)}`)
  }
}

export function createClock(simStart: number, realNow: number, speed: SimSpeed = 1): ClockState {
  assertSpeed(speed)
  return { realAnchor: realNow, simAnchor: simStart, speed }
}

/** 真實時間倒退（系統時鐘校正）時不讓模擬時間倒退 */
export function getSimNow(state: ClockState, realNow: number): number {
  return state.simAnchor + Math.max(0, realNow - state.realAnchor) * state.speed
}

export function setSpeed(state: ClockState, speed: SimSpeed, realNow: number): ClockState {
  assertSpeed(speed)
  return { realAnchor: realNow, simAnchor: getSimNow(state, realNow), speed }
}

export function jumpTo(state: ClockState, simTime: number, realNow: number): ClockState {
  return { ...state, realAnchor: realNow, simAnchor: simTime }
}

export function serializeClock(state: ClockState): string {
  return JSON.stringify(state)
}

/** 資料可能來自 localStorage / BroadcastChannel，型別不可信；損毀時回傳 null */
export function deserializeClock(raw: string): ClockState | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  const r = parsed as Record<string, unknown>
  if (
    typeof r.realAnchor !== 'number' ||
    !Number.isFinite(r.realAnchor) ||
    typeof r.simAnchor !== 'number' ||
    !Number.isFinite(r.simAnchor) ||
    !isSimSpeed(r.speed)
  ) {
    return null
  }
  return { realAnchor: r.realAnchor, simAnchor: r.simAnchor, speed: r.speed }
}
