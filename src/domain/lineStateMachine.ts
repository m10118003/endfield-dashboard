/**
 * lineStateMachine — 產線 5 狀態機（Discriminated Union，純函式 reducer）。
 *
 * 狀態由班別脈絡（ShiftContext）推導：
 * - 至少一筆未解除且 stopsLine 的安燈 → ALERT（B1-A）
 * - 否則依「進行中區段」：STANDBY → STANDBY、PRODUCTION → RUNNING、CHANGEOVER → CHANGEOVER
 * - 班末（半開區間 at >= shiftEnd）→ SHIFT_ENDED，產出含各分段機型明細的 ShiftSummary
 *
 * 規則：
 * - 非法轉移一律回傳「原狀態參考」，方便 store 以參考相等判斷是否需要重繪。
 * - 安燈不切斷 PRODUCTION 區段 → 停線期間目標線照常爬升（Q8-A）。
 * - 事件時間不得早於上一個事件（不回溯歷史）且必須落在本班 [start, end)。
 * - 未解除安燈跨班帶入下一班（carriedOver: true），停機時間在班別邊界切斷。
 */
import { getNextShift, resolveShift, type ShiftInfo } from './shiftCalendar'
import {
  appendSegment,
  calcAchievementRate,
  calcSegmentTarget,
  findProductModel,
  isCycleSeconds,
  type ActualSample,
  type CycleSeconds,
  type ProductionSegment,
  type SegmentKind,
} from './trajectory'

// ─── 安燈異常 ──────────────────────────────────────────────────────────

export type AndonIssueCode =
  | 'LINE_STOP'
  | 'EQUIPMENT_FAULT'
  | 'MATERIAL_SHORTAGE'
  | 'QUALITY_HOLD'
  | 'CHANGEOVER_TOOLING'
  | 'SAFETY_EHS'

export type AndonSeverity = 'CRITICAL' | 'URGENT' | 'HIGH' | 'WARNING' | 'INFO'

export const ANDON_ISSUES: Readonly<
  Record<AndonIssueCode, { severity: AndonSeverity; defaultStopsLine: boolean }>
> = {
  LINE_STOP: { severity: 'CRITICAL', defaultStopsLine: true },
  EQUIPMENT_FAULT: { severity: 'CRITICAL', defaultStopsLine: true },
  MATERIAL_SHORTAGE: { severity: 'WARNING', defaultStopsLine: false },
  QUALITY_HOLD: { severity: 'HIGH', defaultStopsLine: false },
  CHANGEOVER_TOOLING: { severity: 'INFO', defaultStopsLine: true },
  SAFETY_EHS: { severity: 'URGENT', defaultStopsLine: true },
}

export interface ActiveAlert {
  alertId: string
  code: AndonIssueCode
  severity: AndonSeverity
  stopsLine: boolean
  raisedAt: number
  note?: string
  /** 由上一班帶入 */
  carriedOver: boolean
}

export interface AlertLogEntry {
  alertId: string
  code: AndonIssueCode
  raisedAt: number
  resolvedAt: number | null
  carriedOver: boolean
}

// ─── 脈絡與狀態 ────────────────────────────────────────────────────────

export interface ActiveModel {
  modelId: string
  modelName: string
  cycleSeconds: CycleSeconds
}

export interface ShiftContext {
  shift: ShiftInfo
  segments: ProductionSegment[]
  /** segmentId → 該段實際產量 */
  segmentActuals: Readonly<Record<string, number>>
  actualSeries: ActualSample[]
  activeAlerts: ActiveAlert[]
  alertLog: AlertLogEntry[]
  /** 已結算的停機毫秒（不含進行中的停線） */
  downtimeMs: number
  /** 目前停線起點；未停線為 null */
  lineStoppedSince: number | null
  changeoverCount: number
  /** 換線整備完成後要開線的機型 */
  pendingChange: ActiveModel | null
  /** 最後一個被接受事件的時間（防回溯） */
  lastEventAt: number
}

