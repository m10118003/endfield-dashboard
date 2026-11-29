import { useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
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
import { MockProductionAdapter } from '@/services/adapters/mockProductionAdapter'
import { AdapterNetworkError, type AndonReport } from '@/services/productionAdapter'

export function App() {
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
        ? `已進入換線整備，目標機型：${pendingModel.name}（${pendingModel.defaultCycleSeconds}s/件）`
        : `已立即換型：${pendingModel.name}（${pendingModel.defaultCycleSeconds}s/件 · 歷史區段保留不回溯）`,
    )
    setPendingModelId(null)
  }

  function handleCompleteChangeover() {
    if (lineState.status !== 'CHANGEOVER') return
    const nextAt = Math.min(simNow + 10 * 60_000, shift.shiftEndTime - 1)
    setLineState((prev) => transition(prev, { type: 'COMPLETE_CHANGEOVER', at: nextAt }))
    setSimNow(nextAt)
    toast.success(`換線完成，正式開始生產 ${lineState.pending.modelName}`)
  }

  function handleToggleNetwork() {
    const nextOnline = !isOnline
    setIsOnline(nextOnline)
    adapterRef.current?.setOnline(nextOnline)
    if (!nextOnline) {
      toast.warning('已切換為離線模擬：安燈回報將暫存至離線佇列 (Offline Queue)')
    } else {
      const flushed = outboxCount
      setOutboxCount(0)
      toast.success(
        flushed > 0
          ? `網路已恢復連線：已自動重送 ${flushed} 筆離線安燈事件（冪等去重完成）`
          : '網路已恢復連線',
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
      note: '設備感測節拍異常掉拍',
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
      toast.success('已送出機台異常安燈（線上即時同步並標記於軌跡圖）')
    } catch (err) {
      if (err instanceof AdapterNetworkError) {
        setOutboxCount((c) => c + 1)
        toast.error('目前處於離線狀態：安燈事件已存入離線佇列並樂觀更新 UI')
      }
    }
  }

  function handleResetDemo() {
    const fresh = createDemoScenario()
    setLineState(fresh.state)
    setSimNow(fresh.simNow)
    toast.info('已重載早班 12:30 多機型真實軌跡範本')
  }

  return (
    <TooltipProvider>
      <div className="min-h-screen bg-background text-foreground p-6">
        <Toaster position="top-right" richColors />

        <div className="mx-auto max-w-6xl space-y-6">
          {/* 頂部看板標題與操作列 */}
          <header className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-4">
            <div>
              <div className="flex flex-wrap items-center gap-3">
                <h1 className="text-2xl font-bold tracking-tight">
                  IIoT 產線安燈看板（Andon Dashboard）
                </h1>
                <Badge variant={isOnline ? 'default' : 'destructive'}>
                  {isOnline ? 'ONLINE' : `OFFLINE · 待送 ${outboxCount} 筆`}
                </Badge>
                {lagIntervals.length > 0 && (
                  <Badge variant="destructive">掉拍警示 {lagIntervals.length} 區間</Badge>
                )}
              </div>
              <p className="text-sm text-muted-foreground mt-1 tabular-nums">
                產線 LINE-A1 · 生產日 {shift.businessDate} · {shift.label}（
                {formatLocalTime(shift.shiftStartTime)}–{formatLocalTime(shift.shiftEndTime)}）·
                模擬時間 {formatLocalTime(simNow)}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Select value={currentModelId} onValueChange={handleModelSelectChange}>
                <SelectTrigger className="w-[235px]" aria-label="切換生產機型與節拍">
                  <SelectValue placeholder="選擇生產機型" />
                </SelectTrigger>
                <SelectContent>
                  {PRODUCT_MODELS.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.name}（{m.defaultCycleSeconds}s · {calcUnitsPerHour(m.defaultCycleSeconds)}/h）
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {lineState.status === 'CHANGEOVER' && (
                <Button variant="default" onClick={handleCompleteChangeover}>
                  完成換線開線
                </Button>
              )}

              <Button
                variant={isOnline ? 'outline' : 'destructive'}
                onClick={handleToggleNetwork}
              >
                {isOnline ? '模擬網路斷線' : '恢復網路連線'}
              </Button>

              <Button variant="secondary" onClick={handleRaiseSampleAndon}>
                觸發機台異常
              </Button>

              <Button variant="outline" onClick={handleResetDemo}>
                重載範例
              </Button>

              <Button onClick={() => setHandoverOpen(true)}>換班交接摘要</Button>
            </div>
          </header>

          {/* 新版 3 張核心 KPI 卡片（取代舊版固定上限進度卡） */}
          <KpiCards metrics={kpi} shiftKey={shift.shiftKey} />

          {/* ECharts 6 分段生產軌跡圖 */}
          <Card>
            <CardHeader>
              <CardTitle>本班分段生產軌跡圖（Segmented Production Trajectory）</CardTitle>
              <CardDescription>
                X 軸固定整班 8 小時（HH:mm）；虛線為分段斜率累計目標與班末預估，實線為截至目前之實際累計產量；自動標記換線整備區間、換型轉折點、異常垂直線與掉拍區間
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ProductionTrajectoryChart
                shift={shift}
                points={trajectoryPoints}
                segments={segments}
                alerts={chartAlerts}
                simNow={simNow}
                theme="dark"
              />
            </CardContent>
          </Card>
        </div>

        {/* Dialog 1：班中換型二次確認（Q7-A：支援立即換型或進入換線整備） */}
        <Dialog
          open={pendingModelId !== null}
          onOpenChange={(open) => !open && setPendingModelId(null)}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>確認切換生產機型？</DialogTitle>
              <DialogDescription>
                目標機型：{pendingModel?.name ?? ''}（
                {pendingModel ? `${pendingModel.defaultCycleSeconds}s/件 · ${calcUnitsPerHour(pendingModel.defaultCycleSeconds)} 件/h` : ''}
                ）。系統將封存目前生產區段並從當下時間起套用新節拍，不回溯覆寫歷史區段。
              </DialogDescription>
            </DialogHeader>
            <DialogFooter className="gap-2 sm:gap-0">
              <Button variant="outline" onClick={() => setPendingModelId(null)}>
                取消
              </Button>
              <Button variant="secondary" onClick={() => confirmModelSwitch('CHANGEOVER')}>
                進入換線整備
              </Button>
              <Button onClick={() => confirmModelSwitch('IMMEDIATE')}>立即換型開線</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Dialog 2：換班交接摘要（含各分段機型產出明細） */}
        <Dialog open={handoverOpen} onOpenChange={setHandoverOpen}>
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle>
                換班交接摘要（{shift.label} → {nextShift.label}）
              </DialogTitle>
              <DialogDescription>
                生產日 {shift.businessDate} · 班別鍵 {shift.shiftKey} 分段結算預覽
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3 text-sm">
              <div className="grid grid-cols-2 gap-2">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">累計實際 / 目標</span>
                  <span className="font-semibold tabular-nums">
                    {previewSummary.totalActual.toLocaleString('en-US')} /{' '}
                    {previewSummary.totalTarget.toLocaleString('en-US')} 件
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">累計停機 / 換型</span>
                  <span className="font-semibold tabular-nums">
                    {formatDowntime(previewSummary.downtimeMs)} · {previewSummary.changeoverCount} 次
                  </span>
                </div>
              </div>
              <Separator />
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-muted-foreground">各區段生產明細</p>
                {previewSummary.segments.map((seg) => (
                  <div
                    key={seg.segmentId}
                    className="flex items-center justify-between rounded-md border border-border/60 px-3 py-1.5 text-xs tabular-nums"
                  >
                    <div>
                      <span className="font-medium text-foreground">
                        {formatLocalTime(seg.startTime)}–{formatLocalTime(seg.endTime)}
                      </span>
                      <span className="ml-2 text-muted-foreground">
                        {seg.kind === 'PRODUCTION'
                          ? `${seg.modelName} (${seg.cycleSeconds}s)`
                          : seg.kind === 'CHANGEOVER'
                            ? '換線整備'
                            : '待命中'}
                      </span>
                    </div>
                    <span className="font-medium">
                      {seg.kind === 'PRODUCTION' ? `${seg.actual} / ${seg.target} 件` : '目標 0 件'}
                    </span>
                  </div>
                ))}
              </div>
              <Separator />
              <div className="flex justify-between text-xs">
                <span className="text-muted-foreground">下一班接續</span>
                <span className="font-medium tabular-nums">
                  {nextShift.businessDate} {nextShift.label}（
                  {formatLocalTime(nextShift.shiftStartTime)}–{formatLocalTime(nextShift.shiftEndTime)}）
                </span>
              </div>
            </div>
            <DialogFooter>
              <Button onClick={() => setHandoverOpen(false)}>關閉摘要</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </TooltipProvider>
  )
}

export default App
