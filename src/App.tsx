import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { ExternalLink, Monitor, Tablet } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  navigateToRoute,
  openRouteInNewTab,
  shouldShowSimulator,
  useHashRoute,
} from '@/app/hashRouter'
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
import { ANDON_ISSUES, buildShiftSummary } from '@/domain/lineStateMachine'
import { formatLocalTime, getNextShift, resolveShift } from '@/domain/shiftCalendar'
import {
  PRODUCT_MODELS,
  buildTrajectoryPoints,
  calcUnitsPerHour,
  findProductModel,
} from '@/domain/trajectory'
import { ProductionTrajectoryChart } from '@/features/board/chart/ProductionTrajectoryChart'
import { ShiftEventTimeline } from '@/features/board/chart/ShiftEventTimeline'
import {
  detectTrajectoryLagIntervals,
  type ChartAlertMarker,
} from '@/features/board/chart/buildTrajectoryOption'
import { AlertBanner } from '@/features/board/components/AlertBanner'
import { KpiCards } from '@/features/board/components/KpiCards'
import { deriveKpiMetrics, formatDowntime } from '@/features/board/components/kpiMetrics'
import { IssueReportFab } from '@/features/operator/components/IssueReportFab'
import { SimulatorPanel } from '@/features/simulator/components/SimulatorPanel'
import { buildLocalizedChartLabels } from '@/i18n'
import { AndonStore, type RaiseAlertInput } from '@/store/andonStore'
import { useTheme } from '@/theme/ThemeProvider'

