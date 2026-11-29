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
  planModelSwitchLabels,
  shortenModelName,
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

describe('buildTrajectoryOption — ECharts 6 水平標記、圖層權重與大螢幕縮放', () => {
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

  it('shortenModelName 產出簡短水平標籤名稱', () => {
    expect(shortenModelName('GX Eagle Transmission')).toBe('GX Eagle')
    expect(shortenModelName('Red AXS Derailleur')).toBe('Red AXS')
  })

  it('X 軸為 time 軸且鎖定整班 8 小時，僅使用單一左側 Y 軸（Q12-A）', () => {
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

    expect(Array.isArray(option.yAxis)).toBe(false)
    const yAxis = option.yAxis as { type: string; min: number; name: string }
    expect(yAxis.type).toBe('value')
    expect(yAxis.min).toBe(0)
    expect(yAxis.name).toBe(DEFAULT_TRAJECTORY_LABELS.yAxisName)
  })

  it('四個系列完整呈現（含換線整備圖例色塊）且實際折線 z: 10 嚴格高於輔助目標線 z: 2', () => {
    expect(series).toHaveLength(4)
    const [targetSeries, projectionSeries, actualSeries, changeoverSeries] = series as [
      LineSeriesOption,
      LineSeriesOption,
      LineSeriesOption,
      LineSeriesOption,
    ]

    expect(targetSeries.z).toBe(2)
    expect(actualSeries.z).toBe(10)
    expect(actualSeries.markPoint?.z).toBe(12)
    expect(changeoverSeries.name).toBe(DEFAULT_TRAJECTORY_LABELS.changeoverArea)

    const legend = option.legend as { data?: Array<{ name?: string; icon?: string }> }
    const changeoverLegend = legend.data?.find(
      (item) => item.name === DEFAULT_TRAJECTORY_LABELS.changeoverArea,
    )
    expect(changeoverLegend?.icon).toBe('roundRect')

    // Demo 換線區段僅 10 分鐘 (< 30m) → markArea 不顯示文字
    const areas = (changeoverSeries.markArea?.data ?? []) as Array<
      [{ name?: string; label?: { show?: boolean } }, { xAxis: number }]
    >
    expect(areas).toHaveLength(1)
    expect(areas[0]?.[0]?.label?.show).toBe(false)
    expect(areas[0]?.[0]?.name).toBe('')

    const targetData = targetSeries.data as [number, number][]
    expect(targetData.find(([t]) => t === tpe('2026-11-30T11:20:00.000'))?.[1]).toBe(1050)
    expect(targetData.at(-1)).toEqual([simNow, 1290])

    const projData = projectionSeries.data as [number, number][]
    expect(projData[0]).toEqual([simNow, 1290])
    expect(projData.at(-1)?.[0]).toBe(state.ctx.shift.shiftEndTime)

    const actualData = actualSeries.data as [number, number | null][]
    const futureActuals = actualData.filter(([t]) => t > simNow)
    expect(futureActuals.length).toBeGreaterThan(0)
    expect(futureActuals.every(([, v]) => v === null)).toBe(true)
  })

  it('換線整備 markArea 僅於持續 ≥ 30 分鐘顯示文字，短於 30 分鐘隱藏文字但 Tooltip 顯示完整時段', () => {
    const longSegments = [
      ...state.ctx.segments.slice(0, 2),
      {
        id: 'seg-long-co',
        kind: 'CHANGEOVER' as const,
        startTime: tpe('2026-11-30T11:20:00.000'),
        endTime: tpe('2026-11-30T11:55:00.000'), // 35m >= 30m
      },
      {
        id: 'seg-after-long',
        kind: 'PRODUCTION' as const,
        startTime: tpe('2026-11-30T11:55:00.000'),
        endTime: null,
        modelId: 'RED-AXS-RD',
        modelName: 'Red AXS Derailleur',
        cycleSeconds: 15 as const,
      },
    ]
    const longOpt = buildTrajectoryOption({
      shift: state.ctx.shift,
      points,
      segments: longSegments,
      simNow,
    })
    const changeoverSeries = (longOpt.series as LineSeriesOption[])[3]!
    const areas = (changeoverSeries.markArea?.data ?? []) as Array<
      [{ name?: string; label?: { show?: boolean } }, { xAxis: number }]
    >
    expect(areas[0]?.[0]?.label?.show).toBe(true)
    expect(areas[0]?.[0]?.name).toBe(DEFAULT_TRAJECTORY_LABELS.changeoverArea)

    // 短換線（10m）的 Tooltip 仍顯示完整換線時段
    const darkTokens = getChartThemeTokens('dark')
    const coPoint = points.find((p) => p.segmentKind === 'CHANGEOVER')!
    expect(coPoint).toBeDefined()
    const html = formatTrajectoryTooltip(
      coPoint,
      DEFAULT_TRAJECTORY_LABELS,
      darkTokens,
      alerts,
      state.ctx.segments,
      simNow,
    )
    expect(html).toContain('11:20–11:30 (10m)')
  })

  it('密集換型防碰撞（Greedy Anti-Overlap）：優先保留首段開線與最新一筆換型，雙層 < 55 分鐘碰撞自動降級為純虛線', () => {
    const denseTimes = [
      '08:25',
      '11:30',
      '12:30',
      '12:45',
      '13:00',
      '13:15',
      '13:30',
    ]
    const denseSegments = denseTimes.map((hhmm, idx) => ({
      id: `seg-p-${idx}`,
      kind: 'PRODUCTION' as const,
      startTime: tpe(`2026-11-30T${hhmm}:00.000`),
      endTime: idx < denseTimes.length - 1 ? tpe(`2026-11-30T${denseTimes[idx + 1]}:00.000`) : null,
      modelId: `M-${idx}`,
      modelName: `Model ${idx} Pro`,
      cycleSeconds: 15 as const,
    }))
    const denseSimNow = tpe('2026-11-30T13:45:00.000')
    const planned = planModelSwitchLabels(denseSegments, state.ctx.shift, denseSimNow, 1)

    expect(planned).toHaveLength(denseTimes.length)
    // 首段開線與最新一筆換型必保留完整膠囊標籤
    expect(planned[0]?.showLabel).toBe(true)
    expect(planned.at(-1)?.showLabel).toBe(true)
    // 密集區段（12:30/12:45/13:00/13:15）至少有部分自動降級為純虛線（showLabel: false）
    const hiddenCount = planned.filter((p) => !p.showLabel).length
    expect(hiddenCount).toBeGreaterThanOrEqual(2)

    // 同一層內任何兩筆顯示中的膠囊標籤至少相距 >= 55 分鐘
    for (const tier of [0, 1] as const) {
      const sameTier = planned
        .filter((p) => p.showLabel && p.tier === tier)
        .toSorted((a, b) => a.segment.startTime - b.segment.startTime)
      for (let i = 1; i < sameTier.length; i++) {
        expect(sameTier[i]!.segment.startTime - sameTier[i - 1]!.segment.startTime).toBeGreaterThanOrEqual(
          55 * 60_000,
        )
      }
    }
  })

  it('全部 markLine 標籤皆為水平閱讀（rotate: 0）：開線/換型為簡短水平名，異常為 ⚠ #1/#2 且 30 分鐘內自動垂直錯層', () => {
    const targetSeries = series[0]!
    const markLines = (targetSeries.markLine?.data ?? []) as {
      xAxis: number
      name?: string
      lineStyle?: { color?: string }
      label?: {
        rotate?: number
        distance?: number | [number, number]
        offset?: [number, number]
        position?: string
      }
    }[]

    // 全部標記皆強制水平 rotate: 0
    for (const m of markLines) {
      expect(m.label?.rotate).toBe(0)
    }

    // 精簡水平機型標籤置於頂部上方
    const startLine = markLines.find((m) => m.xAxis === tpe('2026-11-30T08:25:00.000'))
    const switchLine = markLines.find((m) => m.xAxis === tpe('2026-11-30T11:30:00.000'))
    expect(startLine?.name).toBe('08:25 GX Eagle')
    expect(startLine?.label?.position).toBe('end')
    expect(switchLine?.name).toBe('11:30 Red AXS')
    expect(switchLine?.label?.position).toBe('end')

    // 異常垂直線僅顯示精簡 ⚠ #1 / ⚠ #2，且 11:50 與 12:15 相距 25 分鐘自動垂直錯層
    const darkTokens = getChartThemeTokens('dark')
    const alert1 = markLines.find((m) => m.xAxis === tpe('2026-11-30T11:50:00.000'))
    const alert2 = markLines.find((m) => m.xAxis === tpe('2026-11-30T12:15:00.000'))
    expect(alert1?.name).toBe('⚠ #1')
    expect(alert2?.name).toBe('⚠ #2')
    expect(alert1?.lineStyle?.color).toBe(darkTokens.severityColors.CRITICAL)
    expect(alert2?.lineStyle?.color).toBe(darkTokens.severityColors.HIGH)
    const o1 = alert1?.label?.offset as [number, number]
    const o2 = alert2?.label?.offset as [number, number]
    expect(o2[1]).toBeGreaterThan(o1[1])
  })

  it('掉拍紅點差異標籤於班中置於右側，接近班末時自動翻向左側避免裁切', () => {
    const intervals = detectTrajectoryLagIntervals(points)
    expect(intervals.length).toBeGreaterThan(0)

    const actualSeries = series[2]!
    const lagPoints = (actualSeries.markPoint?.data ?? []) as {
      label?: { position?: string; rotate?: number }
    }[]
    expect(lagPoints[0]?.label?.position).toBe('right')
    expect(lagPoints[0]?.label?.rotate).toBe(0)

    // 模擬接近班末（15:30）掉拍 → 標籤自動翻向左側
    const nearEndNow = tpe('2026-11-30T15:30:00.000')
    const latePoints = buildTrajectoryPoints(
      state.ctx.shift,
      state.ctx.segments,
      [...state.ctx.actualSeries, { timestamp: nearEndNow, cumulative: 1300 }],
      nearEndNow,
    )
    const lateOpt = buildTrajectoryOption({
      shift: state.ctx.shift,
      points: latePoints,
      segments: state.ctx.segments,
      simNow: nearEndNow,
    })
    const lateLagPoints = ((lateOpt.series as LineSeriesOption[])[2]?.markPoint?.data ?? []) as {
      label?: { position?: string }
    }[]
    expect(lateLagPoints.at(-1)?.label?.position).toBe('left')
  })

  it('支援 scale 參數等比放大軸字體、Legend 與線寬，並支援亮色與自訂語系', () => {
    const scaled = buildTrajectoryOption({
      shift: state.ctx.shift,
      points,
      segments: state.ctx.segments,
      alerts,
      simNow,
      theme: 'daylight',
      scale: 1.5,
      labels: {
        yAxisName: 'Cumulative (pcs)',
        targetSeries: 'Target Trajectory',
        actualSeries: 'Actual Output',
      },
    })
    const scaledX = scaled.xAxis as { axisLabel: { fontSize: number } }
    const baseX = option.xAxis as { axisLabel: { fontSize: number } }
    expect(scaledX.axisLabel.fontSize).toBeGreaterThan(baseX.axisLabel.fontSize)

    const scaledActual = (scaled.series as LineSeriesOption[])[2]!
    const baseActual = series[2]!
    expect(scaledActual.lineStyle?.width).toBeGreaterThan(baseActual.lineStyle?.width as number)
  })

  it('Tooltip 顯示完整分鐘快照與編號異常（含 formatter 回呼）', () => {
    const darkTokens = getChartThemeTokens('dark')
    const alertPoint = points.find((p) => p.timestamp === tpe('2026-11-30T12:15:00.000'))!
    const html = formatTrajectoryTooltip(alertPoint, DEFAULT_TRAJECTORY_LABELS, darkTokens, alerts)
    expect(html).toContain('⚠ #2')
    expect(html).toContain('Red AXS Derailleur')
    expect(html).toContain('15s/件')

    const futurePoint = points.find((p) => p.isProjection)!
    expect(formatTrajectoryTooltip(futurePoint, DEFAULT_TRAJECTORY_LABELS, darkTokens, alerts)).toContain(
      DEFAULT_TRAJECTORY_LABELS.projectionTag,
    )

    const tooltip = option.tooltip as { formatter: (params: unknown) => string }
    expect(tooltip.formatter([{ value: [simNow, 1290] }])).toContain(formatLocalTime(simNow))
    expect(tooltip.formatter([{ value: 'invalid' }])).toBe('')
  })
})
