/**
 * Ranked horizontal bars (part types, top parts, customer groups).
 * Same container and tooltip as the day chart; the bar you point at turns amber.
 */
import { useState } from 'react'
import { Bar, BarChart, Cell, LabelList, Tooltip, XAxis, YAxis } from 'recharts'
import { ChartContainer, ChartTooltipCard, CHART_COLORS } from './chart'

export interface RankItem {
  label: string
  value: number
  detail?: string
}

const prefersReducedMotion =
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

export function RankBars({
  items,
  valueLabel,
  format,
  compact,
  limit = 8,
}: {
  items: RankItem[]
  valueLabel: string
  format: (value: number) => string
  compact?: (value: number) => string
  limit?: number
}) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null)
  const data = items.filter((item) => Number.isFinite(item.value)).slice(0, limit)
  if (data.length === 0) return null

  const labelWidth = Math.min(180, Math.max(72, ...data.map((d) => d.label.length * 7 + 8)))

  return (
    <ChartContainer height={data.length * 36 + 8} config={{ value: { label: valueLabel, color: CHART_COLORS.ink } }}>
      <BarChart
        data={data}
        layout="vertical"
        margin={{ top: 4, right: 72, bottom: 4, left: 0 }}
        barCategoryGap={10}
        onMouseMove={(state: any) => {
          const idx = state?.activeTooltipIndex
          setActiveIndex(idx === undefined || idx === null ? null : Number(idx))
        }}
        onMouseLeave={() => setActiveIndex(null)}
      >
        <XAxis type="number" hide domain={[0, 'dataMax']} />
        <YAxis
          type="category"
          dataKey="label"
          width={labelWidth}
          tickLine={false}
          axisLine={false}
          tick={{ fontSize: 12, fontFamily: 'IBM Plex Sans, sans-serif', fill: '#3D3B37' }}
        />
        <Tooltip
          cursor={{ fill: '#F2F1EE' }}
          isAnimationActive={false}
          content={({ active, payload }: any) => {
            if (!active || !payload?.length) return null
            const item = payload[0].payload as RankItem
            return (
              <ChartTooltipCard
                title={item.label}
                rows={[
                  { label: valueLabel, value: format(item.value), color: CHART_COLORS.amber },
                  ...(item.detail ? [{ label: '', value: item.detail }] : []),
                ]}
              />
            )
          }}
        />
        <Bar
          dataKey="value"
          radius={[0, 3, 3, 0]}
          isAnimationActive={!prefersReducedMotion}
          animationDuration={500}
        >
          {data.map((_, index) => (
            <Cell
              key={index}
              fill={index === activeIndex ? CHART_COLORS.amber : CHART_COLORS.ink}
              fillOpacity={activeIndex === null || index === activeIndex ? 1 : 0.5}
              style={{ transition: prefersReducedMotion ? 'none' : 'fill 160ms ease-out, fill-opacity 160ms ease-out' }}
            />
          ))}
          <LabelList
            dataKey="value"
            position="right"
            offset={8}
            className="num"
            fontSize={11}
            fill="#57544F"
            formatter={(v: any) => (compact ?? format)(Number(v))}
          />
        </Bar>
      </BarChart>
    </ChartContainer>
  )
}
