import { beforeEach, describe, expect, it } from 'vitest'
import i18n, {
  LOCALE_STORAGE_KEY,
  buildLocalizedChartLabels,
  readStoredLocale,
  setAppLocale,
} from './index'
import zhTW from './locales/zh-TW.json'
import en from './locales/en.json'

function collectLeafKeys(obj: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(obj)
    .flatMap(([key, val]) => {
      const next = prefix ? `${prefix}.${key}` : key
      if (typeof val === 'object' && val !== null && !Array.isArray(val)) {
        return collectLeafKeys(val as Record<string, unknown>, next)
      }
      return [next]
    })
    .sort()
}

function collectLeafValues(obj: Record<string, unknown>): string[] {
  return Object.entries(obj).flatMap(([, val]) => {
    if (typeof val === 'object' && val !== null && !Array.isArray(val)) {
      return collectLeafValues(val as Record<string, unknown>)
    }
    return [String(val)]
  })
}

describe('i18n — 中英文語系檔與切換（zh-TW / en）', () => {
  beforeEach(async () => {
    localStorage.clear()
    await setAppLocale('zh-TW')
  })

  it('zh-TW.json 與 en.json 所有巢狀 key 100% 完整對齊且無空字串', () => {
    const zhKeys = collectLeafKeys(zhTW)
    const enKeys = collectLeafKeys(en)
    expect(zhKeys).toEqual(enKeys)
    expect(zhKeys.length).toBeGreaterThan(40)
    expect(collectLeafValues(zhTW).every((v) => v.trim().length > 0)).toBe(true)
    expect(collectLeafValues(en).every((v) => v.trim().length > 0)).toBe(true)
  })

  it('readStoredLocale 預設回傳 zh-TW，並安全處理無效值', () => {
    expect(readStoredLocale()).toBe('zh-TW')
    localStorage.setItem(LOCALE_STORAGE_KEY, 'en')
    expect(readStoredLocale()).toBe('en')
    localStorage.setItem(LOCALE_STORAGE_KEY, 'ja-JP')
    expect(readStoredLocale()).toBe('zh-TW')
  })

  it('setAppLocale 切換語系、寫入 localStorage 並同步 <html lang>', async () => {
    await setAppLocale('en')
    expect(i18n.language).toBe('en')
    expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('en')
    expect(document.documentElement.lang).toBe('en')

    await setAppLocale('zh-TW')
    expect(i18n.language).toBe('zh-TW')
    expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('zh-TW')
    expect(document.documentElement.lang).toBe('zh-Hant')
  })

  it('ECharts 圖表標籤與 6 大工廠異常在切換語系後即時對應正確文案', async () => {
    const zhLabels = buildLocalizedChartLabels(i18n.t.bind(i18n))
    expect(zhLabels.targetSeries).toBe('分段累計目標')
    expect(zhLabels.issueLabels.EQUIPMENT_FAULT).toContain('機台')
    expect(zhLabels.issueLabels.SAFETY_EHS).toContain('工安')

    await setAppLocale('en')
    const enLabels = buildLocalizedChartLabels(i18n.t.bind(i18n))
    expect(enLabels.targetSeries).toBe('Target Trajectory')
    expect(enLabels.actualSeries).toBe('Actual Output')
    expect(enLabels.issueLabels.EQUIPMENT_FAULT).toBe('Equipment Breakdown')
    expect(enLabels.issueLabels.SAFETY_EHS).toBe('Safety / EHS Hazard')
  })
})
