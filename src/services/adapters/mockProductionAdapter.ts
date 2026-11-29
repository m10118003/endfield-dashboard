import {
  AdapterNetworkError,
  type AndonAck,
  type AndonReport,
  type ConnectionStatus,
  type LineSnapshot,
  type ProductionAdapter,
  type ProductionEvent,
  type Unsubscribe,
} from '@/services/productionAdapter'
import { MockServer } from '@/services/simulator/mockServer'
import { SHIFT_SECONDS, resolveShift } from '@/domain/shiftCalendar'
import { calcSegmentTarget, clampCount, type CycleSeconds } from '@/domain/trajectory'

export interface MockProductionAdapterOptions {
  server?: MockServer
  cycleSeconds?: CycleSeconds
  simNow?: number
  online?: boolean
  rawCountOverride?: number | null
}

/**
 * MockProductionAdapter — 單機模擬與單元測試用的 ProductionAdapter 實作。
 * 透過 MockServer 持久化安燈與冪等鍵去重，並支援模擬網路斷線（AdapterNetworkError）。
 */
export class MockProductionAdapter implements ProductionAdapter {
  readonly kind = 'mock' as const

  readonly server: MockServer
  private cycleSeconds: CycleSeconds
  private simNow: number
  private online: boolean
  private connected = true
  private rawCountOverride: number | null
  private readonly eventListeners = new Set<(event: ProductionEvent) => void>()
  private readonly connectionListeners = new Set<(status: ConnectionStatus) => void>()

  constructor(options: MockProductionAdapterOptions = {}) {
    this.server = options.server ?? new MockServer()
    this.cycleSeconds = options.cycleSeconds ?? 15
    this.simNow = options.simNow ?? Date.now()
    this.online = options.online ?? true
    this.rawCountOverride = options.rawCountOverride ?? null
  }

  async connect(): Promise<void> {
    this.connected = true
    this.notifyConnection()
  }

  disconnect(): void {
    this.connected = false
    this.notifyConnection()
  }

  getConnectionStatus(): ConnectionStatus {
    return this.connected && this.online ? 'online' : 'offline'
  }

  setOnline(online: boolean): void {
    this.online = online
    this.notifyConnection()
  }

  setCycleSeconds(cycleSeconds: CycleSeconds): void {
    this.cycleSeconds = cycleSeconds
  }

  setSimNow(simNow: number): void {
    this.simNow = simNow
  }

  setRawCountOverride(rawCount: number | null): void {
    this.rawCountOverride = rawCount
  }

  async getSnapshot(lineId: string): Promise<LineSnapshot> {
    const shift = resolveShift(this.simNow)
    const maxCap = Math.floor(SHIFT_SECONDS / this.cycleSeconds)
    const theoretical = Math.min(
      calcSegmentTarget(
        {
          id: `${shift.shiftKey}#mock`,
          kind: 'PRODUCTION',
          startTime: shift.shiftStartTime,
          endTime: shift.shiftEndTime,
          cycleSeconds: this.cycleSeconds,
        },
        this.simNow,
      ),
      maxCap,
    )
    const rawCount = this.rawCountOverride ?? theoretical
    const count = clampCount(rawCount, maxCap)

    return {
      lineId,
      at: this.simNow,
      shift,
      cycleSeconds: this.cycleSeconds,
      rawCount,
      count,
      maxCap,
      theoretical,
      activeAlerts: this.server.getActiveAlerts(),
    }
  }

  async submitAndonReport(report: AndonReport): Promise<AndonAck> {
    if (!this.online || !this.connected) {
      throw new AdapterNetworkError('Simulated network offline')
    }

    const ack = this.server.acceptReport(report, this.simNow)
    if (!ack.duplicate) {
      if (report.action === 'RAISE') {
        this.emitEvent({ type: 'ANDON_RAISED', report })
      } else {
        this.emitEvent({ type: 'ANDON_RESOLVED', report })
      }
    }
    return ack
  }

  subscribe(listener: (event: ProductionEvent) => void): Unsubscribe {
    this.eventListeners.add(listener)
    return () => {
      this.eventListeners.delete(listener)
    }
  }

  onConnectionChange(listener: (status: ConnectionStatus) => void): Unsubscribe {
    this.connectionListeners.add(listener)
    return () => {
      this.connectionListeners.delete(listener)
    }
  }

  private emitEvent(event: ProductionEvent): void {
    for (const listener of this.eventListeners) {
      listener(event)
    }
  }

  private notifyConnection(): void {
    const status = this.getConnectionStatus()
    for (const listener of this.connectionListeners) {
      listener(status)
    }
  }
}
