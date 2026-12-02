import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Button, Card, Input, Notice, PageHeader, Select } from '@/components/ui'
import { useAuthStore } from '@/store/authStore'
import { formatNaira } from '@/lib/currency'
import { query } from '@/lib/db'
import {
  ensureReportCacheTables,
  getFilterHash,
  getFilterState,
  getLatestSnapshot,
  saveFilterState,
  saveSnapshot,
  type ReportPayload,
} from '@/lib/reportCache'
import { fetchReportOnline } from '@/lib/reportsApi'
import { ReportCharts } from '@/components/charts/ReportCharts'
import { REPORT_CARD_MAP, type DatePreset, type ReportFilters, type ReportType } from './reportCatalog'

interface OptionRow {
  id: string
  name: string
}

const PRESET_OPTIONS: Array<{ value: DatePreset; label: string }> = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: 'last7', label: 'Last 7 days' },
  { value: 'last30', label: 'Last 30 days' },
  { value: 'thisMonth', label: 'This month' },
  { value: 'lastMonth', label: 'Last month' },
  { value: 'custom', label: 'Custom' },
]

const CATEGORY_OPTIONS = [
  { value: '', label: 'All categories' },
  { value: 'main', label: 'Main' },
  { value: 'conrod', label: 'Conrod' },
  { value: 'thrust_washer', label: 'Thrust washer' },
  { value: 'piston_ring', label: 'Piston Ring' },
  { value: 'cylinder_liner', label: 'Cylinder Liner' },
  { value: 'other', label: 'Other' },
  { value: 'set', label: 'Set' },
]

