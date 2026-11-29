import {
  AdapterNotImplementedError,
  type AndonAck,
  type AndonReport,
  type ConnectionStatus,
  type LineSnapshot,
  type ProductionAdapter,
  type ProductionEvent,
  type Unsubscribe,
} from '@/services/productionAdapter'

/**
 * RestProductionAdapter（正式環境擴充 Stub）—
 * 實作 ProductionAdapter 契約，供未來串接 MES REST API / Polling 使用。
 */
export class RestProductionAdapter implements ProductionAdapter {
  readonly kind = 'rest' as const
  private readonly baseUrl: string

  constructor(baseUrl = '/api/andon') {
    this.baseUrl = baseUrl
  }

  async connect(): Promise<void> {
    throw new AdapterNotImplementedError(`REST adapter not configured (${this.baseUrl})`)
  }

  disconnect(): void {
    // no-op stub
  }

  getConnectionStatus(): ConnectionStatus {
    return 'offline'
  }

  async getSnapshot(_lineId: string): Promise<LineSnapshot> {
    throw new AdapterNotImplementedError('RestProductionAdapter.getSnapshot is not implemented')
  }

  async submitAndonReport(_report: AndonReport): Promise<AndonAck> {
    throw new AdapterNotImplementedError('RestProductionAdapter.submitAndonReport is not implemented')
  }

  subscribe(_listener: (event: ProductionEvent) => void): Unsubscribe {
    return () => {}
  }

  onConnectionChange(_listener: (status: ConnectionStatus) => void): Unsubscribe {
    return () => {}
  }
}
