import { describe, expect, it } from 'vitest'
import {
  calcElapsedSeconds,
  calcMaxCap,
  calcProjectedEndOfShift,
  calcTheoreticalOutput,
} from './legacyCapacity'
import { SHIFT_MS, SHIFT_SECONDS } from './shiftCalendar'
import { CYCLE_OPTIONS, type CycleSeconds } from './trajectory'

const tpe = (isoLocal: string): number => Date.parse(`${isoLocal}+08:00`)

describe('legacyCapacity（v1 單一節拍整班模型，Batch 2B 移除）', () => {
  it.each([
    [5, 5760],
    [15, 1920],
    [30, 960],
    [60, 480],
  ] as const)('calcMaxCap(%i) → %i', (cycle, expected) => {
    expect(calcMaxCap(cycle)).toBe(expected)
  })

  it('每個節拍選項都整除 8 小時', () => {
    for (const cycle of CYCLE_OPTIONS) expect(calcMaxCap(cycle) * cycle).toBe(SHIFT_SECONDS)
  })

  it.each([0, -5, 7, Number.NaN])('不合法節拍 %s 拋出 RangeError', (bad) => {
    expect(() => calcMaxCap(bad as CycleSeconds)).toThrow(RangeError)
  })

  const start = tpe('2026-11-20T08:00:00.000')

  it('calcTheoreticalOutput 只依賴時間差，並收斂在 maxCap', () => {
    expect(calcTheoreticalOutput(start, start - 60_000, 10)).toBe(0)
    expect(calcTheoreticalOutput(start, start + 3_600_000, 10)).toBe(360)
    expect(calcTheoreticalOutput(start, start + SHIFT_MS * 3, 30)).toBe(calcMaxCap(30))
    expect(calcTheoreticalOutput(start, Number.NaN, 10)).toBe(0)
    expect(calcElapsedSeconds(Number.NaN, start)).toBe(0)
  })

  it('班末預估 = 實際 + 剩餘全速產出，不超過 maxCap', () => {
    const swing = tpe('2026-11-20T16:00:00.000')
    expect(calcProjectedEndOfShift(1200, swing, swing + 4 * 3_600_000, 10)).toBe(2640)
    expect(calcProjectedEndOfShift(99_999, swing, swing, 10)).toBe(calcMaxCap(10))
  })
})