export function ReportDetailPage() {
  const { reportType } = useParams<{ reportType: ReportType }>()
  const report = reportType ? REPORT_CARD_MAP[reportType] : null
  const navigate = useNavigate()
  const { business } = useAuthStore()

  const [products, setProducts] = useState<OptionRow[]>([])
  const [customers, setCustomers] = useState<OptionRow[]>([])
  const [filters, setFilters] = useState<ReportFilters>(defaultFilters())
  const [loading, setLoading] = useState(false)
  const [payload, setPayload] = useState<ReportPayload | null>(null)
  const [banner, setBanner] = useState<string | null>(null)
  const [tableRowLimits, setTableRowLimits] = useState<Record<string, number>>({})

  useEffect(() => {
    if (!reportType || !report) return
    void initialize()
  }, [reportType, report, business?.id])

  const initialize = async () => {
    if (!reportType || !report || !business?.id) return
    await ensureReportCacheTables()
    await loadOptions()
    const persisted = await getFilterState(reportType)
    // A saved preset like "Last 30 days" is re-worked from today, so yesterday's dates don't stick.
    const initialFilters = persisted
      ? persisted.preset === 'custom'
        ? persisted
        : { ...persisted, ...presetToRange(persisted.preset) }
      : defaultFilters()
    setFilters(initialFilters)
    await loadReport(initialFilters)
  }

  const loadOptions = async () => {
    if (!business?.id) return
    try {
      const [productRows, customerRows] = await Promise.all([
        query<OptionRow>(
          `SELECT id, name
           FROM products
           WHERE business_id = ? AND is_active = 1
           ORDER BY name
           LIMIT 200`,
          [business.id],
        ),
        query<OptionRow>(
          `SELECT id, name
           FROM customers
           WHERE business_id = ? AND is_active = 1
           ORDER BY name
           LIMIT 200`,
          [business.id],
        ),
      ])
      setProducts(productRows)
      setCustomers(customerRows)
    } catch (error) {
      console.error('Failed to load report filter options:', error)
      setProducts([])
      setCustomers([])
    }
  }

  const onPresetChange = (preset: DatePreset) => {
    const range = presetToRange(preset)
    setFilters((current) => ({
      ...current,
      preset,
      start: range.start,
      end: range.end,
    }))
  }

  const onApply = async () => {
    await loadReport(filters)
  }

  const onReset = async () => {
    const reset = defaultFilters()
    setFilters(reset)
    await loadReport(reset)
  }

  const loadReport = async (nextFilters: ReportFilters) => {
    if (!reportType || !report) return
    setLoading(true)
    setBanner(null)

    const hashInput = {
      reportType,
      start: nextFilters.start,
      end: nextFilters.end,
      categoryId: nextFilters.categoryId || null,
      productId: nextFilters.productId || null,
      customerId: nextFilters.customerId || null,
      branchId: nextFilters.branchId || null,
      deadDays: nextFilters.deadDays,
    }
    const filterHash = await getFilterHash(hashInput)

    try {
      const nextPayload = await fetchReportOnline(reportType, nextFilters)
      setPayload(nextPayload)
      await saveSnapshot(reportType, filterHash, nextPayload)
      await saveFilterState(reportType, nextFilters)
      setBanner(null)
      return
    } catch (error: any) {
      console.warn(`Report refresh failed for ${reportType}:`, error)
    } finally {
      setLoading(false)
    }

    const cachedExact = await getLatestSnapshot(reportType, filterHash)
    if (cachedExact?.payload) {
      setPayload(cachedExact.payload)
      await saveFilterState(reportType, nextFilters)
      setBanner(`Offline: showing last saved report from ${new Date(cachedExact.generatedAt).toLocaleString('en-NG')}.`)
      return
    }

    const cachedAny = await getLatestSnapshot(reportType)
    if (cachedAny?.payload) {
      setPayload(cachedAny.payload)
      await saveFilterState(reportType, nextFilters)
      setBanner(
        `Could not refresh with current filters. Offline: showing last saved report from ${new Date(cachedAny.generatedAt).toLocaleString('en-NG')}.`,
      )
      return
    }

    setPayload(null)
    setBanner('Could not refresh and no cached snapshot is available yet.')
  }

  const tableEntries = useMemo(() => Object.entries(payload?.tables || {}), [payload])
  const currency = payload?.meta?.currency || 'NGN'

  useEffect(() => {
    setTableRowLimits({})
  }, [payload?.meta?.generatedAt, reportType])

  const exportCsv = () => {
    if (!tableEntries.length) {
      alert('No table data available for export.')
      return
    }

    const sections: string[] = []
    for (const [tableName, rows] of tableEntries) {
      if (!Array.isArray(rows) || rows.length === 0) continue
      const headers = Object.keys(rows[0])
      sections.push(`# ${tableName}`)
      sections.push(headers.join(','))
      for (const row of rows) {
        sections.push(
          headers
            .map((key) => {
              const value = row[key]
              const text = value === null || value === undefined ? '' : String(value)
              return `"${text.replace(/"/g, '""')}"`
            })
            .join(','),
        )
      }
      sections.push('')
    }

    if (!sections.length) {
      alert('No table data available for export.')
      return
    }

    const blob = new Blob([sections.join('\n')], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${reportType}-${filters.start}-to-${filters.end}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  if (!reportType || !report) {
    return (
      <Card>
        <p className="text-body text-danger-600">Invalid report type.</p>
        <Button className="mt-3" onClick={() => navigate('/reports')}>
          Back to reports
        </Button>
      </Card>
    )
  }

  return (
    <div className="mx-auto max-w-[1180px] space-y-5">
      <PageHeader
        className="!mb-0"
        back={
          <button className="text-paper-500 hover:text-ink-600" onClick={() => navigate('/reports')}>
            ← Reports
          </button>
        }
        title={report.name}
        meta={report.description}
        actions={
          <>
            <Button variant="secondary" onClick={() => void loadReport(filters)} loading={loading}>
              Refresh
            </Button>
            <Button variant="secondary" onClick={exportCsv} disabled={!payload}>
              Export CSV
            </Button>
          </>
        }
      />

      {banner && <Notice tone="signal">{banner}</Notice>}

      <Card>
        <div className="grid grid-cols-1 gap-3 xl:grid-cols-4">
          <Select
            label="Date range"
            value={filters.preset}
            onChange={(event) => onPresetChange(event.target.value as DatePreset)}
            options={PRESET_OPTIONS}
          />
          <Input
            label="Start"
            type="date"
            value={filters.start}
            onChange={(event) => setFilters((current) => ({ ...current, start: event.target.value, preset: 'custom' }))}
          />
          <Input
            label="End"
            type="date"
            value={filters.end}
            onChange={(event) => setFilters((current) => ({ ...current, end: event.target.value, preset: 'custom' }))}
          />
          <Input
            label="Dead stock days"
            type="number"
            min={1}
            value={String(filters.deadDays)}
            onChange={(event) =>
              setFilters((current) => ({
                ...current,
                deadDays: Number(event.target.value) > 0 ? Number(event.target.value) : 90,
              }))
            }
          />
          <Select
            label="Category"
            value={filters.categoryId}
            onChange={(event) => setFilters((current) => ({ ...current, categoryId: event.target.value }))}
            options={CATEGORY_OPTIONS}
          />
          <Select
            label="Product"
            value={filters.productId}
            onChange={(event) => setFilters((current) => ({ ...current, productId: event.target.value }))}
            options={[{ value: '', label: 'All products' }, ...products.map((row) => ({ value: row.id, label: row.name }))]}
          />
          <Select
            label="Customer"
            value={filters.customerId}
            onChange={(event) => setFilters((current) => ({ ...current, customerId: event.target.value }))}
            options={[{ value: '', label: 'All customers' }, ...customers.map((row) => ({ value: row.id, label: row.name }))]}
          />
          <Input
            label="Branch / Location"
            value={filters.branchId}
            onChange={(event) => setFilters((current) => ({ ...current, branchId: event.target.value }))}
            placeholder="Optional branch id"
          />
        </div>
        <div className="mt-4 flex gap-2">
          <Button onClick={() => void onApply()} loading={loading}>
            Apply
          </Button>
          <Button variant="secondary" onClick={() => void onReset()} disabled={loading}>
            Reset
          </Button>
        </div>
      </Card>

      {payload?.kpis && (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-px overflow-hidden rounded-lg border border-border bg-border">
          {Object.entries(payload.kpis).map(([key, value], i) => (
            <div key={key} className="bg-surface-panel px-5 py-4">
              <p className="label">{humanizeKey(key)}</p>
              <p className={`num mt-1.5 font-semibold tracking-[-0.02em] text-ink-600 ${i === 0 ? 'display text-[30px] leading-none' : 'text-xl'}`}>
                {formatValue(value, key, currency)}
              </p>
            </div>
          ))}
        </div>
      )}

      {reportType && (
        <ReportCharts
          reportType={reportType}
          payload={payload}
          start={payload?.meta?.filters?.start ?? filters.start}
          end={payload?.meta?.filters?.end ?? filters.end}
        />
      )}

      {!payload && !loading && (
        <div className="rounded-lg border border-dashed border-border-strong px-6 py-10 text-center text-sm text-paper-500">
          This report runs on the server. Connect to the internet and press Refresh; after that it opens offline.
        </div>
      )}

      {tableEntries.map(([tableName, rows]) => (
        <ReportTable
          key={tableName}
          tableName={tableName}
          rows={rows}
          currency={currency}
          rowLimit={tableRowLimits[tableName] || DEFAULT_TABLE_ROWS}
          onShowMore={() =>
            setTableRowLimits((current) => ({
              ...current,
              [tableName]: Math.min(rows.length, (current[tableName] || DEFAULT_TABLE_ROWS) + TABLE_ROWS_STEP),
            }))
          }
          onShowLess={() =>
            setTableRowLimits((current) => ({
              ...current,
              [tableName]: DEFAULT_TABLE_ROWS,
            }))
          }
        />
      ))}
    </div>
  )
}

const DEFAULT_TABLE_ROWS = 10
const TABLE_ROWS_STEP = 10

function ReportTable({
  tableName,
  rows,
  currency,
  rowLimit,
  onShowMore,
  onShowLess,
}: {
  tableName: string
  rows: any[]
  currency: string
  rowLimit: number
  onShowMore: () => void
  onShowLess: () => void
}) {
  if (!Array.isArray(rows) || rows.length === 0) return null

  const headers = Object.keys(rows[0] || {})
  const visibleRows = rows.slice(0, rowLimit)
  const numericKey = headers.find((header) => typeof rows[0][header] === 'number') || null
  const maxNumeric = numericKey
    ? Math.max(1, ...rows.map((row) => (typeof row[numericKey] === 'number' ? Math.abs(row[numericKey]) : 0)))
    : 1

  return (
    <Card>
      <h3 className="text-section text-text-primary">{humanizeKey(tableName)}</h3>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr className="border-b border-border">
              {headers.map((header) => (
                <th key={header} className="col-head px-2 py-2 text-left">
                  {humanizeKey(header)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((row, idx) => (
              <tr key={`${tableName}-${idx}`} className="border-b border-slate-100">
                {headers.map((header) => {
                  const value = row[header]
                  if (numericKey === header && typeof value === 'number') {
                    const width = Math.min(100, Math.max(3, (Math.abs(value) / maxNumeric) * 100))
                    return (
                      <td key={header} className="px-2 py-2 text-sm text-slate-700">
                        <div className="flex items-center gap-2">
                          <span>{formatValue(value, header, currency)}</span>
                          <div className="h-1.5 w-24 bg-paper-200">
                            <div className="h-1.5 bg-amber-500" style={{ width: `${width}%` }} />
                          </div>
                        </div>
                      </td>
                    )
                  }
                  const display = formatValue(value, header, currency)
                  return (
                    <td key={header} className="px-2 py-2 text-sm text-slate-700">
                      <span title={String(value ?? '')}>{display}</span>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > DEFAULT_TABLE_ROWS && (
        <div className="mt-3 flex items-center justify-between gap-2">
          <p className="text-xs text-slate-500">
            Showing {Math.min(rowLimit, rows.length)} of {rows.length}
          </p>
          <div className="flex gap-2">
            {rowLimit < rows.length && (
              <Button variant="secondary" onClick={onShowMore}>
                Show more
              </Button>
            )}
            {rowLimit > DEFAULT_TABLE_ROWS && (
              <Button variant="secondary" onClick={onShowLess}>
                Show less
              </Button>
            )}
          </div>
        </div>
      )}
    </Card>
  )
}

function defaultFilters(): ReportFilters {
  const range = presetToRange('last30')
  return {
    preset: 'last30',
    start: range.start,
    end: range.end,
    categoryId: '',
    productId: '',
    customerId: '',
    branchId: '',
    deadDays: 90,
  }
}

function presetToRange(preset: DatePreset): { start: string; end: string } {
  const now = new Date()
  const today = toDateText(now)

  if (preset === 'today') {
    return { start: today, end: today }
  }
  if (preset === 'yesterday') {
    const yesterday = new Date(now)
    yesterday.setDate(yesterday.getDate() - 1)
    const text = toDateText(yesterday)
    return { start: text, end: text }
  }
  if (preset === 'last7') {
    const start = new Date(now)
    start.setDate(start.getDate() - 6)
    return { start: toDateText(start), end: today }
  }
  if (preset === 'last30') {
    const start = new Date(now)
    start.setDate(start.getDate() - 29)
    return { start: toDateText(start), end: today }
  }
  if (preset === 'thisMonth') {
    const start = new Date(now.getFullYear(), now.getMonth(), 1)
    return { start: toDateText(start), end: today }
  }
  if (preset === 'lastMonth') {
    const start = new Date(now.getFullYear(), now.getMonth() - 1, 1)
    const end = new Date(now.getFullYear(), now.getMonth(), 0)
    return { start: toDateText(start), end: toDateText(end) }
  }
  return { start: today, end: today }
}

function toDateText(date: Date): string {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
}

// Plain names for the server's report keys (table titles, column heads, figures).
const REPORT_LABELS: Record<string, string> = {
  topProducts: 'Top sellers, by part and size',
  topProductsByProfit: 'Most profit, by part and size',
  worstProductsByProfit: 'Least profit, by part and size',
  unitsSoldByProduct: 'Units sold, by part and size',
  revenueByProduct: 'Money made, by part and size',
  returnCounts: 'Returns, by part and size',
  skuValuation: 'Stock value, by part and size',
  deadStock: 'Not sold lately',
  fastMoving: 'Selling fast',
  slowMoving: 'Selling slowly',
  revenueByDay: 'Takings by day',
  revenueByCategory: 'Takings by part type',
  profitByCategory: 'Profit by part type',
  valueByCategory: 'Value by part type',
  topCustomersBySpend: 'Customers who spend most',
  customerFrequency: 'How often customers buy',
  recencyBuckets: 'When customers last bought',
  part: 'Part and size',
  product: 'Part',
  units_sold: 'Units sold',
  qty_on_hand: 'In stock',
  avg_cost: 'Average cost',
  cogs: 'Cost',
  margin_pct: 'Margin %',
  invoice_count: 'Sales',
  return_count: 'Returned',
  share_pct: 'Share %',
  last_sold_date: 'Last sold',
  days_since_sold: 'Days since sold',
  opening_qty: 'Opening stock',
  closing_qty: 'Closing stock',
  avg_inventory: 'Average stock',
  turnover_rate: 'Turnover',
  avg_inventory_approx: 'Estimated',
  grossRevenue: 'Takings',
  invoiceCount: 'Sales',
  averageOrderValue: 'Average sale',
  totalInventoryValue: 'Stock value',
  deadStockCount: 'Sizes not sold lately',
  skuCount: 'Sizes counted',
  bestSellerUnits: 'Units of best seller',
  topRevenueProduct: 'Top part and size',
  topRevenueValue: 'Its takings',
  avgSpendPerCustomer: 'Average spend per customer',
  fastMovingCount: 'Sizes selling fast',
  slowMovingCount: 'Sizes selling slowly',
  grossMarginPct: 'Margin %',
  grossProfit: 'Profit',
  overallTurnover: 'Turnover',
}

function humanizeKey(value: string): string {
  if (REPORT_LABELS[value]) return REPORT_LABELS[value]
  const label = value
    .replace(/([A-Z])/g, ' $1')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^./, (char) => char.toUpperCase())
  return label.replace(/\bPct\b/gi, '%')
}

function formatValue(value: any, key = '', currency = 'NGN'): string {
  if (value === null || value === undefined || value === '') return '—'
  if (key.toLowerCase() === 'sku') {
    return normalizeSku(String(value))
  }
  if (typeof value === 'number') {
    if (isPercentField(key)) {
      return `${value.toLocaleString(undefined, { maximumFractionDigits: 2 })}%`
    }
    if (isCurrencyField(key)) {
      return currency === 'NGN'
        ? formatNaira(value)
        : new Intl.NumberFormat('en-NG', { style: 'currency', currency, maximumFractionDigits: 2 }).format(value)
    }
    return Number.isInteger(value) ? value.toLocaleString('en-NG') : value.toLocaleString(undefined, { maximumFractionDigits: 2 })
  }
  return String(value)
}

function isCurrencyField(key: string): boolean {
  return /(revenue|profit|cogs|cost|value|spend|amount|price)/i.test(key)
}

function isPercentField(key: string): boolean {
  return /(margin|pct|percent|share)/i.test(key)
}

function normalizeSku(raw: string): string {
  const parts = raw.split(':')
  const base = parts[0] || raw
  if (!looksLikeInternalId(base)) {
    return raw
  }
  const compactBase = `ID-${base.slice(0, 8)}`
  return parts.length > 1 ? `${compactBase}:${parts.slice(1).join(':')}` : compactBase
}

function looksLikeInternalId(value: string): boolean {
  if (value.length < 20) return false
  return /^[a-f0-9-]+$/i.test(value)
}
