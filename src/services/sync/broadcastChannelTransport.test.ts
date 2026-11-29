import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeBroadcastChannel } from './syncTransport'
import { BroadcastChannelTransport } from './broadcastChannelTransport'
import { isNewerLww, isSyncEnvelope } from './messages'

describe('messages — Envelope v1 型別守衛與 LWW 比較', () => {
  it('只接受 v === 1 且型別合法的 Envelope，未知版本直接丟棄', () => {
    expect(
      isSyncEnvelope({
        v: 1,
        type: 'HELLO',
        senderId: 'tab-1',
        seq: 1,
        sentAt: 1000,
        payload: { role: 'board' },
      }),
    ).toBe(true)
    expect(
      isSyncEnvelope({
        v: 2,
        type: 'HELLO',
        senderId: 'tab-1',
        seq: 1,
        sentAt: 1000,
        payload: {},
      }),
    ).toBe(false)
    expect(isSyncEnvelope({ v: 1, type: 'UNKNOWN', senderId: 'a', seq: 1, sentAt: 1 })).toBe(false)
    expect(isSyncEnvelope(null)).toBe(false)
  })

  it('isNewerLww 依 (sentAt, senderId) 解決衝突', () => {
    expect(isNewerLww({ sentAt: 200, senderId: 'a' }, { sentAt: 100, senderId: 'z' })).toBe(true)
    expect(isNewerLww({ sentAt: 100, senderId: 'b' }, { sentAt: 100, senderId: 'a' })).toBe(true)
    expect(isNewerLww({ sentAt: 100, senderId: 'a' }, { sentAt: 100, senderId: 'b' })).toBe(false)
    expect(isNewerLww({ sentAt: 99, senderId: 'z' }, { sentAt: 100, senderId: 'a' })).toBe(false)
  })
})

describe('BroadcastChannelTransport — 雙分頁同步、雙頻道分流與唯讀隔離', () => {
  beforeEach(() => {
    FakeBroadcastChannel.resetAll()
  })

  it('操作端發送 SERVER_EVENT → 看板端即時收到，且不回送給自己', () => {
    const operator = new BroadcastChannelTransport({
      senderId: 'op-tab',
      channelFactory: (name) => new FakeBroadcastChannel(name),
    })
    const board = new BroadcastChannelTransport({
      senderId: 'board-tab',
      readOnly: true,
      channelFactory: (name) => new FakeBroadcastChannel(name),
    })

    const opRecv = vi.fn()
    const boardRecv = vi.fn()
    operator.subscribe(opRecv)
    board.subscribe(boardRecv)

    operator.sendData('SERVER_EVENT', {
      report: {
        idempotencyKey: 'k1',
        alertId: 'a1',
        action: 'RAISE',
        code: 'EQUIPMENT_FAULT',
        lineId: 'LINE-A1',
        stationId: 'ST-03',
        occurredAt: 1000,
      },
    })

    expect(opRecv).not.toHaveBeenCalled()
    expect(boardRecv).toHaveBeenCalledTimes(1)
    expect(boardRecv.mock.calls[0]?.[0].type).toBe('SERVER_EVENT')

    operator.close()
    board.close()
  })

  it('看板端（readOnly）僅允許發送 HELLO 握手，禁止發送資料或狀態控制事件', () => {
    const operator = new BroadcastChannelTransport({
      senderId: 'op-tab',
      channelFactory: (name) => new FakeBroadcastChannel(name),
    })
    const board = new BroadcastChannelTransport({
      senderId: 'board-tab',
      readOnly: true,
      channelFactory: (name) => new FakeBroadcastChannel(name),
    })

    const opRecv = vi.fn()
    operator.subscribe(opRecv)

    board.sendControl('HELLO', { role: 'board' })
    board.sendControl('NETWORK_TOGGLED', { isOnline: false, lww: { sentAt: 1, senderId: 'board-tab' } })
    board.sendData('SERVER_EVENT', {
      report: {
        idempotencyKey: 'k1',
        alertId: 'a1',
        action: 'RAISE',
        code: 'LINE_STOP',
        lineId: 'LINE-A1',
        stationId: 'ST-01',
        occurredAt: 1000,
      },
    })

    expect(opRecv).toHaveBeenCalledTimes(1)
    expect(opRecv.mock.calls[0]?.[0].type).toBe('HELLO')

    operator.close()
    board.close()
  })

  it('模擬斷線僅阻擋 andon:data，不影響 andon:control（決策 D4）', () => {
    const op = new BroadcastChannelTransport({
      senderId: 'op',
      channelFactory: (name) => new FakeBroadcastChannel(name),
    })
    const board = new BroadcastChannelTransport({
      senderId: 'board',
      readOnly: true,
      channelFactory: (name) => new FakeBroadcastChannel(name),
    })

    const boardRecv = vi.fn()
    board.subscribe(boardRecv)

    op.setDataOnline(false)
    op.sendData('SERVER_EVENT', {
      report: {
        idempotencyKey: 'k2',
        alertId: 'a2',
        action: 'RAISE',
        code: 'MATERIAL_SHORTAGE',
        lineId: 'LINE-A1',
        stationId: 'ST-02',
        occurredAt: 2000,
      },
    })
    expect(boardRecv).not.toHaveBeenCalled()

    // control 頻道依然暢通
    op.sendControl('NETWORK_TOGGLED', { isOnline: true, lww: { sentAt: 2, senderId: 'op' } })
    expect(boardRecv).toHaveBeenCalledTimes(1)
    expect(boardRecv.mock.calls[0]?.[0].type).toBe('NETWORK_TOGGLED')

    op.close()
    board.close()
  })
})