export interface SegmentSummary {
  segmentId: string
  kind: SegmentKind
  modelId: string | null
  modelName: string | null
  cycleSeconds: number | null
  startTime: number
  endTime: number
  target: number
  actual: number
}

export interface ShiftSummary {
  shiftKey: string
  shiftId: ShiftInfo['shiftId']
  businessDate: string
  startedAt: number
  endedAt: number
  /** 各分段機型產出明細 */
  segments: SegmentSummary[]
  totalActual: number
  totalTarget: number
  achievementRate: number | null
  downtimeMs: number
  /** 本班新觸發的安燈次數（不含上一班帶入） */
  alertCount: number
  changeoverCount: number
  carriedOverAlerts: ActiveAlert[]
}

export type LineState =
  | { status: 'STANDBY'; ctx: ShiftContext }
  | { status: 'RUNNING'; ctx: ShiftContext; current: ActiveModel }
  | { status: 'CHANGEOVER'; ctx: ShiftContext; pending: ActiveModel }
  | { status: 'ALERT'; ctx: ShiftContext; stoppingAlerts: ActiveAlert[] }
  | { status: 'SHIFT_ENDED'; ctx: ShiftContext; summary: ShiftSummary; endedAt: number }

export type LineStatus = LineState['status']

export type LineEvent =
  | { type: 'START_PRODUCTION'; at: number; modelId: string; cycleSeconds?: number }
  | {
      type: 'CHANGE_MODEL'
      at: number
      modelId: string
      cycleSeconds?: number
      mode: 'IMMEDIATE' | 'CHANGEOVER'
    }
  | { type: 'COMPLETE_CHANGEOVER'; at: number }
  | { type: 'PRODUCE'; at: number; quantity: number }
  | {
      type: 'RAISE_ALERT'
      at: number
      alertId: string
      code: AndonIssueCode
      stopsLine?: boolean
      note?: string
    }
  | { type: 'RESOLVE_ALERT'; at: number; alertId: string }
  | { type: 'TICK'; at: number }
  | { type: 'ADVANCE_SHIFT' }

/** 換班結算畫面顯示時間，之後自動進入下一班（Q3-A） */
export const SUMMARY_DISPLAY_MS = 10_000

export function assertNever(value: never): never {
  throw new Error(`Unexpected value: ${JSON.stringify(value)}`)
}

// ─── 選擇器 ────────────────────────────────────────────────────────────

export function getTotalActual(ctx: ShiftContext): number {
  return Object.values(ctx.segmentActuals).reduce((a, b) => a + b, 0)
}

/** 截至 at 的停機總時長（含進行中的停線） */
export function calcDowntimeMs(ctx: ShiftContext, at: number): number {
  const ongoing = ctx.lineStoppedSince === null ? 0 : Math.max(0, at - ctx.lineStoppedSince)
  return ctx.downtimeMs + ongoing
}

// ─── 建構 ──────────────────────────────────────────────────────────────

function segmentId(ctx: Pick<ShiftContext, 'shift' | 'segments'>): string {
  return `${ctx.shift.shiftKey}#${ctx.segments.length + 1}`
}

function deriveState(ctx: ShiftContext): LineState {
  const stoppingAlerts = ctx.activeAlerts.filter((a) => a.stopsLine)
  if (stoppingAlerts.length > 0) return { status: 'ALERT', ctx, stoppingAlerts }
  const open = ctx.segments.at(-1)
  if (open?.kind === 'PRODUCTION' && open.modelId && open.modelName && open.cycleSeconds) {
    return {
      status: 'RUNNING',
      ctx,
      current: { modelId: open.modelId, modelName: open.modelName, cycleSeconds: open.cycleSeconds },
    }
  }
  if (open?.kind === 'CHANGEOVER' && ctx.pendingChange) {
    return { status: 'CHANGEOVER', ctx, pending: ctx.pendingChange }
  }
  return { status: 'STANDBY', ctx }
}

