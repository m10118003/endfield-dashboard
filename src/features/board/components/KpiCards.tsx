import { Activity, AlertTriangle, Clock, Cpu, Info, Layers, Repeat } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type { LineStatus } from '@/domain/lineStateMachine'
import { formatDowntime, type AndonLampColor, type KpiMetrics } from './kpiMetrics'

export interface KpiCardsProps {
  metrics: KpiMetrics
  shiftKey: string
}

const STATUS_BADGE_CLASSES: Readonly<Record<LineStatus, string>> = {
  STANDBY: 'border-andon-standby-border bg-andon-standby-surface text-andon-standby',
  RUNNING: 'border-andon-ok-border bg-andon-ok-surface text-andon-ok',
  CHANGEOVER: 'border-andon-warn-border bg-andon-warn-surface text-andon-warn',
  ALERT: 'border-andon-alert-border bg-andon-alert-surface text-andon-alert',
  SHIFT_ENDED: 'border-andon-info-border bg-andon-info-surface text-andon-info',
}

const LAMP_STYLES: Readonly<
  Record<AndonLampColor, { dotClass: string; textClass: string; ringClass: string }>
> = {
  emerald: {
    dotClass: 'bg-andon-ok ring-2 ring-andon-ok-border',
    textClass: 'text-andon-ok',
    ringClass: 'border-andon-ok-border',
  },
  amber: {
    dotClass: 'bg-andon-warn ring-2 ring-andon-warn-border',
    textClass: 'text-andon-warn',
    ringClass: 'border-andon-warn-border',
  },
  rose: {
    dotClass: 'bg-andon-alert animate-pulse ring-2 ring-andon-alert-border',
    textClass: 'text-andon-alert',
    ringClass: 'border-andon-alert-border',
  },
}

export function KpiCards({ metrics, shiftKey }: KpiCardsProps) {
  const { t } = useTranslation()
  const statusBadgeClass = STATUS_BADGE_CLASSES[metrics.status]
  const lampInfo = LAMP_STYLES[metrics.lamp]

  const varianceSign = metrics.variance > 0 ? '+' : ''
  const varianceColor =
    metrics.variance >= 0
      ? 'text-andon-ok'
      : metrics.lamp === 'rose'
        ? 'text-andon-alert'
        : 'text-andon-warn'

  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
      {/* KPI 1：截至目前累計（實際 / 軌跡目標） */}
      <Card size="sm">
        <CardHeader className="pb-0">
          <div className="flex items-center justify-between gap-2">
            <CardDescription className="flex min-w-0 items-center gap-1.5 truncate">
              <Layers className="size-3.5 shrink-0" />
              <span className="truncate">{t('kpi.actualTargetTitle')}</span>
            </CardDescription>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  className="shrink-0 text-muted-foreground hover:text-foreground transition-colors"
                  aria-label={t('kpi.actualTargetTooltipAria')}
                >
                  <Info className="size-3.5" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="top" className="max-w-xs">
                {t('kpi.actualTargetTooltip')}
              </TooltipContent>
            </Tooltip>
          </div>
          <CardTitle className="flex items-baseline gap-2 text-2xl font-bold tracking-tight tabular-nums xl:text-3xl">
            <span>{metrics.actual.toLocaleString('en-US')}</span>
            <span className="text-sm font-normal text-muted-foreground xl:text-base">
              / {metrics.targetNow.toLocaleString('en-US')} {t('kpi.unit')}
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-1.5">
          <Separator />
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="truncate text-muted-foreground">{t('kpi.varianceLabel')}</span>
            <span className={`shrink-0 font-semibold tabular-nums ${varianceColor}`}>
              {varianceSign}
              {metrics.variance.toLocaleString('en-US')} {t('kpi.unit')}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>{t('kpi.shiftKeyLabel')}</span>
            <code className="font-mono text-foreground">{shiftKey}</code>
          </div>
        </CardContent>
      </Card>

      {/* KPI 2：目前生產機型與區段節拍 */}
      <Card size="sm">
        <CardHeader className="pb-0">
          <div className="flex items-center justify-between gap-2">
            <CardDescription className="flex min-w-0 items-center gap-1.5 truncate">
              <Cpu className="size-3.5 shrink-0" />
              <span className="truncate">{t('kpi.modelTitle')}</span>
            </CardDescription>
            <Badge
              variant="outline"
              className={`shrink-0 text-[11px] whitespace-nowrap ${statusBadgeClass}`}
            >
              {t(`status.${metrics.status}`)}
            </Badge>
          </div>
          <CardTitle className="truncate text-xl font-bold tracking-tight xl:text-2xl">
            {metrics.modelName ?? t('kpi.standbyPlaceholder')}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-1.5">
          <Separator />
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="text-muted-foreground">{t('kpi.cycleLabel')}</span>
            <span className="shrink-0 font-semibold tabular-nums">
              {metrics.cycleSeconds !== null && metrics.unitsPerHour !== null
                ? t('kpi.cycleValue', {
                    seconds: metrics.cycleSeconds,
                    perHour: metrics.unitsPerHour,
                  })
                : '—'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
            <span className="flex items-center gap-1">
              <Repeat className="size-3 shrink-0" />
              {t('kpi.changeoverCountLabel')}
            </span>
            <span className="shrink-0 font-semibold text-foreground tabular-nums">
              {t('kpi.changeoverCountValue', { count: metrics.changeoverCount })}
            </span>
          </div>
        </CardContent>
      </Card>

      {/* KPI 3：即時達成率與安燈燈號 */}
      <Card size="sm" className={lampInfo.ringClass}>
        <CardHeader className="pb-0">
          <div className="flex items-center justify-between gap-2">
            <CardDescription className="flex min-w-0 items-center gap-1.5 truncate">
              <Activity className="size-3.5 shrink-0" />
              <span className="truncate">{t('kpi.achievementTitle')}</span>
            </CardDescription>
            <div className="flex shrink-0 items-center gap-1.5 text-xs font-semibold whitespace-nowrap">
              <span className={`inline-block size-2.5 rounded-full ${lampInfo.dotClass}`} />
              <span className={lampInfo.textClass}>{t(`lamp.${metrics.lamp}`)}</span>
            </div>
          </div>
          <CardTitle
            className={`text-2xl font-bold tracking-tight tabular-nums xl:text-3xl ${lampInfo.textClass}`}
          >
            {metrics.achievementRate === null
              ? '—'
              : `${(metrics.achievementRate * 100).toFixed(1)}%`}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-1.5">
          <Separator />
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="flex items-center gap-1 text-muted-foreground">
              <Clock className="size-3 shrink-0" />
              {t('kpi.downtimeLabel')}
            </span>
            <span className="shrink-0 font-semibold tabular-nums">
              {formatDowntime(metrics.downtimeMs)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
            <span className="flex items-center gap-1">
              <AlertTriangle className="size-3 shrink-0" />
              {t('kpi.activeAlertsLabel')}
            </span>
            <span className="shrink-0 font-semibold text-foreground tabular-nums">
              {t('kpi.activeAlertsValue', { count: metrics.activeAlertCount })}
              {metrics.stoppingAlertCount > 0
                ? t('kpi.stoppingAlertsSuffix', { count: metrics.stoppingAlertCount })
                : ''}
            </span>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
