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
  tooltipChangeoverWindow: string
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
  tooltipChangeoverWindow: '換線時段',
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
  /** 響應式縮放倍率（結合容器寬度與 --ui-scale，預設 1） */
  scale?: number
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

const ALERT_STAGGER_WINDOW_MS = 30 * 60_000
const SWITCH_COLLISION_GAP_MS = 55 * 60_000
const NOW_MARKER_WIDTH_MS = 45 * 60_000
const CHANGEOVER_LABEL_MIN_DURATION_MS = 30 * 60_000
const NEAR_SHIFT_END_MS = 60 * 60_000

export interface PlannedSwitchLabel {
  segment: ProductionSegment
  showLabel: boolean
  tier: 0 | 1
  align: 'left' | 'center' | 'right'
}

interface PlacedLabelSpan {
  startTime: number
  left: number
  right: number
  isNow?: boolean
}

function computeLabelSpan(
  startTime: number,
  align: 'left' | 'center' | 'right',
  widthMs: number,
): PlacedLabelSpan {
  const left =
    align === 'left'
      ? startTime
      : align === 'right'
        ? startTime - widthMs
        : startTime - widthMs / 2
  return { startTime, left, right: left + widthMs }
}

function collidesWithTier(
  candidate: PlacedLabelSpan,
  tierSpans: readonly PlacedLabelSpan[],
  minGapMs: number,
): boolean {
  for (const existing of tierSpans) {
    if (candidate.left < existing.right && existing.left < candidate.right) {
      return true
    }
    if (!existing.isNow && Math.abs(candidate.startTime - existing.startTime) < minGapMs) {
      return true
    }
  }
  return false
}

/**
 * 空間間距防碰撞演算法（Greedy Anti-Overlap）：
 * - 優先保證「首段開線」與「最新一筆換型」保留完整膠囊標籤；
 * - 兩層錯位（Tier 0 / Tier 1）下，中間區段若與同層已放置標籤或 `目前` 標記相距 < 55 分鐘（依縮放倍率調整）或水平外框重疊，
 *   自動降級為純虛線（`showLabel: false`），完整換型紀錄由底部事件軸與 Tooltip 呈現。
 */
