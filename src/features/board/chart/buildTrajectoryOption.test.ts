import { describe, expect, it } from 'vitest'
import type { LineSeriesOption } from 'echarts/charts'
import { createDemoScenario, ANDON_ISSUES } from '@/domain/lineStateMachine'
import { formatLocalTime } from '@/domain/shiftCalendar'
import { buildTrajectoryPoints } from '@/domain/trajectory'
import { getChartThemeTokens } from '@/charts/getChartThemeTokens'
import {
  DEFAULT_TRAJECTORY_LABELS,
  buildTrajectoryOption,
  detectTrajectoryLagIntervals,
  formatTrajectoryTooltip,
  type ChartAlertMarker,
} from './buildTrajectoryOption'

const tpe = (isoLocal: string) => Date.parse(`${isoLocal}+08:00`)

function buildDemoFixture() {
  const { state, simNow } = createDemoScenario('2026-11-30')
  const alerts: ChartAlertMarker[] = state.ctx.alertLog.map((entry) => ({
    alertId: entry.alertId,
    code: entry.code,
    severity: ANDON_ISSUES[entry.code].severity,
    raisedAt: entry.raisedAt,
    resolvedAt: entry.resolvedAt,
  }))
  const points = buildTrajectoryPoints(
    state.ctx.shift,
    state.ctx.segments,
    state.ctx.actualSeries,
    simNow,
    { markers: alerts.map((a) => a.raisedAt) },
  )
  return { state, simNow, alerts, points }
}