function newContext(shift: ShiftInfo, carried: ActiveAlert[] = []): ShiftContext {
  const start = shift.shiftStartTime
  const base = { shift, segments: [] as ProductionSegment[] }
  return {
    ...base,
    segments: [{ id: segmentId(base), kind: 'STANDBY', startTime: start, endTime: null }],
    segmentActuals: {},
    actualSeries: [],
    activeAlerts: carried,
    alertLog: carried.map((a) => ({
      alertId: a.alertId,
      code: a.code,
      raisedAt: a.raisedAt,
      resolvedAt: null,
      carriedOver: true,
    })),
    downtimeMs: 0,
    lineStoppedSince: carried.some((a) => a.stopsLine) ? start : null,
    changeoverCount: 0,
    pendingChange: null,
    lastEventAt: start,
  }
}

/** 新班別：從 STANDBY（未開班待命）開始 */
export function createShiftState(shift: ShiftInfo, carried: ActiveAlert[] = []): LineState {
  return deriveState(newContext(shift, carried))
}

function resolveModel(modelId: string, cycleOverride?: number): ActiveModel | null {
  const model = findProductModel(modelId)
  if (!model) return null
  if (cycleOverride !== undefined && !isCycleSeconds(cycleOverride)) return null
  return {
    modelId: model.id,
    modelName: model.name,
    cycleSeconds: (cycleOverride as CycleSeconds | undefined) ?? model.defaultCycleSeconds,
  }
}

function openProduction(ctx: ShiftContext, model: ActiveModel, at: number): ProductionSegment[] {
  return appendSegment(
    ctx.segments,
    { id: segmentId(ctx), kind: 'PRODUCTION', ...model },
    at,
  )
}

// ─── 結算 ──────────────────────────────────────────────────────────────

export function buildShiftSummary(ctx: ShiftContext, endedAt: number): ShiftSummary {
  const segments: SegmentSummary[] = ctx.segments.map((seg) => {
    const endTime = seg.endTime ?? endedAt
    return {
      segmentId: seg.id,
      kind: seg.kind,
      modelId: seg.modelId ?? null,
      modelName: seg.modelName ?? null,
      cycleSeconds: seg.cycleSeconds ?? null,
      startTime: seg.startTime,
      endTime,
      target: calcSegmentTarget(seg, endTime),
      actual: ctx.segmentActuals[seg.id] ?? 0,
    }
  })
  const totalActual = segments.reduce((s, x) => s + x.actual, 0)
  const totalTarget = segments.reduce((s, x) => s + x.target, 0)
  return {
    shiftKey: ctx.shift.shiftKey,
    shiftId: ctx.shift.shiftId,
    businessDate: ctx.shift.businessDate,
    startedAt: ctx.shift.shiftStartTime,
    endedAt,
    segments,
    totalActual,
    totalTarget,
    achievementRate: calcAchievementRate(totalActual, totalTarget),
    downtimeMs: calcDowntimeMs(ctx, endedAt),
    alertCount: ctx.alertLog.filter((e) => !e.carriedOver).length,
    changeoverCount: ctx.changeoverCount,
    carriedOverAlerts: ctx.activeAlerts,
  }
}

function endShift(ctx: ShiftContext): LineState {
  const endedAt = ctx.shift.shiftEndTime
  const summary = buildShiftSummary(ctx, endedAt)
  const finalCtx: ShiftContext = {
    ...ctx,
    segments: ctx.segments.map((s) => (s.endTime === null ? { ...s, endTime: endedAt } : s)),
    downtimeMs: summary.downtimeMs,
    lineStoppedSince: null,
    lastEventAt: endedAt,
  }
  return { status: 'SHIFT_ENDED', ctx: finalCtx, summary, endedAt }
}

// ─── Reducer ───────────────────────────────────────────────────────────

function isAcceptableTime(ctx: ShiftContext, at: number): boolean {
  return Number.isFinite(at) && at >= ctx.lastEventAt && at < ctx.shift.shiftEndTime
}

