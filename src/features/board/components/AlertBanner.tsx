import { AlertOctagon, AlertTriangle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import type { ActiveAlert } from '@/domain/lineStateMachine'
import { formatLocalTime } from '@/domain/shiftCalendar'

export interface AlertBannerProps {
  alerts: readonly ActiveAlert[]
}

export function AlertBanner({ alerts }: AlertBannerProps) {
  const { t } = useTranslation()
  if (alerts.length === 0) return null

  const hasStopping = alerts.some((a) => a.stopsLine)

  return (
    <div
      role="alert"
      aria-live="polite"
      className={`rounded-xl border px-4 py-3 transition-colors ${
        hasStopping
          ? 'border-andon-alert-border bg-andon-alert-surface text-andon-alert'
          : 'border-andon-warn-border bg-andon-warn-surface text-andon-warn'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-semibold text-sm">
          {hasStopping ? (
            <AlertOctagon className="size-4 shrink-0 animate-pulse" />
          ) : (
            <AlertTriangle className="size-4 shrink-0" />
          )}
          <span>
            {hasStopping
              ? t('issues.bannerStoppedTitle', { count: alerts.length })
              : t('issues.bannerWarningTitle', { count: alerts.length })}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {alerts.map((alert) => (
            <Badge
              key={alert.alertId}
              variant="outline"
              className="border-current/35 bg-background/60 text-foreground text-xs tabular-nums"
            >
              <span>{formatLocalTime(alert.raisedAt)}</span>
              <span className="mx-1">·</span>
              <span>{t(`issues.${alert.code}`)}</span>
              {alert.carriedOver && (
                <span className="ml-1 text-[10px] opacity-80">
                  ({t('issues.carriedOverBadge')})
                </span>
              )}
            </Badge>
          ))}
        </div>
      </div>
    </div>
  )
}
