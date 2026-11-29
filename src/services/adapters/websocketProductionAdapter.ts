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
 * WebSocketProductionAdapter（正式環境擴充 Stub）—
 * 實作 ProductionAdapter 契約，供未來串接廠區 IIoT WebSocket Gateway 使用。
 */
export class WebSocketProductionAdapter implements ProductionAdapter {
  readonly kind = 'websocket' as const
  private readonly endpoint: string

  constructor(endpoint = 'wss://andon.factory.local/ws') {
    this.endpoint = endpoint
  }

  async connect(): Promise<void> {
    throw new AdapterNotImplementedError(`WebSocket adapter not configured (${this.endpoint})`)
  }

  disconnect(): void {
    // no-op stub
  }

  getConnectionStatus(): ConnectionStatus {
    return 'offline'
  }

  async getSnapshot(_lineId: string): Promise<LineSnapshot> {
    throw new AdapterNotImplementedError('WebSocketProductionAdapter.getSnapshot is not implemented')
  }

  async submitAndonReport(_report: AndonReport): Promise<AndonAck> {
    throw new AdapterNotImplementedError(
      'WebSocketProductionAdapter.submitAndonReport is not implemented',
    )
  }

  subscribe(_listener: (event: ProductionEvent) => void): Unsubscribe {
    return () => {}
  }

  onConnectionChange(_listener: (status: ConnectionStatus) => void): Unsubscribe {
    return () => {}
  }
}
