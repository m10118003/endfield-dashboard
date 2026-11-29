import { describe, expect, it } from 'vitest'
import { MemoryStorage, safeReadJson, safeWriteJson } from './safeStorage'

describe('safeStorage — JSON 讀寫、損毀隔離與 Quota 防護', () => {
  it('正常寫入與讀取 JSON 物件', () => {
    const storage = new MemoryStorage()
    const write = safeWriteJson(storage, 'k1', { a: 1, b: 'ok' })
    expect(write.ok).toBe(true)
    expect(safeReadJson<{ a: number; b: string }>(storage, 'k1')).toEqual({ a: 1, b: 'ok' })
  })

  it('偵測到損毀 JSON 時將原始內容隔離至 *.corrupt 並清除原 key', () => {
    const storage = new MemoryStorage()
    storage.setItem('andon:outbox', '{broken-json')

    expect(safeReadJson(storage, 'andon:outbox')).toBeNull()
    expect(storage.getItem('andon:outbox')).toBeNull()
    expect(storage.getItem('andon:outbox.corrupt')).toBe('{broken-json')
  })

  it('未通過 validator 的資料同樣隔離並回傳 null', () => {
    const storage = new MemoryStorage()
    safeWriteJson(storage, 'andon:cfg', { version: 999 })

    const result = safeReadJson<{ version: 1 }>(
      storage,
      'andon:cfg',
      (v): v is { version: 1 } =>
        typeof v === 'object' && v !== null && (v as { version?: unknown }).version === 1,
    )
    expect(result).toBeNull()
    expect(storage.getItem('andon:cfg')).toBeNull()
    expect(storage.getItem('andon:cfg.corrupt')).toContain('999')
  })

  it('寫入超出 Quota 時不拋出例外，回傳 quotaExceeded: true', () => {
    const fullStorage = {
      getItem: () => null,
      setItem: () => {
        throw new DOMException('Quota exceeded', 'QuotaExceededError')
      },
      removeItem: () => {},
    }
    const res = safeWriteJson(fullStorage, 'k', { big: true })
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.quotaExceeded).toBe(true)
    }
  })
})
