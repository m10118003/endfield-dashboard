import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'

export const DISPLAY_SCALE_OPTIONS = [1, 1.25, 1.5] as const
export type DisplayScale = (typeof DISPLAY_SCALE_OPTIONS)[number]

export const DISPLAY_SCALE_STORAGE_KEY = 'andon-ui-scale'

export function isDisplayScale(value: unknown): value is DisplayScale {
  return typeof value === 'number' && (DISPLAY_SCALE_OPTIONS as readonly number[]).includes(value)
}

export function readStoredDisplayScale(): DisplayScale {
  try {
    const raw = window.localStorage.getItem(DISPLAY_SCALE_STORAGE_KEY)
    if (raw === null) return 1
    const parsed = Number(raw)
    return isDisplayScale(parsed) ? parsed : 1
  } catch {
    return 1
  }
}

export function applyDisplayScaleToDocument(scale: DisplayScale): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  root.style.setProperty('--ui-scale', String(scale))
  root.setAttribute('data-ui-scale', String(scale))
}

interface DisplayScaleContextValue {
  scale: DisplayScale
  setScale: (next: DisplayScale) => void
  cycleScale: () => void
}

const DEFAULT_CONTEXT: DisplayScaleContextValue = {
  scale: 1,
  setScale: () => {},
  cycleScale: () => {},
}

const DisplayScaleContext = createContext<DisplayScaleContextValue>(DEFAULT_CONTEXT)

export function DisplayScaleProvider({
  children,
  defaultScale,
}: {
  children: ReactNode
  defaultScale?: DisplayScale
}) {
  const [scale, setScaleState] = useState<DisplayScale>(
    () => defaultScale ?? readStoredDisplayScale(),
  )

  useEffect(() => {
    applyDisplayScaleToDocument(scale)
    try {
      window.localStorage.setItem(DISPLAY_SCALE_STORAGE_KEY, String(scale))
    } catch {
      // ignore storage errors
    }
  }, [scale])

  const setScale = useCallback((next: DisplayScale) => {
    setScaleState(next)
  }, [])

  const cycleScale = useCallback(() => {
    setScaleState((prev) => {
      const idx = DISPLAY_SCALE_OPTIONS.indexOf(prev)
      return DISPLAY_SCALE_OPTIONS[(idx + 1) % DISPLAY_SCALE_OPTIONS.length] ?? 1
    })
  }, [])

  const value = useMemo(
    () => ({ scale, setScale, cycleScale }),
    [scale, setScale, cycleScale],
  )

  return <DisplayScaleContext.Provider value={value}>{children}</DisplayScaleContext.Provider>
}

export function useDisplayScale(): DisplayScaleContextValue {
  return useContext(DisplayScaleContext)
}
