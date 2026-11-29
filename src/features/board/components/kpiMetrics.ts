import {
  calcDowntimeMs,
  getTotalActual,
  type LineState,
  type LineStatus,
} from '@/domain/lineStateMachine'
import {
  calcAchievementRate,
  calcCumulativeTarget,
  calcUnitsPerHour,
  type CycleSeconds,
} from '@/domain/trajectory'

export type AndonLampColor = 'emerald' | 'amber' | 'rose'

export interface KpiMetrics {
  status: LineStatus
  actual: number
  targetNow: number
  variance: number
  achievementRate: number | null
  modelName: string | null
  cycleSeconds: CycleSeconds | null
  unitsPerHour: number | null
  changeoverCount: number
  downtimeMs: number
  activeAlertCount: number
  stoppingAlertCount: number
  lamp: AndonLampColor
}

/** 格式化停機毫秒為防抖易讀文字（如 `15m 00s`、`1h 05m 02s`） */
export function formatDowntime(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(totalSec / 3600)
  const mins = Math.floor((totalSec % 3600) / 60)
  const secs = totalSec % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return hours > 0 ? `${hours}h ${pad(mins)}m ${pad(secs)}s` : `${mins}m ${pad(secs)}s`
}

function resolveDisplayModel(state: LineState): {
  modelName: string | null
  cycleSeconds: CycleSeconds | null
} {
  if (state.status === 'RUNNING') {
    return { modelName: state.current.modelName, cycleSeconds: state.current.cycleSeconds }
  }
  if (state.status === 'CHANGEOVER') {
    return { modelName: state.pending.modelName, cycleSeconds: state.pending.cycleSeconds }
  }
  // ALERT 或 SHIFT_ENDED 時回溯最近一個 PRODUCTION 區段顯示機型
  const lastProd = [...state.ctx.segments].reverse().find((s) => s.kind === 'PRODUCTION')
  if (lastProd?.modelName && lastProd.cycleSeconds) {
    return { modelName: lastProd.modelName, cycleSeconds: lastProd.cycleSeconds }
  }
  return { modelName: null, cycleSeconds: null }
}

/**
 * 依產線狀態與時間點推導新版 3 張 KPI 卡片所需指標：
 * 1. 截至目前累計（實際 / 軌跡目標與即時差值）
 * 2. 目前生產機型與區段節拍（含換型次數）
 * 3. 即時達成率與安燈燈號（emerald / amber / rose）與累計停機
 */
export function deriveKpiMetrics(state: LineState, simNow: number): KpiMetrics {
  const { ctx } = state
  const effectiveNow = state.status === 'SHIFT_ENDED' ? state.endedAt : simNow
  const actual = getTotalActual(ctx)
  const targetNow = calcCumulativeTarget(ctx.segments, effectiveNow)
  const variance = actual - targetNow
  const achievementRate = calcAchievementRate(actual, targetNow)
  const downtimeMs =
    state.status === 'SHIFT_ENDED' ? state.summary.downtimeMs : calcDowntimeMs(ctx, effectiveNow)
  const { modelName, cycleSeconds } = resolveDisplayModel(state)
  const unitsPerHour = cycleSeconds !== null ? calcUnitsPerHour(cycleSeconds) : null
  const activeAlertCount = ctx.activeAlerts.length
  const stoppingAlertCount = ctx.activeAlerts.filter((a) => a.stopsLine).length

  let lamp: AndonLampColor = 'emerald'
  if (state.status === 'ALERT' || stoppingAlertCount > 0) {
    lamp = 'rose'
  } else if (activeAlertCount > 0 || (achievementRate !== null && achievementRate < 0.95)) {
    lamp = 'amber'
  }

  return {
    status: state.status,
    actual,
    targetNow,
    variance,
    achievementRate,
    modelName,
    cycleSeconds,
    unitsPerHour,
    changeoverCount: ctx.changeoverCount,
    downtimeMs,
    activeAlertCount,
    stoppingAlertCount,
    lamp,
  }
}
