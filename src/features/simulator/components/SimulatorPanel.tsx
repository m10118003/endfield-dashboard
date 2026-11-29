import { useId, useState } from 'react'
import {
  ChevronDown,
  ChevronUp,
  FastForward,
  History,
  Repeat,
  Sliders,
  Timer,
  Wifi,
  WifiOff,
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { SIM_SPEEDS, type SimSpeed } from '@/domain/simClock'
import { getBrowserStorage, safeReadJson, safeWriteJson } from '@/services/offline/safeStorage'

const SIM_COLLAPSED_KEY = 'andon:sim-collapsed'

export interface SimulatorPanelProps {
  speed: SimSpeed
  isOnline: boolean
  outboxCount: number
  countdownSeconds: number | null
  onSetSpeed: (speed: SimSpeed) => void
  onLoadDemo: () => void
  onMidShiftSwitch: () => void
  onShiftCountdown: () => void
  onToggleNetwork: () => void
}

export function SimulatorPanel({
  speed,
  isOnline,
  outboxCount,
  countdownSeconds,
  onSetSpeed,
  onLoadDemo,
  onMidShiftSwitch,
  onShiftCountdown,
  onToggleNetwork,
}: SimulatorPanelProps) {
  const { t } = useTranslation()
  const panelId = useId()
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    const stored = safeReadJson<boolean>(
      getBrowserStorage(),
      SIM_COLLAPSED_KEY,
      (v): v is boolean => typeof v === 'boolean',
    )
    return stored ?? true
  })

  function toggleCollapsed() {
    setCollapsed((prev) => {
      const next = !prev
      safeWriteJson(getBrowserStorage(), SIM_COLLAPSED_KEY, next)
      return next
    })
  }

  return (
    <aside
      className="fixed bottom-6 left-6 z-40 max-w-[calc(100vw-8rem)]"
      aria-label={t('simulator.title')}
    >
      <div className="rounded-xl border border-border bg-card/95 shadow-lg backdrop-blur-sm">
        <button
          type="button"
          aria-expanded={!collapsed}
          aria-controls={panelId}
          aria-label={t('simulator.toggleAria')}
          onClick={toggleCollapsed}
          className="flex h-11 w-full items-center justify-between gap-3 px-3.5 text-xs font-semibold hover:bg-accent/50 rounded-xl transition-colors"
        >
          <span className="flex items-center gap-2">
            <Sliders className="size-4 text-andon-info shrink-0" />
            <span className="whitespace-nowrap">{t('simulator.title')}</span>
            <Badge variant="secondary" className="px-1.5 py-0 text-[10px] tabular-nums">
              {speed}x
            </Badge>
            {!isOnline && (
              <Badge variant="destructive" className="px-1.5 py-0 text-[10px] tabular-nums">
                OFFLINE ({outboxCount})
              </Badge>
            )}
            {countdownSeconds !== null && (
              <Badge variant="destructive" className="px-1.5 py-0 text-[10px] tabular-nums animate-pulse">
                {countdownSeconds}s
              </Badge>
            )}
          </span>
          {collapsed ? <ChevronUp className="size-4 shrink-0" /> : <ChevronDown className="size-4 shrink-0" />}
        </button>

        {!collapsed && (
          <div id={panelId} className="w-72 space-y-3 border-t border-border p-3.5 text-xs">
            {/* 時間倍率 1x / 10x / 30x / 60x */}
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 text-muted-foreground">
                <FastForward className="size-3.5" />
                <span>{t('simulator.speedLabel')}</span>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {SIM_SPEEDS.map((s) => (
                  <Button
                    key={s}
                    type="button"
                    size="sm"
                    variant={speed === s ? 'default' : 'outline'}
                    onClick={() => onSetSpeed(s)}
                    className="h-8 px-2 font-semibold tabular-nums"
                  >
                    {s}x
                  </Button>
                ))}
              </div>
            </div>

            <Separator />

            {/* 情境快速動作 */}
            <div className="space-y-1.5">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={onLoadDemo}
                className="h-9 w-full justify-start gap-2 text-xs"
              >
                <History className="size-3.5 shrink-0" />
                <span className="truncate">{t('simulator.loadDemo')}</span>
              </Button>

              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={onMidShiftSwitch}
                className="h-9 w-full justify-start gap-2 text-xs"
              >
                <Repeat className="size-3.5 shrink-0" />
                <span className="truncate">{t('simulator.midShiftSwitch')}</span>
              </Button>

              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={onShiftCountdown}
                className="h-9 w-full justify-start gap-2 text-xs"
              >
                <Timer className="size-3.5 shrink-0" />
                <span className="truncate">{t('simulator.shiftCountdown')}</span>
              </Button>
            </div>

            <Separator />

            {/* 模擬斷線 / 恢復 */}
            <div className="space-y-1.5">
              <div className="text-muted-foreground">{t('simulator.networkLabel')}</div>
              <Button
                type="button"
                size="sm"
                variant={isOnline ? 'outline' : 'destructive'}
                onClick={onToggleNetwork}
                className="h-9 w-full justify-start gap-2 text-xs"
              >
                {isOnline ? (
                  <>
                    <WifiOff className="size-3.5 shrink-0" />
                    <span>{t('simulator.goOffline')}</span>
                  </>
                ) : (
                  <>
                    <Wifi className="size-3.5 shrink-0" />
                    <span>{t('simulator.goOnline')}</span>
                  </>
                )}
              </Button>
            </div>
          </div>
        )}
      </div>
    </aside>
  )
}