export function transition(state: LineState, event: LineEvent): LineState {
  if (event.type === 'ADVANCE_SHIFT') {
    if (state.status !== 'SHIFT_ENDED') return state
    const carried = state.ctx.activeAlerts.map((a) => ({ ...a, carriedOver: true }))
    return createShiftState(getNextShift(state.ctx.shift), carried)
  }
  if (state.status === 'SHIFT_ENDED') return state

  const { ctx } = state

  if (event.type === 'TICK') {
    return event.at >= ctx.shift.shiftEndTime ? endShift(ctx) : state
  }
  // 時間防呆放在各 case 內，未知事件型別仍會落到 assertNever
  const at = event.at
  const timeOk = isAcceptableTime(ctx, at)

  switch (event.type) {
    case 'START_PRODUCTION': {
      if (!timeOk) return state
      if (state.status !== 'STANDBY') return state
      const model = resolveModel(event.modelId, event.cycleSeconds)
      if (!model) return state
      return deriveState({ ...ctx, segments: openProduction(ctx, model, at), lastEventAt: at })
    }

    case 'CHANGE_MODEL': {
      if (!timeOk) return state
      if (state.status !== 'RUNNING') return state
      const model = resolveModel(event.modelId, event.cycleSeconds)
      if (!model) return state
      if (model.modelId === state.current.modelId && model.cycleSeconds === state.current.cycleSeconds) {
        return state
      }
      const base = { ...ctx, changeoverCount: ctx.changeoverCount + 1, lastEventAt: at }
      if (event.mode === 'IMMEDIATE') {
        return deriveState({ ...base, segments: openProduction(ctx, model, at) })
      }
      return deriveState({
        ...base,
        segments: appendSegment(ctx.segments, { id: segmentId(ctx), kind: 'CHANGEOVER' }, at),
        pendingChange: model,
      })
    }

    case 'COMPLETE_CHANGEOVER': {
      if (!timeOk) return state
      if (state.status !== 'CHANGEOVER') return state
      return deriveState({
        ...ctx,
        segments: openProduction(ctx, state.pending, at),
        pendingChange: null,
        lastEventAt: at,
      })
    }

    case 'PRODUCE': {
      if (!timeOk) return state
      if (state.status !== 'RUNNING') return state
      const quantity = Math.floor(event.quantity)
      if (!Number.isFinite(quantity) || quantity <= 0) return state
      const seg = ctx.segments.at(-1) as ProductionSegment
      const current = ctx.segmentActuals[seg.id] ?? 0
      // 前端防呆：每段實際產量不超過該段物理最大產能（真實上限由後端控管）
      const nextSegActual = Math.min(current + quantity, calcSegmentTarget(seg, at))
      const segmentActuals = { ...ctx.segmentActuals, [seg.id]: Math.max(current, nextSegActual) }
      const next: ShiftContext = { ...ctx, segmentActuals, lastEventAt: at }
      return deriveState({
        ...next,
        actualSeries: [...ctx.actualSeries, { timestamp: at, cumulative: getTotalActual(next) }],
      })
    }

    case 'RAISE_ALERT': {
      if (!timeOk) return state
      if (ctx.activeAlerts.some((a) => a.alertId === event.alertId)) return state
      const issue = ANDON_ISSUES[event.code]
      const alert: ActiveAlert = {
        alertId: event.alertId,
        code: event.code,
        severity: issue.severity,
        stopsLine: event.stopsLine ?? issue.defaultStopsLine,
        raisedAt: at,
        carriedOver: false,
        ...(event.note !== undefined ? { note: event.note } : {}),
      }
      return deriveState({
        ...ctx,
        activeAlerts: [...ctx.activeAlerts, alert],
        alertLog: [
          ...ctx.alertLog,
          { alertId: alert.alertId, code: alert.code, raisedAt: at, resolvedAt: null, carriedOver: false },
        ],
        lineStoppedSince: alert.stopsLine && ctx.lineStoppedSince === null ? at : ctx.lineStoppedSince,
        lastEventAt: at,
      })
    }

    case 'RESOLVE_ALERT': {
      if (!timeOk) return state
      if (!ctx.activeAlerts.some((a) => a.alertId === event.alertId)) return state
      const activeAlerts = ctx.activeAlerts.filter((a) => a.alertId !== event.alertId)
      const stillStopped = activeAlerts.some((a) => a.stopsLine)
      const closeStop = !stillStopped && ctx.lineStoppedSince !== null
      return deriveState({
        ...ctx,
        activeAlerts,
        alertLog: ctx.alertLog.map((e) =>
          e.alertId === event.alertId && e.resolvedAt === null ? { ...e, resolvedAt: at } : e,
        ),
        downtimeMs: closeStop ? calcDowntimeMs(ctx, at) : ctx.downtimeMs,
        lineStoppedSince: closeStop ? null : ctx.lineStoppedSince,
        lastEventAt: at,
      })
    }

    default:
      return assertNever(event)
  }
}

