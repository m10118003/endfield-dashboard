import { useMemo } from 'react'
import ReactEChartsCore from 'echarts-for-react/lib/core'
import { echarts } from '@/charts/echartsCore'
import type { ChartThemeMode } from '@/charts/getChartThemeTokens'
import type { ShiftInfo } from '@/domain/shiftCalendar'
import type { ProductionSegment, TrajectoryPoint } from '@/domain/trajectory'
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
  /** i18n 語系鍵值（納入 useMemo 依賴確保 Batch 2C 切換語系即時重繪） */
  localeKey?: string
  className?: string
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
  const option = useMemo(
    () =>
      buildTrajectoryOption({
        shift,
        points,
        segments,
        ...(alerts ? { alerts } : {}),
        simNow,
        theme,
        ...(labels ? { labels } : {}),
      }),
    [shift, points, segments, alerts, simNow, theme, labels, localeKey],
  )

  return (
    <ReactEChartsCore
      echarts={echarts}
      option={option}
      notMerge={true}
      lazyUpdate={true}
      className={className}
      style={{ height: '380px', width: '100%' }}
    />
  )
}
