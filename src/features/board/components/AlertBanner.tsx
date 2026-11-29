import { AlertOctagon, AlertTriangle, CheckCircle2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import type { ActiveAlert } from '@/domain/lineStateMachine'
import { formatLocalTime } from '@/domain/shiftCalendar'

export interface AlertBannerProps {
  alerts: readonly ActiveAlert[]
}

/**
 * 常駐固定高度異常狀態橫幅（Zero Layout Shift）：
 * 無未解除異常時就地顯示低調「產線運行正常 · 無未解除異常」狀態列，
 * 有異常時切換為黃／紅預警樣式，解除異常前後高度完全一致、零上下跳動。
 */
export function AlertBanner({ alerts }: AlertBannerProps) {
  const { t } = useTranslation()

  if (alerts.length === 0) {
    return (
      <div
        role="status"
        aria-live="polite"
        data-banner-state="normal"
        className="flex h-11 items-center justify-between gap-3 rounded-xl border border-border/75 bg-card/70 px-4 text-muted-foreground transition-colors"
      >
        <div className="flex min-w-0 items-center gap-2 text-sm font-medium">
          <CheckCircle2 className="size-4 shrink-0 text-andon-ok" aria-hidden="true" />
          <span className="truncate">{t('issues.bannerNormalTitle')}</span>
        </div>
      </div>
    )
  }

  const hasStopping = alerts.some((a) => a.stopsLine)

  return (
    <div
      role="alert"
      aria-live="polite"
      data-banner-state={hasStopping ? 'stopped' : 'warning'}
      className={`flex h-11 items-center justify-between gap-3 rounded-xl border px-4 transition-colors ${
        hasStopping
          ? 'border-andon-alert-border bg-andon-alert-surface text-andon-alert'
          : 'border-andon-warn-border bg-andon-warn-surface text-andon-warn'
      }`}
    >
      <div className="flex shrink-0 items-center gap-2 text-sm font-semibold">
        {hasStopping ? (
          <AlertOctagon className="size-4 shrink-0 animate-pulse" aria-hidden="true" />
        ) : (
          <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
        )}
        <span className="whitespace-nowrap">
          {hasStopping
            ? t('issues.bannerStoppedTitle', { count: alerts.length })
            : t('issues.bannerWarningTitle', { count: alerts.length })}
        </span>
      </div>

      <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto">
        {alerts.map((alert) => (
          <Badge
            key={alert.alertId}
            variant="outline"
            className="shrink-0 border-current/35 bg-background/60 text-foreground text-xs tabular-nums"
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
  )
}
