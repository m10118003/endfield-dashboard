import { useEffect, useState } from 'react'
import type { AppRole } from '@/store/andonStore'

/**
 * 解析 hash 路由：無 hash 或未知路徑預設導向 `#/operator`（決策 B2-A），
 * `#/board` 對應大螢幕嚴格唯讀看板（決策 Q11-A）。
 */
export function parseHashRoute(hash: string): AppRole {
  const withoutHash = hash.startsWith('#') ? hash.slice(1) : hash
  const qIdx = withoutHash.indexOf('?')
  const path = (qIdx === -1 ? withoutHash : withoutHash.slice(0, qIdx)).toLowerCase()
  if (path === '/board' || path === 'board') {
    return 'board'
  }
  return 'operator'
}

/**
 * 依 modern-web-guidance `js` 規範先截取 `?` 後的查詢片段再交給 URLSearchParams，
 * 避免將 `#/route?sim=1` 整段傳入 URLSearchParams 造成 key 解析錯誤。
 */
export function shouldShowSimulator(
  search: string,
  hash: string,
  isDev: boolean = import.meta.env.DEV,
): boolean {
  if (isDev) return true
  const searchParams = new URLSearchParams(search)
  if (searchParams.get('sim') === '1') return true
  const qIdx = hash.indexOf('?')
  if (qIdx !== -1) {
    const hashParams = new URLSearchParams(hash.slice(qIdx + 1))
    if (hashParams.get('sim') === '1') return true
  }
  return false
}

export function navigateToRoute(role: AppRole): void {
  if (typeof window === 'undefined') return
  const targetHash = `#/${role}`
  if (window.location.hash !== targetHash) {
    window.location.hash = targetHash
  }
}

export function openRouteInNewTab(role: AppRole): void {
  if (typeof window === 'undefined') return
  const url = new URL(window.location.href)
  url.hash = `#/${role}`
  window.open(url.toString(), '_blank', 'noopener')
}

export function useHashRoute(): AppRole {
  const [route, setRoute] = useState<AppRole>(() => {
    if (typeof window === 'undefined') return 'operator'
    if (!window.location.hash) {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#/operator`)
    }
    return parseHashRoute(window.location.hash)
  })

  useEffect(() => {
    const onHashChange = () => {
      setRoute(parseHashRoute(window.location.hash))
    }
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  return route
}
