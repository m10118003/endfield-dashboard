import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { TopBarControls } from '@/components/TopBarControls'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  ANDON_ISSUES,
  buildShiftSummary,
  createDemoScenario,
  transition,
  type LineState,
} from '@/domain/lineStateMachine'
import { formatLocalTime, getNextShift } from '@/domain/shiftCalendar'
import {
  PRODUCT_MODELS,
  buildTrajectoryPoints,
  calcUnitsPerHour,
  findProductModel,
} from '@/domain/trajectory'
import { ProductionTrajectoryChart } from '@/features/board/chart/ProductionTrajectoryChart'
import {
  detectTrajectoryLagIntervals,
  type ChartAlertMarker,
} from '@/features/board/chart/buildTrajectoryOption'
import { KpiCards } from '@/features/board/components/KpiCards'
import { deriveKpiMetrics, formatDowntime } from '@/features/board/components/kpiMetrics'
import { buildLocalizedChartLabels } from '@/i18n'
import { MockProductionAdapter } from '@/services/adapters/mockProductionAdapter'
import { AdapterNetworkError, type AndonReport } from '@/services/productionAdapter'
import { useTheme } from '@/theme/ThemeProvider'

export function App() {
  const { theme } = useTheme()
  const { t, i18n } = useTranslation()

  const initialDemo = useMemo(() => createDemoScenario(), [])
  const adapterRef = useRef<MockProductionAdapter | null>(null)
  if (!adapterRef.current) {
    adapterRef.current = new MockProductionAdapter({
      cycleSeconds: 15,
      simNow: initialDemo.simNow,
      online: true,
    })
  }

  const [lineState, setLineState] = useState<LineState>(initialDemo.state)
  const [simNow, setSimNow] = useState<number>(initialDemo.simNow)
  const [pendingModelId, setPendingModelId] = useState<string | null>(null)
  const [isOnline, setIsOnline] = useState(true)
  const [outboxCount, setOutboxCount] = useState(0)
  const [handoverOpen, setHandoverOpen] = useState(false)

  const { shift, segments, actualSeries, alertLog } = lineState.ctx
  const nextShift = useMemo(() => getNextShift(shift), [shift])

  const chartAlerts: ChartAlertMarker[] = useMemo(
    () =>
      alertLog.map((entry) => ({
        alertId: entry.alertId,
        code: entry.code,
        severity: ANDON_ISSUES[entry.code].severity,
        raisedAt: entry.raisedAt,
        resolvedAt: entry.resolvedAt,
      })),
    [alertLog],
  )

  const chartLabels = useMemo(
    () => buildLocalizedChartLabels(t),
    [t, i18n.language],
  )

  const trajectoryPoints = useMemo(
    () =>
      buildTrajectoryPoints(shift, segments, actualSeries, simNow, {
        markers: chartAlerts.map((a) => a.raisedAt),
      }),
    [shift, segments, actualSeries, simNow, chartAlerts],
  )

  const lagIntervals = useMemo(
    () => detectTrajectoryLagIntervals(trajectoryPoints),
    [trajectoryPoints],
  )

  const kpi = useMemo(() => deriveKpiMetrics(lineState, simNow), [lineState, simNow])

  const previewSummary = useMemo(
    () => buildShiftSummary(lineState.ctx, simNow),
    [lineState.ctx, simNow],
  )

  const currentModelId =
    lineState.status === 'RUNNING'
      ? lineState.current.modelId
      : lineState.status === 'CHANGEOVER'
        ? lineState.pending.modelId
        : ''

  const pendingModel = pendingModelId ? findProductModel(pendingModelId) : undefined

  const shiftLabel = t(`shifts.${shift.shiftId}`)
  const nextShiftLabel = t(`shifts.${nextShift.shiftId}`)

  function handleModelSelectChange(modelId: string) {
    if (modelId === currentModelId) return
    setPendingModelId(modelId)
  }

  function confirmModelSwitch(mode: 'IMMEDIATE' | 'CHANGEOVER') {
    if (!pendingModelId || !pendingModel) return
    const nextAt = Math.min(simNow + 60_000, shift.shiftEndTime - 1)
    setLineState((prev) => {
      if (prev.status === 'STANDBY') {
        return transition(prev, {
          type: 'START_PRODUCTION',
          at: nextAt,
          modelId: pendingModelId,
        })
      }
      return transition(prev, {
        type: 'CHANGE_MODEL',
        at: nextAt,
        modelId: pendingModelId,
        mode,
      })
    })
    setSimNow(nextAt)
    adapterRef.current?.setCycleSeconds(pendingModel.defaultCycleSeconds)
    toast.success(
      mode === 'CHANGEOVER'
        ? t('toast.enteredChangeover', {
            model: pendingModel.name,
            seconds: pendingModel.defaultCycleSeconds,
          })
        : t('toast.switchedImmediate', {
            model: pendingModel.name,
            seconds: pendingModel.defaultCycleSeconds,
          }),
    )
    setPendingModelId(null)
  }

  function handleCompleteChangeover() {
    if (lineState.status !== 'CHANGEOVER') return
    const nextAt = Math.min(simNow + 10 * 60_000, shift.shiftEndTime - 1)
    setLineState((prev) => transition(prev, { type: 'COMPLETE_CHANGEOVER', at: nextAt }))
    setSimNow(nextAt)
    toast.success(t('toast.completedChangeover', { model: lineState.pending.modelName }))
  }

  function handleToggleNetwork() {
    const nextOnline = !isOnline
    setIsOnline(nextOnline)
    adapterRef.current?.setOnline(nextOnline)
    if (!nextOnline) {
      toast.warning(t('toast.offlineEnabled'))
    } else {
      const flushed = outboxCount
      setOutboxCount(0)
      toast.success(
        flushed > 0
          ? t('toast.onlineRestoredFlushed', { count: flushed })
          : t('toast.onlineRestored'),
      )
    }
  }

  async function handleRaiseSampleAndon() {
    const adapter = adapterRef.current
    if (!adapter) return
    const nextAt = Math.min(simNow + 60_000, shift.shiftEndTime - 1)
    const alertId = `alert-${nextAt}`
    const report: AndonReport = {
      idempotencyKey: `idem-${nextAt}`,
      alertId,
      action: 'RAISE',
      type: 'EQUIPMENT',
      lineId: 'LINE-A1',
      stationId: 'ST-03',
      occurredAt: nextAt,
      note: t('issues.EQUIPMENT_FAULT'),
    }
    setLineState((prev) =>
      transition(prev, {
        type: 'RAISE_ALERT',
        at: nextAt,
        alertId,
        code: 'EQUIPMENT_FAULT',
        note: report.note,
      }),
    )
    setSimNow(nextAt)
    try {
      await adapter.submitAndonReport(report)
      toast.success(t('toast.alertSubmittedOnline'))
    } catch (err) {
      if (err instanceof AdapterNetworkError) {
        setOutboxCount((c) => c + 1)
        toast.error(t('toast.alertQueuedOffline'))
      }
    }
  }

  function handleResetDemo() {
    const fresh = createDemoScenario()
    setLineState(fresh.state)
    setSimNow(fresh.simNow)
    toast.info(t('toast.demoReset'))
  }

  return (
    <TooltipProvider>
      <div className="min-h-screen bg-background text-foreground p-4 sm:p-6">
        <Toaster position="top-right" richColors />

        <div className="mx-auto max-w-6xl space-y-6">
          {/* 頂部看板標題列（右側固定主題與 繁中/EN 精簡切換鈕） */}
          <header className="space-y-3 border-b border-border pb-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h1 className="text-xl font-bold tracking-tight sm:text-2xl">
                    {t('app.title')}
                  </h1>
                  <Badge variant={isOnline ? 'default' : 'destructive'} className="shrink-0">
                    {isOnline ? t('app.online') : t('app.offline', { count: outboxCount })}
                  </Badge>
                  {lagIntervals.length > 0 && (
                    <Badge variant="destructive" className="shrink-0">
                      {t('app.lagBadge', { count: lagIntervals.length })}
                    </Badge>
                  )}
                </div>
                <p className="mt-1 text-sm text-muted-foreground tabular-nums">
                  {t('app.subtitle', {
                    lineId: 'LINE-A1',
                    date: shift.businessDate,
                    shift: shiftLabel,
                    start: formatLocalTime(shift.shiftStartTime),
                    end: formatLocalTime(shift.shiftEndTime),
                    simTime: formatLocalTime(simNow),
                  })}
                </p>
              </div>

              <TopBarControls />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Select value={currentModelId} onValueChange={handleModelSelectChange}>
                <SelectTrigger className="w-[240px]" aria-label={t('app.modelSelectLabel')}>
                  <SelectValue placeholder={t('app.modelSelectPlaceholder')} />
                </SelectTrigger>
                <SelectContent>
                  {PRODUCT_MODELS.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.name} ({m.defaultCycleSeconds}s · {calcUnitsPerHour(m.defaultCycleSeconds)}/h)
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {lineState.status === 'CHANGEOVER' && (
                <Button size="sm" variant="default" onClick={handleCompleteChangeover}>
                  {t('app.completeChangeover')}
                </Button>
              )}

              <Button
                size="sm"
                variant={isOnline ? 'outline' : 'destructive'}
                onClick={handleToggleNetwork}
              >
                {isOnline ? t('app.simulateOffline') : t('app.restoreOnline')}
              </Button>

              <Button size="sm" variant="secondary" onClick={handleRaiseSampleAndon}>
                {t('app.triggerAlert')}
              </Button>

              <Button size="sm" variant="outline" onClick={handleResetDemo}>
                {t('app.resetDemo')}
              </Button>

              <Button size="sm" onClick={() => setHandoverOpen(true)}>
                {t('app.handoverSummary')}
              </Button>
            </div>
          </header>

          {/* 新版 3 張核心 KPI 卡片（取代舊版固定上限進度卡） */}
          <KpiCards metrics={kpi} shiftKey={shift.shiftKey} />

          {/* ECharts 6 分段生產軌跡圖（即時連動雙主題與語系） */}
          <Card>
            <CardHeader>
              <CardTitle>{t('chart.title')}</CardTitle>
              <CardDescription>{t('chart.description')}</CardDescription>
            </CardHeader>
            <CardContent>
              <ProductionTrajectoryChart
                shift={shift}
                points={trajectoryPoints}
                segments={segments}
                alerts={chartAlerts}
                simNow={simNow}
                theme={theme}
                labels={chartLabels}
                localeKey={i18n.language}
              />
            </CardContent>
          </Card>
        </div>

        {/* Dialog 1：班中換型二次確認（Q7-A） */}
        <Dialog
          open={pendingModelId !== null}
          onOpenChange={(open) => !open && setPendingModelId(null)}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t('dialogs.modelSwitchTitle')}</DialogTitle>
              <DialogDescription>
                {pendingModel
                  ? t('dialogs.modelSwitchDesc', {
                      model: pendingModel.name,
                      seconds: pendingModel.defaultCycleSeconds,
                      perHour: calcUnitsPerHour(pendingModel.defaultCycleSeconds),
                    })
                  : ''}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter className="gap-2 sm:gap-0">
              <Button variant="outline" onClick={() => setPendingModelId(null)}>
                {t('dialogs.cancel')}
              </Button>
              <Button variant="secondary" onClick={() => confirmModelSwitch('CHANGEOVER')}>
                {t('dialogs.enterChangeover')}
              </Button>
              <Button onClick={() => confirmModelSwitch('IMMEDIATE')}>
                {t('dialogs.switchImmediate')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Dialog 2：換班交接摘要（含各分段機型產出明細） */}
        <Dialog open={handoverOpen} onOpenChange={setHandoverOpen}>
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle>
                {t('dialogs.handoverTitle', { current: shiftLabel, next: nextShiftLabel })}
              </DialogTitle>
              <DialogDescription>
                {t('dialogs.handoverDesc', {
                  date: shift.businessDate,
                  shiftKey: shift.shiftKey,
                })}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3 text-sm">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">{t('dialogs.handoverTotal')}</span>
                  <span className="font-semibold tabular-nums">
                    {previewSummary.totalActual.toLocaleString('en-US')} /{' '}
                    {previewSummary.totalTarget.toLocaleString('en-US')} {t('kpi.unit')}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">{t('dialogs.handoverDowntime')}</span>
                  <span className="font-semibold tabular-nums">
                    {formatDowntime(previewSummary.downtimeMs)} ·{' '}
                    {t('kpi.changeoverCountValue', { count: previewSummary.changeoverCount })}
                  </span>
                </div>
              </div>
              <Separator />
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-muted-foreground">
                  {t('dialogs.handoverSegments')}
                </p>
                {previewSummary.segments.map((seg) => (
                  <div
                    key={seg.segmentId}
                    className="flex items-center justify-between gap-2 rounded-md border border-border/60 px-3 py-1.5 text-xs tabular-nums"
                  >
                    <div className="min-w-0 truncate">
                      <span className="font-medium text-foreground">
                        {formatLocalTime(seg.startTime)}–{formatLocalTime(seg.endTime)}
                      </span>
                      <span className="ml-2 text-muted-foreground">
                        {seg.kind === 'PRODUCTION'
                          ? `${seg.modelName} (${seg.cycleSeconds}s)`
                          : t(`chart.segmentKinds.${seg.kind}`)}
                      </span>
                    </div>
                    <span className="shrink-0 font-medium">
                      {seg.kind === 'PRODUCTION'
                        ? `${seg.actual} / ${seg.target} ${t('kpi.unit')}`
                        : t('dialogs.handoverZeroTarget')}
                    </span>
                  </div>
                ))}
              </div>
              <Separator />
              <div className="flex justify-between gap-2 text-xs">
                <span className="text-muted-foreground">{t('dialogs.handoverNextShift')}</span>
                <span className="font-medium tabular-nums">
                  {nextShift.businessDate} {nextShiftLabel}（
                  {formatLocalTime(nextShift.shiftStartTime)}–{formatLocalTime(nextShift.shiftEndTime)}）
                </span>
              </div>
            </div>
            <DialogFooter>
              <Button onClick={() => setHandoverOpen(false)}>{t('dialogs.closeSummary')}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </TooltipProvider>
  )
}

export default App
