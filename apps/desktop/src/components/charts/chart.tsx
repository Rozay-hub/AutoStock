/**
 * Chart container and tooltip, adapted from Evil Charts (MIT, github.com/legions-developer/evilcharts),
 * trimmed for React 18 + Tailwind 3 and restyled for the AutoStock ledger look.
 *
 * Each key in `config` gets a CSS variable (--color-<key>) scoped to the chart,
 * so bars and lines can use `fill="var(--color-revenue)"`.
 */
import * as React from 'react'
import { ResponsiveContainer } from 'recharts'

export type ChartConfig = Record<string, { label: string; color: string }>

const ChartContext = React.createContext<ChartConfig | null>(null)

export function useChartConfig(): ChartConfig {
  const config = React.useContext(ChartContext)
  if (!config) throw new Error('useChartConfig must be used inside <ChartContainer />')
  return config
}

export function ChartContainer({
  config,
  height = 240,
  className = '',
  children,
}: {
  config: ChartConfig
  height?: number
  className?: string
  children: React.ReactElement
}) {
  const id = `chart-${React.useId().replace(/:/g, '')}`
  const css = `[data-chart=${id}] {\n${Object.entries(config)
    .map(([key, item]) => `  --color-${key}: ${item.color};`)
    .join('\n')}\n}`

  return (
    <ChartContext.Provider value={config}>
      <div
        data-chart={id}
        className={[
          'relative w-full text-[11px]',
          '[&_.recharts-cartesian-axis-tick_text]:fill-paper-500',
          '[&_.recharts-cartesian-axis-tick_text]:font-mono',
          "[&_.recharts-cartesian-grid_line[stroke='#ccc']]:stroke-paper-200",
          '[&_.recharts-rectangle.recharts-tooltip-cursor]:fill-paper-100',
          '[&_.recharts-surface]:outline-none [&_.recharts-layer]:outline-none',
          className,
        ].join(' ')}
        style={{ height }}
      >
        <style dangerouslySetInnerHTML={{ __html: css }} />
        <ResponsiveContainer width="100%" height="100%">
          {children}
        </ResponsiveContainer>
      </div>
    </ChartContext.Provider>
  )
}

/** Ledger-style tooltip: a small ink card with mono figures. */
export function ChartTooltipCard({
  title,
  rows,
}: {
  title: React.ReactNode
  rows: Array<{ label: string; value: string; color?: string }>
}) {
  return (
    <div className="min-w-[150px] rounded-md bg-ink-600 px-3 py-2 text-paper-50 shadow-lg">
      <p className="text-[11px] text-paper-400">{title}</p>
      {rows.map((row) => (
        <div key={row.label} className="mt-1 flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-[12px] text-paper-200">
            {row.color && <span className="h-2 w-2 rounded-[2px]" style={{ background: row.color }} />}
            {row.label}
          </span>
          <span className="num text-[13px] font-semibold">{row.value}</span>
        </div>
      ))}
    </div>
  )
}

export const CHART_COLORS = {
  ink: '#151513',
  inkSoft: '#A3A09A',
  amber: '#D97F06',
  red: '#B23A24',
  grid: '#E4E2DD',
}

/** ₦1.2m / ₦45k style labels for axes and bar tips. */
export function formatNairaCompact(value: number): string {
  const sign = value < 0 ? '-' : ''
  const abs = Math.abs(value)
  if (abs >= 1_000_000_000) return `${sign}₦${trim(abs / 1_000_000_000)}bn`
  if (abs >= 1_000_000) return `${sign}₦${trim(abs / 1_000_000)}m`
  if (abs >= 1_000) return `${sign}₦${trim(abs / 1_000)}k`
  return `${sign}₦${Math.round(abs)}`
}

function trim(n: number): string {
  return n >= 100 ? Math.round(n).toString() : n.toFixed(1).replace(/\.0$/, '')
}
