import { render, screen, fireEvent } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  THEME_STORAGE_KEY,
  ThemeProvider,
  readStoredTheme,
  useTheme,
} from './ThemeProvider'

function ThemeProbe() {
  const { theme, setTheme, toggleTheme } = useTheme()
  return (
    <div>
      <span data-testid="theme-value">{theme}</span>
      <button type="button" onClick={toggleTheme}>
        toggle
      </button>
      <button type="button" onClick={() => setTheme('daylight')}>
        set-daylight
      </button>
      <button type="button" onClick={() => setTheme('dark')}>
        set-dark
      </button>
    </div>
  )
}

describe('ThemeProvider — 雙主題系統（Industrial Dark / Daylight High-Contrast）', () => {
  beforeEach(() => {
    localStorage.clear()
    document.documentElement.className = ''
    document.documentElement.removeAttribute('data-theme')
  })

  it('未設定時預設為 dark，並同步 <html> class 與 data-theme', () => {
    expect(readStoredTheme()).toBe('dark')
    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    )
    expect(screen.getByTestId('theme-value')).toHaveTextContent('dark')
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
  })

  it('toggleTheme 切換至 daylight 並持久化於 localStorage，移除 .dark class', () => {
    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    )
    fireEvent.click(screen.getByText('toggle'))
    expect(screen.getByTestId('theme-value')).toHaveTextContent('daylight')
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('daylight')
    expect(document.documentElement.classList.contains('dark')).toBe(false)
    expect(document.documentElement.getAttribute('data-theme')).toBe('daylight')
  })

  it('從 localStorage 還原已儲存的 daylight 主題，無效值安全退回 dark', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'daylight')
    expect(readStoredTheme()).toBe('daylight')

    localStorage.setItem(THEME_STORAGE_KEY, 'neon-invalid')
    expect(readStoredTheme()).toBe('dark')
  })
})
