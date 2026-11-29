import {
  AdapterRequestError,
  isAndonReport,
  type AndonAck,
  type AndonReport,
} from '@/services/productionAdapter'
import {
  getBrowserStorage,
  safeReadJson,
  safeWriteJson,
  type StorageLike,
} from '@/services/offline/safeStorage'

const DB_STORAGE_KEY = 'andon:mock-server-db:v1'
const PROCESSED_TTL_MS = 24 * 60 * 60 * 1000

interface PersistedMockDb {
  processedAcks: Record<string, AndonAck>
  activeAlerts: Record<string, AndonReport>
  reportLog: AndonReport[]
}

export interface MockServerOptions {
  storage?: StorageLike
  storageKey?: string
  now?: () => number
}

/**
 * MockServer — 模擬後端伺服端：
 * - 以 localStorage 持久化已接收安燈與冪等鍵紀錄（processedAcks 保留 24h）。
 * - 同一 idempotencyKey 重送回傳原 ack（duplicate: true）且不重複寫入或重發推播。
 */
export class MockServer {
  private readonly storage: StorageLike
  private readonly storageKey: string
  private readonly now: () => number
  private readonly listeners = new Set<(report: AndonReport, ack: AndonAck) => void>()

  constructor(options: MockServerOptions = {}) {
    this.storage = options.storage ?? getBrowserStorage()
    this.storageKey = options.storageKey ?? DB_STORAGE_KEY
    this.now = options.now ?? (() => Date.now())
  }

  private readDb(): PersistedMockDb {
    const raw = safeReadJson<PersistedMockDb>(
      this.storage,
      this.storageKey,
      (v): v is PersistedMockDb =>
        typeof v === 'object' &&
        v !== null &&
        typeof (v as PersistedMockDb).processedAcks === 'object' &&
        typeof (v as PersistedMockDb).activeAlerts === 'object' &&
        Array.isArray((v as PersistedMockDb).reportLog),
    )
    return raw ?? { processedAcks: {}, activeAlerts: {}, reportLog: [] }
  }

  private writeDb(db: PersistedMockDb, currentNow: number): void {
    // 清理超過 24 小時的冪等紀錄避免配額膨脹
    const prunedAcks: Record<string, AndonAck> = {}
    for (const [k, ack] of Object.entries(db.processedAcks)) {
      if (currentNow - ack.acceptedAt <= PROCESSED_TTL_MS) {
        prunedAcks[k] = ack
      }
    }
    safeWriteJson(this.storage, this.storageKey, {
      ...db,
      processedAcks: prunedAcks,
    })
  }

  acceptReport(report: AndonReport, acceptedAt: number = this.now()): AndonAck {
    if (!isAndonReport(report)) {
      throw new AdapterRequestError('Invalid AndonReport payload')
    }
    const db = this.readDb()
    const existing = db.processedAcks[report.idempotencyKey]
    if (existing) {
      return { ...existing, duplicate: true }
    }

    const ack: AndonAck = {
      idempotencyKey: report.idempotencyKey,
      alertId: report.alertId,
      acceptedAt,
      duplicate: false,
    }
    db.processedAcks[report.idempotencyKey] = ack
    db.reportLog.push(report)

    if (report.action === 'RAISE') {
      db.activeAlerts[report.alertId] = report
    } else {
      delete db.activeAlerts[report.alertId]
    }

    this.writeDb(db, acceptedAt)

    for (const listener of this.listeners) {
      listener(report, ack)
    }

    return ack
  }

  getActiveAlerts(): AndonReport[] {
    return Object.values(this.readDb().activeAlerts)
  }

  getReportLog(): AndonReport[] {
    return this.readDb().reportLog
  }

  getProcessedCount(): number {
    return Object.keys(this.readDb().processedAcks).length
  }

  reset(): void {
    this.storage.removeItem(this.storageKey)
  }

  onAccepted(listener: (report: AndonReport, ack: AndonAck) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
}
