/**
 * Day-by-day bars drawn as thin ticks that open up when you point at them.
 * Based on Evil Charts' "monospace bar" block (MIT), rebuilt without the motion library:
 * the bar keeps one SVG element per day and CSS animates its width, so it stays light and works offline.
 */
import { useMemo, useState } from 'react'
import { Bar, BarChart, CartesianGrid, ReferenceLine, Tooltip, XAxis, YAxis } from 'recharts'
import { ChartContainer, CHART_COLORS, formatNairaCompact } from './chart'
import { formatNaira } from '@/lib/currency'

export interface DayPoint {
  date: string // YYYY-MM-DD
  value: number
  note?: string // e.g. "3 sales"
}

const COLLAPSED = 0.22
const prefersReducedMotion =
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

export function TickBarChart({
  points,
  start,
  end,
  valueLabel,
  height = 220,
}: {
  points: DayPoint[]
  start?: string
  end?: string
  valueLabel: string
  height?: number
}) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null)
  const data = useMemo(() => fillDays(points, start, end), [points, start, end])

  const total = data.reduce((sum, p) => sum + p.value, 0)
  const best = data.reduce<DayPoint | null>((top, p) => (p.value > (top?.value ?? -Infinity) ? p : top), null)
  const activeDays = data.filter((p) => p.value !== 0).length
  const hasNegative = data.some((p) => p.value < 0)
  const active = activeIndex !== null ? data[activeIndex] : null

  if (data.length === 0) return null

  return (
    <div>
      <div className="flex flex-wrap items-end gap-x-8 gap-y-3 border-b border-dashed border-border pb-4">
        <Readout label="Average on a day with sales" value={activeDays > 0 ? formatNaira(Math.round(total / activeDays)) : '—'} strong />
        <Readout
          label={best && best.value > 0 ? `Best day, ${formatDay(best.date, true)}` : 'Best day'}
          value={best && best.value > 0 ? formatNaira(best.value) : '—'}
        />
        <Readout label="Days with sales" value={`${activeDays} of ${data.length}`} />
        <div className="ml-auto min-h-[38px] text-right" aria-live="polite">
          {active ? (
            <>
              <p className="label">{formatDay(active.date, true)}</p>
              <p className={`num mt-1 text-[15px] font-semibold ${active.value < 0 ? 'text-red-500' : 'text-ink-600'}`}>
                {formatNaira(active.value)}
                {active.note && <span className="ml-2 text-[12px] font-normal text-paper-500">{active.note}</span>}
              </p>
            </>
          ) : (
            <p className="label pt-5">Point at a day to see it</p>
          )}
        </div>
      </div>

      <ChartContainer
        className="mt-4"
        height={height}
        config={{ value: { label: valueLabel, color: CHART_COLORS.ink } }}
      >
        <BarChart
          data={data}
          margin={{ top: 22, right: 4, bottom: 0, left: 4 }}
          barCategoryGap={2}
          onMouseMove={(state: any) => {
            const idx = state?.activeTooltipIndex
            setActiveIndex(idx === undefined || idx === null ? null : Number(idx))
          }}
          onMouseLeave={() => setActiveIndex(null)}
        >
          <CartesianGrid vertical={false} strokeDasharray="2 4" stroke={CHART_COLORS.grid} />
          <XAxis
            dataKey="date"
            tickLine={false}
            axisLine={false}
            tickMargin={8}
            minTickGap={28}
            tickFormatter={(d: string) => formatDay(d, false)}
          />
          <YAxis
            width={56}
            tickLine={false}
            axisLine={false}
            tickCount={4}
            tickFormatter={(v: number) => formatNairaCompact(v)}
          />
          {/* drives hover tracking; the readout above the chart shows the figures */}
          <Tooltip cursor={false} content={() => null} isAnimationActive={false} />
          {hasNegative && <ReferenceLine y={0} stroke={CHART_COLORS.inkSoft} />}
          <Bar
            dataKey="value"
            isAnimationActive={!prefersReducedMotion}
            animationDuration={500}
            shape={(props: any) => <TickBar {...props} activeIndex={activeIndex} />}
          />
        </BarChart>
      </ChartContainer>
    </div>
  )
}

