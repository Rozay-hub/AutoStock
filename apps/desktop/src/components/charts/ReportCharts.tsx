/**
 * Picks the right chart for each report from the server's `series` block.
 */
import { Card } from '@/components/ui'
import { formatNaira } from '@/lib/currency'
import type { ReportPayload } from '@/lib/reportCache'
import type { ReportType } from '@/pages/reports/reportCatalog'
import { formatNairaCompact } from './chart'
import { RankBars } from './RankBars'
import { TickBarChart } from './TickBarChart'

const RECENCY_LABELS: Record<string, string> = {
  '0-7': 'Bought this week',
  '8-30': '8 to 30 days ago',
  '31-90': '1 to 3 months ago',
  '90+': 'Over 3 months ago',
}

export function ReportCharts({
  reportType,
  payload,
  start,
  end,
}: {
  reportType: ReportType
  payload: ReportPayload | null
  start?: string
  end?: string
}) {
  const series = payload?.series
  if (!series) return null

  if (reportType === 'revenue' && Array.isArray(series.revenueByDay) && series.revenueByDay.length > 0) {
    return (
      <ChartCard title="Takings by day">
        <TickBarChart
          valueLabel="Takings"
          start={start}
          end={end}
          points={series.revenueByDay.map((row: any) => ({
            date: String(row.date),
            value: Number(row.revenue) || 0,
            note: row.invoice_count ? `${row.invoice_count} sale${row.invoice_count === 1 ? '' : 's'}` : undefined,
          }))}
        />
      </ChartCard>
    )
  }

  if (reportType === 'profit' && Array.isArray(series.profitByDay) && series.profitByDay.length > 0) {
    return (
      <ChartCard title="Profit by day">
        <TickBarChart
          valueLabel="Profit"
          start={start}
          end={end}
          points={series.profitByDay.map((row: any) => ({ date: String(row.date), value: Number(row.profit) || 0 }))}
        />
      </ChartCard>
    )
  }

  if (reportType === 'valuation' && Array.isArray(series.valueByCategory) && series.valueByCategory.length > 0) {
    return (
      <ChartCard title="Stock value by part type">
        <RankBars
          valueLabel="Value at cost"
          format={formatNaira}
          compact={formatNairaCompact}
          items={series.valueByCategory.map((row: any) => ({
            label: humanizeCategory(String(row.category)),
            value: Number(row.value) || 0,
          }))}
        />
      </ChartCard>
    )
  }

  if (reportType === 'turnover' && Array.isArray(series.turnoverBySku)) {
    const rows = series.turnoverBySku.filter((row: any) => row.part && Number(row.turnover) > 0)
    if (rows.length === 0) return null
    const times = (n: number) => `${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}×`
    return (
      <ChartCard title="Sizes that sell fastest (times the stock sold over)">
        <RankBars
          valueLabel="Turnover"
          format={times}
          items={rows.map((row: any) => ({ label: String(row.part), value: Number(row.turnover) || 0 }))}
        />
      </ChartCard>
    )
  }

  if (reportType === 'product-performance' && Array.isArray(series.topByRevenue) && series.topByRevenue.length > 0) {
    return (
      <ChartCard title="Parts that brought in the most money">
        <RankBars
          valueLabel="Money made"
          format={formatNaira}
          compact={formatNairaCompact}
          items={series.topByRevenue.map((row: any) => ({
            label: String(row.product),
            value: Number(row.revenue) || 0,
            detail: `${Number(row.units_sold) || 0} sold`,
          }))}
        />
      </ChartCard>
    )
  }

  if (reportType === 'customer-analytics' && Array.isArray(series.recencyBuckets)) {
    const total = series.recencyBuckets.reduce((sum: number, row: any) => sum + (Number(row.customers) || 0), 0)
    if (total === 0) return null
    const count = (n: number) => `${n} customer${n === 1 ? '' : 's'}`
    return (
      <ChartCard title="When customers last bought">
        <RankBars
          valueLabel="Customers"
          format={count}
          compact={(n) => String(n)}
          items={series.recencyBuckets.map((row: any) => ({
            label: RECENCY_LABELS[String(row.bucket)] || String(row.bucket),
            value: Number(row.customers) || 0,
          }))}
        />
      </ChartCard>
    )
  }

  return null
}

function ChartCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card>
      <h3 className="text-section text-text-primary">{title}</h3>
      <div className="mt-4">{children}</div>
    </Card>
  )
}

function humanizeCategory(value: string): string {
  const known: Record<string, string> = {
    main: 'Main bearings',
    conrod: 'Conrod bearings',
    thrust_washer: 'Thrust washers',
    piston_ring: 'Piston rings',
    cylinder_liner: 'Cylinder liners',
    set: 'Sets',
    other: 'Other',
  }
  if (known[value]) return known[value]
  const text = value.replace(/[_-]+/g, ' ').trim()
  return text.charAt(0).toUpperCase() + text.slice(1)
}
