import type { LineState } from '@/domain/lineStateMachine'
import type { ClockState } from '@/domain/simClock'
import type { AndonReport } from '@/services/productionAdapter'

export interface LwwStamp {
  sentAt: number
  senderId: string
}

export interface SyncPayloads {
  HELLO: { role: 'board' | 'operator' }
  STATE_SNAPSHOT: {
    clock: ClockState
    lineState: LineState
    isOnline: boolean
    lww: LwwStamp
  }
  CLOCK_UPDATED: { clock: ClockState; lww: LwwStamp }
  NETWORK_TOGGLED: { isOnline: boolean; lww: LwwStamp }
  LINE_STATE_UPDATED: { lineState: LineState; clock: ClockState; lww: LwwStamp }
  SERVER_EVENT: { report: AndonReport }
}

export type SyncMessageType = keyof SyncPayloads

export type SyncEnvelope<T extends SyncMessageType = SyncMessageType> = {
  [K in T]: {
    v: 1
    type: K
    senderId: string
    seq: number
    sentAt: number
    payload: SyncPayloads[K]
  }
}[T]

const VALID_TYPES = new Set<string>([
  'HELLO',
  'STATE_SNAPSHOT',
  'CLOCK_UPDATED',
  'NETWORK_TOGGLED',
  'LINE_STATE_UPDATED',
  'SERVER_EVENT',
])

export function isSyncEnvelope(value: unknown): value is SyncEnvelope {
  if (typeof value !== 'object' || value === null) return false
  const r = value as Record<string, unknown>
  return (
    r.v === 1 &&
    typeof r.type === 'string' &&
    VALID_TYPES.has(r.type) &&
    typeof r.senderId === 'string' &&
    r.senderId.length > 0 &&
    typeof r.seq === 'number' &&
    Number.isFinite(r.seq) &&
    typeof r.sentAt === 'number' &&
    Number.isFinite(r.sentAt) &&
    typeof r.payload === 'object' &&
    r.payload !== null
  )
}

/** Last-Writer-Wins 衝突判定：比較 (sentAt, senderId) */
export function isNewerLww(incoming: LwwStamp, current: LwwStamp): boolean {
  if (incoming.sentAt !== current.sentAt) {
    return incoming.sentAt > current.sentAt
  }
  return incoming.senderId > current.senderId
}
