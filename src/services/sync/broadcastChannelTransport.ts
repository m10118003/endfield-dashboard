import { createIdempotencyKey } from '@/services/offline/idempotency'
import {
  isSyncEnvelope,
  type SyncEnvelope,
  type SyncMessageType,
  type SyncPayloads,
} from './messages'
import {
  createBrowserChannelFactory,
  type ChannelFactory,
  type ChannelLike,
  type SyncTransport,
} from './syncTransport'

export const DATA_CHANNEL_NAME = 'andon:data'
export const CONTROL_CHANNEL_NAME = 'andon:control'

export interface BroadcastChannelTransportOptions {
  senderId?: string
  readOnly?: boolean
  channelFactory?: ChannelFactory
  now?: () => number
}

/**
 * BroadcastChannelTransport — 雙頻道跨分頁同步傳輸層（決策 D3 / D4）：
 * - `andon:data`：受模擬斷線影響，傳送 MockServer 接受後的 SERVER_EVENT。
 * - `andon:control`：不受斷線影響，傳送 HELLO / STATE_SNAPSHOT / CLOCK_UPDATED / NETWORK_TOGGLED / LINE_STATE_UPDATED。
 * - `readOnly: true`（#/board 看板模式）僅允許發送 HELLO 握手，貫徹嚴格唯讀。
 */
export class BroadcastChannelTransport implements SyncTransport {
  readonly senderId: string
  readonly readOnly: boolean

  private readonly dataChannel: ChannelLike
  private readonly controlChannel: ChannelLike
  private readonly now: () => number
  private readonly listeners = new Set<(envelope: SyncEnvelope) => void>()
  private readonly lastSeenSeq = new Map<string, number>()
  private seq = 0
  private dataOnline = true
  private closed = false

  constructor(options: BroadcastChannelTransportOptions = {}) {
    this.senderId = options.senderId ?? createIdempotencyKey('tab')
    this.readOnly = options.readOnly ?? false
    this.now = options.now ?? (() => Date.now())

    const factory = options.channelFactory ?? createBrowserChannelFactory()
    this.dataChannel = factory(DATA_CHANNEL_NAME)
    this.controlChannel = factory(CONTROL_CHANNEL_NAME)

    const onMessage = (event: MessageEvent<unknown>) => {
      if (this.closed) return
      if (!isSyncEnvelope(event.data)) return
      const env = event.data
      if (env.senderId === this.senderId) return

      const prevSeq = this.lastSeenSeq.get(env.senderId) ?? 0
      if (env.seq <= prevSeq) return
      this.lastSeenSeq.set(env.senderId, env.seq)

      for (const listener of this.listeners) {
        listener(env)
      }
    }

    this.dataChannel.onmessage = onMessage
    this.controlChannel.onmessage = onMessage
  }

  setDataOnline(online: boolean): void {
    this.dataOnline = online
  }

  sendControl<T extends Exclude<SyncMessageType, 'SERVER_EVENT'>>(
    type: T,
    payload: SyncPayloads[T],
  ): void {
    if (this.closed) return
    if (this.readOnly && type !== 'HELLO') return
    this.seq += 1
    const envelope: SyncEnvelope<T> = {
      v: 1,
      type,
      senderId: this.senderId,
      seq: this.seq,
      sentAt: this.now(),
      payload,
    } as SyncEnvelope<T>
    this.controlChannel.postMessage(envelope)
  }

  sendData(type: 'SERVER_EVENT', payload: SyncPayloads['SERVER_EVENT']): void {
    if (this.closed || this.readOnly || !this.dataOnline) return
    this.seq += 1
    const envelope: SyncEnvelope<'SERVER_EVENT'> = {
      v: 1,
      type,
      senderId: this.senderId,
      seq: this.seq,
      sentAt: this.now(),
      payload,
    }
    this.dataChannel.postMessage(envelope)
  }

  subscribe(listener: (envelope: SyncEnvelope) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.listeners.clear()
    this.dataChannel.onmessage = null
    this.controlChannel.onmessage = null
    this.dataChannel.close()
    this.controlChannel.close()
  }
}
