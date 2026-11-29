import { describe, expect, it } from 'vitest'
import { parseHashRoute, shouldShowSimulator } from './hashRouter'

describe('hashRouter — 雙模式路由與 ?sim=1 解析（B2-A / Q5-A）', () => {
  it('無 hash 或未知 hash 預設導向 operator（B2-A）', () => {
    expect(parseHashRoute('')).toBe('operator')
    expect(parseHashRoute('#/')).toBe('operator')
    expect(parseHashRoute('#/unknown')).toBe('operator')
  })

  it('正確解析 #/board 與 #/operator（含查詢參數）', () => {
    expect(parseHashRoute('#/board')).toBe('board')
    expect(parseHashRoute('#/board?sim=1')).toBe('board')
    expect(parseHashRoute('#/operator')).toBe('operator')
    expect(parseHashRoute('#/operator?sim=1')).toBe('operator')
  })

  it('shouldShowSimulator 在 DEV 模式或 search/hash 含 sim=1 時為 true（Q5-A）', () => {
    expect(shouldShowSimulator('', '', true)).toBe(true)
    expect(shouldShowSimulator('?sim=1', '#/operator', false)).toBe(true)
    expect(shouldShowSimulator('', '#/operator?sim=1', false)).toBe(true)
    expect(shouldShowSimulator('', '#/board?sim=0', false)).toBe(false)
    expect(shouldShowSimulator('', '#/board', false)).toBe(false)
  })
})
