import { Languages, MonitorUp, Moon, Sun } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { setAppLocale, type SupportedLocale } from '@/i18n'
import {
  DISPLAY_SCALE_OPTIONS,
  useDisplayScale,
  type DisplayScale,
} from '@/theme/DisplayScaleProvider'
import { useTheme } from '@/theme/ThemeProvider'

const SCALE_LABEL_KEYS: Readonly<Record<DisplayScale, 'scale100' | 'scale125' | 'scale150'>> = {
  1: 'scale100',
  1.25: 'scale125',
  1.5: 'scale150',
}

export function TopBarControls() {
  const { theme, toggleTheme } = useTheme()
  const { scale, setScale } = useDisplayScale()
  const { t, i18n } = useTranslation()
  const isZh = i18n.language !== 'en'

  function handleLocaleToggle() {
    const next: SupportedLocale = isZh ? 'en' : 'zh-TW'
    void setAppLocale(next)
  }

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
      {/* 顯示倍率精簡切換（100% / 125% / 150% TV） */}
      <div
        role="group"
        aria-label={t('app.displayScaleAria')}
        className="flex h-8 items-center rounded-lg border border-border bg-muted/40 p-0.5"
      >
        <MonitorUp className="mx-1.5 hidden size-3.5 shrink-0 text-muted-foreground sm:block" />
        {DISPLAY_SCALE_OPTIONS.map((opt) => {
          const active = scale === opt
          return (
            <button
              key={opt}
              type="button"
              aria-pressed={active}
              onClick={() => setScale(opt)}
              className={`h-7 rounded-md px-2 text-xs font-medium whitespace-nowrap tabular-nums transition-colors ${
                active
                  ? 'bg-primary text-primary-foreground shadow-xs'
                  : 'text-muted-foreground hover:bg-accent hover:text-foreground'
              }`}
            >
              {t(`app.${SCALE_LABEL_KEYS[opt]}`)}
            </button>
          )
        })}
      </div>

      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleLocaleToggle}
            aria-label={t('app.switchLanguageAria')}
            className="h-8 gap-1.5 px-2.5 text-xs font-medium whitespace-nowrap"
          >
            <Languages className="size-3.5 shrink-0" />
            <span>{isZh ? '繁中 / EN' : 'EN / 繁中'}</span>
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">{t('app.switchLanguageAria')}</TooltipContent>
      </Tooltip>

      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={toggleTheme}
            aria-label={t('app.switchThemeAria')}
            className="h-8 gap-1.5 px-2.5 text-xs font-medium whitespace-nowrap"
          >
            {theme === 'dark' ? (
              <>
                <Sun className="size-3.5 shrink-0" />
                <span className="hidden sm:inline">{t('app.themeDaylight')}</span>
              </>
            ) : (
              <>
                <Moon className="size-3.5 shrink-0" />
                <span className="hidden sm:inline">{t('app.themeDark')}</span>
              </>
            )}
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">
          {theme === 'dark' ? t('app.themeDaylight') : t('app.themeDark')}
        </TooltipContent>
      </Tooltip>
    </div>
  )
}
