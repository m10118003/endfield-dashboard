import {
  ANDON_ISSUES,
  catchUp,
  createDemoScenario,
  getTotalActual,
  transition,
  type AndonIssueCode,
  type LineState,
  type ShiftSummary,
} from '@/domain/lineStateMachine'
import {
  createClock,
  getSimNow,
  jumpTo,
  setSpeed,
  type ClockState,
  type SimSpeed,
} from '@/domain/simClock'
import { PRODUCT_MODELS, calcCumulativeTarget } from '@/domain/trajectory'
import { MockProductionAdapter } from '@/services/adapters/mockProductionAdapter'
import { createIdempotencyKey } from '@/services/offline/idempotency'
import { OfflineQueue, type OutboxItem } from '@/services/offline/offlineQueue'
import { getBrowserStorage, type StorageLike } from '@/services/offline/safeStorage'
import type { AndonReport } from '@/services/productionAdapter'
import { MockServer } from '@/services/simulator/mockServer'
import { BroadcastChannelTransport } from '@/services/sync/broadcastChannelTransport'
import { isNewerLww, type LwwStamp, type SyncEnvelope } from '@/services/sync/messages'
import type { ChannelFactory, SyncTransport } from '@/services/sync/syncTransport'

export type AppRole = 'operator' | 'board'

export interface AndonStoreSnapshot {
  role: AppRole
  clock: ClockState
  simNow: number
  lineState: LineState
  isOnline: boolean
  outboxItems: readonly OutboxItem[]
  lastSummary: ShiftSummary | null
  countdownSeconds: number | null
}

export interface RaiseAlertInput {
  code: AndonIssueCode
  stopsLine?: boolean
  stationId?: string
  note?: string
}

export interface AndonStoreOptions {
  role: AppRole
  lineId?: string
  storage?: StorageLike
  server?: MockServer
  channelFactory?: ChannelFactory
  realNow?: () => number
  tickIntervalMs?: number
  autoStart?: boolean
}

export class AndonStore {
  readonly lineId: string
  readonly role: AppRole

  private readonly realNow: () => number
  private readonly channelFactory?: ChannelFactory
  private readonly tickIntervalMs: number
  private readonly autoStart: boolean
  private readonly adapter: MockProductionAdapter
  private readonly queue: OfflineQueue
  private transport: SyncTransport | null = null
  private readonly listeners = new Set<() => void>()

  private clock: ClockState
  private simNow: number
  private lineState: LineState
  private isOnline = true
  private outboxItems: readonly OutboxItem[] = []
  private lastSummary: ShiftSummary | null = null
  private countdownSeconds: number | null = null
  private preCountdownSpeed: SimSpeed | null = null
  private lww: LwwStamp
  private lastProduceAt: number
  private snapshot: AndonStoreSnapshot

  private tickTimer: ReturnType<typeof setInterval> | null = null
  private detachAutoFlush: (() => void) | null = null
  private detachTransport: (() => void) | null = null
  private detachQueue: (() => void) | null = null
  private detachVisibility: (() => void) | null = null
  private connected = false

  constructor(options: AndonStoreOptions) {
    this.role = options.role
    this.lineId = options.lineId ?? 'LINE-A1'
    this.realNow = options.realNow ?? (() => Date.now())
    this.channelFactory = options.channelFactory
    this.tickIntervalMs = options.tickIntervalMs ?? 1000
    this.autoStart = options.autoStart ?? true

    const storage = options.storage ?? getBrowserStorage()
    const demo = createDemoScenario()
    const nowReal = this.realNow()

    this.clock = createClock(demo.simNow, nowReal, 1)
    this.simNow = demo.simNow
    this.lineState = demo.state
    this.lastProduceAt = demo.simNow

    const server = options.server ?? new MockServer({ storage })
    this.adapter = new MockProductionAdapter({
      server,
      simNow: this.simNow,
      online: true,
    })

    this.lww = { sentAt: 0, senderId: createIdempotencyKey('tab') }

    this.queue = new OfflineQueue({
      adapter: this.adapter,
      storage,
      now: this.realNow,
      onSynced: (item) => {
        // 伺服端接受並去重後，透過 andon:data 推播 SERVER_EVENT 給其他分頁
        this.transport?.sendData('SERVER_EVENT', { report: item.payload })
      },
    })
    this.outboxItems = this.queue.getItems()
    this.snapshot = this.buildSnapshot()

    // 預設立即連線（單元測試與非 effect 場景）；React StrictMode 可透過 connect()/disconnect() 安全重連
    this.connect(this.autoStart)
  }

