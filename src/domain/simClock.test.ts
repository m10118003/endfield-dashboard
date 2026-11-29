import { describe, expect, it } from 'vitest'
import {
  SIM_SPEEDS,
  createClock,
  deserializeClock,
  getSimNow,
  isSimSpeed,
  jumpTo,
  serializeClock,
  setSpeed,
} from './simClock'

const SIM_START = Date.parse('2026-11-30T08:00:00.000+08:00')
const REAL_START = 1_000_000

describe('simClock — 錨點式模擬時鐘', () => {
  it('支援 1x / 10x / 30x / 60x 倍率', () => {
    expect(SIM_SPEEDS).toEqual([1, 10, 30, 60])
    expect(isSimSpeed(30)).toBe(true)
    expect(isSimSpeed(2)).toBe(false)
    expect(isSimSpeed('10')).toBe(false)
  })

  it('建立時 simNow 等於起始模擬時間，預設 1x', () => {
    const clock = createClock(SIM_START, REAL_START)
    expect(clock.speed).toBe(1)
    expect(getSimNow(clock, REAL_START)).toBe(SIM_START)
  })

  it('simNow = simAnchor + (realNow - realAnchor) × speed', () => {
    const clock = createClock(SIM_START, REAL_START, 60)
    expect(getSimNow(clock, REAL_START + 1_000)).toBe(SIM_START + 60_000)
  })

  it('真實時間倒退（時鐘校正）時 simNow 不倒退', () => {
    const clock = createClock(SIM_START, REAL_START, 10)
    expect(getSimNow(clock, REAL_START - 5_000)).toBe(SIM_START)
  })

  it('切換倍率不跳時：切換瞬間 simNow 連續，之後以新倍率前進', () => {
    let clock = createClock(SIM_START, REAL_START, 1)
    const switchAt = REAL_START + 10_000
    const before = getSimNow(clock, switchAt)
    clock = setSpeed(clock, 60, switchAt)
    expect(getSimNow(clock, switchAt)).toBe(before)
    expect(getSimNow(clock, switchAt + 1_000)).toBe(before + 60_000)
  })

  it('setSpeed 拒絕不合法倍率', () => {
    const clock = createClock(SIM_START, REAL_START)
    expect(() => setSpeed(clock, 7 as never, REAL_START)).toThrow(RangeError)
    expect(() => createClock(SIM_START, REAL_START, 0 as never)).toThrow(RangeError)
  })

  it('jumpTo 直接跳到指定模擬時間並保留倍率', () => {
    const clock = createClock(SIM_START, REAL_START, 30)
    const target = SIM_START + 4 * 3_600_000
    const jumped = jumpTo(clock, target, REAL_START + 50_000)
    expect(jumped.speed).toBe(30)
    expect(getSimNow(jumped, REAL_START + 50_000)).toBe(target)
    expect(getSimNow(jumped, REAL_START + 51_000)).toBe(target + 30_000)
  })

  it('序列化往返後計算結果一致', () => {
    const clock = setSpeed(createClock(SIM_START, REAL_START), 10, REAL_START + 3_000)
    const restored = deserializeClock(serializeClock(clock))
    expect(restored).toEqual(clock)
  })

  it.each([
    ['not json', '{oops'],
    ['null', 'null'],
    ['missing fields', JSON.stringify({ realAnchor: 1 })],
    ['bad speed', JSON.stringify({ realAnchor: 1, simAnchor: 2, speed: 3 })],
    ['non-finite anchor', JSON.stringify({ realAnchor: 'x', simAnchor: 2, speed: 1 })],
  ])('反序列化損毀資料（%s）回傳 null', (_label, raw) => {
    expect(deserializeClock(raw)).toBeNull()
  })
})
