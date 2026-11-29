import type { LineSeriesOption } from 'echarts/charts'
import type { TrajectoryChartOption } from '@/charts/echartsCore'
import {
  getChartThemeTokens,
  type ChartThemeMode,
  type ChartThemeTokens,
} from '@/charts/getChartThemeTokens'
import type { AndonIssueCode, AndonSeverity } from '@/domain/lineStateMachine'
import { formatLocalTime, type ShiftInfo } from '@/domain/shiftCalendar'
import {
  calcUnitsPerHour,
  type CycleSeconds,
  type ProductionSegment,
  type SegmentKind,
  type TrajectoryPoint,
} from '@/domain/trajectory'

export interface ChartAlertMarker {
  alertId: string
  code: AndonIssueCode
  severity: AndonSeverity
  raisedAt: number
  resolvedAt?: number | null
  label?: string
}

export interface TrajectoryChartLabels {
  yAxisName: string
  targetSeries: string
  projectionSeries: string
  actualSeries: string
  changeoverArea: string
  lagAreaPrefix: string
  nowMarker: string
  modelStartPrefix: string
  modelSwitchPrefix: string
  unitSuffix: string
  cycleUnit: string
  perHourUnit: string
  projectionTag: string
  tooltipTarget: string
  tooltipActual: string
  tooltipVariance: string
  tooltipModel: string
  tooltipCycle: string
  tooltipAlerts: string
  segmentKinds: Readonly<Record<SegmentKind, string>>
  issueLabels: Readonly<Record<AndonIssueCode, string>>
}

export const DEFAULT_TRAJECTORY_LABELS: TrajectoryChartLabels = {
  yAxisName: '累計產量 (件)',
  targetSeries: '分段累計目標',
  projectionSeries: '班末目標預估',
  actualSeries: '實際累計產量',
  changeoverArea: '換線整備',
  lagAreaPrefix: '掉拍',
  nowMarker: '目前',
  modelStartPrefix: '開線',
  modelSwitchPrefix: '換型',
  unitSuffix: '件',
  cycleUnit: 's/件',
  perHourUnit: '件/h',
  projectionTag: '班末預估',
  tooltipTarget: '累計目標',
  tooltipActual: '累計實際',
  tooltipVariance: '即時差值',
  tooltipModel: '生產機型',
  tooltipCycle: '區段節拍',
  tooltipAlerts: '異常事件',
  segmentKinds: {
    STANDBY: '待命中',
    PRODUCTION: '生產中',
    CHANGEOVER: '換線整備',
  },
  issueLabels: {
    LINE_STOP: '緊急停線',
    EQUIPMENT_FAULT: '機台異常',
    MATERIAL_SHORTAGE: '缺料異常',
    QUALITY_HOLD: '品質異常',
    CHANGEOVER_TOOLING: '換線治具超時',
    SAFETY_EHS: '工安 EHS',
  },
}

export interface TrajectoryChartInput {
  shift: Pick<ShiftInfo, 'shiftStartTime' | 'shiftEndTime'>
  points: readonly TrajectoryPoint[]
  segments: readonly ProductionSegment[]
  alerts?: readonly ChartAlertMarker[]
  simNow: number
  theme?: ChartThemeMode
  /** 落後超過累計目標之比例門檻（預設 0.08 = 8%） */
  lagThresholdRatio?: number
  /** 掉拍最低件數門檻（預設 10 件，避免開線初期誤報） */
  lagMinPieces?: number
  labels?: Partial<TrajectoryChartLabels>
}

