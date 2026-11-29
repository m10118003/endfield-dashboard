import {
  isAndonReport,
  isRetryableAdapterError,
  type AndonAck,
  type AndonReport,
  type ProductionAdapter,
} from '@/services/productionAdapter'
import {
  getBrowserStorage,
  safeReadJson,
  safeWriteJson,
  type StorageLike,
} from './safeStorage'

export const OUTBOX_STORAGE_KEY = 'andon:offline-outbox:v1'
export const MAX_OUTBOX_ITEMS = 500
export const MAX_RETRY_ATTEMPTS = 8
const MAX_BACKOFF_MS = 30_000
const BASE_BACKOFF_MS = 1_000

export type OutboxStatus = 'pending' | 'inflight' | 'failed'

export interface OutboxItem {
  idempotencyKey: string
  kind: 'RAISE_ANDON' | 'RESOLVE_ANDON'
  payload: AndonReport
  createdAt: number
  attempts: number
  nextAttemptAt: number
  status: OutboxStatus
  lastError?: string
}

export interface OfflineQueueOptions {
  adapter: ProductionAdapter
  storage?: StorageLike
  storageKey?: string
  now?: () => number
  random?: () => number
  onSynced?: (item: OutboxItem, ack: AndonAck) => void
  onChange?: (items: readonly OutboxItem[]) => void
}

/** 指數退避 + ±20% jitter：min(30s, 1s × 2^attempts) × [0.8, 1.2] */
export function calcBackoffMs(attempts: number, rand: number = Math.random()): number {
  const base = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** Math.max(0, attempts))
  const jitter = 0.8 + Math.max(0, Math.min(1, rand)) * 0.4
  return Math.round(base * jitter)
}

function isOutboxItem(value: unknown): value is OutboxItem {
  if (typeof value !== 'object' || value === null) return false
  const r = value as Record<string, unknown>
  return (
    typeof r.idempotencyKey === 'string' &&
    (r.kind === 'RAISE_ANDON' || r.kind === 'RESOLVE_ANDON') &&
    isAndonReport(r.payload) &&
    typeof r.createdAt === 'number' &&
    typeof r.attempts === 'number' &&
    typeof r.nextAttemptAt === 'number' &&
    (r.status === 'pending' || r.status === 'inflight' || r.status === 'failed')
  )
}

async function runWithFlushLock<T>(fn: () => Promise<T>): Promise<T> {
  // 優先使用 Web Locks API 避免多分頁同時 flush（findings F3/F4），非 Secure Context 退化為直接執行
  if (typeof navigator !== 'undefined' && navigator.locks?.request) {
    return navigator.locks.request('andon-outbox-flush', () => fn())
  }
  return fn()
}

export class OfflineQueue {
  private readonly adapter: ProductionAdapter
  private readonly storage: StorageLike
  private readonly storageKey: string
  private readonly now: () => number
  private readonly random: () => number
  private readonly onSynced?: (item: OutboxItem, ack: AndonAck) => void
  private readonly listeners = new Set<(items: readonly OutboxItem[]) => void>()
  private items: OutboxItem[]
  private flushing = false

  constructor(options: OfflineQueueOptions) {
    this.adapter = options.adapter
    this.storage = options.storage ?? getBrowserStorage()
    this.storageKey = options.storageKey ?? OUTBOX_STORAGE_KEY
    this.now = options.now ?? (() => Date.now())
    this.random = options.random ?? (() => Math.random())
    this.onSynced = options.onSynced
    if (options.onChange) this.listeners.add(options.onChange)

    const restored = safeReadJson<OutboxItem[]>(
      this.storage,
      this.storageKey,
      (v): v is OutboxItem[] => Array.isArray(v) && v.every(isOutboxItem),
    )
    // 頁籤重啟時若上次有殘留 inflight，重置為 pending 以便補傳
    this.items = (restored ?? []).map((item) =>
      item.status === 'inflight' ? { ...item, status: 'pending' } : item,
    )
  }

  private persist(): void {
    safeWriteJson(this.storage, this.storageKey, this.items)
    const snapshot = this.getItems()
    for (const listener of this.listeners) {
      listener(snapshot)
    }
  }

