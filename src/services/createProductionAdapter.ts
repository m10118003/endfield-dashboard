import {
  MockProductionAdapter,
  type MockProductionAdapterOptions,
} from './adapters/mockProductionAdapter'
import { RestProductionAdapter } from './adapters/restProductionAdapter'
import { WebSocketProductionAdapter } from './adapters/websocketProductionAdapter'
import type { ProductionAdapter } from './productionAdapter'

export type AdapterKind = ProductionAdapter['kind']

export function createProductionAdapter(
  kind: AdapterKind = (import.meta.env.VITE_ADAPTER as AdapterKind | undefined) ?? 'mock',
  mockOptions?: MockProductionAdapterOptions,
): ProductionAdapter {
  switch (kind) {
    case 'websocket':
      return new WebSocketProductionAdapter()
    case 'rest':
      return new RestProductionAdapter()
    case 'mock':
    default:
      return new MockProductionAdapter(mockOptions)
  }
}