export function App() {
  const role = useHashRoute()
  const isBoard = role === 'board'
  const { theme } = useTheme()
  const { t, i18n } = useTranslation()

  // 依目前路由角色建立專屬 Store（board 模式啟用 BroadcastChannel readOnly 嚴格唯讀；StrictMode 安全重連）
  const store = useMemo(() => new AndonStore({ role, autoStart: false }), [role])
  useEffect(() => {
    store.connect(true)
    return () => store.disconnect()
  }, [store])

  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const { lineState, simNow, isOnline, outboxItems, clock, lastSummary, countdownSeconds } = snapshot

  const [pendingModelId, setPendingModelId] = useState<string | null>(null)
  const [handoverOpen, setHandoverOpen] = useState(false)

  const showSimulator = useMemo(
    () =>
      typeof window !== 'undefined'
        ? shouldShowSimulator(window.location.search, window.location.hash)
        : false,
    [role],
  )

  const { shift, segments, actualSeries, alertLog, activeAlerts } = lineState.ctx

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

  const chartLabels = useMemo(() => buildLocalizedChartLabels(t), [t, i18n.language])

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
    () => lastSummary ?? buildShiftSummary(lineState.ctx, simNow),
    [lastSummary, lineState.ctx, simNow],
  )

  const summaryShift = useMemo(
    () => (lastSummary ? resolveShift(lastSummary.startedAt) : shift),
    [lastSummary, shift],
  )
  const summaryNextShift = useMemo(() => getNextShift(summaryShift), [summaryShift])
  const summaryShiftLabel = t(`shifts.${summaryShift.shiftId}`)
  const summaryNextShiftLabel = t(`shifts.${summaryNextShift.shiftId}`)

  const currentModelId =
    lineState.status === 'RUNNING'
      ? lineState.current.modelId
      : lineState.status === 'CHANGEOVER'
        ? lineState.pending.modelId
        : ''

  const pendingModel = pendingModelId ? findProductModel(pendingModelId) : undefined
  const shiftLabel = t(`shifts.${shift.shiftId}`)

  const summaryDialogOpen = handoverOpen || lastSummary !== null

  function handleCloseSummary() {
    setHandoverOpen(false)
    store.dismissSummary()
  }

  function handleModelSelectChange(modelId: string) {
    if (isBoard || !isOnline || modelId === currentModelId) return
    setPendingModelId(modelId)
  }

  function confirmModelSwitch(mode: 'IMMEDIATE' | 'CHANGEOVER') {
    if (!pendingModelId || !pendingModel) return
    const ok = store.switchModel(pendingModelId, mode)
    if (ok) {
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
    }
    setPendingModelId(null)
  }

  function handleCompleteChangeover() {
    if (lineState.status !== 'CHANGEOVER') return
    const targetName = lineState.pending.modelName
    if (store.completeChangeover()) {
      toast.success(t('toast.completedChangeover', { model: targetName }))
    }
  }

  async function handleSubmitIssue(input: RaiseAlertInput) {
    await store.raiseAlert(input)
    const issueName = t(`issues.${input.code}`)
    if (isOnline) {
      toast.success(t('toast.alertSubmittedOnline', { issue: issueName }))
    } else {
      toast.warning(t('toast.alertQueuedOffline', { issue: issueName }))
    }
  }

  async function handleResolveAlert(alertId: string) {
    await store.resolveAlert(alertId)
    toast.success(t('toast.alertResolved'))
  }

  async function handleToggleNetwork() {
    const nextOnline = !isOnline
    const prevOutbox = outboxItems.length
    await store.setOnline(nextOnline)
    if (!nextOnline) {
      toast.warning(t('toast.offlineEnabled'))
    } else {
      toast.success(
        prevOutbox > 0
          ? t('toast.onlineRestoredFlushed', { count: prevOutbox })
          : t('toast.onlineRestored'),
      )
    }
  }

  function handleLoadDemo() {
    store.loadDemoScenario()
    toast.info(t('toast.demoReset'))
  }

  function handleMidShiftSwitch() {
    if (store.simulateMidShiftSwitch()) {
      toast.success(t('toast.midShiftSwitched'))
    }
  }

  function handleShiftCountdown() {
    store.triggerShiftCountdown()
    toast.info(t('toast.countdownStarted'))
  }

  return (
    <TooltipProvider>
      <div
        data-layout-root={isBoard ? 'board' : 'operator'}
        className={
          isBoard
            ? `flex h-dvh w-full flex-col overflow-hidden bg-background text-foreground px-5 pt-3 sm:px-7 sm:pt-3.5 ${
                showSimulator ? 'pb-16' : 'pb-3.5'
              }`
            : 'flex min-h-dvh w-full flex-col bg-background text-foreground px-4 pt-3 pb-20 sm:px-6 lg:h-dvh lg:overflow-y-auto lg:pt-3.5 lg:pb-[4.75rem]'
        }
      >
        <Toaster position="top-right" richColors />

        <div
          className={
            isBoard
              ? 'flex min-h-0 flex-1 flex-col gap-2.5'
              : 'mx-auto flex w-full max-w-[1680px] flex-1 flex-col gap-3 lg:min-h-0'
          }
        >
          {/* 頂部標題與跨模式控制列 */}
          <header
            className={`shrink-0 border-b border-border ${
              isBoard ? 'pb-2' : 'space-y-2 pb-2.5'
            }`}
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-xl font-bold tracking-tight sm:text-2xl">
                    {t('app.title')}
                  </h1>
                  <Badge variant="outline" className="shrink-0 gap-1 text-xs">
                    {isBoard ? (
                      <Monitor className="size-3" />
                    ) : (
                      <Tablet className="size-3" />
                    )}
                    <span>{isBoard ? t('app.modeBoard') : t('app.modeOperator')}</span>
                  </Badge>
                  <Badge variant={isOnline ? 'default' : 'destructive'} className="shrink-0 tabular-nums">
                    {isOnline
                      ? t('app.online')
                      : t('app.offline', { count: outboxItems.length })}
                  </Badge>
                  {clock.speed > 1 && (
                    <Badge variant="secondary" className="shrink-0 tabular-nums">
                      {t('app.speedBadge', { speed: clock.speed })}
                    </Badge>
                  )}
                  {countdownSeconds !== null && (
                    <Badge variant="destructive" className="shrink-0 animate-pulse tabular-nums">
                      {t('app.countdownBadge', { seconds: countdownSeconds })}
                    </Badge>
                  )}
                  {lagIntervals.length > 0 && (
                    <Badge variant="destructive" className="shrink-0 tabular-nums">
                      {t('app.lagBadge', { count: lagIntervals.length })}
                    </Badge>
                  )}
                </div>

                <p className="mt-1 text-sm text-muted-foreground tabular-nums">
                  {t('app.subtitle', {
                    lineId: store.lineId,
                    date: shift.businessDate,
                    shift: shiftLabel,
                    start: formatLocalTime(shift.shiftStartTime),
                    end: formatLocalTime(shift.shiftEndTime),
                    simTime: formatLocalTime(simNow),
                  })}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {isBoard ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => navigateToRoute('operator')}
                    className="h-8 gap-1.5 px-2.5 text-xs text-muted-foreground hover:text-foreground whitespace-nowrap"
                  >
                    <Tablet className="size-3.5 shrink-0" />
                    <span>{t('app.switchToOperator')}</span>
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => openRouteInNewTab('board')}
                    className="h-8 gap-1.5 px-2.5 text-xs whitespace-nowrap"
                  >
                    <ExternalLink className="size-3.5 shrink-0" />
                    <span>{t('app.openBoardTab')}</span>
                  </Button>
                )}
                <TopBarControls />
              </div>
            </div>

            {/* 產線操作端專屬控制列（#/board 大螢幕模式嚴格隱藏以貫徹唯讀） */}
            {!isBoard && (
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  value={currentModelId}
                  onValueChange={handleModelSelectChange}
                  disabled={!isOnline}
                >
                  <SelectTrigger
                    className="w-72 sm:w-80"
                    aria-label={t('app.modelSelectLabel')}
                    title={!isOnline ? t('app.offlineDisabledHint') : undefined}
                  >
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
                  <Button
                    type="button"
                    size="sm"
                    disabled={!isOnline}
                    onClick={handleCompleteChangeover}
                  >
                    {t('app.completeChangeover')}
                  </Button>
                )}

                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setHandoverOpen(true)}
                >
                  {t('app.handoverSummary')}
                </Button>
              </div>
            )}
          </header>

          {/* 頂部即時異常橫幅（雙模式皆顯示，#/board 看板藉此與圖表標記線監控異常） */}
          <div className="shrink-0">
            <AlertBanner alerts={activeAlerts} />
          </div>

          {/* 新版 3 張核心 KPI 卡片 */}
          <div className="shrink-0">
            <KpiCards metrics={kpi} shiftKey={shift.shiftKey} />
          </div>

          {/* ECharts 6 分段生產軌跡圖（桌機與大螢幕皆動態吃滿剩餘高度，150% TV 仍保底 min-h-[260px]） */}
          <Card size="sm" className="flex flex-1 flex-col lg:min-h-0">
            <CardHeader className="shrink-0 pb-0">
              <CardTitle>{t('chart.title')}</CardTitle>
              <CardDescription>{t('chart.description')}</CardDescription>
            </CardHeader>
            <CardContent className="flex min-h-0 flex-1 flex-col pt-0">
              <ProductionTrajectoryChart
                shift={shift}
                points={trajectoryPoints}
                segments={segments}
                alerts={chartAlerts}
                simNow={simNow}
                theme={theme}
                labels={chartLabels}
                localeKey={i18n.language}
                className={
                  isBoard
                    ? 'min-h-[260px] flex-1 w-full'
                    : 'h-[340px] w-full flex-1 lg:h-auto lg:min-h-[260px]'
                }
              />
              <div className="shrink-0">
                <ShiftEventTimeline segments={segments} alerts={chartAlerts} />
              </div>
            </CardContent>
          </Card>
        </div>

        {/* 右下角問題回報 FAB（僅 #/operator 顯示，#/board 嚴格隱藏落實 Q11-A） */}
        {!isBoard && (
          <IssueReportFab
            activeAlerts={activeAlerts}
            outboxItems={outboxItems}
            shiftKey={shift.shiftKey}
            modelName={kpi.modelName}
            actualCount={kpi.actual}
            targetCount={kpi.targetNow}
            onSubmitIssue={handleSubmitIssue}
            onResolveAlert={handleResolveAlert}
            onRetryFailed={() => void store.retryFailedOutbox()}
          />
        )}

        {/* 左下角可收合 Simulator 控制列（DEV 或 ?sim=1 顯示，落實 Q5-A 與 D11） */}
        {showSimulator && (
          <SimulatorPanel
            speed={clock.speed}
            isOnline={isOnline}
            outboxCount={outboxItems.length}
            countdownSeconds={countdownSeconds}
            onSetSpeed={(speed) => store.setSpeed(speed)}
            onLoadDemo={handleLoadDemo}
            onMidShiftSwitch={handleMidShiftSwitch}
            onShiftCountdown={handleShiftCountdown}
            onToggleNetwork={() => void handleToggleNetwork()}
          />
        )}

        {/* Dialog 1：班中換型二次確認（Q7-A） */}
        <Dialog
          open={!isBoard && pendingModelId !== null}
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
              <Button type="button" variant="outline" onClick={() => setPendingModelId(null)}>
                {t('dialogs.cancel')}
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() => confirmModelSwitch('CHANGEOVER')}
              >
                {t('dialogs.enterChangeover')}
              </Button>
              <Button type="button" onClick={() => confirmModelSwitch('IMMEDIATE')}>
                {t('dialogs.switchImmediate')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Dialog 2：換班交接摘要（含各分段機型產出明細） */}
        <Dialog open={summaryDialogOpen} onOpenChange={(open) => !open && handleCloseSummary()}>
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle>
                {t('dialogs.handoverTitle', {
                  current: summaryShiftLabel,
                  next: summaryNextShiftLabel,
                })}
              </DialogTitle>
              <DialogDescription>
                {t('dialogs.handoverDesc', {
                  date: previewSummary.businessDate,
                  shiftKey: previewSummary.shiftKey,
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
                  {summaryNextShift.businessDate} {summaryNextShiftLabel}（
                  {formatLocalTime(summaryNextShift.shiftStartTime)}–
                  {formatLocalTime(summaryNextShift.shiftEndTime)}）
                </span>
              </div>
            </div>
            <DialogFooter>
              <Button type="button" onClick={handleCloseSummary}>
                {t('dialogs.closeSummary')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </TooltipProvider>
  )
}

export default App
