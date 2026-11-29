import i18n, { type TFunction } from 'i18next'
import { initReactI18next } from 'react-i18next'
import type { TrajectoryChartLabels } from '@/features/board/chart/buildTrajectoryOption'
import zhTW from './locales/zh-TW.json'
import en from './locales/en.json'

export type SupportedLocale = 'zh-TW' | 'en'

export const LOCALE_STORAGE_KEY = 'andon-locale'

export function isSupportedLocale(value: unknown): value is SupportedLocale {
  return value === 'zh-TW' || value === 'en'
}

export function readStoredLocale(): SupportedLocale {
  try {
    const raw = window.localStorage.getItem(LOCALE_STORAGE_KEY)
    return isSupportedLocale(raw) ? raw : 'zh-TW'
  } catch {
    return 'zh-TW'
  }
}

export function applyLocaleToDocument(locale: SupportedLocale): void {
  if (typeof document === 'undefined') return
  document.documentElement.lang = locale === 'zh-TW' ? 'zh-Hant' : 'en'
}

const initialLocale = readStoredLocale()

if (!i18n.isInitialized) {
  void i18n.use(initReactI18next).init({
    resources: {
      'zh-TW': { translation: zhTW },
      en: { translation: en },
    },
    lng: initialLocale,
    fallbackLng: 'zh-TW',
    interpolation: {
      escapeValue: false,
    },
  })
}

applyLocaleToDocument(initialLocale)

export async function setAppLocale(locale: SupportedLocale): Promise<void> {
  await i18n.changeLanguage(locale)
  applyLocaleToDocument(locale)
  try {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, locale)
  } catch {
    // ignore storage failures
  }
}

/**
 * 將目前語系翻譯為 ECharts Canvas 內部文案，搭配 `i18n.language` 納入 useMemo 依賴確保即時重繪。
 */
export function buildLocalizedChartLabels(t: TFunction): TrajectoryChartLabels {
  return {
    yAxisName: t('chart.yAxisName'),
    targetSeries: t('chart.targetSeries'),
    projectionSeries: t('chart.projectionSeries'),
    actualSeries: t('chart.actualSeries'),
    changeoverArea: t('chart.changeoverArea'),
    lagAreaPrefix: t('chart.lagAreaPrefix'),
    nowMarker: t('chart.nowMarker'),
    modelStartPrefix: t('chart.modelStartPrefix'),
    modelSwitchPrefix: t('chart.modelSwitchPrefix'),
    unitSuffix: t('chart.unitSuffix'),
    cycleUnit: t('chart.cycleUnit'),
    perHourUnit: t('chart.perHourUnit'),
    projectionTag: t('chart.projectionTag'),
    tooltipTarget: t('chart.tooltipTarget'),
    tooltipActual: t('chart.tooltipActual'),
    tooltipVariance: t('chart.tooltipVariance'),
    tooltipModel: t('chart.tooltipModel'),
    tooltipCycle: t('chart.tooltipCycle'),
    tooltipChangeoverWindow: t('chart.tooltipChangeoverWindow'),
    tooltipAlerts: t('chart.tooltipAlerts'),
    segmentKinds: {
      STANDBY: t('chart.segmentKinds.STANDBY'),
      PRODUCTION: t('chart.segmentKinds.PRODUCTION'),
      CHANGEOVER: t('chart.segmentKinds.CHANGEOVER'),
    },
    issueLabels: {
      LINE_STOP: t('issues.LINE_STOP'),
      EQUIPMENT_FAULT: t('issues.EQUIPMENT_FAULT'),
      MATERIAL_SHORTAGE: t('issues.MATERIAL_SHORTAGE'),
      QUALITY_HOLD: t('issues.QUALITY_HOLD'),
      CHANGEOVER_TOOLING: t('issues.CHANGEOVER_TOOLING'),
      SAFETY_EHS: t('issues.SAFETY_EHS'),
    },
  }
}

export default i18n
