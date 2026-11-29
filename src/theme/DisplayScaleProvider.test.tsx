import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  DISPLAY_SCALE_OPTIONS,
  DISPLAY_SCALE_STORAGE_KEY,
  DisplayScaleProvider,
  readStoredDisplayScale,
  useDisplayScale,
} from './DisplayScaleProvider'

function ScaleProbe() {
  const { scale, setScale } = useDisplayScale()
  return (
    <div>
      <span data-testid="scale-val">{scale}</span>
      {DISPLAY_SCALE_OPTIONS.map((opt) => (
        <button key={opt} type="button" onClick={() => setScale(opt)}>
          {`${Math.round(opt * 100)}%`}
        </button>
      ))}
    </div>
  )
}

describe('DisplayScaleProvider — 100% / 125% / 150% TV 顯示倍率', () => {
  beforeEach(() => {
    localStorage.clear()
    document.documentElement.style.removeProperty('--ui-scale')
    document.documentElement.removeAttribute('data-ui-scale')
  })

  it('預設為 1 (100%) 並寫入 --ui-scale CSS 變數', () => {
    expect(readStoredDisplayScale()).toBe(1)
    render(
      <DisplayScaleProvider>
        <ScaleProbe />
      </DisplayScaleProvider>,
    )
    expect(screen.getByTestId('scale-val')).toHaveTextContent('1')
    expect(document.documentElement.style.getPropertyValue('--ui-scale')).toBe('1')
  })

  it('切換至 125% 與 150% 會同步 --ui-scale 與 localStorage', () => {
    render(
      <DisplayScaleProvider>
        <ScaleProbe />
      </DisplayScaleProvider>,
    )
    fireEvent.click(screen.getByText('125%'))
    expect(document.documentElement.style.getPropertyValue('--ui-scale')).toBe('1.25')
    expect(localStorage.getItem(DISPLAY_SCALE_STORAGE_KEY)).toBe('1.25')

    fireEvent.click(screen.getByText('150%'))
    expect(document.documentElement.style.getPropertyValue('--ui-scale')).toBe('1.5')
    expect(localStorage.getItem(DISPLAY_SCALE_STORAGE_KEY)).toBe('1.5')
  })

  it('遇到不合法的 localStorage 值安全退回 1', () => {
    localStorage.setItem(DISPLAY_SCALE_STORAGE_KEY, '2.5')
    expect(readStoredDisplayScale()).toBe(1)
    localStorage.setItem(DISPLAY_SCALE_STORAGE_KEY, '1.5')
    expect(readStoredDisplayScale()).toBe(1.5)
  })
})
