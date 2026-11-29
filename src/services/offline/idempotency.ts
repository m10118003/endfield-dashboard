/**
 * idempotency — 冪等鍵與 UUID v4 產生器（findings F3）。
 * 優先使用 crypto.randomUUID()，在非 Secure Context（如廠區內網 HTTP 平板）退化為
 * crypto.getRandomValues() 自組 RFC-4122 v4 UUID。
 */

export interface CryptoLike {
  randomUUID?: () => string
  getRandomValues?: (array: Uint8Array<ArrayBuffer>) => Uint8Array<ArrayBuffer>
}

let fallbackSeq = 0

function formatUuidFromBytes(bytes: Uint8Array): string {
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40 // version 4
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80 // RFC 4122 variant
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}

export function generateUuidV4(cryptoImpl: CryptoLike | undefined = globalThis.crypto): string {
  if (cryptoImpl?.randomUUID) {
    return cryptoImpl.randomUUID()
  }
  if (cryptoImpl?.getRandomValues) {
    const bytes = new Uint8Array(16)
    cryptoImpl.getRandomValues(bytes)
    return formatUuidFromBytes(bytes)
  }
  // 最後防線：無 Web Crypto 時使用時間戳 + 單調遞增序號組合法 v4 格式
  fallbackSeq += 1
  const bytes = new Uint8Array(16)
  let seed = (Date.now() ^ (fallbackSeq * 2654435761)) >>> 0
  for (let i = 0; i < 16; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    bytes[i] = (seed >>> 24) & 0xff
  }
  return formatUuidFromBytes(bytes)
}

export function createIdempotencyKey(prefix = 'idem'): string {
  return `${prefix}-${generateUuidV4()}`
}