export function planModelSwitchLabels(
  segments: readonly ProductionSegment[],
  shift: Pick<ShiftInfo, 'shiftStartTime' | 'shiftEndTime'>,
  simNow: number,
  scale = 1,
): PlannedSwitchLabel[] {
  const prodSegments = segments.filter(
    (seg) => seg.kind === 'PRODUCTION' && Boolean(seg.modelName) && Boolean(seg.cycleSeconds),
  )
  if (prodSegments.length === 0) return []

  const effectiveScale = Math.max(1, scale)
  const minGapMs = Math.round(SWITCH_COLLISION_GAP_MS * effectiveScale)
  const nowWidthMs = Math.round(NOW_MARKER_WIDTH_MS * effectiveScale)

  const tierSpans: [PlacedLabelSpan[], PlacedLabelSpan[]] = [[], []]

  // 預先在 Tier 0 保留「目前 HH:mm」文字佔用區間，防止最新換型與目前時間重疊
  if (simNow > shift.shiftStartTime && simNow < shift.shiftEndTime) {
    const nearShiftEnd = shift.shiftEndTime - simNow < NEAR_SHIFT_END_MS
    const nowAlign = nearShiftEnd ? 'right' : 'left'
    tierSpans[0].push({ ...computeLabelSpan(simNow, nowAlign, nowWidthMs), isNow: true })
  }

  const aligns = prodSegments.map((seg): 'left' | 'center' | 'right' => {
    const nearLeft = seg.startTime - shift.shiftStartTime < 45 * 60_000
    const nearRight = shift.shiftEndTime - seg.startTime < 60 * 60_000
    const hasSoonNow = simNow > seg.startTime && simNow - seg.startTime < 75 * 60_000
    return nearLeft ? 'left' : nearRight || hasSoonNow ? 'right' : 'center'
  })

  const planned: Array<PlannedSwitchLabel | undefined> = new Array(prodSegments.length)

  const commitPriority = (index: number) => {
    const seg = prodSegments[index]!
    const align = aligns[index]!
    const span = computeLabelSpan(seg.startTime, align, minGapMs)
    const tier: 0 | 1 = !collidesWithTier(span, tierSpans[0], minGapMs) ? 0 : 1
    tierSpans[tier].push(span)
    planned[index] = { segment: seg, showLabel: true, tier, align }
  }

  // 優先保留首段開線與最新一筆換型
  commitPriority(0)
  if (prodSegments.length > 1) {
    commitPriority(prodSegments.length - 1)
  }

  // 中間區段依序貪婪配置至 Tier 0 或 Tier 1；雙層皆碰撞則降級為純虛線
  for (let i = 1; i < prodSegments.length - 1; i++) {
    const seg = prodSegments[i]!
    const align = aligns[i]!
    const span = computeLabelSpan(seg.startTime, align, minGapMs)

    if (!collidesWithTier(span, tierSpans[0], minGapMs)) {
      tierSpans[0].push(span)
      planned[i] = { segment: seg, showLabel: true, tier: 0, align }
    } else if (!collidesWithTier(span, tierSpans[1], minGapMs)) {
      tierSpans[1].push(span)
      planned[i] = { segment: seg, showLabel: true, tier: 1, align }
    } else {
      planned[i] = { segment: seg, showLabel: false, tier: 0, align }
    }
  }

  return planned as PlannedSwitchLabel[]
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

/** 精簡機型名稱供圖表頂端水平標籤閱讀（例：`GX Eagle Transmission` → `GX Eagle`） */
export function shortenModelName(name: string): string {
  const parts = name.trim().split(/\s+/)
  const compact = parts.slice(0, 2).join(' ')
  return compact.length > 14 ? `${compact.slice(0, 13)}…` : compact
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
 * 格式化分鐘級 Tooltip HTML：時間、狀態、機型、節拍、累計目標 / 實際、差值與編號異常。
 */
export function formatTrajectoryTooltip(
  point: TrajectoryPoint,
  labels: TrajectoryChartLabels,
  tokens: ChartThemeTokens,
  alerts: readonly ChartAlertMarker[] = [],
  segments: readonly ProductionSegment[] = [],
  simNow?: number,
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

  // 若游標位於換線整備區段，於 Tooltip 補充顯示完整換線起迄與時長（短於 30 分鐘畫布隱藏文字時仍可完整檢視）
  let changeoverRowHtml = ''
  if (point.segmentKind === 'CHANGEOVER') {
    const seg = segments.find(
      (s) =>
        s.kind === 'CHANGEOVER' &&
        point.timestamp >= s.startTime &&
        (s.endTime === null ? point.timestamp <= (simNow ?? point.timestamp) : point.timestamp <= s.endTime),
    )
    if (seg) {
      const endTs = seg.endTime ?? simNow ?? point.timestamp
      const mins = Math.max(1, Math.round((endTs - seg.startTime) / 60_000))
      const windowText = `${formatLocalTime(seg.startTime)}–${formatLocalTime(endTs)} (${mins}m)`
      changeoverRowHtml =
        `<span style="color:${tokens.changeoverLabel};">${escapeHtml(labels.tooltipChangeoverWindow)}</span>` +
        `<span style="text-align:right;font-weight:600;color:${tokens.changeoverLabel};">${escapeHtml(windowText)}</span>`
    }
  }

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

  const indexedAlerts = alerts.map((a, idx) => ({ alert: a, number: idx + 1 }))
  const nearbyAlerts = indexedAlerts.filter(
    ({ alert }) => Math.abs(alert.raisedAt - point.timestamp) <= 60_000,
  )
  const alertsHtml =
    nearbyAlerts.length > 0
      ? `<div style="margin-top:6px;padding-top:6px;border-top:1px solid ${tokens.tooltipBorder};font-size:11px;">` +
        `<div style="color:${tokens.textMuted};margin-bottom:2px;">${escapeHtml(labels.tooltipAlerts)}</div>` +
        nearbyAlerts
          .map(({ alert, number }) => {
            const name = escapeHtml(alert.label ?? labels.issueLabels[alert.code])
            const color = tokens.severityColors[alert.severity]
            return `<div style="color:${color};font-weight:600;">⚠ #${number} · ${formatLocalTime(alert.raisedAt)} ${name}</div>`
          })
          .join('') +
        `</div>`
      : ''

  return [
    `<div style="min-width:215px;font-variant-numeric:tabular-nums;">`,
    `<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:6px;font-weight:600;">`,
    `<span>${timeStr}</span>`,
    `<span style="font-size:11px;color:${tokens.textMuted};">${escapeHtml(stateBadge)}</span>`,
    `</div>`,
    `<div style="display:grid;grid-template-columns:auto 1fr;gap:3px 12px;font-size:12px;">`,
    `<span style="color:${tokens.textMuted};">${escapeHtml(labels.tooltipModel)}</span>`,
    `<span style="text-align:right;font-weight:500;">${modelStr}</span>`,
    `<span style="color:${tokens.textMuted};">${escapeHtml(labels.tooltipCycle)}</span>`,
    `<span style="text-align:right;">${escapeHtml(cycleStr)}</span>`,
    changeoverRowHtml,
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
 * 建立「分段生產軌跡圖」ECharts 6 Option（全面水平閱讀 + 響應式大螢幕等比縮放）：
 * - X 軸固定整班 8 小時（time 軸），單一左側 Y 軸（Q12-A）
 * - 所有標記均採 `rotate: 0` 水平閱讀：開線／換型精簡標籤置於區段頂部上方，異常僅顯示 `⚠ #1` 徽章並於 30 分鐘內自動垂直錯層
 * - 實際累計折線與最新掉拍紅點 `z: 10` / `markPoint.z: 12` 嚴格高於輔助線 `z: 2`，差異標籤自動避讓班末邊界
 */
export function buildTrajectoryOption(input: TrajectoryChartInput): TrajectoryChartOption {
  const { shift, points, segments, simNow } = input
  const s = Math.max(0.85, Math.min(1.75, input.scale ?? 1))
  const inShiftAlerts = (input.alerts ?? [])
    .filter((a) => a.raisedAt >= shift.shiftStartTime && a.raisedAt <= shift.shiftEndTime)
    .toSorted((a, b) => a.raisedAt - b.raisedAt)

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
          ...(anchorPoint
            ? [[anchorPoint.timestamp, anchorPoint.targetCumulative] as [number, number]]
            : []),
          ...futurePoints.map((p): [number, number] => [p.timestamp, p.targetCumulative]),
        ]
      : []
  const actualData: [number, number | null][] = points.map((p) => [
    p.timestamp,
    p.actualCumulative,
  ])

  const axisFont = Math.round(11.5 * s)
  const badgeFont = Math.round(11 * s)
  const legendFont = Math.round(12 * s)

  // 1. 換線整備區間 markArea：僅持續時間 ≥ 30 分鐘才在區塊內顯示文字，短區段隱藏文字並由圖例色塊＋Tooltip 呈現
  const changeoverMarkAreas = segments
    .filter((seg) => seg.kind === 'CHANGEOVER')
    .map((seg) => {
      const end = Math.min(seg.endTime ?? simNow, shift.shiftEndTime)
      const durationMs = Math.max(0, end - seg.startTime)
      const showLabel = durationMs >= CHANGEOVER_LABEL_MIN_DURATION_MS
      return [
        {
          name: showLabel ? labels.changeoverArea : '',
          xAxis: seg.startTime,
          label: { show: showLabel },
        },
        { xAxis: end },
      ]
    })

  // 2. 水平開線／換型標記（Greedy Anti-Overlap 雙層防碰撞）+ 精簡水平異常徽章（30 分鐘內自動垂直錯層）+ simNow 標記
  type MarkLineEntry = NonNullable<NonNullable<LineSeriesOption['markLine']>['data']>[number]
  const markLineData: MarkLineEntry[] = []

  const plannedSwitches = planModelSwitchLabels(segments, shift, simNow, s)
  for (const item of plannedSwitches) {
    const { segment: seg, showLabel, tier, align } = item
    const time = formatLocalTime(seg.startTime)
    const shortName = shortenModelName(seg.modelName ?? '')

    markLineData.push({
      name: `${time} ${shortName}`,
      xAxis: seg.startTime,
      lineStyle: {
        color: tokens.modelSwitchLine,
        type: 'dashed',
        width: +(1.25 * s).toFixed(1),
        opacity: showLabel ? 0.9 : 0.55,
      },
      label: showLabel
        ? {
            show: true,
            rotate: 0,
            formatter: '{b}',
            position: 'end',
            align,
            color: tokens.modelSwitchLabel,
            backgroundColor: tokens.tooltipBg,
            borderColor: tokens.modelSwitchLine,
            borderWidth: 1,
            borderRadius: 4,
            padding: [Math.round(2 * s), Math.round(6 * s)],
            fontSize: badgeFont,
            fontWeight: 600,
            distance: Math.round((8 + tier * 24) * s),
          }
        : {
            show: false,
            rotate: 0,
          },
    })
  }

  let lastAlertAt = Number.NEGATIVE_INFINITY
  let alertTier = 0
  inShiftAlerts.forEach((alert, idx) => {
    if (alert.raisedAt - lastAlertAt <= ALERT_STAGGER_WINDOW_MS) {
      alertTier = (alertTier + 1) % 3
    } else {
      alertTier = 0
    }
    lastAlertAt = alert.raisedAt

    const color = tokens.severityColors[alert.severity]
    // 正向 offset Y 將精簡水平異常徽章穩穩置於繪圖區頂端內側，並於 30 分鐘內向下垂直錯層
    const yOffset = Math.round((14 + alertTier * 28) * s)
    markLineData.push({
      name: `⚠ #${idx + 1}`,
      xAxis: alert.raisedAt,
      lineStyle: { color, type: 'solid', width: +(1.5 * s).toFixed(1), opacity: 0.78 },
      label: {
        show: true,
        rotate: 0,
        formatter: '{b}',
        position: 'insideEndTop',
        align: 'center',
        color,
        backgroundColor: tokens.tooltipBg,
        borderColor: color,
        borderWidth: 1,
        borderRadius: 4,
        padding: [Math.round(2 * s), Math.round(6 * s)],
        fontSize: badgeFont,
        fontWeight: 'bold',
        distance: 0,
        offset: [0, yOffset],
      },
    })
  })

  if (simNow > shift.shiftStartTime && simNow < shift.shiftEndTime) {
    const nearShiftEnd = shift.shiftEndTime - simNow < NEAR_SHIFT_END_MS
    markLineData.push({
      name: `${labels.nowMarker} ${formatLocalTime(simNow)}`,
      xAxis: simNow,
      lineStyle: { color: tokens.nowLine, type: 'dotted', width: +(1.5 * s).toFixed(1) },
      label: {
        show: true,
        rotate: 0,
        formatter: '{b}',
        position: 'end',
        align: nearShiftEnd ? 'right' : 'left',
        color: tokens.nowLabel,
        fontSize: badgeFont,
        fontWeight: 600,
        distance: Math.round(8 * s),
        offset: [nearShiftEnd ? -6 : 6, 0],
      },
    })
  }

  // 3. 掉拍警示區間 markArea（z: 1）與紅點 markPoint（z: 12，接近班末自動翻向左側）
  const lagIntervals = detectTrajectoryLagIntervals(points, {
    ...(input.lagThresholdRatio !== undefined ? { lagThresholdRatio: input.lagThresholdRatio } : {}),
    ...(input.lagMinPieces !== undefined ? { lagMinPieces: input.lagMinPieces } : {}),
  })

  const lagMarkAreas = lagIntervals.map((item) => [
    { name: `${labels.lagAreaPrefix} -${item.maxLag}`, xAxis: item.startTime },
    { xAxis: item.endTime },
  ])

  const lagMarkPoints = lagIntervals.map((item) => {
    const nearShiftEnd = shift.shiftEndTime - item.worstPoint.timestamp < NEAR_SHIFT_END_MS
    return {
      name: labels.lagAreaPrefix,
      coord: [item.worstPoint.timestamp, item.worstPoint.actualCumulative ?? 0],
      value: `-${item.maxLag} ${labels.unitSuffix}`,
      label: {
        show: true,
        rotate: 0,
        position: nearShiftEnd ? ('left' as const) : ('right' as const),
        distance: Math.round(10 * s),
        color: tokens.lagLabel,
        backgroundColor: tokens.tooltipBg,
        borderColor: tokens.lagPoint,
        borderWidth: 1,
        borderRadius: 4,
        padding: [Math.round(2 * s), Math.round(6 * s)],
        fontSize: Math.round(11.5 * s),
        fontWeight: 'bold' as const,
        formatter: '{c}',
      },
    }
  })

  const pointMap = new Map<number, TrajectoryPoint>(points.map((p) => [p.timestamp, p]))

  return {
    backgroundColor: 'transparent',
    animationDuration: 260,
    color: [tokens.targetLine, tokens.projectionLine, tokens.actualLine],
    tooltip: {
      trigger: 'axis',
      backgroundColor: tokens.tooltipBg,
      borderColor: tokens.tooltipBorder,
      borderWidth: 1,
      textStyle: { color: tokens.tooltipText, fontSize: Math.round(12 * s) },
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
        return formatTrajectoryTooltip(point, labels, tokens, inShiftAlerts, segments, simNow)
      },
    },
    legend: {
      top: 2,
      right: 12,
      textStyle: { color: tokens.textMuted, fontSize: legendFont },
      itemWidth: Math.round(20 * s),
      itemHeight: Math.round(9 * s),
      itemGap: Math.round(14 * s),
      data: [
        { name: labels.targetSeries },
        { name: labels.projectionSeries },
        { name: labels.actualSeries },
        {
          name: labels.changeoverArea,
          icon: 'roundRect',
          itemStyle: {
            color: tokens.changeoverLegendFill,
            borderColor: tokens.changeoverLine,
            borderWidth: 1,
          },
        },
      ],
    },
    grid: {
      top: Math.round(84 * s),
      left: Math.round(62 * s),
      right: Math.round(28 * s),
      bottom: Math.round(30 * s),
    },
    xAxis: {
      type: 'time',
      min: shift.shiftStartTime,
      max: shift.shiftEndTime,
      axisLine: { lineStyle: { color: tokens.axisLine } },
      axisTick: { lineStyle: { color: tokens.axisLine } },
      axisLabel: {
        color: tokens.textMuted,
        fontSize: axisFont,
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
      nameTextStyle: {
        color: tokens.textMuted,
        fontSize: axisFont,
        padding: [0, 0, Math.round(6 * s), 0],
      },
      axisLabel: { color: tokens.textMuted, fontSize: axisFont },
      splitLine: { lineStyle: { color: tokens.splitLine } },
    },
    series: [
      {
        name: labels.targetSeries,
        type: 'line',
        z: 2,
        smooth: false,
        symbol: 'none',
        lineStyle: { type: 'dashed', width: +(2 * s).toFixed(1), color: tokens.targetLine },
        itemStyle: { color: tokens.targetLine },
        data: targetData,
        markLine: {
          symbol: ['none', 'none'],
          silent: true,
          animation: false,
          z: 2,
          data: markLineData,
        },
      },
      {
        name: labels.projectionSeries,
        type: 'line',
        z: 3,
        smooth: false,
        symbol: 'none',
        lineStyle: { type: [4, 4], width: +(1.5 * s).toFixed(1), color: tokens.projectionLine },
        itemStyle: { color: tokens.projectionLine },
        data: projectionData,
      },
      {
        name: labels.actualSeries,
        type: 'line',
        z: 10,
        smooth: false,
        showSymbol: false,
        symbol: 'circle',
        symbolSize: Math.round(6 * s),
        lineStyle: { type: 'solid', width: +(3 * s).toFixed(1), color: tokens.actualLine },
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
          z: 1,
          itemStyle: { color: tokens.lagArea },
          label: {
            rotate: 0,
            color: tokens.lagLabel,
            fontSize: badgeFont,
            fontWeight: 600,
            position: 'insideBottom',
            distance: Math.round(6 * s),
          },
          data: lagMarkAreas as NonNullable<LineSeriesOption['markArea']>['data'],
        },
        markPoint: {
          z: 12,
          symbol: 'circle',
          symbolSize: Math.round(11 * s),
          itemStyle: {
            color: tokens.lagPoint,
            borderColor: tokens.lagPointBorder,
            borderWidth: Math.max(2, Math.round(2 * s)),
          },
          data: lagMarkPoints,
        },
      },
      {
        name: labels.changeoverArea,
        type: 'line',
        z: 1,
        silent: true,
        symbol: 'none',
        tooltip: { show: false },
        lineStyle: { width: 0, opacity: 0 },
        itemStyle: {
          color: tokens.changeoverLegendFill,
          borderColor: tokens.changeoverLine,
          borderWidth: 1,
        },
        data: [[shift.shiftStartTime, null]],
        markArea: {
          silent: true,
          z: 1,
          itemStyle: { color: tokens.changeoverArea },
          label: {
            rotate: 0,
            color: tokens.changeoverLabel,
            fontSize: badgeFont,
            fontWeight: 600,
            position: 'insideBottom',
            distance: Math.round(6 * s),
          },
          data: changeoverMarkAreas as NonNullable<LineSeriesOption['markArea']>['data'],
        },
      },
    ],
  }
}
