import { describe, expect, it } from 'vitest'
import { getChartThemeTokens, type ChartThemeMode } from './getChartThemeTokens'

describe('getChartThemeTokens — ECharts 雙主題語意色票', () => {
  it.each(['dark', 'daylight'] as const)('%s 主題包含完整圖表與 5 種嚴重度色票', (mode: ChartThemeMode) => {
    const tokens = getChartThemeTokens(mode)
    expect(tokens.mode).toBe(mode)
    expect(tokens.textPrimary).toBeTruthy()
    expect(tokens.textMuted).toBeTruthy()
    expect(tokens.axisLine).toBeTruthy()
    expect(tokens.splitLine).toBeTruthy()
    expect(tokens.tooltipBg).toBeTruthy()
    expect(tokens.tooltipBorder).toBeTruthy()
    expect(tokens.targetLine).toBeTruthy()
    expect(tokens.projectionLine).toBeTruthy()
    expect(tokens.actualLine).toBeTruthy()
    expect(tokens.actualAreaTop).toBeTruthy()
    expect(tokens.actualAreaBottom).toBeTruthy()
    expect(tokens.changeoverArea).toBeTruthy()
    expect(tokens.changeoverLine).toBeTruthy()
    expect(tokens.lagArea).toBeTruthy()
    expect(tokens.lagPoint).toBeTruthy()
    expect(tokens.nowLine).toBeTruthy()
    expect(Object.keys(tokens.severityColors).sort()).toEqual([
      'CRITICAL',
      'HIGH',
      'INFO',
      'URGENT',
      'WARNING',
    ])
  })

  it('dark 與 daylight 主題在底色、文字與格線配色有明確區隔（高對比）', () => {
    const dark = getChartThemeTokens('dark')
    const daylight = getChartThemeTokens('daylight')
    expect(dark.tooltipBg).not.toBe(daylight.tooltipBg)
    expect(dark.textPrimary).not.toBe(daylight.textPrimary)
    expect(dark.splitLine).not.toBe(daylight.splitLine)
    expect(dark.actualLine).not.toBe(daylight.actualLine)
  })
})
