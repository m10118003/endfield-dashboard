import { Languages, Moon, Sun } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { setAppLocale, type SupportedLocale } from '@/i18n'
import { useTheme } from '@/theme/ThemeProvider'

export function TopBarControls() {
  const { theme, toggleTheme } = useTheme()
  const { t, i18n } = useTranslation()
  const isZh = i18n.language !== 'en'

  function handleLocaleToggle() {
    const next: SupportedLocale = isZh ? 'en' : 'zh-TW'
    void setAppLocale(next)
  }

  return (
    <div className="flex shrink-0 items-center gap-1.5">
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
