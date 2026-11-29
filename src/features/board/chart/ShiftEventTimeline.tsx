import { AlertTriangle, CheckCircle2, Play, Repeat } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import type { AndonSeverity } from '@/domain/lineStateMachine'
import { formatLocalTime } from '@/domain/shiftCalendar'
import type { ProductionSegment } from '@/domain/trajectory'
import type { ChartAlertMarker } from './buildTrajectoryOption'

export interface ShiftEventTimelineProps {
  segments: readonly ProductionSegment[]
  alerts: readonly ChartAlertMarker[]
}

interface TimelineEventChip {
  key: string
  time: number
  kind: 'start' | 'switch' | 'alert'
  badge?: string
  text: string
  meta?: string
  severity?: AndonSeverity
  resolved?: boolean
}

const SEVERITY_CHIP_CLASSES: Readonly<Record<AndonSeverity, string>> = {
  CRITICAL: 'border-andon-alert-border bg-andon-alert-surface text-andon-alert',
  URGENT: 'border-andon-alert-border bg-andon-alert-surface text-andon-alert',
  HIGH: 'border-andon-warn-border bg-andon-warn-surface text-andon-warn',
  WARNING: 'border-andon-warn-border bg-andon-warn-surface text-andon-warn',
  INFO: 'border-andon-info-border bg-andon-info-surface text-andon-info',
}

/**
 * 圖表底部的「橫向本班事件時間軸 Chip 列」：
 * 與圖表內精簡水平標記（`08:25 GX Eagle`、`⚠ #1`）一一對應，
 * 讓完整異常名稱、時間與解除狀態一目了然且完全不遮擋折線。
 */
export function ShiftEventTimeline({ segments, alerts }: ShiftEventTimelineProps) {
  const { t } = useTranslation()

  const chips: TimelineEventChip[] = []

  let prodIdx = 0
  for (const seg of segments) {
    if (seg.kind !== 'PRODUCTION' || !seg.modelName || !seg.cycleSeconds) continue
    chips.push({
      key: `seg-${seg.id}`,
      time: seg.startTime,
      kind: prodIdx === 0 ? 'start' : 'switch',
      badge: prodIdx === 0 ? t('chart.modelStartPrefix') : t('chart.modelSwitchPrefix'),
      text: seg.modelName,
      meta: `${seg.cycleSeconds}${t('chart.cycleUnit')}`,
    })
    prodIdx += 1
  }

  const sortedAlerts = alerts.toSorted((a, b) => a.raisedAt - b.raisedAt)
  sortedAlerts.forEach((alert, idx) => {
    const resolved = alert.resolvedAt !== undefined && alert.resolvedAt !== null
    chips.push({
      key: `alert-${alert.alertId}`,
      time: alert.raisedAt,
      kind: 'alert',
      badge: `⚠ #${idx + 1}`,
      text: t(`issues.${alert.code}`),
      meta: resolved
        ? t('chart.timelineResolvedAt', { time: formatLocalTime(alert.resolvedAt!) })
        : t('chart.timelineActive'),
      severity: alert.severity,
      resolved,
    })
  })

  chips.sort((a, b) => a.time - b.time)
  if (chips.length === 0) return null

  return (
    <div className="mt-2 border-t border-border/70 pt-2.5">
      <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
        <span className="shrink-0 text-xs font-medium text-muted-foreground">
          {t('chart.timelineTitle')}
        </span>
        {chips.map((chip) => {
          if (chip.kind === 'alert' && chip.severity) {
            return (
              <Badge
                key={chip.key}
                variant="outline"
                className={`shrink-0 gap-1.5 px-2.5 py-1 text-xs tabular-nums ${SEVERITY_CHIP_CLASSES[chip.severity]}`}
              >
                {chip.resolved ? (
                  <CheckCircle2 className="size-3 shrink-0 opacity-85" />
                ) : (
                  <AlertTriangle className="size-3 shrink-0" />
                )}
                <span className="font-bold">{chip.badge}</span>
                <span className="font-mono">{formatLocalTime(chip.time)}</span>
                <span className="font-medium text-foreground">{chip.text}</span>
                {chip.meta && <span className="opacity-80">· {chip.meta}</span>}
              </Badge>
            )
          }

          return (
            <Badge
              key={chip.key}
              variant="secondary"
              className="shrink-0 gap-1.5 px-2.5 py-1 text-xs tabular-nums"
            >
              {chip.kind === 'start' ? (
                <Play className="size-3 shrink-0 text-andon-ok" />
              ) : (
                <Repeat className="size-3 shrink-0 text-andon-info" />
              )}
              <span className="font-mono font-semibold">{formatLocalTime(chip.time)}</span>
              <span className="text-muted-foreground">{chip.badge}</span>
              <span className="font-medium text-foreground">{chip.text}</span>
              {chip.meta && <span className="text-muted-foreground">({chip.meta})</span>}
            </Badge>
          )
        })}
      </div>
    </div>
  )
}
