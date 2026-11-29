import { useId, useState, type FormEvent } from 'react'
import {
  AlertOctagon,
  CheckCircle2,
  Flame,
  OctagonAlert,
  PackageX,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
  Wrench,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import {
  ANDON_ISSUES,
  type ActiveAlert,
  type AndonIssueCode,
  type AndonSeverity,
} from '@/domain/lineStateMachine'
import { formatLocalTime } from '@/domain/shiftCalendar'
import type { OutboxItem } from '@/services/offline/offlineQueue'
import type { RaiseAlertInput } from '@/store/andonStore'

export interface IssueReportFabProps {
  activeAlerts: readonly ActiveAlert[]
  outboxItems: readonly OutboxItem[]
  shiftKey: string
  modelName: string | null
  actualCount: number
  targetCount: number
  onSubmitIssue: (input: RaiseAlertInput) => Promise<void> | void
  onResolveAlert: (alertId: string) => Promise<void> | void
  onRetryFailed: () => Promise<void> | void
}

const ISSUE_CARDS: readonly {
  code: AndonIssueCode
  Icon: typeof OctagonAlert
}[] = [
  { code: 'LINE_STOP', Icon: OctagonAlert },
  { code: 'EQUIPMENT_FAULT', Icon: Wrench },
  { code: 'MATERIAL_SHORTAGE', Icon: PackageX },
  { code: 'QUALITY_HOLD', Icon: ShieldAlert },
  { code: 'CHANGEOVER_TOOLING', Icon: SlidersHorizontal },
  { code: 'SAFETY_EHS', Icon: Flame },
]

const SEVERITY_BADGE_CLASSES: Readonly<Record<AndonSeverity, string>> = {
  CRITICAL: 'border-andon-alert-border bg-andon-alert-surface text-andon-alert',
  URGENT: 'border-andon-alert-border bg-andon-alert-surface text-andon-alert animate-pulse',
  HIGH: 'border-andon-warn-border bg-andon-warn-surface text-andon-warn',
  WARNING: 'border-andon-warn-border bg-andon-warn-surface text-andon-warn',
  INFO: 'border-andon-info-border bg-andon-info-surface text-andon-info',
}

export function IssueReportFab({
  activeAlerts,
  outboxItems,
  shiftKey,
  modelName,
  actualCount,
  targetCount,
  onSubmitIssue,
  onResolveAlert,
  onRetryFailed,
}: IssueReportFabProps) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [selectedCode, setSelectedCode] = useState<AndonIssueCode>('EQUIPMENT_FAULT')
  const [stopsLine, setStopsLine] = useState<boolean>(ANDON_ISSUES.EQUIPMENT_FAULT.defaultStopsLine)
  const [note, setNote] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const formTitleId = useId()
  const stopsLineId = useId()
  const noteId = useId()

  const pendingOutbox = outboxItems.filter((i) => i.status !== 'failed').length
  const failedOutbox = outboxItems.filter((i) => i.status === 'failed').length
  const hasStopping = activeAlerts.some((a) => a.stopsLine)

  function handleSelectCode(code: AndonIssueCode) {
    setSelectedCode(code)
    setStopsLine(ANDON_ISSUES[code].defaultStopsLine)
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (submitting) return
    setSubmitting(true)
    try {
      await onSubmitIssue({
        code: selectedCode,
        stopsLine,
        note: note.trim() || undefined,
      })
      setNote('')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button
          type="button"
          aria-label={t('issues.fabAria')}
          className={`fixed right-6 bottom-4 z-40 h-14 min-w-14 gap-2 rounded-full px-5 shadow-lg transition-transform hover:scale-[1.02] active:scale-[0.98] ${
            hasStopping
              ? 'bg-destructive text-white hover:bg-destructive/90'
              : 'bg-primary text-primary-foreground hover:bg-primary/90'
          }`}
        >
          <AlertOctagon className={`size-5 shrink-0 ${hasStopping ? 'animate-pulse' : ''}`} />
          <span className="font-semibold whitespace-nowrap">{t('issues.fabLabel')}</span>
          {activeAlerts.length > 0 && (
            <Badge
              variant="secondary"
              className="ml-0.5 h-6 min-w-6 justify-center rounded-full px-1.5 font-bold tabular-nums"
            >
              {activeAlerts.length}
            </Badge>
          )}
        </Button>
      </SheetTrigger>

      <SheetContent
        side="right"
        className="flex w-full flex-col overflow-y-auto overscroll-contain sm:max-w-lg"
      >
        <SheetHeader>
          <SheetTitle id={formTitleId}>{t('issues.reportTitle')}</SheetTitle>
          <SheetDescription>{t('issues.reportDesc')}</SheetDescription>
        </SheetHeader>

        <div className="flex-1 space-y-5 px-4 pb-6">
          {/* 表單：6 大工廠異常大按鈕卡片 + 是否停線 + 備註 */}
          <form onSubmit={handleSubmit} aria-labelledby={formTitleId} className="space-y-4">
            <fieldset className="space-y-2">
              <legend className="text-xs font-semibold text-muted-foreground">
                {t('issues.issueLegend')}
              </legend>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {ISSUE_CARDS.map(({ code, Icon }) => {
                  const meta = ANDON_ISSUES[code]
                  const active = selectedCode === code
                  return (
                    <button
                      key={code}
                      type="button"
                      aria-pressed={active}
                      onClick={() => handleSelectCode(code)}
                      className={`flex min-h-16 w-full items-start gap-3 rounded-lg border p-3.5 text-left transition-all active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                        active
                          ? 'border-primary bg-accent ring-1 ring-primary'
                          : 'border-border bg-card hover:bg-accent/60'
                      }`}
                    >
                      <Icon className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="text-sm font-semibold leading-tight">
                          {t(`issues.${code}`)}
                        </div>
                        <Badge
                          variant="outline"
                          className={`text-[10px] ${SEVERITY_BADGE_CLASSES[meta.severity]}`}
                        >
                          {t(`issues.severity.${meta.severity}`)}
                        </Badge>
                      </div>
                    </button>
                  )
                })}
              </div>
            </fieldset>

            <div className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2.5">
              <label htmlFor={stopsLineId} className="cursor-pointer text-sm font-medium">
                {t('issues.stopsLineLabel')}
              </label>
              <Switch
                id={stopsLineId}
                name="stopsLine"
                checked={stopsLine}
                onCheckedChange={setStopsLine}
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor={noteId} className="block text-xs font-medium text-muted-foreground">
                {t('issues.noteLabel')}
              </label>
              <Textarea
                id={noteId}
                name="note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={t('issues.notePlaceholder')}
                rows={2}
                maxLength={240}
              />
            </div>

            <p className="rounded-md bg-muted/60 px-3 py-2 text-xs text-muted-foreground tabular-nums">
              {t('issues.snapshotPreview', {
                shiftKey,
                model: modelName ?? t('kpi.standbyPlaceholder'),
                actual: actualCount.toLocaleString('en-US'),
                target: targetCount.toLocaleString('en-US'),
              })}
            </p>

            <Button type="submit" disabled={submitting} className="h-12 w-full text-sm font-semibold">
              {t('issues.submitButton')}
            </Button>
          </form>

          <Separator />

          {/* 未解除異常清單與一鍵解除 */}
          <section className="space-y-2.5">
            <h3 className="text-sm font-semibold">
              {t('issues.activeSectionTitle', { count: activeAlerts.length })}
            </h3>
            {activeAlerts.length === 0 ? (
              <p className="flex items-center gap-2 rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">
                <CheckCircle2 className="size-4 text-andon-ok shrink-0" />
                <span>{t('issues.noActiveAlerts')}</span>
              </p>
            ) : (
              <div className="space-y-2">
                {activeAlerts.map((alert) => (
                  <div
                    key={alert.alertId}
                    className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card p-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-sm font-semibold">{t(`issues.${alert.code}`)}</span>
                        <Badge
                          variant="outline"
                          className={`text-[10px] ${SEVERITY_BADGE_CLASSES[alert.severity]}`}
                        >
                          {t(`issues.severity.${alert.severity}`)}
                        </Badge>
                        {alert.carriedOver && (
                          <Badge variant="secondary" className="text-[10px]">
                            {t('issues.carriedOverBadge')}
                          </Badge>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground tabular-nums">
                        {formatLocalTime(alert.raisedAt)}
                        {alert.note ? ` · ${alert.note}` : ''}
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="min-h-10 shrink-0"
                      onClick={() => void onResolveAlert(alert.alertId)}
                    >
                      {t('issues.resolveButton')}
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* 離線佇列狀態與手動重送 */}
          {outboxItems.length > 0 && (
            <>
              <Separator />
              <section className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-muted-foreground tabular-nums">
                    {t('issues.outboxSectionTitle', {
                      pending: pendingOutbox,
                      failed: failedOutbox,
                    })}
                  </h3>
                  {failedOutbox > 0 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="destructive"
                      className="h-7 gap-1 text-xs"
                      onClick={() => void onRetryFailed()}
                    >
                      <RefreshCw className="size-3" />
                      {t('issues.retryFailedButton')}
                    </Button>
                  )}
                </div>
              </section>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}
