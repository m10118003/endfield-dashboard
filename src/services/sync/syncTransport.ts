import type { SyncEnvelope, SyncMessageType, SyncPayloads } from './messages'

export interface ChannelLike {
  readonly name: string
  onmessage: ((event: MessageEvent<unknown>) => void) | null
  postMessage(message: unknown): void
  close(): void
}

export type ChannelFactory = (name: string) => ChannelLike

export interface SyncTransport {
  readonly senderId: string
  readonly readOnly: boolean
  setDataOnline(online: boolean): void
  sendControl<T extends Exclude<SyncMessageType, 'SERVER_EVENT'>>(
    type: T,
    payload: SyncPayloads[T],
  ): void
  sendData(type: 'SERVER_EVENT', payload: SyncPayloads['SERVER_EVENT']): void
  subscribe(listener: (envelope: SyncEnvelope) => void): () => void
  close(): void
}

/**
 * FakeBroadcastChannel — 單元與整合測試用的 in-memory BroadcastChannel 替身（findings F7）。
 * 依 modern-web-guidance `js` 規範以 structuredClone 模擬真實 BroadcastChannel 的結構化複製語意。
 */
export class FakeBroadcastChannel implements ChannelLike {
  private static readonly buses = new Map<string, Set<FakeBroadcastChannel>>()

  readonly name: string
  onmessage: ((event: MessageEvent<unknown>) => void) | null = null
  private closed = false

  constructor(name: string) {
    this.name = name
    let peers = FakeBroadcastChannel.buses.get(name)
    if (!peers) {
      peers = new Set()
      FakeBroadcastChannel.buses.set(name, peers)
    }
    peers.add(this)
  }

  postMessage(message: unknown): void {
    if (this.closed) return
    const peers = FakeBroadcastChannel.buses.get(this.name)
    if (!peers) return
    const cloned = structuredClone(message)
    for (const peer of peers) {
      if (peer === this || peer.closed) continue
      peer.onmessage?.({ data: structuredClone(cloned) } as MessageEvent<unknown>)
    }
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    const peers = FakeBroadcastChannel.buses.get(this.name)
    peers?.delete(this)
    if (peers && peers.size === 0) {
      FakeBroadcastChannel.buses.delete(this.name)
    }
  }

  static resetAll(): void {
    FakeBroadcastChannel.buses.clear()
  }
}

export function createBrowserChannelFactory(): ChannelFactory {
  return (name: string) => {
    if (typeof BroadcastChannel !== 'undefined') {
      return new BroadcastChannel(name)
    }
    return new FakeBroadcastChannel(name)
  }
}