  private buildSnapshot(): AndonStoreSnapshot {
    return {
      role: this.role,
      clock: this.clock,
      simNow: this.simNow,
      lineState: this.lineState,
      isOnline: this.isOnline,
      outboxItems: this.outboxItems,
      lastSummary: this.lastSummary,
      countdownSeconds: this.countdownSeconds,
    }
  }

  private emit(): void {
    this.snapshot = this.buildSnapshot()
    for (const listener of this.listeners) {
      listener()
    }
  }

  private nextLww(): LwwStamp {
    const stamp: LwwStamp = {
      sentAt: Math.max(this.realNow(), this.lww.sentAt + 1),
      senderId: this.transport?.senderId ?? this.lww.senderId,
    }
    this.lww = stamp
    return stamp
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getSnapshot = (): AndonStoreSnapshot => {
    return this.snapshot
  }

  /** 建立傳輸通道、佇列監聽與計時器（可重複呼叫以相容 React 19 StrictMode 雙重 effect） */
  connect(startTimer = true): void {
    if (this.connected) {
      if (startTimer) this.start(this.tickIntervalMs)
      return
    }
    this.connected = true

    this.transport = new BroadcastChannelTransport({
      readOnly: this.role === 'board',
      ...(this.channelFactory ? { channelFactory: this.channelFactory } : {}),
      now: this.realNow,
    })
    this.transport.setDataOnline(this.isOnline)

    this.detachQueue = this.queue.subscribe((items) => {
      this.outboxItems = items
      this.emit()
    })
    this.detachTransport = this.transport.subscribe((env) => this.handleEnvelope(env))
    this.detachAutoFlush = this.queue.attachAutoFlush()

    // 新分頁開啟或重連時主動發送 HELLO 請求最新狀態快照
    this.transport.sendControl('HELLO', { role: this.role })

    if (startTimer) {
      this.start(this.tickIntervalMs)
    }
  }

  start(intervalMs = 1000): void {
    if (!this.connected || this.tickTimer !== null) return
    this.tickTimer = setInterval(() => this.tick(), intervalMs)

    if (typeof document !== 'undefined' && !this.detachVisibility) {
      const onVisibility = () => {
        if (document.visibilityState === 'visible') {
          this.tick()
          if (this.isOnline) void this.flushOutbox()
        }
      }
      document.addEventListener('visibilitychange', onVisibility)
      this.detachVisibility = () => document.removeEventListener('visibilitychange', onVisibility)
    }
  }

  stop(): void {
    if (this.tickTimer !== null) {
      clearInterval(this.tickTimer)
      this.tickTimer = null
    }
  }

  /** 斷開通道與計時器（保留 React useSyncExternalStore 訂閱，支援 StrictMode 重新 connect） */
  disconnect(): void {
    if (!this.connected) return
    this.connected = false
    this.stop()
    this.detachVisibility?.()
    this.detachVisibility = null
    this.detachAutoFlush?.()
    this.detachAutoFlush = null
    this.detachTransport?.()
    this.detachTransport = null
    this.detachQueue?.()
    this.detachQueue = null
    this.transport?.close()
    this.transport = null
  }

  dispose(): void {
    this.disconnect()
    this.listeners.clear()
  }

  /** 時間戳驅動 tick：只計算新 simNow、補計量與 catchUp，抗背景節流漂移 */
  tick(nowReal: number = this.realNow()): void {
    if (!this.connected) return
    const nextSimNow = getSimNow(this.clock, nowReal)
    this.simNow = nextSimNow
    this.adapter.setSimNow(nextSimNow)

    // 運作中時依真實經過秒數與節拍推導新增實際產量（96% 穩定效率）
    if (
      this.lineState.status === 'RUNNING' &&
      nextSimNow > this.lastProduceAt &&
      nextSimNow < this.lineState.ctx.shift.shiftEndTime
    ) {
      const elapsedSec = (nextSimNow - this.lastProduceAt) / 1000
      const cycle = this.lineState.current.cycleSeconds
      const produced = Math.floor((elapsedSec / cycle) * 0.96)
      if (produced > 0) {
        this.lineState = transition(this.lineState, {
          type: 'PRODUCE',
          at: nextSimNow,
          quantity: produced,
        })
        this.lastProduceAt = nextSimNow
      }
    }

    const prevStatus = this.lineState.status
    const { state: caughtUp, summaries } = catchUp(this.lineState, nextSimNow)
    this.lineState = caughtUp
    if (summaries.length > 0) {
      this.lastSummary = summaries.at(-1) ?? this.lastSummary
    }

    // 換班倒數結束進入 SHIFT_ENDED 時還原原倍率
    if (this.preCountdownSpeed !== null) {
      if (this.lineState.status === 'SHIFT_ENDED' || prevStatus !== this.lineState.status) {
        this.clock = setSpeed(this.clock, this.preCountdownSpeed, nowReal)
        this.preCountdownSpeed = null
        this.countdownSeconds = null
      } else {
        const remainingMs = Math.max(0, this.lineState.ctx.shift.shiftEndTime - nextSimNow)
        this.countdownSeconds = Math.ceil(remainingMs / 1000)
      }
    }

    this.emit()
  }

  dismissSummary(): void {
    if (this.lastSummary === null) return
    this.lastSummary = null
    this.emit()
  }

  // ─── 現場操作（操作端） ──────────────────────────────────────────────

  async raiseAlert(input: RaiseAlertInput): Promise<AndonReport> {
    const at = Math.min(
      Math.max(this.simNow, this.lineState.ctx.lastEventAt),
      this.lineState.ctx.shift.shiftEndTime - 1,
    )
    const alertId = createIdempotencyKey('alert')
    const idempotencyKey = createIdempotencyKey('idem')
    const stopsLine = input.stopsLine ?? ANDON_ISSUES[input.code].defaultStopsLine

    const currentModel =
      this.lineState.status === 'RUNNING'
        ? this.lineState.current.modelName
        : this.lineState.status === 'CHANGEOVER'
          ? this.lineState.pending.modelName
          : null

    const report: AndonReport = {
      idempotencyKey,
      alertId,
      action: 'RAISE',
      code: input.code,
      stopsLine,
      lineId: this.lineId,
      stationId: input.stationId ?? 'ST-03',
      occurredAt: at,
      shiftKey: this.lineState.ctx.shift.shiftKey,
      modelName: currentModel,
      actualCount: getTotalActual(this.lineState.ctx),
      targetCount: calcCumulativeTarget(this.lineState.ctx.segments, at),
      ...(input.note?.trim() ? { note: input.note.trim() } : {}),
    }

    // 1. 樂觀更新本地狀態機
    this.lineState = transition(this.lineState, {
      type: 'RAISE_ALERT',
      at,
      alertId,
      code: input.code,
      stopsLine,
      ...(report.note !== undefined ? { note: report.note } : {}),
    })
    this.emit()

    // 2. 寫入離線佇列並嘗試補傳（線上立即同步，離線保留於 outbox）
    this.queue.enqueue(report)
    if (this.isOnline) {
      await this.queue.flush(this.realNow())
    }
    return report
  }

  async resolveAlert(alertId: string): Promise<AndonReport | null> {
    const active = this.lineState.ctx.activeAlerts.find((a) => a.alertId === alertId)
    if (!active) return null

    const at = Math.min(
      Math.max(this.simNow, this.lineState.ctx.lastEventAt),
      this.lineState.ctx.shift.shiftEndTime - 1,
    )
    const report: AndonReport = {
      idempotencyKey: createIdempotencyKey('idem'),
      alertId,
      action: 'RESOLVE',
      code: active.code,
      stopsLine: active.stopsLine,
      lineId: this.lineId,
      stationId: 'ST-03',
      occurredAt: at,
      shiftKey: this.lineState.ctx.shift.shiftKey,
      actualCount: getTotalActual(this.lineState.ctx),
      targetCount: calcCumulativeTarget(this.lineState.ctx.segments, at),
    }

    this.lineState = transition(this.lineState, {
      type: 'RESOLVE_ALERT',
      at,
      alertId,
    })
    this.lastProduceAt = at
    this.emit()

    this.queue.enqueue(report)
    if (this.isOnline) {
      await this.queue.flush(this.realNow())
    }
    return report
  }

  /** 離線時停用控制指令（決策 D9） */
  switchModel(modelId: string, mode: 'IMMEDIATE' | 'CHANGEOVER'): boolean {
    if (!this.isOnline) return false
    const at = Math.min(
      Math.max(this.simNow, this.lineState.ctx.lastEventAt),
      this.lineState.ctx.shift.shiftEndTime - 1,
    )
    const next =
      this.lineState.status === 'STANDBY'
        ? transition(this.lineState, { type: 'START_PRODUCTION', at, modelId })
        : transition(this.lineState, { type: 'CHANGE_MODEL', at, modelId, mode })

    if (next === this.lineState) return false
    this.lineState = next
    this.lastProduceAt = at
    const lww = this.nextLww()
    this.transport?.sendControl('LINE_STATE_UPDATED', {
      lineState: this.lineState,
      clock: this.clock,
      lww,
    })
    this.emit()
    return true
  }

  completeChangeover(): boolean {
    if (!this.isOnline || this.lineState.status !== 'CHANGEOVER') return false
    const at = Math.min(
      Math.max(this.simNow, this.lineState.ctx.lastEventAt),
      this.lineState.ctx.shift.shiftEndTime - 1,
    )
    const next = transition(this.lineState, { type: 'COMPLETE_CHANGEOVER', at })
    if (next === this.lineState) return false
    this.lineState = next
    this.lastProduceAt = at
    const lww = this.nextLww()
    this.transport?.sendControl('LINE_STATE_UPDATED', {
      lineState: this.lineState,
      clock: this.clock,
      lww,
    })
    this.emit()
    return true
  }

  async flushOutbox(): Promise<number> {
    return this.queue.flush(this.realNow())
  }

  async retryFailedOutbox(idempotencyKey?: string): Promise<number> {
    this.queue.retryFailed(idempotencyKey)
    if (!this.isOnline) return 0
    return this.queue.flush(this.realNow())
  }

  // ─── Simulator 控制動作 ──────────────────────────────────────────────

  setSpeed(speed: SimSpeed): void {
    const nowReal = this.realNow()
    this.clock = setSpeed(this.clock, speed, nowReal)
    this.simNow = getSimNow(this.clock, nowReal)
    const lww = this.nextLww()
    this.transport?.sendControl('CLOCK_UPDATED', { clock: this.clock, lww })
    this.emit()
  }

  loadDemoScenario(): void {
    const nowReal = this.realNow()
    const demo = createDemoScenario()
    this.clock = createClock(demo.simNow, nowReal, this.clock.speed)
    this.simNow = demo.simNow
    this.lineState = demo.state
    this.lastProduceAt = demo.simNow
    this.lastSummary = null
    this.countdownSeconds = null
    this.preCountdownSpeed = null
    const lww = this.nextLww()
    this.transport?.sendControl('LINE_STATE_UPDATED', {
      lineState: this.lineState,
      clock: this.clock,
      lww,
    })
    this.emit()
  }

  /**
   * 一鍵模擬班中換型：依 Q7-A 自動插入 10 分鐘 CHANGEOVER 水平段並切換下一機型。
   * 先確保前段生產有合理間隔（至少 20 分鐘）再插入 10 分鐘換線，並推進 15 分鐘新機型斜率，
   * 避免連續點擊時把多筆換線擠在同一分鐘區間。
   */
  simulateMidShiftSwitch(): boolean {
    const nowReal = this.realNow()
    const MIN_PRE_SWITCH_RUN_MS = 20 * 60_000
    const CHANGEOVER_DURATION_MS = 10 * 60_000
    const POST_SWITCH_RUN_MS = 15 * 60_000
    const MIN_SHIFT_TAIL_MS = 5 * 60_000

    const currentId =
      this.lineState.status === 'RUNNING'
        ? this.lineState.current.modelId
        : this.lineState.status === 'CHANGEOVER'
          ? this.lineState.pending.modelId
          : null

    const currentIdx = PRODUCT_MODELS.findIndex((m) => m.id === currentId)
    const nextModel = PRODUCT_MODELS[(currentIdx + 1) % PRODUCT_MODELS.length]!

    const shiftEnd = this.lineState.ctx.shift.shiftEndTime
    const baseNow = Math.max(this.simNow, this.lineState.ctx.lastEventAt)

    const synthesizeProduction = (
      state: LineState,
      fromAt: number,
      toAt: number,
      cycleSeconds: number,
    ): LineState => {
      if (state.status !== 'RUNNING' || toAt <= fromAt) return state
      const elapsedSec = (toAt - fromAt) / 1000
      const qty = Math.floor((elapsedSec / cycleSeconds) * 0.96)
      if (qty <= 0) return state
      return transition(state, { type: 'PRODUCE', at: toAt, quantity: qty })
    }

    let next = this.lineState
    let finalSimNow = baseNow

    if (next.status === 'STANDBY') {
      if (baseNow >= shiftEnd - MIN_SHIFT_TAIL_MS) return false
      next = transition(next, {
        type: 'START_PRODUCTION',
        at: baseNow,
        modelId: nextModel.id,
      })
      const postRunAt = Math.min(baseNow + POST_SWITCH_RUN_MS, shiftEnd - MIN_SHIFT_TAIL_MS)
      if (postRunAt > baseNow) {
        next = synthesizeProduction(next, baseNow, postRunAt, nextModel.defaultCycleSeconds)
        finalSimNow = postRunAt
      }
      this.clock = jumpTo(this.clock, finalSimNow, nowReal)
      this.simNow = finalSimNow
      this.lastProduceAt = finalSimNow
    } else if (next.status === 'RUNNING') {
      const currentSeg = next.ctx.segments.at(-1)
      const currentSegStart = currentSeg ? currentSeg.startTime : baseNow
      const desiredStart = Math.max(baseNow, currentSegStart + MIN_PRE_SWITCH_RUN_MS)
      const latestChangeStart = shiftEnd - CHANGEOVER_DURATION_MS - MIN_SHIFT_TAIL_MS
      const startChangeAt =
        desiredStart <= latestChangeStart
          ? desiredStart
          : baseNow <= latestChangeStart
            ? baseNow
            : null

      if (startChangeAt === null) return false

      if (startChangeAt > this.lastProduceAt) {
        next = synthesizeProduction(
          next,
          this.lastProduceAt,
          startChangeAt,
          next.current.cycleSeconds,
        )
      }

      const completeAt = startChangeAt + CHANGEOVER_DURATION_MS
      next = transition(next, {
        type: 'CHANGE_MODEL',
        at: startChangeAt,
        modelId: nextModel.id,
        mode: 'CHANGEOVER',
      })
      next = transition(next, { type: 'COMPLETE_CHANGEOVER', at: completeAt })

      const postRunAt = Math.min(completeAt + POST_SWITCH_RUN_MS, shiftEnd - MIN_SHIFT_TAIL_MS)
      finalSimNow = postRunAt > completeAt ? postRunAt : completeAt
      if (finalSimNow > completeAt) {
        next = synthesizeProduction(next, completeAt, finalSimNow, nextModel.defaultCycleSeconds)
      }

      this.clock = jumpTo(this.clock, finalSimNow, nowReal)
      this.simNow = finalSimNow
      this.lastProduceAt = finalSimNow
    } else if (next.status === 'CHANGEOVER') {
      const completeAt = Math.min(baseNow + CHANGEOVER_DURATION_MS, shiftEnd - MIN_SHIFT_TAIL_MS)
      if (completeAt <= baseNow) return false
      const pendingCycle = next.pending.cycleSeconds
      next = transition(next, { type: 'COMPLETE_CHANGEOVER', at: completeAt })
      const postRunAt = Math.min(completeAt + POST_SWITCH_RUN_MS, shiftEnd - MIN_SHIFT_TAIL_MS)
      finalSimNow = postRunAt > completeAt ? postRunAt : completeAt
      if (finalSimNow > completeAt) {
        next = synthesizeProduction(next, completeAt, finalSimNow, pendingCycle)
      }
      this.clock = jumpTo(this.clock, finalSimNow, nowReal)
      this.simNow = finalSimNow
      this.lastProduceAt = finalSimNow
    } else {
      return false
    }

    this.lineState = next
    const lww = this.nextLww()
    this.transport?.sendControl('LINE_STATE_UPDATED', {
      lineState: this.lineState,
      clock: this.clock,
      lww,
    })
    this.emit()
    return true
  }

  /** 一鍵倒數 5 秒換班：跳至班末前 5 秒並暫時鎖定 1x，結算後還原原倍率 */
  triggerShiftCountdown(): void {
    const nowReal = this.realNow()
    if (this.lineState.status === 'SHIFT_ENDED') {
      this.lineState = transition(this.lineState, { type: 'ADVANCE_SHIFT' })
    }
    const targetSim = this.lineState.ctx.shift.shiftEndTime - 5_000
    this.preCountdownSpeed = this.clock.speed
    this.clock = createClock(targetSim, nowReal, 1)
    this.simNow = targetSim
    this.countdownSeconds = 5
    this.lastProduceAt = targetSim
    const lww = this.nextLww()
    this.transport?.sendControl('LINE_STATE_UPDATED', {
      lineState: this.lineState,
      clock: this.clock,
      lww,
    })
    this.emit()
  }

  async setOnline(online: boolean): Promise<void> {
    this.isOnline = online
    this.adapter.setOnline(online)
    this.transport?.setDataOnline(online)
    const lww = this.nextLww()
    this.transport?.sendControl('NETWORK_TOGGLED', { isOnline: online, lww })
    this.emit()

    if (online) {
      await this.queue.flush(this.realNow())
    }
  }

  // ─── 接收跨分頁訊息 ──────────────────────────────────────────────────

  private handleEnvelope(env: SyncEnvelope): void {
    switch (env.type) {
      case 'HELLO': {
        // 操作端或已就緒分頁回覆目前最新狀態快照
        if (this.role === 'operator') {
          this.transport?.sendControl('STATE_SNAPSHOT', {
            clock: this.clock,
            lineState: this.lineState,
            isOnline: this.isOnline,
            lww: this.lww,
          })
        }
        break
      }

      case 'STATE_SNAPSHOT': {
        if (isNewerLww(env.payload.lww, this.lww) || this.role === 'board') {
          this.lww = env.payload.lww
          this.clock = env.payload.clock
          this.simNow = getSimNow(this.clock, this.realNow())
          this.lineState = env.payload.lineState
          this.isOnline = env.payload.isOnline
          this.adapter.setOnline(this.isOnline)
          this.transport?.setDataOnline(this.isOnline)
          this.lastProduceAt = this.simNow
          this.emit()
        }
        break
      }

      case 'CLOCK_UPDATED': {
        if (isNewerLww(env.payload.lww, this.lww)) {
          this.lww = env.payload.lww
          this.clock = env.payload.clock
          this.simNow = getSimNow(this.clock, this.realNow())
          this.emit()
        }
        break
      }

      case 'NETWORK_TOGGLED': {
        if (isNewerLww(env.payload.lww, this.lww)) {
          this.lww = env.payload.lww
          this.isOnline = env.payload.isOnline
          this.adapter.setOnline(this.isOnline)
          this.transport?.setDataOnline(this.isOnline)
          this.emit()
        }
        break
      }

      case 'LINE_STATE_UPDATED': {
        if (isNewerLww(env.payload.lww, this.lww)) {
          this.lww = env.payload.lww
          this.clock = env.payload.clock
          this.simNow = getSimNow(this.clock, this.realNow())
          this.lineState = env.payload.lineState
          this.lastProduceAt = this.simNow
          this.emit()
        }
        break
      }

      case 'SERVER_EVENT': {
        const { report } = env.payload
        const at = Math.min(
          Math.max(report.occurredAt, this.lineState.ctx.lastEventAt),
          this.lineState.ctx.shift.shiftEndTime - 1,
        )
        if (report.action === 'RAISE') {
          this.lineState = transition(this.lineState, {
            type: 'RAISE_ALERT',
            at,
            alertId: report.alertId,
            code: report.code,
            ...(report.stopsLine !== undefined ? { stopsLine: report.stopsLine } : {}),
            ...(report.note !== undefined ? { note: report.note } : {}),
          })
        } else {
          this.lineState = transition(this.lineState, {
            type: 'RESOLVE_ALERT',
            at,
            alertId: report.alertId,
          })
        }
        this.emit()
        break
      }
    }
  }
}
