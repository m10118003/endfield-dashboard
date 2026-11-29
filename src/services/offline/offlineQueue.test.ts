import { describe, expect, it, vi } from 'vitest'
import { MockProductionAdapter } from '@/services/adapters/mockProductionAdapter'
import { MockServer } from '@/services/simulator/mockServer'
import { AdapterRequestError, type AndonReport } from '@/services/productionAdapter'
import { MemoryStorage } from './safeStorage'
import { MAX_RETRY_ATTEMPTS, OfflineQueue, calcBackoffMs } from './offlineQueue'

const NOW = Date.parse('2026-11-30T12:30:00.000+08:00')

function makeReport(index: number, overrides: Partial<AndonReport> = {}): AndonReport {
  return {
    idempotencyKey: `idem-00${index}`,
    alertId: `alert-00${index}`,
    action: 'RAISE',
    code: 'MATERIAL_SHORTAGE',
    stopsLine: false,
    lineId: 'LINE-A1',
    stationId: 'ST-03',
    occurredAt: NOW + index * 1000,
    shiftKey: '2026-11-30#DAY',
    modelName: 'Red AXS Derailleur',
    actualCount: 1124,
    targetCount: 1290,
    ...overrides,
  }
}

describe('calcBackoffMs — 指數退避 + ±20% jitter', () => {
  it('依 attempts 指數成長並上限於 30s，套用 ±20% jitter', () => {
    expect(calcBackoffMs(0, 0.5)).toBe(1000)
    expect(calcBackoffMs(1, 0.5)).toBe(2000)
    expect(calcBackoffMs(2, 0.5)).toBe(4000)
    expect(calcBackoffMs(10, 0.5)).toBe(30_000)
    // rand = 0 → 0.8x, rand = 1 → 1.2x
    expect(calcBackoffMs(0, 0)).toBe(800)
    expect(calcBackoffMs(0, 1)).toBe(1200)
  })
})

describe('OfflineQueue — FIFO、冪等去重、退避重試與恢復補傳', () => {
  it('驗收核心：離線送 3 筆並重複觸發多次恢復 flush，MockServer 嚴格僅記錄 3 筆且佇列清空', async () => {
    const storage = new MemoryStorage()
    const server = new MockServer({ storage: new MemoryStorage() })
    const adapter = new MockProductionAdapter({ server, online: false, simNow: NOW })
    const queue = new OfflineQueue({ adapter, storage, now: () => NOW })

    // 離線送出 3 筆（含重複入隊同一把 idempotencyKey 測試去重）
    queue.enqueue(makeReport(1))
    queue.enqueue(makeReport(2))
    queue.enqueue(makeReport(3))
    queue.enqueue(makeReport(2)) // 重複 key 不得增加筆數

    expect(queue.getItems()).toHaveLength(3)

    // 離線期間 flush 失敗，全部保留在 outbox 且維持 pending
    await queue.flush(NOW)
    expect(queue.getItems()).toHaveLength(3)
    expect(server.getProcessedCount()).toBe(0)

    // 恢復連線，同時重複觸發兩次 flush（模擬多事件並發恢復）
    adapter.setOnline(true)
    const later = NOW + 60_000
    await Promise.all([queue.flush(later), queue.flush(later)])
    // 再重送一次第 1 筆相同 key 到 adapter，驗證 MockServer 冪等去重
    const dupAck = await adapter.submitAndonReport(makeReport(1))
    expect(dupAck.duplicate).toBe(true)

    expect(queue.getItems()).toHaveLength(0)
    expect(server.getProcessedCount()).toBe(3)
    expect(server.getActiveAlerts()).toHaveLength(3)
  })

  it('維持 FIFO 順序（先 RAISE 後 RESOLVE）', async () => {
    const storage = new MemoryStorage()
    const server = new MockServer({ storage: new MemoryStorage() })
    const adapter = new MockProductionAdapter({ server, online: false, simNow: NOW })
    const queue = new OfflineQueue({ adapter, storage, now: () => NOW })

    queue.enqueue(makeReport(1, { action: 'RAISE', idempotencyKey: 'k-raise', alertId: 'a-1' }))
    queue.enqueue(makeReport(1, { action: 'RESOLVE', idempotencyKey: 'k-resolve', alertId: 'a-1' }))

    adapter.setOnline(true)
    await queue.flush(NOW + 10_000)

    expect(queue.getItems()).toHaveLength(0)
    expect(server.getProcessedCount()).toBe(2)
    expect(server.getActiveAlerts()).toHaveLength(0)
  })

  it('超過 8 次網路失敗後轉為 failed，支援手動 retryFailed 重新送出', async () => {
    const storage = new MemoryStorage()
    const server = new MockServer({ storage: new MemoryStorage() })
    const adapter = new MockProductionAdapter({ server, online: false, simNow: NOW })
    let clock = NOW
    const queue = new OfflineQueue({ adapter, storage, now: () => clock, random: () => 0.5 })

    queue.enqueue(makeReport(1))

    for (let i = 0; i < MAX_RETRY_ATTEMPTS; i++) {
      clock += 60_000
      await queue.flush(clock)
    }

    const items = queue.getItems()
    expect(items).toHaveLength(1)
    expect(items[0]?.status).toBe('failed')
    expect(items[0]?.attempts).toBe(MAX_RETRY_ATTEMPTS)

    // 恢復連線後手動重送失敗項目
    adapter.setOnline(true)
    queue.retryFailed(items[0]!.idempotencyKey)
    expect(queue.getItems()[0]?.status).toBe('pending')

    await queue.flush(clock + 1000)
    expect(queue.getItems()).toHaveLength(0)
    expect(server.getProcessedCount()).toBe(1)
  })

  it('遇到不可重試的 AdapterRequestError 立即轉為 failed 不再重試', async () => {
    const storage = new MemoryStorage()
    const fakeAdapter = {
      kind: 'mock' as const,
      connect: vi.fn(),
      disconnect: vi.fn(),
      getConnectionStatus: () => 'online' as const,
      getSnapshot: vi.fn(),
      submitAndonReport: vi.fn().mockRejectedValue(new AdapterRequestError('400 bad request')),
      subscribe: vi.fn(() => () => {}),
      onConnectionChange: vi.fn(() => () => {}),
    }
    const queue = new OfflineQueue({ adapter: fakeAdapter, storage, now: () => NOW })
    queue.enqueue(makeReport(1))
    await queue.flush(NOW)

    expect(queue.getItems()[0]?.status).toBe('failed')
    expect(fakeAdapter.submitAndonReport).toHaveBeenCalledTimes(1)
  })
})
