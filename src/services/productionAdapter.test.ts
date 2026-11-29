import { describe, expect, it, vi } from 'vitest'
import { MockProductionAdapter } from '@/services/adapters/mockProductionAdapter'
import { RestProductionAdapter } from '@/services/adapters/restProductionAdapter'
import { WebSocketProductionAdapter } from '@/services/adapters/websocketProductionAdapter'
import { createProductionAdapter } from '@/services/createProductionAdapter'
import { MemoryStorage } from '@/services/offline/safeStorage'
import { MockServer } from '@/services/simulator/mockServer'
import {
  AdapterNetworkError,
  AdapterNotImplementedError,
  AdapterRequestError,
  isAndonReport,
  isRetryableAdapterError,
  type AndonReport,
} from '@/services/productionAdapter'

const tpe = (isoLocal: string): number => Date.parse(`${isoLocal}+08:00`)

function makeReport(overrides: Partial<AndonReport> = {}): AndonReport {
  return {
    idempotencyKey: 'idem-001',
    alertId: 'alert-001',
    action: 'RAISE',
    code: 'EQUIPMENT_FAULT',
    lineId: 'LINE-A1',
    stationId: 'ST-03',
    occurredAt: tpe('2026-11-30T10:00:00.000'),
    ...overrides,
  }
}

describe('productionAdapter helpers', () => {
  it('isAndonReport 驗證 v2 6 大工廠異常代碼與必要欄位', () => {
    expect(isAndonReport(makeReport())).toBe(true)
    expect(isAndonReport(makeReport({ code: 'SAFETY_EHS', stopsLine: true }))).toBe(true)
    expect(isAndonReport(null)).toBe(false)
    expect(isAndonReport(makeReport({ idempotencyKey: '   ' }))).toBe(false)
    expect(isAndonReport(makeReport({ occurredAt: Number.NaN }))).toBe(false)
    expect(isAndonReport({ ...makeReport(), action: 'UNKNOWN' })).toBe(false)
    expect(isAndonReport({ ...makeReport(), code: 'INVALID_CODE' })).toBe(false)
  })

  it('isRetryableAdapterError 僅對 AdapterNetworkError 回傳 true', () => {
    expect(isRetryableAdapterError(new AdapterNetworkError('offline'))).toBe(true)
    expect(isRetryableAdapterError(new AdapterRequestError('bad payload'))).toBe(false)
    expect(isRetryableAdapterError(new Error('generic'))).toBe(false)
  })
})

describe('MockProductionAdapter', () => {
  function createIsolated(options: ConstructorParameters<typeof MockProductionAdapter>[0] = {}) {
    return new MockProductionAdapter({
      server: new MockServer({ storage: new MemoryStorage() }),
      ...options,
    })
  }

  it('getSnapshot 依動態公式計算並對超額 rawCount 執行防呆收斂', async () => {
    const adapter = createIsolated({
      cycleSeconds: 10,
      simNow: tpe('2026-11-30T10:00:00.000'),
      rawCountOverride: 9999,
    })

    const snap = await adapter.getSnapshot('LINE-A1')
    expect(snap.maxCap).toBe(2880)
    expect(snap.theoretical).toBe(720)
    expect(snap.rawCount).toBe(9999)
    expect(snap.count).toBe(2880)
    expect(snap.shift.shiftId).toBe('DAY')
  })

  it('submitAndonReport 冪等去重：同一個 idempotencyKey 重送第二次回傳 duplicate=true 且不重複寫入', async () => {
    const adapter = createIsolated({
      simNow: tpe('2026-11-30T10:05:00.000'),
    })
    const events: string[] = []
    adapter.subscribe((e) => events.push(e.type))

    const report = makeReport({ idempotencyKey: 'key-123', alertId: 'alt-1' })
    const first = await adapter.submitAndonReport(report)
    const second = await adapter.submitAndonReport(report)

    expect(first.duplicate).toBe(false)
    expect(second.duplicate).toBe(true)
    expect(second.acceptedAt).toBe(first.acceptedAt)
    expect(events).toEqual(['ANDON_RAISED'])

    const snap = await adapter.getSnapshot('LINE-A1')
    expect(snap.activeAlerts).toHaveLength(1)

    await adapter.submitAndonReport(
      makeReport({ idempotencyKey: 'key-124', alertId: 'alt-1', action: 'RESOLVE' }),
    )
    const afterResolve = await adapter.getSnapshot('LINE-A1')
    expect(afterResolve.activeAlerts).toHaveLength(0)
  })

  it('網路斷線時拋出 AdapterNetworkError（可重試），連線恢復後可正常送出', async () => {
    const adapter = createIsolated({ online: true })
    const onConn = vi.fn()
    adapter.onConnectionChange(onConn)

    adapter.setOnline(false)
    expect(adapter.getConnectionStatus()).toBe('offline')
    expect(onConn).toHaveBeenCalledWith('offline')

    await expect(adapter.submitAndonReport(makeReport())).rejects.toThrow(AdapterNetworkError)

    adapter.setOnline(true)
    expect(adapter.getConnectionStatus()).toBe('online')
    const ack = await adapter.submitAndonReport(makeReport())
    expect(ack.duplicate).toBe(false)
  })
})

describe('ProductionAdapter 契約測試（Factory & Stubs）', () => {
  it.each([
    ['mock', MockProductionAdapter],
    ['websocket', WebSocketProductionAdapter],
    ['rest', RestProductionAdapter],
  ] as const)('createProductionAdapter("%s") 回傳正確實作且具備完整介面', (kind, Ctor) => {
    const adapter = createProductionAdapter(kind)
    expect(adapter).toBeInstanceOf(Ctor)
    expect(adapter.kind).toBe(kind)
    expect(typeof adapter.connect).toBe('function')
    expect(typeof adapter.disconnect).toBe('function')
    expect(typeof adapter.getSnapshot).toBe('function')
    expect(typeof adapter.submitAndonReport).toBe('function')
    const unsub1 = adapter.subscribe(() => {})
    const unsub2 = adapter.onConnectionChange(() => {})
    expect(typeof unsub1).toBe('function')
    expect(typeof unsub2).toBe('function')
    unsub1()
    unsub2()
  })

  it.each([
    ['websocket', new WebSocketProductionAdapter()],
    ['rest', new RestProductionAdapter()],
  ] as const)('%s stub 呼叫傳輸方法明確拋出 AdapterNotImplementedError', async (_name, stub) => {
    expect(stub.getConnectionStatus()).toBe('offline')
    await expect(stub.connect()).rejects.toThrow(AdapterNotImplementedError)
    await expect(stub.getSnapshot('LINE-A1')).rejects.toThrow(AdapterNotImplementedError)
    await expect(stub.submitAndonReport(makeReport())).rejects.toThrow(AdapterNotImplementedError)
  })
})
