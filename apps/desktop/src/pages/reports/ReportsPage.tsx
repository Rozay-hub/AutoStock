import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, Card, Input } from '@/components/ui'
import { formatNaira } from '@/lib/currency'
import { query } from '@/lib/db'
import { exportInvoicePdfFromElement } from '@/lib/printing'
import { useAuthStore } from '@/store/authStore'

type GroupMode = 'engine' | 'category'

interface VariantSnapshotRow {
  variant_id: string
  product_id: string
  engine_group: string
  category_group: string
  current_qty: number
  avg_cost: number
}

interface LogDeltaRow {
  variant_id: string
  product_id: string
  created_at: string
  qty_delta: number
}

interface GroupSummary {
  key: string
  assetValue: number
  negativeImpact: number
  netAssetValue: number
  oversoldCount: number
}

interface AggregateSummary {
  rows: GroupSummary[]
  assetValue: number
  negativeImpact: number
  netAssetValue: number
  oversoldItems: number
}

function toDateInputValue(date: Date): string {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
}

function startOfDayIso(dateText: string): string {
  return new Date(`${dateText}T00:00:00`).toISOString()
}

function endOfDayIso(dateText: string): string {
  return new Date(`${dateText}T23:59:59.999`).toISOString()
}

function roundCurrency(value: number): number {
  return Number((Number.isFinite(value) ? value : 0).toFixed(2))
}

function shortLabel(label: string): string {
  if (label.length <= 10) return label
  return `${label.slice(0, 9)}...`
}

