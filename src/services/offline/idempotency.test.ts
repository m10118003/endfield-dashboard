import { describe, expect, it } from 'vitest'
import { createIdempotencyKey, generateUuidV4 } from './idempotency'

const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

describe('idempotency — UUID v4 與非 Secure Context Fallback', () => {
  it('預設產生合法 UUID v4，連續呼叫不重複', () => {
    const a = generateUuidV4()
    const b = generateUuidV4()
    expect(a).toMatch(UUID_V4_RE)
    expect(b).toMatch(UUID_V4_RE)
    expect(a).not.toBe(b)
  })

  it('缺乏 crypto.randomUUID 時退化為 getRandomValues 組成合法 UUID v4', () => {
    const id = generateUuidV4({
      getRandomValues: (arr) => {
        for (let i = 0; i < arr.length; i++) arr[i] = (i * 17 + 3) & 0xff
        return arr
      },
    })
    expect(id).toMatch(UUID_V4_RE)
  })

  it('createIdempotencyKey 可加上前綴方便稽核追蹤', () => {
    const key = createIdempotencyKey('andon')
    expect(key.startsWith('andon-')).toBe(true)
    expect(key.slice('andon-'.length)).toMatch(UUID_V4_RE)
  })
})
