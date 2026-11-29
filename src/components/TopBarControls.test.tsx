import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import i18n, { LOCALE_STORAGE_KEY, setAppLocale } from '@/i18n'
import { THEME_STORAGE_KEY, ThemeProvider } from '@/theme/ThemeProvider'
import { TopBarControls } from './TopBarControls'

describe('TopBarControls — 主題與繁中/EN 快捷切換', () => {
  beforeEach(async () => {
    localStorage.clear()
    await setAppLocale('zh-TW')
  })

  it('點擊語言按鈕切換 zh-TW ↔ en 並同步 localStorage 與 <html lang>', async () => {
    render(
      <ThemeProvider defaultTheme="dark">
        <TooltipProvider>
          <TopBarControls />
        </TooltipProvider>
      </ThemeProvider>,
    )

    const langBtn = screen.getByRole('button', { name: '切換顯示語言' })
    fireEvent.click(langBtn)

    await waitFor(() => {
      expect(i18n.language).toBe('en')
    })
    expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('en')
    expect(document.documentElement.lang).toBe('en')
    expect(screen.getByRole('button', { name: 'Switch display language' })).toHaveTextContent(
      'EN / 繁中',
    )
  })

  it('點擊主題按鈕切換 dark ↔ daylight 並同步 DOM 與 localStorage', () => {
    render(
      <ThemeProvider defaultTheme="dark">
        <TooltipProvider>
          <TopBarControls />
        </TooltipProvider>
      </ThemeProvider>,
    )

    const themeBtn = screen.getByRole('button', { name: '切換顯示主題' })
    fireEvent.click(themeBtn)

    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('daylight')
    expect(document.documentElement.getAttribute('data-theme')).toBe('daylight')
    expect(document.documentElement.classList.contains('dark')).toBe(false)
  })
})