// ─── 追趕（抗分頁休眠） ────────────────────────────────────────────────

export interface CatchUpResult {
  state: LineState
  /** 追趕過程中結算的班別（依時間順序） */
  summaries: ShiftSummary[]
}

/**
 * 分頁休眠後回到前景：逐班結算直到追上 simNow。
 * 結算畫面顯示 SUMMARY_DISPLAY_MS 後自動進入下一班（Q3-A）。
 */
export function catchUp(state: LineState, simNow: number): CatchUpResult {
  const summaries: ShiftSummary[] = []
  let current = state
  for (;;) {
    if (current.status !== 'SHIFT_ENDED') {
      if (simNow < current.ctx.shift.shiftEndTime) break
      current = transition(current, { type: 'TICK', at: current.ctx.shift.shiftEndTime })
      if (current.status === 'SHIFT_ENDED') summaries.push(current.summary)
    } else {
      if (simNow < current.endedAt + SUMMARY_DISPLAY_MS) break
      current = transition(current, { type: 'ADVANCE_SHIFT' })
    }
  }
  return { state: current, summaries }
}

// ─── Demo 範本（Q9-A） ─────────────────────────────────────────────────

/**
 * 早班 12:30 多機型真實軌跡範本：
 * 08:00–08:25 延遲開班 → GX Eagle 10s（95%）→ 11:20–11:30 換線 → Red AXS 15s（90%）
 * ＋ 11:50–12:05 機台異常停線 ＋ 12:15 品質預警（未停線、未解除）。
 */
export function createDemoScenario(businessDate = '2026-11-30'): {
  state: LineState
  simNow: number
} {
  const t = (hhmm: string) => Date.parse(`${businessDate}T${hhmm}:00.000+08:00`)
  const shift = resolveShift(t('08:00'))
  const FIVE_MIN = 5 * 60_000
  const events: LineEvent[] = [{ type: 'START_PRODUCTION', at: t('08:25'), modelId: 'GX-EAGLE-TRANS' }]
  for (let at = t('08:30'); at <= t('11:20'); at += FIVE_MIN) {
    events.push({ type: 'PRODUCE', at, quantity: 28 })
  }
  events.push(
    { type: 'CHANGE_MODEL', at: t('11:20'), modelId: 'RED-AXS-RD', mode: 'CHANGEOVER' },
    { type: 'COMPLETE_CHANGEOVER', at: t('11:30') },
  )
  for (let at = t('11:35'); at <= t('11:45'); at += FIVE_MIN) {
    events.push({ type: 'PRODUCE', at, quantity: 18 })
  }
  events.push(
    { type: 'RAISE_ALERT', at: t('11:50'), alertId: 'demo-eq-1', code: 'EQUIPMENT_FAULT' },
    { type: 'RESOLVE_ALERT', at: t('12:05'), alertId: 'demo-eq-1' },
  )
  for (let at = t('12:10'); at <= t('12:30'); at += FIVE_MIN) {
    events.push({ type: 'PRODUCE', at, quantity: 18 })
    if (at === t('12:15')) {
      events.push({ type: 'RAISE_ALERT', at, alertId: 'demo-qh-1', code: 'QUALITY_HOLD' })
    }
  }
  const state = events.reduce(transition, createShiftState(shift))
  return { state, simNow: t('12:30') }
}
