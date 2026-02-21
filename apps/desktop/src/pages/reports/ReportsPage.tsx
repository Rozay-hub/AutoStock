import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Card, Select } from '@/components/ui'
import { formatNaira } from '@/lib/currency'
import { getRangeBounds, RangeKey } from '@/lib/analytics'
import { query } from '@/lib/db'
import { useAuthStore } from '@/store/authStore'
import type { Sale } from '@/types'

type ReportSale = Sale & {
  refunded_total: number
  net_total: number
  is_void: number
}

export function ReportsPage() {
  const { business } = useAuthStore()
  const [searchParams, setSearchParams] = useSearchParams()
  const [range, setRange] = useState<RangeKey>('week')
  const [sales, setSales] = useState<ReportSale[]>([])
  const [loading, setLoading] = useState(true)
  const [summary, setSummary] = useState({ profit: 0, count: 0 })
  const [showProfit, setShowProfit] = useState(() => {
    try {
      const stored = localStorage.getItem('autostock_show_profit')
      return stored === null ? true : stored === 'true'
    } catch {
      return true
    }
  })

  useEffect(() => {
    const param = searchParams.get('range') as RangeKey | null
    if (param === 'today' || param === 'week' || param === 'month' || param === 'all') {
      setRange(param)
    }
  }, [searchParams])

  useEffect(() => {
    loadReports()
  }, [business, range])

  const loadReports = async () => {
    if (!business) return
    setLoading(true)
    try {
      const { start, end } = getRangeBounds(range)
      const salesData = await query<ReportSale>(
        `WITH refund_totals AS (
           SELECT sr.sale_id, COALESCE(SUM(sri.subtotal), 0) AS refunded_total
           FROM sale_returns sr
           JOIN sale_return_items sri ON sri.return_id = sr.id
           WHERE sr.business_id = ? AND sr.return_type = 'refund'
           GROUP BY sr.sale_id
         ),
         void_sales AS (
           SELECT DISTINCT sr.sale_id
           FROM sale_returns sr
           WHERE sr.business_id = ? AND sr.return_type = 'void'
         )
         SELECT
           s.*,
           COALESCE(rt.refunded_total, 0) AS refunded_total,
           CASE WHEN vs.sale_id IS NOT NULL THEN 1 ELSE 0 END AS is_void,
           CASE
             WHEN vs.sale_id IS NOT NULL THEN 0
             ELSE MAX(0, COALESCE(s.total, 0) - COALESCE(rt.refunded_total, 0))
           END AS net_total
         FROM sales s
         LEFT JOIN refund_totals rt ON rt.sale_id = s.id
         LEFT JOIN void_sales vs ON vs.sale_id = s.id
         WHERE s.business_id = ? AND s.created_at >= ? AND s.created_at <= ?
         ORDER BY s.created_at DESC`,
        [business.id, business.id, business.id, start, end]
      )

      const totals = await query<{ profit: number; count: number }>(
        `WITH return_item_totals AS (
           SELECT
             sri.sale_item_id,
             COALESCE(SUM(sri.subtotal), 0) AS returned_subtotal,
             COALESCE(SUM(sri.cost_total), 0) AS returned_cost_total
           FROM sale_returns sr
           JOIN sale_return_items sri ON sri.return_id = sr.id
           WHERE sr.business_id = ? AND sr.return_type = 'refund'
           GROUP BY sri.sale_item_id
         ),
         void_sales AS (
           SELECT DISTINCT sr.sale_id
           FROM sale_returns sr
           WHERE sr.business_id = ? AND sr.return_type = 'void'
         )
         SELECT
          COALESCE(SUM(
            CASE
              WHEN vs.sale_id IS NOT NULL THEN 0
              ELSE COALESCE(si.profit_total, 0) - (COALESCE(rit.returned_subtotal, 0) - COALESCE(rit.returned_cost_total, 0))
            END
          ), 0) as profit,
          COUNT(DISTINCT CASE WHEN vs.sale_id IS NOT NULL THEN NULL ELSE s.id END) as count
         FROM sales s
         JOIN sale_items si ON si.sale_id = s.id
         LEFT JOIN return_item_totals rit ON rit.sale_item_id = si.id
         LEFT JOIN void_sales vs ON vs.sale_id = s.id
         WHERE s.business_id = ? AND s.created_at >= ? AND s.created_at <= ?`,
        [business.id, business.id, business.id, start, end]
      )

      setSales(salesData)
      setSummary({
        profit: totals[0]?.profit || 0,
        count: totals[0]?.count || 0,
      })
    } catch (error) {
      console.error('Failed to load reports:', error)
    } finally {
      setLoading(false)
    }
  }

  const handleRangeChange = (value: RangeKey) => {
    setRange(value)
    setSearchParams({ range: value })
  }

  const toggleProfitVisibility = () => {
    const next = !showProfit
    setShowProfit(next)
    try {
      localStorage.setItem('autostock_show_profit', String(next))
    } catch {}
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Reports</h1>
          <p className="text-gray-500">Sales analytics and performance reports</p>
        </div>
        <button
          onClick={toggleProfitVisibility}
          className="p-2 rounded-full bg-white/80 border border-white/60 text-primary-700 hover:text-primary-800 hover:bg-white"
          title={showProfit ? 'Hide profit' : 'Show profit'}
          aria-label={showProfit ? 'Hide profit' : 'Show profit'}
        >
          {showProfit ? (
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={1.8}
                d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"
              />
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={1.8}
                d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
              />
            </svg>
          ) : (
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={1.8}
                d="M3 3l18 18M10.477 10.48A3 3 0 0112 9a3 3 0 013 3 3 3 0 01-.48 1.523M6.228 6.228C4.808 7.51 3.759 9.157 3 12c1.274 4.057 5.064 7 9.542 7 2.092 0 4.02-.563 5.604-1.556M9.88 9.88A3 3 0 0012 15"
              />
            </svg>
          )}
        </button>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <Select
          label="Date Range"
          value={range}
          onChange={(e) => handleRangeChange(e.target.value as RangeKey)}
          options={[
            { value: 'today', label: 'Today' },
            { value: 'week', label: 'This Week' },
            { value: 'month', label: 'This Month' },
            { value: 'all', label: 'All Time' },
          ]}
        />
        <div className="flex items-center gap-6 text-sm text-gray-600">
          <div>
            <p className="text-xs uppercase tracking-widest text-gray-400">Profit</p>
            <p className="text-lg font-semibold text-gray-900">
              {showProfit ? formatNaira(summary.profit) : '••••'}
            </p>
          </div>
          <div>
            <p className="text-xs uppercase tracking-widest text-gray-400">Sales</p>
            <p className="text-lg font-semibold text-gray-900">{summary.count}</p>
          </div>
        </div>
      </div>

      <Card>
        {loading ? (
          <div className="flex items-center justify-center h-40">
            <div className="w-8 h-8 border-4 border-primary-200 border-t-primary-600 rounded-full animate-spin" />
          </div>
        ) : sales.length === 0 ? (
          <p className="text-gray-500 text-center py-8">No sales found for this range.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-gray-200">
                  <th className="text-left py-3 px-4 text-sm font-medium text-gray-500">Month</th>
                  <th className="text-left py-3 px-4 text-sm font-medium text-gray-500">Date</th>
                  <th className="text-left py-3 px-4 text-sm font-medium text-gray-500">Customer</th>
                  <th className="text-left py-3 px-4 text-sm font-medium text-gray-500">Status</th>
                  <th className="text-right py-3 px-4 text-sm font-medium text-gray-500">Net Total</th>
                </tr>
              </thead>
              <tbody>
                {sales.map((sale) => (
                  <tr key={sale.id} className="border-b border-gray-100 hover:bg-gray-50">
                    <td className="py-3 px-4 text-gray-500">
                      {new Date(sale.created_at).toLocaleDateString('en-NG', { month: 'short', year: 'numeric' })}
                    </td>
                    <td className="py-3 px-4">{new Date(sale.created_at).toLocaleDateString('en-NG')}</td>
                    <td className="py-3 px-4">{sale.customer_name || 'Walk-in'}</td>
                    <td className="py-3 px-4">
                      {(Number(sale.is_void || 0) === 1) || sale.status === 'VOID' ? (
                        <span className="text-xs font-semibold px-2 py-1 rounded-full bg-danger-50 text-danger-700 border border-danger-200">
                          VOID
                        </span>
                      ) : (
                        <span className="text-xs font-semibold px-2 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                          COMPLETED
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right font-medium">{formatNaira(sale.net_total ?? sale.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  )
}
