/**
 * safeStorage — localStorage 安全讀寫包裝（findings F5）。
 * - JSON 損毀或未通過結構驗證時，自動隔離原始內容到 `${key}.corrupt` 並清除原 key。
 * - Quota 超限或隱私模式例外不中斷主流程，改回傳結構化結果。
 */

export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export class MemoryStorage implements StorageLike {
  private readonly store = new Map<string, string>()

  getItem(key: string): string | null {
    return this.store.get(key) ?? null
  }

  setItem(key: string, value: string): void {
    this.store.set(key, value)
  }

  removeItem(key: string): void {
    this.store.delete(key)
  }

  clear(): void {
    this.store.clear()
  }
}

export function getBrowserStorage(): StorageLike {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage
    }
  } catch {
    // fallback for restricted environments
  }
  return new MemoryStorage()
}

function isolateCorrupt(storage: StorageLike, key: string, raw: string): void {
  try {
    storage.setItem(`${key}.corrupt`, raw)
  } catch {
    // ignore secondary quota failure
  }
  try {
    storage.removeItem(key)
  } catch {
    // ignore
  }
}

export function safeReadJson<T>(
  storage: StorageLike,
  key: string,
  validate?: (value: unknown) => value is T,
): T | null {
  let raw: string | null = null
  try {
    raw = storage.getItem(key)
  } catch {
    return null
  }
  if (raw === null) return null

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    isolateCorrupt(storage, key, raw)
    return null
  }

  if (validate && !validate(parsed)) {
    isolateCorrupt(storage, key, raw)
    return null
  }

  return parsed as T
}

export type SafeWriteResult =
  | { ok: true }
  | { ok: false; quotaExceeded: boolean; error: unknown }

function isQuotaError(error: unknown): boolean {
  if (error instanceof DOMException) {
    return (
      error.name === 'QuotaExceededError' ||
      error.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
      error.code === 22
    )
  }
  return false
}

export function safeWriteJson(
  storage: StorageLike,
  key: string,
  value: unknown,
): SafeWriteResult {
  try {
    storage.setItem(key, JSON.stringify(value))
    return { ok: true }
  } catch (error) {
    return { ok: false, quotaExceeded: isQuotaError(error), error }
  }
}
