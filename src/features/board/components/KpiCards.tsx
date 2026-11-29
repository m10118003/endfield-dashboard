import { Activity, AlertTriangle, Clock, Cpu, Info, Layers, Repeat } from 'lucide-react'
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

const STATUS_LABELS: Readonly<Record<LineStatus, { text: string; badgeClass: string }>> = {
  STANDBY: {
    text: '待命中 STANDBY',
    badgeClass: 'border-slate-500/40 bg-slate-500/15 text-slate-300',
  },
  RUNNING: {
    text: '生產中 PRODUCTION',
    badgeClass: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-400',
  },
  CHANGEOVER: {
    text: '換線整備 CHANGEOVER',
    badgeClass: 'border-amber-400/40 bg-amber-400/15 text-amber-300',
  },
  ALERT: {
    text: '異常停線 ALERT',
    badgeClass: 'border-rose-500/50 bg-rose-500/20 text-rose-400',
  },
  SHIFT_ENDED: {
    text: '本班已結算',
    badgeClass: 'border-sky-500/40 bg-sky-500/15 text-sky-300',
  },
}

const LAMP_STYLES: Readonly<
  Record<
    AndonLampColor,
    { label: string; dotClass: string; textClass: string; ringClass: string }
  >
> = {
  emerald: {
    label: '正常達標',
    dotClass: 'bg-emerald-500 shadow-[0_0_10px_rgba(16,185,129,0.7)]',
    textClass: 'text-emerald-400',
    ringClass: 'border-emerald-500/30',
  },
  amber: {
    label: '落後 / 預警',
    dotClass: 'bg-amber-400 shadow-[0_0_10px_rgba(251,191,36,0.7)]',
    textClass: 'text-amber-400',
    ringClass: 'border-amber-400/40',
  },
  rose: {
    label: '異常停線',
    dotClass: 'bg-rose-500 animate-pulse shadow-[0_0_12px_rgba(244,63,94,0.85)]',
    textClass: 'text-rose-400',
    ringClass: 'border-rose-500/50',
  },
}

export function KpiCards({ metrics, shiftKey }: KpiCardsProps) {
  const statusInfo = STATUS_LABELS[metrics.status]
  const lampInfo = LAMP_STYLES[metrics.lamp]

  const varianceSign = metrics.variance > 0 ? '+' : ''
  const varianceColor =
    metrics.variance >= 0
      ? 'text-emerald-400'
      : metrics.lamp === 'rose'
        ? 'text-rose-400'
        : 'text-amber-400'

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
      {/* KPI 1：截至目前累計（實際 / 軌跡目標） */}
      <Card>
        <CardHeader className="pb-2">
          <div className="flex items-center justify-between gap-2">
            <CardDescription className="flex items-center gap-1.5">
              <Layers className="size-3.5" />
              <span>截至目前累計（實際 / 軌跡目標）</span>
            </CardDescription>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  className="text-muted-foreground hover:text-foreground transition-colors"
                  aria-label="分段軌跡目標說明"
                >
                  <Info className="size-3.5" />
                </button>
              </TooltipTrigger>
              <TooltipContent side="top" className="max-w-xs">
                目標值由各生產區段依當下機型節拍分段累加，待命與換線整備期間不計增量。
              </TooltipContent>
            </Tooltip>
          </div>
          <CardTitle className="flex items-baseline gap-2 text-3xl font-bold tracking-tight tabular-nums">
            <span>{metrics.actual.toLocaleString('en-US')}</span>
            <span className="text-base font-normal text-muted-foreground">
              / {metrics.targetNow.toLocaleString('en-US')} 件
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2.5">
          <Separator />
          <div className="flex items-center justify-between text-xs">
            <span className="text-muted-foreground">即時差值（實際 − 目標）</span>
            <span className={`font-semibold tabular-nums ${varianceColor}`}>
              {varianceSign}
              {metrics.variance.toLocaleString('en-US')} 件
            </span>
          </div>
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>班別鍵值</span>
            <code className="font-mono text-foreground">{shiftKey}</code>
          </div>
        </CardContent>
      </Card>

      {/* KPI 2：目前生產機型與區段節拍 */}
      <Card>
        <CardHeader className="pb-2">
          <div className="flex items-center justify-between gap-2">
            <CardDescription className="flex items-center gap-1.5">
              <Cpu className="size-3.5" />
              <span>目前生產機型與區段節拍</span>
            </CardDescription>
            <Badge variant="outline" className={`text-[11px] ${statusInfo.badgeClass}`}>
              {statusInfo.text}
            </Badge>
          </div>
          <CardTitle className="truncate text-2xl font-bold tracking-tight">
            {metrics.modelName ?? '待命（尚未開班）'}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2.5">
          <Separator />
          <div className="flex items-center justify-between text-xs">
            <span className="text-muted-foreground">當前區段節拍</span>
            <span className="font-semibold tabular-nums">
              {metrics.cycleSeconds !== null && metrics.unitsPerHour !== null
                ? `${metrics.cycleSeconds}s/件 · ${metrics.unitsPerHour} 件/h`
                : '—'}
            </span>
          </div>
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span className="flex items-center gap-1">
              <Repeat className="size-3" />
              本班已換型次數
            </span>
            <span className="font-semibold text-foreground tabular-nums">
              {metrics.changeoverCount} 次
            </span>
          </div>
        </CardContent>
      </Card>

      {/* KPI 3：即時達成率與安燈燈號 */}
      <Card className={lampInfo.ringClass}>
        <CardHeader className="pb-2">
          <div className="flex items-center justify-between gap-2">
            <CardDescription className="flex items-center gap-1.5">
              <Activity className="size-3.5" />
              <span>即時達成率與安燈燈號</span>
            </CardDescription>
            <div className="flex items-center gap-1.5 text-xs font-semibold">
              <span className={`inline-block size-2.5 rounded-full ${lampInfo.dotClass}`} />
              <span className={lampInfo.textClass}>{lampInfo.label}</span>
            </div>
          </div>
          <CardTitle className={`text-3xl font-bold tracking-tight tabular-nums ${lampInfo.textClass}`}>
            {metrics.achievementRate === null
              ? '—'
              : `${(metrics.achievementRate * 100).toFixed(1)}%`}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-2.5">
          <Separator />
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-1 text-muted-foreground">
              <Clock className="size-3" />
              本班累計停機
            </span>
            <span className="font-semibold tabular-nums">{formatDowntime(metrics.downtimeMs)}</span>
          </div>
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span className="flex items-center gap-1">
              <AlertTriangle className="size-3" />
              未解除異常
            </span>
            <span className="font-semibold text-foreground tabular-nums">
              {metrics.activeAlertCount} 筆
              {metrics.stoppingAlertCount > 0 ? `（含停線 ${metrics.stoppingAlertCount}）` : ''}
            </span>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
