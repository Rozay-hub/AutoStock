import { useEffect, useState } from 'react'
import { Button, Card, Select } from '@/components/ui'
import { formatNaira } from '@/lib/currency'
import { query } from '@/lib/db'
import { useAuthStore } from '@/store/authStore'
import type { Sale } from '@/types'
import { useNavigate } from 'react-router-dom'
import { getRangeBounds, RangeKey } from '@/lib/analytics'
import { parseAppDate } from '@/lib/datetime'

export function SalesHistoryPage() {
  const { business, user } = useAuthStore()
  const [sales, setSales] = useState<Array<Sale & { is_void?: number; total_refund?: number; net_total?: number }>>([])
  const [loading, setLoading] = useState(true)
  const navigate = useNavigate()
  const [range, setRange] = useState<RangeKey>('week')

  useEffect(() => {
    loadSales()
  }, [business, range])

  const loadSales = async () => {
    if (!business) return
    try {
      const { start, end } = getRangeBounds(range)
      const data = await query<Sale>(
        `WITH return_totals AS (
           SELECT
             sr.sale_id,
             COALESCE(SUM(CASE WHEN sr.return_type = 'refund' THEN COALESCE(sr.total_refund, 0) ELSE 0 END), 0) AS total_refund,
             MAX(CASE WHEN sr.return_type = 'void' THEN 1 ELSE 0 END) AS is_void
           FROM sale_returns sr
           WHERE sr.business_id = ?
           GROUP BY sr.sale_id
         )
         SELECT
           s.*,
           COALESCE(rt.total_refund, 0) as total_refund,
           COALESCE(rt.is_void, 0) as is_void,
           CASE
             WHEN COALESCE(rt.is_void, 0) = 1 THEN 0
             WHEN (COALESCE(s.total, 0) - COALESCE(rt.total_refund, 0)) > 0 THEN (COALESCE(s.total, 0) - COALESCE(rt.total_refund, 0))
             ELSE 0
           END as net_total
         FROM sales s
         LEFT JOIN return_totals rt ON rt.sale_id = s.id
         WHERE business_id = ?
           AND datetime(created_at) >= datetime(?)
           AND datetime(created_at) <= datetime(?)
         ORDER BY datetime(created_at) DESC, created_at DESC LIMIT 300`,
        [business.id, business.id, start, end]
      )
      setSales(data)
    } catch (error) {
      console.error('Failed to load sales:', error)
    } finally {
      setLoading(false)
    }
  }

  if (loading) {
    return <div className="flex items-center justify-center h-64">
      <div className="w-8 h-8 border-4 border-primary-200 border-t-primary-600 rounded-full animate-spin" />
    </div>
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Sales History</h1>
        <p className="text-gray-500">View past transactions</p>
      </div>

      <Card>
        <div className="max-w-xs">
          <Select
            label="Date Range"
            value={range}
            onChange={(e) => setRange(e.target.value as RangeKey)}
            options={[
              { value: 'today', label: 'Today' },
              { value: 'week', label: 'This Week' },
              { value: 'month', label: 'This Month' },
              { value: 'all', label: 'All Time' },
            ]}
          />
        </div>
      </Card>

      <Card>
        {sales.length === 0 ? (
          <p className="text-gray-500 text-center py-8">No sales yet</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-gray-200">
                  <th className="text-left py-3 px-4 text-sm font-medium text-gray-500">Month</th>
                  <th className="text-left py-3 px-4 text-sm font-medium text-gray-500">Date</th>
                  <th className="text-left py-3 px-4 text-sm font-medium text-gray-500">Customer</th>
                  {user?.role === 'owner' && (
                    <th className="text-left py-3 px-4 text-sm font-medium text-gray-500">Sold By</th>
                  )}
                  <th className="text-left py-3 px-4 text-sm font-medium text-gray-500">Status</th>
                  <th className="text-right py-3 px-4 text-sm font-medium text-gray-500">Total</th>
                  <th className="text-right py-3 px-4 text-sm font-medium text-gray-500">Actions</th>
                </tr>
              </thead>
              <tbody>
                {sales.map((sale) => (
                  <tr
                    key={sale.id}
                    className="border-b border-gray-100 hover:bg-gray-50 cursor-pointer"
                    onClick={() => navigate(`/sales/${sale.id}`)}
                  >
                    <td className="py-3 px-4 text-gray-500">
                      {parseAppDate(sale.created_at).toLocaleDateString('en-NG', { month: 'short', year: 'numeric' })}
                    </td>
                    <td className="py-3 px-4">
                      {parseAppDate(sale.created_at).toLocaleDateString('en-NG', {
                        dateStyle: 'medium',
                      })}
                    </td>
                    <td className="py-3 px-4">{sale.customer_name || 'Walk-in'}</td>
                    {user?.role === 'owner' && (
                      <td className="py-3 px-4">{sale.created_by_name || 'Unknown user'}</td>
                    )}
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
                    <td className="py-3 px-4 text-right">
                      <div className="flex items-center justify-end gap-2">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={(e) => {
                            e.stopPropagation()
                            navigate(`/sales/${sale.id}`)
                          }}
                        >
                          View
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={(e) => {
                            e.stopPropagation()
                            navigate(`/sales/${sale.id}?print=1`)
                          }}
                        >
                          Print
                        </Button>
                      </div>
                    </td>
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
