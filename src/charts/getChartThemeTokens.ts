import type { AndonSeverity } from '@/domain/lineStateMachine'

export type ChartThemeMode = 'dark' | 'daylight'

export interface ChartThemeTokens {
  mode: ChartThemeMode
  textPrimary: string
  textMuted: string
  axisLine: string
  splitLine: string
  tooltipBg: string
  tooltipBorder: string
  tooltipText: string
  targetLine: string
  projectionLine: string
  actualLine: string
  actualAreaTop: string
  actualAreaBottom: string
  changeoverArea: string
  changeoverLegendFill: string
  changeoverLabel: string
  changeoverLine: string
  modelSwitchLine: string
  modelSwitchLabel: string
  lagArea: string
  lagLabel: string
  lagPoint: string
  lagPointBorder: string
  nowLine: string
  nowLabel: string
  severityColors: Readonly<Record<AndonSeverity, string>>
}

const DARK_TOKENS: ChartThemeTokens = {
  mode: 'dark',
  textPrimary: '#f1f5f9',
  textMuted: '#94a3b8',
  axisLine: '#334155',
  splitLine: '#1e293b',
  tooltipBg: 'rgba(9, 13, 22, 0.96)',
  tooltipBorder: '#334155',
  tooltipText: '#f8fafc',
  targetLine: '#38bdf8',
  projectionLine: 'rgba(56, 189, 248, 0.45)',
  actualLine: '#10b981',
  actualAreaTop: 'rgba(16, 185, 129, 0.22)',
  actualAreaBottom: 'rgba(16, 185, 129, 0.01)',
  changeoverArea: 'rgba(251, 191, 36, 0.14)',
  changeoverLegendFill: 'rgba(251, 191, 36, 0.34)',
  changeoverLabel: '#fcd34d',
  changeoverLine: '#f59e0b',
  modelSwitchLine: '#818cf8',
  modelSwitchLabel: '#c7d2fe',
  lagArea: 'rgba(244, 63, 94, 0.16)',
  lagLabel: '#fda4af',
  lagPoint: '#f43f5e',
  lagPointBorder: '#ffe4e6',
  nowLine: '#cbd5e1',
  nowLabel: '#e2e8f0',
  severityColors: {
    CRITICAL: '#f43f5e',
    URGENT: '#ef4444',
    HIGH: '#f97316',
    WARNING: '#fbbf24',
    INFO: '#38bdf8',
  },
}

const DAYLIGHT_TOKENS: ChartThemeTokens = {
  mode: 'daylight',
  textPrimary: '#0f172a',
  textMuted: '#475569',
  axisLine: '#94a3b8',
  splitLine: '#e2e8f0',
  tooltipBg: 'rgba(255, 255, 255, 0.98)',
  tooltipBorder: '#cbd5e1',
  tooltipText: '#0f172a',
  targetLine: '#0284c7',
  projectionLine: 'rgba(2, 132, 199, 0.40)',
  actualLine: '#059669',
  actualAreaTop: 'rgba(5, 150, 105, 0.18)',
  actualAreaBottom: 'rgba(5, 150, 105, 0.01)',
  changeoverArea: 'rgba(217, 119, 6, 0.12)',
  changeoverLegendFill: 'rgba(217, 119, 6, 0.28)',
  changeoverLabel: '#b45309',
  changeoverLine: '#d97706',
  modelSwitchLine: '#4f46e5',
  modelSwitchLabel: '#3730a3',
  lagArea: 'rgba(225, 29, 72, 0.12)',
  lagLabel: '#be123c',
  lagPoint: '#e11d48',
  lagPointBorder: '#ffffff',
  nowLine: '#475569',
  nowLabel: '#1e293b',
  severityColors: {
    CRITICAL: '#e11d48',
    URGENT: '#dc2626',
    HIGH: '#ea580c',
    WARNING: '#d97706',
    INFO: '#0284c7',
  },
}

export function getChartThemeTokens(mode: ChartThemeMode = 'dark'): ChartThemeTokens {
  return mode === 'daylight' ? DAYLIGHT_TOKENS : DARK_TOKENS
}