  subscribe(listener: (items: readonly OutboxItem[]) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getItems(): readonly OutboxItem[] {
    return this.items.map((item) => ({ ...item }))
  }

  getPendingCount(): number {
    return this.items.filter((i) => i.status !== 'failed').length
  }

  getFailedCount(): number {
    return this.items.filter((i) => i.status === 'failed').length
  }

  /** FIFO 入隊，同 idempotencyKey 去重不重複新增 */
  enqueue(report: AndonReport): OutboxItem {
    const existing = this.items.find((i) => i.idempotencyKey === report.idempotencyKey)
    if (existing) return existing

    const item: OutboxItem = {
      idempotencyKey: report.idempotencyKey,
      kind: report.action === 'RAISE' ? 'RAISE_ANDON' : 'RESOLVE_ANDON',
      payload: report,
      createdAt: this.now(),
      attempts: 0,
      nextAttemptAt: 0,
      status: 'pending',
    }
    const next = [...this.items, item]
    this.items = next.length > MAX_OUTBOX_ITEMS ? next.slice(next.length - MAX_OUTBOX_ITEMS) : next
    this.persist()
    return item
  }

  /** 手動重送失敗項目（未指定 key 時重送全部 failed 項目） */
  retryFailed(idempotencyKey?: string): void {
    let changed = false
    this.items = this.items.map((item) => {
      if (item.status !== 'failed') return item
      if (idempotencyKey && item.idempotencyKey !== idempotencyKey) return item
      changed = true
      return {
        ...item,
        status: 'pending',
        attempts: 0,
        nextAttemptAt: 0,
      }
    })
    if (changed) this.persist()
  }

  /** 依 FIFO 逐筆補傳；若佇列首筆遇網路失敗即停止以確保 RAISE/RESOLVE 嚴格順序 */
  async flush(currentNow: number = this.now()): Promise<number> {
    if (this.flushing) return 0
    this.flushing = true
    try {
      return await runWithFlushLock(async () => {
        let syncedCount = 0

        for (;;) {
          const idx = this.items.findIndex(
            (item) => item.status === 'pending' && item.nextAttemptAt <= currentNow,
          )
          if (idx === -1) break

          const target = this.items[idx]
          if (!target) break

          this.items = this.items.with(idx, { ...target, status: 'inflight' })
          this.persist()

          try {
            const ack = await this.adapter.submitAndonReport(target.payload)
            this.items = this.items.filter((i) => i.idempotencyKey !== target.idempotencyKey)
            this.persist()
            syncedCount += 1
            this.onSynced?.(target, ack)
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            if (isRetryableAdapterError(error)) {
              const attempts = target.attempts + 1
              const failed = attempts >= MAX_RETRY_ATTEMPTS
              const nextItem: OutboxItem = {
                ...target,
                attempts,
                status: failed ? 'failed' : 'pending',
                nextAttemptAt: failed
                  ? currentNow
                  : currentNow + calcBackoffMs(attempts - 1, this.random()),
                lastError: message,
              }
              const curIdx = this.items.findIndex((i) => i.idempotencyKey === target.idempotencyKey)
              if (curIdx !== -1) {
                this.items = this.items.with(curIdx, nextItem)
                this.persist()
              }
              // 保留 FIFO 順序：網路斷線時中止後續項目送出
              break
            } else {
              const curIdx = this.items.findIndex((i) => i.idempotencyKey === target.idempotencyKey)
              if (curIdx !== -1) {
                this.items = this.items.with(curIdx, {
                  ...target,
                  attempts: target.attempts + 1,
                  status: 'failed',
                  lastError: message,
                })
                this.persist()
              }
            }
          }
        }

        return syncedCount
      })
    } finally {
      this.flushing = false
    }
  }

  /** 監聽瀏覽器 online 與分頁重新可見事件自動補傳 */
  attachAutoFlush(): () => void {
    const trigger = () => {
      void this.flush()
    }
    const onVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        void this.flush()
      }
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('online', trigger)
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibility)
    }
    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', trigger)
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility)
      }
    }
  }
}