function TickBar(props: any) {
  const { x = 0, y = 0, width = 0, height = 0, index, value, activeIndex } = props
  const isActive = index === activeIndex
  const somethingActive = activeIndex !== null && activeIndex !== undefined
  const negative = Number(value) < 0
  // Recharts gives negative bars a negative height; normalise so the rect is drawn downwards.
  const top = height < 0 ? y + height : y
  const h = Math.abs(height)
  const fill = negative ? CHART_COLORS.red : isActive ? CHART_COLORS.amber : CHART_COLORS.ink
  const scale = isActive ? 1 : COLLAPSED
  const minWidthScale = width > 0 ? Math.max(scale, 2 / width) : scale

  return (
    <g>
      {/* full-width hit area so thin ticks are easy to point at */}
      <rect x={x} y={0} width={width} height="100%" fill="transparent" />
      <rect
        x={x}
        y={top}
        width={width}
        height={Math.max(h, value ? 1 : 0)}
        fill={fill}
        opacity={somethingActive && !isActive ? 0.45 : 1}
        style={{
          transformBox: 'fill-box',
          transformOrigin: 'center',
          transform: `scaleX(${minWidthScale})`,
          transition: prefersReducedMotion
            ? 'none'
            : 'transform 280ms cubic-bezier(0.2, 0.8, 0.2, 1), fill 160ms ease-out, opacity 160ms ease-out',
        }}
      />
      {isActive && value !== 0 && (
        <text
          x={x + width / 2}
          y={negative ? top + h + 14 : top - 7}
          textAnchor="middle"
          className="num"
          fontSize={11}
          fontWeight={600}
          fill={negative ? CHART_COLORS.red : CHART_COLORS.ink}
          style={{ pointerEvents: 'none' }}
        >
          {formatNairaCompact(Number(value))}
        </text>
      )}
    </g>
  )
}

function Readout({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="min-w-0">
      <p className="label">{label}</p>
      <p className={`num mt-1 font-semibold tracking-[-0.02em] text-ink-600 ${strong ? 'display text-[26px] leading-none' : 'text-[15px]'}`}>
        {value}
      </p>
    </div>
  )
}

/** Days with no sales still get a slot, so gaps in trade are visible. */
function fillDays(points: DayPoint[], start?: string, end?: string): DayPoint[] {
  const byDate = new Map(points.map((p) => [p.date.slice(0, 10), p]))
  const sorted = [...byDate.keys()].sort()
  const from = start || sorted[0]
  const to = end || sorted[sorted.length - 1]
  if (!from || !to) return []

  const days: DayPoint[] = []
  const cursor = new Date(`${from}T12:00:00`)
  const last = new Date(`${to}T12:00:00`)
  if (Number.isNaN(cursor.getTime()) || Number.isNaN(last.getTime())) return points
  // Long ranges are left as they come: one slot per day stops being readable past ~4 months.
  if ((last.getTime() - cursor.getTime()) / 86_400_000 > 120) return points

  while (cursor.getTime() <= last.getTime()) {
    const key = toKey(cursor)
    days.push(byDate.get(key) ? { ...byDate.get(key)!, date: key } : { date: key, value: 0 })
    cursor.setDate(cursor.getDate() + 1)
  }
  return days
}

function toKey(date: Date): string {
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${m}-${d}`
}

function formatDay(key: string, withWeekday: boolean): string {
  const date = new Date(`${key.slice(0, 10)}T12:00:00`)
  if (Number.isNaN(date.getTime())) return key
  return date.toLocaleDateString('en-GB', withWeekday
    ? { weekday: 'short', day: 'numeric', month: 'short' }
    : { day: 'numeric', month: 'short' })
}