export function ReportsPage() {
  const { business } = useAuthStore()
  const navigate = useNavigate()
  const pdfSummaryRef = useRef<HTMLDivElement | null>(null)

  const [groupMode, setGroupMode] = useState<GroupMode>('engine')
  const [includeNegative, setIncludeNegative] = useState(true)
  const [loading, setLoading] = useState(true)
  const [rows, setRows] = useState<VariantSnapshotRow[]>([])
  const [logRows, setLogRows] = useState<LogDeltaRow[]>([])
  const [hoverGroup, setHoverGroup] = useState<string | null>(null)

  const [dateFrom, setDateFrom] = useState(() => {
    const now = new Date()
    const start = new Date(now)
    start.setDate(start.getDate() - 30)
    return toDateInputValue(start)
  })
  const [dateTo, setDateTo] = useState(() => toDateInputValue(new Date()))

  const normalizedRange = useMemo(() => {
    const fallbackFrom = toDateInputValue(new Date(Date.now() - 30 * 24 * 60 * 60 * 1000))
    const fallbackTo = toDateInputValue(new Date())
    const startText = dateFrom || fallbackFrom
    const endText = dateTo || fallbackTo

    const startDate = new Date(`${startText}T00:00:00`)
    const endDate = new Date(`${endText}T23:59:59.999`)

    if (startDate.getTime() <= endDate.getTime()) {
      return { fromText: startText, toText: endText, fromDate: startDate, toDate: endDate }
    }

    return { fromText: endText, toText: startText, fromDate: new Date(`${endText}T00:00:00`), toDate: new Date(`${startText}T23:59:59.999`) }
  }, [dateFrom, dateTo])

  const periodBounds = useMemo(() => {
    const msInDay = 24 * 60 * 60 * 1000
    const currentDuration = Math.max(msInDay, normalizedRange.toDate.getTime() - normalizedRange.fromDate.getTime() + 1)
    const previousToDate = new Date(normalizedRange.fromDate.getTime() - 1)
    const previousFromDate = new Date(previousToDate.getTime() - currentDuration + 1)

    return {
      fromIso: startOfDayIso(normalizedRange.fromText),
      toIso: endOfDayIso(normalizedRange.toText),
      previousFromIso: previousFromDate.toISOString(),
      previousToIso: previousToDate.toISOString(),
    }
  }, [normalizedRange])

  useEffect(() => {
    let cancelled = false
    const run = async () => {
      if (cancelled) return
      await loadValuationData()
    }
    void run()
    return () => {
      cancelled = true
    }
  }, [business?.id, periodBounds.previousToIso])

  const loadValuationData = async () => {
    if (!business) return
    setLoading(true)
    try {
      const snapshotRows = await query<VariantSnapshotRow>(
        `SELECT
           pv.variant_id,
           pv.product_id,
           COALESCE(e.name, 'General') AS engine_group,
           CASE
             WHEN p.type = 'main' THEN 'Main Bearing'
             WHEN p.type = 'conrod' THEN 'Conrod Bearing'
             WHEN p.type = 'thrust_washer' THEN 'Thrust Washer'
             WHEN p.type = 'piston_ring' THEN 'Piston Ring'
             WHEN p.type = 'cylinder_liner' THEN 'Cylinder Liner'
             ELSE 'Other'
           END AS category_group,
           COALESCE(pv.quantity, 0) AS current_qty,
           COALESCE(NULLIF(p.cost_price, 0), 0) AS avg_cost
         FROM product_variants pv
         JOIN products p ON p.id = pv.product_id
         LEFT JOIN engine_types e ON e.id = p.engine_type_id
         WHERE pv.business_id = ?
           AND p.is_active = 1
           AND pv.is_active = 1`,
        [business.id]
      )

      const historyRows = await query<LogDeltaRow>(
        `SELECT
           COALESCE(il.variant_id, '') AS variant_id,
           il.product_id,
           il.created_at,
           COALESCE(il.new_quantity, 0) - COALESCE(il.previous_quantity, 0) AS qty_delta
         FROM inventory_logs il
         JOIN products p ON p.id = il.product_id
         WHERE p.business_id = ?
           AND datetime(il.created_at) > datetime(?)`,
        [business.id, periodBounds.previousToIso]
      )

      setRows(snapshotRows)
      setLogRows(historyRows)
    } catch (error) {
      console.error('Failed to load valuation report:', error)
      setRows([])
      setLogRows([])
    } finally {
      setLoading(false)
    }
  }

  const deltaMaps = useMemo(() => {
    const sinceCurrentRangeEnd = new Map<string, number>()
    const sincePreviousRangeEnd = new Map<string, number>()

    for (const row of logRows) {
      const key = row.variant_id || `product:${row.product_id}`
      const createdAt = new Date(row.created_at).getTime()
      const delta = Number(row.qty_delta || 0)

      if (createdAt > new Date(periodBounds.toIso).getTime()) {
        sinceCurrentRangeEnd.set(key, (sinceCurrentRangeEnd.get(key) || 0) + delta)
      }
      if (createdAt > new Date(periodBounds.previousToIso).getTime()) {
        sincePreviousRangeEnd.set(key, (sincePreviousRangeEnd.get(key) || 0) + delta)
      }
    }

    return { sinceCurrentRangeEnd, sincePreviousRangeEnd }
  }, [logRows, periodBounds.toIso, periodBounds.previousToIso])

  const buildAggregate = (asOf: 'current' | 'previous'): AggregateSummary => {
    const summaryMap = new Map<string, GroupSummary>()
    const currentCutoffMap = asOf === 'current' ? deltaMaps.sinceCurrentRangeEnd : deltaMaps.sincePreviousRangeEnd

    for (const row of rows) {
      const mapKey = row.variant_id || `product:${row.product_id}`
      const deltaSinceCutoff = currentCutoffMap.get(mapKey) || 0
      const qty = Number(row.current_qty || 0) - deltaSinceCutoff
      const cost = Number(row.avg_cost || 0)
      const groupKey = groupMode === 'engine' ? row.engine_group : row.category_group
      const safeKey = groupKey || 'Uncategorized'

      const current = summaryMap.get(safeKey) || {
        key: safeKey,
        assetValue: 0,
        negativeImpact: 0,
        netAssetValue: 0,
        oversoldCount: 0,
      }

      const assetValue = Math.max(qty, 0) * cost
      const negativeImpact = Math.abs(Math.min(qty, 0)) * cost

      current.assetValue += assetValue
      current.negativeImpact += negativeImpact
      current.oversoldCount += qty < 0 ? 1 : 0

      summaryMap.set(safeKey, current)
    }

    const normalizedRows = [...summaryMap.values()].map((row) => {
      const effectiveNegative = includeNegative ? row.negativeImpact : 0
      return {
        ...row,
        assetValue: roundCurrency(row.assetValue),
        negativeImpact: roundCurrency(effectiveNegative),
        netAssetValue: roundCurrency(row.assetValue - effectiveNegative),
      }
    }).sort((a, b) => b.assetValue - a.assetValue || a.key.localeCompare(b.key))

    const totalAsset = normalizedRows.reduce((sum, row) => sum + row.assetValue, 0)
    const totalNegative = normalizedRows.reduce((sum, row) => sum + row.negativeImpact, 0)
    const totalOversold = normalizedRows.reduce((sum, row) => sum + row.oversoldCount, 0)

    return {
      rows: normalizedRows,
      assetValue: roundCurrency(totalAsset),
      negativeImpact: roundCurrency(totalNegative),
      netAssetValue: roundCurrency(totalAsset - totalNegative),
      oversoldItems: totalOversold,
    }
  }

  const currentSummary = useMemo(() => buildAggregate('current'), [rows, groupMode, includeNegative, deltaMaps])
  const previousSummary = useMemo(() => buildAggregate('previous'), [rows, groupMode, includeNegative, deltaMaps])

  const changePercent = useMemo(() => {
    if (previousSummary.netAssetValue === 0) return 0
    const change = (currentSummary.netAssetValue - previousSummary.netAssetValue) / Math.abs(previousSummary.netAssetValue)
    return roundCurrency(change * 100)
  }, [currentSummary.netAssetValue, previousSummary.netAssetValue])

  const maxChartValue = useMemo(() => {
    const maxAbsValue = currentSummary.rows.reduce((max, row) => {
      return Math.max(max, Math.abs(row.assetValue), Math.abs(row.negativeImpact))
    }, 0)
    return Math.max(1, maxAbsValue)
  }, [currentSummary.rows])

  const hoveredRow = useMemo(() => currentSummary.rows.find((row) => row.key === hoverGroup) || null, [currentSummary.rows, hoverGroup])

  const exportCsv = () => {
    const header = ['Group', 'Asset Value', 'Negative Impact', 'Net Asset Value']
    const lines = [header.join(',')]
    for (const row of currentSummary.rows) {
      lines.push(
        [
          `"${row.key.replace(/"/g, '""')}"`,
          row.assetValue.toFixed(2),
          row.negativeImpact.toFixed(2),
          row.netAssetValue.toFixed(2),
        ].join(',')
      )
    }
    lines.push(`"TOTAL",${currentSummary.assetValue.toFixed(2)},${currentSummary.negativeImpact.toFixed(2)},${currentSummary.netAssetValue.toFixed(2)}`)

    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' })
    const objectUrl = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = objectUrl
    link.download = `inventory-valuation-${normalizedRange.fromText}-to-${normalizedRange.toText}.csv`
    link.click()
    URL.revokeObjectURL(objectUrl)
  }

  const exportPdfSummary = async () => {
    try {
      if (!pdfSummaryRef.current) return
      await exportInvoicePdfFromElement(pdfSummaryRef.current, `inventory-valuation-${normalizedRange.toText}.pdf`)
    } catch (error: any) {
      console.error('Failed to export valuation summary PDF:', error)
      alert(error?.message || 'Failed to export PDF summary.')
    }
  }

  return (
    <div className="h-full min-h-0 space-y-6 overflow-y-auto">
      <div className="flex flex-col gap-3 xl:flex-row xl:items-end xl:justify-between">
        <div>
          <h1 className="text-section text-text-primary">Inventory valuation</h1>
          <p className="text-body text-slate-600">
            Variant-level valuation with asset and negative stock impact analytics.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={exportCsv}>Export CSV</Button>
          <Button variant="secondary" onClick={() => void exportPdfSummary()}>Export PDF Summary</Button>
        </div>
      </div>

      <Card>
        <div className="grid grid-cols-1 gap-3 xl:grid-cols-[1fr_1fr_auto_auto]">
          <Input
            label="Date from"
            type="date"
            value={normalizedRange.fromText}
            onChange={(event) => setDateFrom(event.target.value)}
          />
          <Input
            label="Date to"
            type="date"
            value={normalizedRange.toText}
            onChange={(event) => setDateTo(event.target.value)}
          />
          <label className="flex items-center gap-2 rounded-xl border border-border bg-slate-100 px-4 py-3 text-sm font-medium text-text-primary">
            <input
              type="checkbox"
              checked={includeNegative}
              onChange={(event) => setIncludeNegative(event.target.checked)}
            />
            Include negative stock
          </label>
          <div className="inline-flex overflow-hidden rounded-xl border border-border">
            <button
              type="button"
              onClick={() => setGroupMode('engine')}
              className={`px-4 py-3 text-sm font-medium ${groupMode === 'engine' ? 'bg-primary-600 text-white' : 'bg-white text-slate-700'}`}
            >
              Engine type
            </button>
            <button
              type="button"
              onClick={() => setGroupMode('category')}
              className={`px-4 py-3 text-sm font-medium ${groupMode === 'category' ? 'bg-primary-600 text-white' : 'bg-white text-slate-700'}`}
            >
              Category
            </button>
          </div>
        </div>
      </Card>

      {loading ? (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
          <Card className="h-[420px] animate-pulse bg-slate-100">
            <div />
          </Card>
          <div className="space-y-4">
            <Card className="h-[164px] animate-pulse bg-slate-100">
              <div />
            </Card>
            <Card className="h-[164px] animate-pulse bg-slate-100">
              <div />
            </Card>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
          <Card className="min-h-[420px]">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-section text-text-primary">Stock asset distribution</h2>
              <div className="flex items-center gap-3 text-meta text-slate-600">
                <span className="inline-flex items-center gap-1">
                  <span className="h-2.5 w-2.5 rounded-full bg-primary-600" />
                  Asset value
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2.5 w-2.5 rounded-full bg-danger-500" />
                  Negative impact
                </span>
              </div>
            </div>

            <div className="relative overflow-x-auto pb-7">
              <div className="relative h-[320px] min-w-[760px]">
                <div className="absolute inset-y-0 left-0 flex w-14 flex-col items-end justify-between pr-2 text-meta text-slate-500">
                  <span>{formatNaira(maxChartValue)}</span>
                  <span>{formatNaira(maxChartValue / 2)}</span>
                  <span>{formatNaira(0)}</span>
                  <span>-{formatNaira(maxChartValue / 2)}</span>
                  <span>-{formatNaira(maxChartValue)}</span>
                </div>

                <div className="absolute left-14 right-0 top-1/2 border-t border-dashed border-slate-300" />
                <div className="absolute left-14 right-0 top-[25%] border-t border-slate-100" />
                <div className="absolute left-14 right-0 top-[75%] border-t border-slate-100" />

                <div className="absolute bottom-0 left-14 right-0 top-0 flex items-stretch gap-3 px-3">
                  {currentSummary.rows.map((row) => {
                    const assetHeight = (row.assetValue / maxChartValue) * 140
                    const negativeHeight = (row.negativeImpact / maxChartValue) * 140
                    return (
                      <div
                        key={row.key}
                        className="relative flex w-14 flex-none items-stretch"
                        onMouseEnter={() => setHoverGroup(row.key)}
                        onMouseLeave={() => setHoverGroup((current) => (current === row.key ? null : current))}
                      >
                        <div
                          className="absolute bottom-1/2 left-1/2 w-5 -translate-x-1/2 rounded-t bg-primary-600 transition-[height] duration-200 ease-out"
                          style={{ height: `${Math.max(assetHeight, 2)}px` }}
                        />
                        <div
                          className="absolute left-1/2 top-1/2 mt-[1px] w-5 -translate-x-1/2 rounded-b bg-danger-500 transition-[height] duration-200 ease-out"
                          style={{ height: `${Math.max(negativeHeight, row.negativeImpact > 0 ? 2 : 0)}px` }}
                        />
                        <span className="absolute -bottom-6 left-1/2 -translate-x-1/2 whitespace-nowrap text-meta text-slate-500">
                          {shortLabel(row.key)}
                        </span>
                      </div>
                    )
                  })}
                </div>
              </div>
            </div>

            {hoveredRow && (
              <div className="mt-2 rounded-lg border border-border bg-slate-50 px-3 py-2 text-sm text-slate-700">
                <span className="font-semibold">{hoveredRow.key}</span>
                <span className="mx-3">Asset {formatNaira(hoveredRow.assetValue)}</span>
                <span className="mx-3">Negative {formatNaira(hoveredRow.negativeImpact)}</span>
                <span className="mx-3">Net {formatNaira(hoveredRow.netAssetValue)}</span>
              </div>
            )}
          </Card>

          <div className="space-y-4">
            <Card>
              <p className="text-meta uppercase tracking-[0.08em] text-slate-500">Net asset value</p>
              <p className="mt-2 text-total text-text-primary">{formatNaira(currentSummary.netAssetValue)}</p>
              <p className={`mt-2 text-sm font-semibold ${changePercent >= 0 ? 'text-success-600' : 'text-danger-600'}`}>
                {changePercent >= 0 ? '+' : ''}{changePercent.toFixed(2)}% vs previous period
              </p>
            </Card>

            <Card className="border-danger-200">
              <p className="text-meta uppercase tracking-[0.08em] text-slate-500">Negative stock impact</p>
              <p className="mt-2 text-total text-danger-600">{formatNaira(currentSummary.negativeImpact)}</p>
              <p className="mt-2 text-sm font-medium text-slate-700">
                {currentSummary.oversoldItems} oversold variant{currentSummary.oversoldItems === 1 ? '' : 's'}
              </p>
              <Button
                className="mt-3"
                variant="danger"
                fullWidth
                onClick={() => navigate('/reconciliation?filter=negative')}
              >
                Reconcile now
              </Button>
            </Card>
          </div>
        </div>
      )}

      {!loading && (
        <Card>
          <h3 className="text-section text-text-primary">Grouped valuation rows</h3>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-border">
                  <th className="px-2 py-2 text-left text-meta text-slate-500">{groupMode === 'engine' ? 'Engine Type' : 'Category'}</th>
                  <th className="px-2 py-2 text-right text-meta text-slate-500">Asset value</th>
                  <th className="px-2 py-2 text-right text-meta text-slate-500">Negative impact</th>
                  <th className="px-2 py-2 text-right text-meta text-slate-500">Net asset</th>
                </tr>
              </thead>
              <tbody>
                {currentSummary.rows.map((row) => (
                  <tr key={row.key} className="border-b border-slate-100">
                    <td className="px-2 py-2 text-body text-slate-700">{row.key}</td>
                    <td className="px-2 py-2 text-right text-body text-slate-700">{formatNaira(row.assetValue)}</td>
                    <td className="px-2 py-2 text-right text-body text-danger-600">{formatNaira(row.negativeImpact)}</td>
                    <td className="px-2 py-2 text-right text-body font-semibold text-text-primary">{formatNaira(row.netAssetValue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <div ref={pdfSummaryRef} className="fixed -left-[9999px] top-0 w-[880px] bg-white p-6">
        <h1 style={{ fontSize: 22, fontWeight: 700, marginBottom: 6 }}>Inventory valuation summary</h1>
        <p style={{ fontSize: 12, color: '#57544f', marginBottom: 14 }}>
          {normalizedRange.fromText} to {normalizedRange.toText} | Grouping: {groupMode === 'engine' ? 'Engine Type' : 'Category'}
        </p>
        <div style={{ display: 'flex', gap: 12, marginBottom: 14 }}>
          <div style={{ border: '1px solid #e1dfda', borderRadius: 10, padding: 12, flex: 1 }}>
            <p style={{ margin: 0, fontSize: 11, color: '#75726c' }}>Net asset value</p>
            <p style={{ margin: '6px 0 0', fontSize: 18, fontWeight: 700 }}>{formatNaira(currentSummary.netAssetValue)}</p>
          </div>
          <div style={{ border: '1px solid #e1dfda', borderRadius: 10, padding: 12, flex: 1 }}>
            <p style={{ margin: 0, fontSize: 11, color: '#75726c' }}>Negative stock impact</p>
            <p style={{ margin: '6px 0 0', fontSize: 18, fontWeight: 700, color: '#b23a24' }}>{formatNaira(currentSummary.negativeImpact)}</p>
          </div>
        </div>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr>
              <th style={{ textAlign: 'left', padding: '8px 10px', borderBottom: '1px solid #e1dfda', fontSize: 11 }}>Group</th>
              <th style={{ textAlign: 'right', padding: '8px 10px', borderBottom: '1px solid #e1dfda', fontSize: 11 }}>Asset</th>
              <th style={{ textAlign: 'right', padding: '8px 10px', borderBottom: '1px solid #e1dfda', fontSize: 11 }}>Negative</th>
              <th style={{ textAlign: 'right', padding: '8px 10px', borderBottom: '1px solid #e1dfda', fontSize: 11 }}>Net</th>
            </tr>
          </thead>
          <tbody>
            {currentSummary.rows.slice(0, 20).map((row) => (
              <tr key={`pdf-${row.key}`}>
                <td style={{ padding: '8px 10px', borderBottom: '1px solid #f2f1ee', fontSize: 12 }}>{row.key}</td>
                <td style={{ padding: '8px 10px', borderBottom: '1px solid #f2f1ee', fontSize: 12, textAlign: 'right' }}>{formatNaira(row.assetValue)}</td>
                <td style={{ padding: '8px 10px', borderBottom: '1px solid #f2f1ee', fontSize: 12, textAlign: 'right' }}>{formatNaira(row.negativeImpact)}</td>
                <td style={{ padding: '8px 10px', borderBottom: '1px solid #f2f1ee', fontSize: 12, textAlign: 'right' }}>{formatNaira(row.netAssetValue)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
