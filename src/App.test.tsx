import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setAppLocale } from '@/i18n'
import { ThemeProvider } from '@/theme/ThemeProvider'
import App from './App'

// jsdom 無 Canvas，mock ReactEChartsCore 只驗證圖表元件有掛載並接收正確 props（findings F6）
vi.mock('echarts-for-react/lib/core', () => ({
  default: ({ option }: { option: unknown }) => (
    <div data-testid="echarts-mock" data-has-option={option ? 'yes' : 'no'} />
  ),
}))

describe('App — 雙模式路由（#/operator vs #/board）、FAB 6 大異常與 Simulator 整合', () => {
  beforeEach(async () => {
    localStorage.clear()
    await setAppLocale('zh-TW')
    window.location.hash = '#/operator'
  })

  it('#/board 看板模式嚴格唯讀：隱藏右下角問題回報 FAB 與機型選擇器（Q11-A / R2）', () => {
    window.location.hash = '#/board'
    render(
      <ThemeProvider defaultTheme="dark">
        <App />
      </ThemeProvider>,
    )

    expect(screen.getByText('大螢幕看板（唯讀）')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '開啟產線異常回報與解除面板' })).not.toBeInTheDocument()
    expect(screen.queryByRole('combobox', { name: '切換生產機型與節拍' })).not.toBeInTheDocument()
    // 保留頂部異常橫幅與低調切換操作端入口
    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '切換操作端' })).toBeInTheDocument()
  })

  it('#/operator 操作模式：透過右下角 FAB 送出緊急停線並可於面板一鍵解除', async () => {
    window.location.hash = '#/operator'
    render(
      <ThemeProvider defaultTheme="dark">
        <App />
      </ThemeProvider>,
    )

    const fab = screen.getByRole('button', { name: '開啟產線異常回報與解除面板' })
    fireEvent.click(fab)

    // 展開後呈現 6 種工廠合理異常按鈕
    expect(screen.getByRole('button', { name: /緊急停線／產線停止/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /機台／設備異常/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /缺料／供料異常/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /品質異常／抽檢不良/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /換線／治具校正超時/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /工安／環境安全異常/ })).toBeInTheDocument()

    // 選擇「緊急停線」並送出
    fireEvent.click(screen.getByRole('button', { name: /緊急停線／產線停止/ }))
    fireEvent.click(screen.getByRole('button', { name: '送出異常回報' }))

    await waitFor(() => {
      expect(screen.getByText(/產線異常停線中/)).toBeInTheDocument()
    })

    // 解除所有未解除異常
    const resolveButtons = screen.getAllByRole('button', { name: '解除異常' })
    for (const btn of resolveButtons) {
      fireEvent.click(btn)
    }

    await waitFor(() => {
      expect(screen.getByText('目前無未解除異常，產線運行正常。')).toBeInTheDocument()
      // 常駐異常狀態橫幅就地切換為正常狀態列（Zero Layout Shift）
      expect(screen.getByRole('status')).toHaveTextContent('產線運行正常 · 無未解除異常')
    })
  })

  it('左下角 Simulator 可展開切換倍率與模擬網路斷線', () => {
    window.location.hash = '#/operator'
    render(
      <ThemeProvider defaultTheme="dark">
        <App />
      </ThemeProvider>,
    )

    const toggle = screen.getByRole('button', { name: '收合或展開 Simulator 控制列' })
    fireEvent.click(toggle)

    fireEvent.click(screen.getByRole('button', { name: '30x' }))
    expect(screen.getByText('30x 倍率')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '模擬斷線' }))
    expect(screen.getByText('OFFLINE · 待送 0 筆')).toBeInTheDocument()
  })
})