describe('buildTrajectoryOption — ECharts 6 分段生產軌跡圖（Q12-A）', () => {
  const { state, simNow, alerts, points } = buildDemoFixture()

  const option = buildTrajectoryOption({
    shift: state.ctx.shift,
    points,
    segments: state.ctx.segments,
    alerts,
    simNow,
    theme: 'dark',
  })

  const series = (option.series ?? []) as LineSeriesOption[]

  it('X 軸為 time 軸且鎖定整班 8 小時範圍（08:00–16:00），標籤以 +08:00 格式化', () => {
    const xAxis = option.xAxis as {
      type: string
      min: number
      max: number
      axisLabel: { formatter: (v: number) => string }
    }
    expect(xAxis.type).toBe('time')
    expect(xAxis.min).toBe(state.ctx.shift.shiftStartTime)
    expect(xAxis.max).toBe(state.ctx.shift.shiftEndTime)
    expect(xAxis.axisLabel.formatter(state.ctx.shift.shiftStartTime)).toBe('08:00')
    expect(xAxis.axisLabel.formatter(state.ctx.shift.shiftEndTime)).toBe('16:00')
  })

  it('僅使用單一左側 Y 軸，移除舊版右側「上限進度 %」Y 軸（Q12-A）', () => {
    expect(Array.isArray(option.yAxis)).toBe(false)
    const yAxis = option.yAxis as { type: string; min: number; name: string }
    expect(yAxis.type).toBe('value')
    expect(yAxis.min).toBe(0)
    expect(yAxis.name).toBe(DEFAULT_TRAJECTORY_LABELS.yAxisName)
  })

  it('包含三個系列：分段累計目標（至 simNow）、班末淡色預估虛線、實際累計（僅至 simNow）', () => {
    expect(series).toHaveLength(3)
    const [targetSeries, projectionSeries, actualSeries] = series as [
      LineSeriesOption,
      LineSeriesOption,
      LineSeriesOption,
    ]

    expect(targetSeries.name).toBe(DEFAULT_TRAJECTORY_LABELS.targetSeries)
    expect(targetSeries.smooth).toBe(false)
    expect(targetSeries.lineStyle?.type).toBe('dashed')

    const targetData = targetSeries.data as [number, number][]
    // 斜率轉折點：08:25 開班、11:20 進換線（1050）、11:30 換型 Red AXS（仍 1050）、12:30 simNow（1290）
    expect(targetData.find(([t]) => t === tpe('2026-11-30T08:25:00.000'))?.[1]).toBe(0)
    expect(targetData.find(([t]) => t === tpe('2026-11-30T11:20:00.000'))?.[1]).toBe(1050)
    expect(targetData.find(([t]) => t === tpe('2026-11-30T11:30:00.000'))?.[1]).toBe(1050)
    expect(targetData.at(-1)).toEqual([simNow, 1290])

    // 班末預估虛線從 simNow 銜接至 shiftEndTime
    expect(projectionSeries.name).toBe(DEFAULT_TRAJECTORY_LABELS.projectionSeries)
    const projData = projectionSeries.data as [number, number][]
    expect(projData[0]).toEqual([simNow, 1290])
    expect(projData.at(-1)?.[0]).toBe(state.ctx.shift.shiftEndTime)
    expect(projData.at(-1)?.[1]).toBeGreaterThan(1290)

    // 實際累計實線：未來時間點全為 null（不畫過 simNow）
    expect(actualSeries.name).toBe(DEFAULT_TRAJECTORY_LABELS.actualSeries)
    const actualData = actualSeries.data as [number, number | null][]
    const futureActuals = actualData.filter(([t]) => t > simNow)
    expect(futureActuals.length).toBeGreaterThan(0)
    expect(futureActuals.every(([, v]) => v === null)).toBe(true)
    const nowActual = actualData.find(([t]) => t === simNow)
    expect(nowActual?.[1]).toBeTypeOf('number')
  })

  it('在目標系列標記換線 markArea、換型 markLine 與異常回報垂直 markLine（依嚴重度著色）', () => {
    const targetSeries = series[0]!
    const changeoverAreas = (targetSeries.markArea?.data ?? []) as [
      { xAxis: number; name?: string },
      { xAxis: number },
    ][]
    expect(changeoverAreas).toHaveLength(1)
    expect(changeoverAreas[0]?.[0].xAxis).toBe(tpe('2026-11-30T11:20:00.000'))
    expect(changeoverAreas[0]?.[1].xAxis).toBe(tpe('2026-11-30T11:30:00.000'))

    const markLines = (targetSeries.markLine?.data ?? []) as {
      xAxis: number
      name?: string
      lineStyle?: { color?: string }
    }[]
    // 換型 markLine（11:30 Red AXS 15s/件）
    const switchLine = markLines.find((m) => m.xAxis === tpe('2026-11-30T11:30:00.000'))
    expect(switchLine?.name).toContain('Red AXS Derailleur')
    expect(switchLine?.name).toContain('15s/件')

    // 異常垂直 markLine（11:50 EQUIPMENT_FAULT CRITICAL 紅、12:15 QUALITY_HOLD HIGH 橘）
    const darkTokens = getChartThemeTokens('dark')
    const eqLine = markLines.find((m) => m.xAxis === tpe('2026-11-30T11:50:00.000'))
    const qhLine = markLines.find((m) => m.xAxis === tpe('2026-11-30T12:15:00.000'))
    expect(eqLine?.lineStyle?.color).toBe(darkTokens.severityColors.CRITICAL)
    expect(qhLine?.lineStyle?.color).toBe(darkTokens.severityColors.HIGH)
  })

  it('偵測掉拍區間並於實際系列產生掉拍 markArea 與 markPoint', () => {
    const intervals = detectTrajectoryLagIntervals(points)
    expect(intervals.length).toBeGreaterThan(0)

    const actualSeries = series[2]!
    const lagAreas = (actualSeries.markArea?.data ?? []) as unknown[]
    const lagPoints = (actualSeries.markPoint?.data ?? []) as unknown[]
    expect(lagAreas.length).toBe(intervals.length)
    expect(lagPoints.length).toBe(intervals.length)
  })

  it('支援亮色主題（daylight）與自訂語系 labels（為 Batch 2C i18n 預留）', () => {
    const lightOption = buildTrajectoryOption({
      shift: state.ctx.shift,
      points,
      segments: state.ctx.segments,
      alerts,
      simNow,
      theme: 'daylight',
      labels: {
        yAxisName: 'Cumulative Units',
        targetSeries: 'Target Trajectory',
        actualSeries: 'Actual Output',
      },
    })
    const lightTokens = getChartThemeTokens('daylight')
    const lightSeries = lightOption.series as LineSeriesOption[]
    expect((lightOption.yAxis as { name: string }).name).toBe('Cumulative Units')
    expect(lightSeries[0]?.name).toBe('Target Trajectory')
    expect(lightSeries[0]?.lineStyle?.color).toBe(lightTokens.targetLine)
    expect(lightSeries[2]?.name).toBe('Actual Output')
    expect(lightSeries[2]?.lineStyle?.color).toBe(lightTokens.actualLine)
  })

  it('Tooltip 顯示完整分鐘快照：時間、機型、節拍、累計目標 / 實際與差值', () => {
    const darkTokens = getChartThemeTokens('dark')
    const nowPoint = points.find((p) => p.timestamp === simNow)!
    const html = formatTrajectoryTooltip(nowPoint, DEFAULT_TRAJECTORY_LABELS, darkTokens, alerts)
    expect(html).toContain(formatLocalTime(simNow))
    expect(html).toContain('Red AXS Derailleur')
    expect(html).toContain('15s/件')
    expect(html).toContain('1,290')
    expect(html).toContain(String(nowPoint.actualCumulative!.toLocaleString('en-US')))
    expect(html).toContain(`${nowPoint.variance} 件`)

    // 未來預估點顯示預估標籤且實際值為 —
    const futurePoint = points.find((p) => p.isProjection)!
    const futureHtml = formatTrajectoryTooltip(
      futurePoint,
      DEFAULT_TRAJECTORY_LABELS,
      darkTokens,
      alerts,
    )
    expect(futureHtml).toContain(DEFAULT_TRAJECTORY_LABELS.projectionTag)
    expect(futureHtml).toContain('—')

    // 透過 ECharts tooltip.formatter 回呼直接觸發（含近似時間點查詢）
    const tooltip = option.tooltip as { formatter: (params: unknown) => string }
    expect(tooltip.formatter([{ value: [simNow, 1290] }])).toContain('Red AXS Derailleur')
    expect(tooltip.formatter([{ value: [simNow + 1000, 1290] }])).toContain('Red AXS Derailleur')
    expect(tooltip.formatter([{ value: 'invalid' }])).toBe('')
  })

  it('班末或超時（無未來預估點）時班末預估系列為空陣列，且不畫 simNow 標記線', () => {
    const endTime = state.ctx.shift.shiftEndTime
    const endPoints = buildTrajectoryPoints(
      state.ctx.shift,
      state.ctx.segments,
      state.ctx.actualSeries,
      endTime,
    )
    const endOpt = buildTrajectoryOption({
      shift: state.ctx.shift,
      points: endPoints,
      segments: state.ctx.segments,
      simNow: endTime,
    })
    const endSeries = endOpt.series as LineSeriesOption[]
    expect(endSeries[1]?.data).toEqual([])
    const markLines = (endSeries[0]?.markLine?.data ?? []) as { xAxis: number }[]
    expect(markLines.some((m) => m.xAxis === endTime)).toBe(false)
  })
})
