import { useEffect, useMemo, useRef, useState } from 'react'
import ReactEChartsCore from 'echarts-for-react/lib/core'
import { echarts } from '@/charts/echartsCore'
import type { ChartThemeMode } from '@/charts/getChartThemeTokens'
import type { ShiftInfo } from '@/domain/shiftCalendar'
import type { ProductionSegment, TrajectoryPoint } from '@/domain/trajectory'
import { useDisplayScale } from '@/theme/DisplayScaleProvider'
import {
  buildTrajectoryOption,
  type ChartAlertMarker,
  type TrajectoryChartLabels,
} from './buildTrajectoryOption'

export interface ProductionTrajectoryChartProps {
  shift: Pick<ShiftInfo, 'shiftStartTime' | 'shiftEndTime'>
  points: readonly TrajectoryPoint[]
  segments: readonly ProductionSegment[]
  alerts?: readonly ChartAlertMarker[]
  simNow: number
  theme?: ChartThemeMode
  labels?: Partial<TrajectoryChartLabels>
  /** i18n 語系鍵值（納入 useMemo 依賴確保切換語系即時重繪） */
  localeKey?: string
  className?: string
}

export function calcResponsiveChartScale(containerWidth: number, uiScale: number): number {
  const safeWidth = containerWidth > 0 ? containerWidth : 1080
  const widthFactor = Math.max(0.9, Math.min(1.35, 0.72 + safeWidth / 3800))
  const scaleFactor = 1 + (uiScale - 1) * 0.65
  return Math.max(0.85, Math.min(1.65, +(widthFactor * scaleFactor).toFixed(2)))
}

export function ProductionTrajectoryChart({
  shift,
  points,
  segments,
  alerts,
  simNow,
  theme = 'dark',
  labels,
  localeKey = 'zh-TW',
  className,
}: ProductionTrajectoryChartProps) {
  const { scale: uiScale } = useDisplayScale()
  const containerRef = useRef<HTMLDivElement | null>(null)
  const chartRef = useRef<ReactEChartsCore | null>(null)
  const [containerWidth, setContainerWidth] = useState(1080)

  useEffect(() => {
    const el = containerRef.current
    if (!el || typeof ResizeObserver === 'undefined') return

    let rafId = 0
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (!entry) return
      const nextWidth = Math.round(entry.contentRect.width)
      if (nextWidth > 0) {
        setContainerWidth((prev) => (Math.abs(prev - nextWidth) >= 24 ? nextWidth : prev))
      }
      cancelAnimationFrame(rafId)
      rafId = requestAnimationFrame(() => {
        chartRef.current?.getEchartsInstance()?.resize()
      })
    })

    observer.observe(el)
    return () => {
      cancelAnimationFrame(rafId)
      observer.disconnect()
    }
  }, [])

  const chartScale = useMemo(
    () => calcResponsiveChartScale(containerWidth, uiScale),
    [containerWidth, uiScale],
  )

  const option = useMemo(
    () =>
      buildTrajectoryOption({
        shift,
        points,
        segments,
        ...(alerts ? { alerts } : {}),
        simNow,
        theme,
        scale: chartScale,
        ...(labels ? { labels } : {}),
      }),
    [shift, points, segments, alerts, simNow, theme, chartScale, labels, localeKey],
  )

  return (
    <div ref={containerRef} className={className ?? 'h-full w-full min-h-[260px]'}>
      <ReactEChartsCore
        ref={chartRef}
        echarts={echarts}
        option={option}
        notMerge={true}
        lazyUpdate={true}
        style={{ height: '100%', width: '100%' }}
      />
    </div>
  )
}