export interface TrajectoryLagInterval {
  startTime: number
  endTime: number
  maxLag: number
  worstPoint: TrajectoryPoint
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function formatNum(value: number): string {
  return value.toLocaleString('en-US')
}

/**
 * 偵測連續掉拍警示區間：僅針對非預估、且處於實際產出階段的軌跡點。
 */
export function detectTrajectoryLagIntervals(
  points: readonly TrajectoryPoint[],
  options: { lagThresholdRatio?: number; lagMinPieces?: number } = {},
): TrajectoryLagInterval[] {
  const ratio = options.lagThresholdRatio ?? 0.08
  const minPieces = options.lagMinPieces ?? 10
  const intervals: TrajectoryLagInterval[] = []

  let open: TrajectoryLagInterval | null = null

  for (let i = 0; i < points.length; i++) {
    const p = points[i]
    if (!p || p.isProjection || p.actualCumulative === null || p.variance === null) {
      if (open) {
        intervals.push(open)
        open = null
      }
      continue
    }

    const threshold = Math.max(minPieces, Math.round(p.targetCumulative * ratio))
    const lag = -p.variance
    const isLagging = p.targetCumulative > 0 && lag > threshold

    if (isLagging) {
      if (!open) {
        const prev = points[Math.max(0, i - 1)]
        open = {
          startTime: prev ? prev.timestamp : p.timestamp,
          endTime: p.timestamp,
          maxLag: lag,
          worstPoint: p,
        }
      } else {
        open.endTime = p.timestamp
        if (lag > open.maxLag) {
          open.maxLag = lag
          open.worstPoint = p
        }
      }
    } else if (open) {
      intervals.push(open)
      open = null
    }
  }

  if (open) intervals.push(open)
  return intervals
}

/**
 * 格式化分鐘級 Tooltip HTML：時間、狀態、機型、節拍、累計目標 / 實際與差值。
 */
export function formatTrajectoryTooltip(
  point: TrajectoryPoint,
  labels: TrajectoryChartLabels,
  tokens: ChartThemeTokens,
  alerts: readonly ChartAlertMarker[] = [],
): string {
  const timeStr = formatLocalTime(point.timestamp)
  const stateBadge = point.isProjection
    ? labels.projectionTag
    : labels.segmentKinds[point.segmentKind]

  const modelStr = point.modelName ? escapeHtml(point.modelName) : '—'
  const cycleStr =
    point.cycleSeconds !== null
      ? `${point.cycleSeconds}${labels.cycleUnit} · ${calcUnitsPerHour(point.cycleSeconds as CycleSeconds)} ${labels.perHourUnit}`
      : '—'

  const actualStr =
    point.actualCumulative === null
      ? '—'
      : `${formatNum(point.actualCumulative)} ${labels.unitSuffix}`

  let varianceStr = '—'
  let varianceColor = tokens.textMuted
  if (point.variance !== null) {
    const sign = point.variance > 0 ? '+' : ''
    varianceStr = `${sign}${formatNum(point.variance)} ${labels.unitSuffix}`
    varianceColor =
      point.variance >= 0
        ? tokens.actualLine
        : point.variance < -Math.max(10, Math.round(point.targetCumulative * 0.08))
          ? tokens.lagPoint
          : tokens.changeoverLine
  }

  const nearbyAlerts = alerts.filter((a) => Math.abs(a.raisedAt - point.timestamp) <= 60_000)
  const alertsHtml =
    nearbyAlerts.length > 0
      ? `<div style="margin-top:6px;padding-top:6px;border-top:1px solid ${tokens.tooltipBorder};font-size:11px;">` +
        `<div style="color:${tokens.textMuted};margin-bottom:2px;">${escapeHtml(labels.tooltipAlerts)}</div>` +
        nearbyAlerts
          .map((a) => {
            const name = escapeHtml(a.label ?? labels.issueLabels[a.code])
            const color = tokens.severityColors[a.severity]
            return `<div style="color:${color};font-weight:600;">● ${formatLocalTime(a.raisedAt)} ${name}</div>`
          })
          .join('') +
        `</div>`
      : ''

  return [
    `<div style="min-width:210px;font-variant-numeric:tabular-nums;">`,
    `<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:6px;font-weight:600;">`,
    `<span>${timeStr}</span>`,
    `<span style="font-size:11px;color:${tokens.textMuted};">${escapeHtml(stateBadge)}</span>`,
    `</div>`,
    `<div style="display:grid;grid-template-columns:auto 1fr;gap:3px 12px;font-size:12px;">`,
    `<span style="color:${tokens.textMuted};">${escapeHtml(labels.tooltipModel)}</span>`,
    `<span style="text-align:right;font-weight:500;">${modelStr}</span>`,
    `<span style="color:${tokens.textMuted};">${escapeHtml(labels.tooltipCycle)}</span>`,
    `<span style="text-align:right;">${escapeHtml(cycleStr)}</span>`,
    `<span style="color:${tokens.targetLine};">${escapeHtml(labels.tooltipTarget)}</span>`,
    `<span style="text-align:right;font-weight:600;">${formatNum(point.targetCumulative)} ${escapeHtml(labels.unitSuffix)}</span>`,
    `<span style="color:${tokens.actualLine};">${escapeHtml(labels.tooltipActual)}</span>`,
    `<span style="text-align:right;font-weight:600;">${escapeHtml(actualStr)}</span>`,
    `<span style="color:${tokens.textMuted};">${escapeHtml(labels.tooltipVariance)}</span>`,
    `<span style="text-align:right;font-weight:700;color:${varianceColor};">${escapeHtml(varianceStr)}</span>`,
    `</div>`,
    alertsHtml,
    `</div>`,
  ].join('')
}

function findNearestPoint(
  points: readonly TrajectoryPoint[],
  timestamp: number,
): TrajectoryPoint | undefined {
  let best: TrajectoryPoint | undefined
  let bestDiff = Number.POSITIVE_INFINITY
  for (const p of points) {
    const diff = Math.abs(p.timestamp - timestamp)
    if (diff < bestDiff) {
      bestDiff = diff
      best = p
    }
  }
  return best
}

/**
 * 建立「分段生產軌跡圖」ECharts 6 Option（Q12-A）：
 * - X 軸固定整班 8 小時（time 軸，確保不同節拍斜率與不均勻換型時間點幾何準確）
 * - 單一左側 Y 軸（累計產量件數），移除舊版右側「上限進度 %」Y 軸
 * - 系列 1（累計目標）：分段斜率虛線，繪至 simNow
 * - 系列 2（班末預估）：從 simNow 銜接至班末之淡色預估虛線
 * - 系列 3（實際累計）：實線僅繪至 simNow（未來時間點為 null），含掉拍警示 markArea/markPoint
 */
export function buildTrajectoryOption(input: TrajectoryChartInput): TrajectoryChartOption {
  const { shift, points, segments, simNow } = input
  const alerts = input.alerts ?? []
  const tokens = getChartThemeTokens(input.theme ?? 'dark')
  const labels: TrajectoryChartLabels = {
    ...DEFAULT_TRAJECTORY_LABELS,
    ...input.labels,
    segmentKinds: {
      ...DEFAULT_TRAJECTORY_LABELS.segmentKinds,
      ...input.labels?.segmentKinds,
    },
    issueLabels: {
      ...DEFAULT_TRAJECTORY_LABELS.issueLabels,
      ...input.labels?.issueLabels,
    },
  }

  const pastPoints = points.filter((p) => !p.isProjection)
  const futurePoints = points.filter((p) => p.isProjection)
  const anchorPoint = pastPoints.at(-1)

  const targetData: [number, number][] = pastPoints.map((p) => [p.timestamp, p.targetCumulative])
  const projectionData: [number, number][] =
    futurePoints.length > 0
      ? [
          ...(anchorPoint ? [[anchorPoint.timestamp, anchorPoint.targetCumulative] as [number, number]] : []),
          ...futurePoints.map((p): [number, number] => [p.timestamp, p.targetCumulative]),
        ]
      : []
  const actualData: [number, number | null][] = points.map((p) => [
    p.timestamp,
    p.actualCumulative,
  ])

  // 1. 換線整備區間 markArea
  const changeoverMarkAreas = segments
    .filter((s) => s.kind === 'CHANGEOVER')
    .map((seg) => {
      const end = Math.min(seg.endTime ?? simNow, shift.shiftEndTime)
      return [
        { name: labels.changeoverArea, xAxis: seg.startTime },
        { xAxis: end },
      ]
    })

  // 2. 開線 / 換型轉折 markLine + 異常回報垂直 markLine + simNow 標記線
  type MarkLineEntry = NonNullable<NonNullable<LineSeriesOption['markLine']>['data']>[number]
  const markLineData: MarkLineEntry[] = []

  let prodIndex = 0
  for (const seg of segments) {
    if (seg.kind !== 'PRODUCTION' || !seg.modelName || !seg.cycleSeconds) continue
    const prefix = prodIndex === 0 ? labels.modelStartPrefix : labels.modelSwitchPrefix
    const time = formatLocalTime(seg.startTime)
    markLineData.push({
      name: `${time} ${prefix} → ${seg.modelName} ${seg.cycleSeconds}${labels.cycleUnit}`,
      xAxis: seg.startTime,
      lineStyle: { color: tokens.modelSwitchLine, type: 'dashed', width: 1.5 },
      label: {
        show: true,
        formatter: '{b}',
        position: 'insideEndTop',
        color: tokens.modelSwitchLabel,
        backgroundColor: tokens.tooltipBg,
        borderColor: tokens.modelSwitchLine,
        borderWidth: 0.75,
        borderRadius: 4,
        padding: [2, 6],
        fontSize: 10.5,
        distance: [6, 12],
      },
    })
    prodIndex += 1
  }

  let alertIndex = 0
  for (const alert of alerts) {
    if (alert.raisedAt < shift.shiftStartTime || alert.raisedAt > shift.shiftEndTime) continue
    const color = tokens.severityColors[alert.severity]
    const title = alert.label ?? labels.issueLabels[alert.code]
    const staggerY = 8 + (alertIndex % 2) * 26
    markLineData.push({
      name: `${formatLocalTime(alert.raisedAt)} ${title}`,
      xAxis: alert.raisedAt,
      lineStyle: { color, type: 'solid', width: 1.5 },
      label: {
        show: true,
        formatter: '{b}',
        position: 'insideStartBottom',
        color,
        backgroundColor: tokens.tooltipBg,
        borderColor: color,
        borderWidth: 0.75,
        borderRadius: 4,
        padding: [2, 6],
        fontSize: 10.5,
        fontWeight: 'bold',
        distance: [4, staggerY],
      },
    })
    alertIndex += 1
  }

  if (simNow > shift.shiftStartTime && simNow < shift.shiftEndTime) {
    markLineData.push({
      name: `${labels.nowMarker} ${formatLocalTime(simNow)}`,
      xAxis: simNow,
      lineStyle: { color: tokens.nowLine, type: 'dotted', width: 1.5 },
      label: {
        show: true,
        formatter: '{b}',
        position: 'end',
        color: tokens.nowLabel,
        fontSize: 11,
        distance: 6,
      },
    })
  }

  // 3. 掉拍警示區間 markArea + 紅點 markPoint
  const lagIntervals = detectTrajectoryLagIntervals(points, {
    ...(input.lagThresholdRatio !== undefined ? { lagThresholdRatio: input.lagThresholdRatio } : {}),
    ...(input.lagMinPieces !== undefined ? { lagMinPieces: input.lagMinPieces } : {}),
  })

  const lagMarkAreas = lagIntervals.map((item) => [
    { name: `${labels.lagAreaPrefix} -${item.maxLag}`, xAxis: item.startTime },
    { xAxis: item.endTime },
  ])

  const lagMarkPoints = lagIntervals.map((item) => ({
    name: labels.lagAreaPrefix,
    coord: [item.worstPoint.timestamp, item.worstPoint.actualCumulative ?? 0],
    value: `-${item.maxLag} ${labels.unitSuffix}`,
  }))

  const pointMap = new Map<number, TrajectoryPoint>(points.map((p) => [p.timestamp, p]))

  return {
    backgroundColor: 'transparent',
    animationDuration: 300,
    color: [tokens.targetLine, tokens.projectionLine, tokens.actualLine],
    tooltip: {
      trigger: 'axis',
      backgroundColor: tokens.tooltipBg,
      borderColor: tokens.tooltipBorder,
      borderWidth: 1,
      textStyle: { color: tokens.tooltipText, fontSize: 12 },
      axisPointer: {
        type: 'line',
        lineStyle: { color: tokens.axisLine, type: 'dashed' },
      },
      formatter: (rawParams) => {
        const list = Array.isArray(rawParams) ? rawParams : [rawParams]
        const first = list[0] as { value?: unknown } | undefined
        const val = first?.value
        const ts = Array.isArray(val) && typeof val[0] === 'number' ? val[0] : undefined
        if (ts === undefined) return ''
        const point = pointMap.get(ts) ?? findNearestPoint(points, ts)
        if (!point) return ''
        return formatTrajectoryTooltip(point, labels, tokens, alerts)
      },
    },
    legend: {
      top: 4,
      right: 12,
      textStyle: { color: tokens.textMuted, fontSize: 12 },
      itemWidth: 18,
      itemHeight: 8,
    },
    grid: {
      top: 56,
      left: 60,
      right: 24,
      bottom: 32,
    },
    xAxis: {
      type: 'time',
      min: shift.shiftStartTime,
      max: shift.shiftEndTime,
      axisLine: { lineStyle: { color: tokens.axisLine } },
      axisTick: { lineStyle: { color: tokens.axisLine } },
      axisLabel: {
        color: tokens.textMuted,
        fontSize: 11,
        formatter: (value: number) => formatLocalTime(value),
      },
      splitLine: {
        show: true,
        lineStyle: { color: tokens.splitLine, type: 'dotted' },
      },
    },
    yAxis: {
      type: 'value',
      name: labels.yAxisName,
      min: 0,
      nameTextStyle: { color: tokens.textMuted, fontSize: 11, padding: [0, 0, 4, 0] },
      axisLabel: { color: tokens.textMuted, fontSize: 11 },
      splitLine: { lineStyle: { color: tokens.splitLine } },
    },
    series: [
      {
        name: labels.targetSeries,
        type: 'line',
        smooth: false,
        symbol: 'none',
        lineStyle: { type: 'dashed', width: 2, color: tokens.targetLine },
        itemStyle: { color: tokens.targetLine },
        data: targetData,
        markArea: {
          silent: true,
          itemStyle: { color: tokens.changeoverArea },
          label: {
            color: tokens.changeoverLabel,
            fontSize: 10.5,
            fontWeight: 600,
            position: 'top',
            distance: 6,
          },
          data: changeoverMarkAreas as NonNullable<LineSeriesOption['markArea']>['data'],
        },
        markLine: {
          symbol: ['none', 'none'],
          silent: true,
          animation: false,
          data: markLineData,
        },
      },
      {
        name: labels.projectionSeries,
        type: 'line',
        smooth: false,
        symbol: 'none',
        lineStyle: { type: [4, 4], width: 1.5, color: tokens.projectionLine },
        itemStyle: { color: tokens.projectionLine },
        data: projectionData,
      },
      {
        name: labels.actualSeries,
        type: 'line',
        smooth: false,
        showSymbol: false,
        symbol: 'circle',
        symbolSize: 6,
        lineStyle: { type: 'solid', width: 3, color: tokens.actualLine },
        itemStyle: { color: tokens.actualLine },
        areaStyle: {
          color: {
            type: 'linear',
            x: 0,
            y: 0,
            x2: 0,
            y2: 1,
            colorStops: [
              { offset: 0, color: tokens.actualAreaTop },
              { offset: 1, color: tokens.actualAreaBottom },
            ],
          },
        },
        data: actualData,
        markArea: {
          silent: true,
          itemStyle: { color: tokens.lagArea },
          label: {
            color: tokens.lagLabel,
            fontSize: 10.5,
            fontWeight: 600,
            position: 'insideTop',
            distance: 6,
          },
          data: lagMarkAreas as NonNullable<LineSeriesOption['markArea']>['data'],
        },
        markPoint: {
          symbol: 'circle',
          symbolSize: 10,
          itemStyle: {
            color: tokens.lagPoint,
            borderColor: tokens.lagPointBorder,
            borderWidth: 2,
          },
          label: {
            show: true,
            position: 'right',
            distance: 8,
            color: tokens.lagLabel,
            backgroundColor: tokens.tooltipBg,
            borderRadius: 4,
            padding: [2, 5],
            fontSize: 11,
            fontWeight: 'bold',
            formatter: '{c}',
          },
          data: lagMarkPoints,
        },
      },
    ],
  }
}
