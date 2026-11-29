import { describe, expect, it } from 'vitest'
import {
  SHIFT_MS,
  SHIFT_SECONDS,
  formatLocalTime,
  getNextShift,
  hasCrossedShiftBoundary,
  resolveShift,
} from './shiftCalendar'

/** 以 Asia/Taipei 本地時間撰寫測試常數，與 CI 機器時區無關 */
const tpe = (isoLocal: string): number => Date.parse(`${isoLocal}+08:00`)

describe('shiftCalendar 常數', () => {
  it('8 小時只在此定義一次', () => {
    expect(SHIFT_SECONDS).toBe(8 * 60 * 60)
    expect(SHIFT_MS).toBe(SHIFT_SECONDS * 1000)
  })
})

describe('resolveShift — 三班制半開區間 [start, end)（+08:00）', () => {
  it.each([
    ['2026-11-21T07:59:59.999', 'NIGHT', '2026-11-20'],
    ['2026-11-21T08:00:00.000', 'DAY', '2026-11-21'],
    ['2026-11-21T15:59:59.999', 'DAY', '2026-11-21'],
    ['2026-11-21T16:00:00.000', 'SWING', '2026-11-21'],
    ['2026-11-21T23:59:59.999', 'SWING', '2026-11-21'],
    ['2026-11-22T00:00:00.000', 'NIGHT', '2026-11-21'],
  ] as const)('%s → %s（生產日 %s）', (local, shiftId, businessDate) => {
    const shift = resolveShift(tpe(local))
    expect(shift.shiftId).toBe(shiftId)
    expect(shift.businessDate).toBe(businessDate)
    expect(shift.shiftKey).toBe(`${businessDate}#${shiftId}`)
  })

  it('中班結束時間為「隔日」00:00:00.000', () => {
    const swing = resolveShift(tpe('2026-11-20T23:59:59.999'))
    expect(swing.shiftId).toBe('SWING')
    expect(swing.label).toBe('中班')
    expect(swing.shiftStartTime).toBe(tpe('2026-11-20T16:00:00.000'))
    expect(swing.shiftEndTime).toBe(tpe('2026-11-21T00:00:00.000'))
  })

  it('晚班 00:00–08:00 歸屬前一個生產日（Q1-A）', () => {
    const night = resolveShift(tpe('2026-11-21T00:00:00.000'))
    expect(night.shiftStartTime).toBe(tpe('2026-11-21T00:00:00.000'))
    expect(night.shiftEndTime).toBe(tpe('2026-11-21T08:00:00.000'))
    expect(night.businessDate).toBe('2026-11-20')
  })

  it('跨月：11/30 23:59:59.999 為中班，12/01 00:00:00.000 為晚班且生產日仍是 11/30', () => {
    expect(resolveShift(tpe('2026-11-30T23:59:59.999')).shiftKey).toBe('2026-11-30#SWING')
    expect(resolveShift(tpe('2026-12-01T00:00:00.000')).shiftKey).toBe('2026-11-30#NIGHT')
    expect(resolveShift(tpe('2026-12-01T07:59:59.999')).shiftKey).toBe('2026-11-30#NIGHT')
    expect(resolveShift(tpe('2026-12-01T08:00:00.000')).shiftKey).toBe('2026-12-01#DAY')
  })

  it('跨年：2026-12-31 23:59:59.999 → 2027-01-01 00:00:00.000 晚班歸屬 2026-12-31', () => {
    expect(resolveShift(tpe('2026-12-31T23:59:59.999')).shiftKey).toBe('2026-12-31#SWING')
    expect(resolveShift(tpe('2027-01-01T00:00:00.000')).shiftKey).toBe('2026-12-31#NIGHT')
    expect(resolveShift(tpe('2027-01-01T08:00:00.000')).shiftKey).toBe('2027-01-01#DAY')
  })

  it('跨閏月：2028-03-01 00:00 晚班歸屬 2028-02-29', () => {
    expect(resolveShift(tpe('2028-03-01T00:00:00.000')).shiftKey).toBe('2028-02-29#NIGHT')
  })

  it('每個班別長度都是 8 小時', () => {
    for (const local of ['2026-11-21T03:00:00', '2026-11-21T09:00:00', '2026-11-21T20:00:00']) {
      const s = resolveShift(tpe(local))
      expect(s.shiftEndTime - s.shiftStartTime).toBe(SHIFT_MS)
    }
  })

  it('不合法時間戳拋出 RangeError', () => {
    expect(() => resolveShift(Number.NaN)).toThrow(RangeError)
    expect(() => resolveShift(Number.POSITIVE_INFINITY)).toThrow(RangeError)
  })

  it('時區偏移為參數：同一 epoch 在 UTC+0 判斷結果不同', () => {
    const epoch = tpe('2026-11-21T00:30:00.000')
    expect(resolveShift(epoch).shiftId).toBe('NIGHT')
    expect(resolveShift(epoch, 0).shiftId).toBe('SWING')
  })
})

describe('hasCrossedShiftBoundary', () => {
  it('23:59:59.999 → 00:00:00.000 跨越班別；同一班內不算跨越', () => {
    expect(
      hasCrossedShiftBoundary(tpe('2026-11-20T23:59:59.999'), tpe('2026-11-21T00:00:00.000')),
    ).toBe(true)
    expect(
      hasCrossedShiftBoundary(tpe('2026-11-21T00:00:00.000'), tpe('2026-11-21T07:59:59.999')),
    ).toBe(false)
  })
})

describe('getNextShift — 換班順序與跨日/跨月/跨年', () => {
  it('早班 → 中班 → 晚班（跨日）→ 早班', () => {
    const day = resolveShift(tpe('2026-11-20T10:00:00'))
    const swing = getNextShift(day)
    const night = getNextShift(swing)
    const nextDay = getNextShift(night)
    expect([day, swing, night, nextDay].map((s) => s.shiftKey)).toEqual([
      '2026-11-20#DAY',
      '2026-11-20#SWING',
      '2026-11-20#NIGHT',
      '2026-11-21#DAY',
    ])
    expect(night.shiftStartTime).toBe(tpe('2026-11-21T00:00:00.000'))
  })

  it('跨年：12/31 中班 → 2027-01-01 晚班 → 2027-01-01 早班', () => {
    const night = getNextShift(resolveShift(tpe('2026-12-31T23:59:59')))
    expect(night.shiftKey).toBe('2026-12-31#NIGHT')
    expect(getNextShift(night).shiftKey).toBe('2027-01-01#DAY')
  })
})

describe('formatLocalTime', () => {
  it('以時區偏移格式化 HH:mm', () => {
    expect(formatLocalTime(tpe('2026-11-20T23:59:59'))).toBe('23:59')
    expect(formatLocalTime(tpe('2026-11-21T00:00:00'))).toBe('00:00')
    expect(formatLocalTime(tpe('2026-11-21T00:00:00'), 0)).toBe('16:00')
  })
})
