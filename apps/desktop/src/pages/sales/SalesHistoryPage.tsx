import { useEffect, useMemo, useState } from 'react'
import { Empty, PageHeader, PageLoading, Segmented } from '@/components/ui'
import { formatNaira } from '@/lib/currency'
import { query } from '@/lib/db'
import { useAuthStore } from '@/store/authStore'
import type { Sale } from '@/types'
import { useNavigate } from 'react-router-dom'
import { getRangeBounds, RangeKey } from '@/lib/analytics'
import { parseAppDate } from '@/lib/datetime'

function formatPayment(method: string | null | undefined): string {
  if (!method) return '—'
  const m = method.trim().toLowerCase()
  if (m === 'pos') return 'POS'
  return m.charAt(0).toUpperCase() + m.slice(1)
}

export function SalesHistoryPage() {
  const { business, user } = useAuthStore()
  const [sales, setSales] = useState<Array<Sale & { is_void?: number; total_refund?: number; net_total?: number }>>([])
  const [loading, setLoading] = useState(true)
  const navigate = useNavigate()
  const [range, setRange] = useState<RangeKey>('week')
  const [search, setSearch] = useState('')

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

  const isOwner = user?.role === 'owner'
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return sales
    return sales.filter((sale) =>
      `${sale.customer_name || 'walk-in'} ${sale.created_by_name || ''} ${sale.payment_method || ''}`.toLowerCase().includes(q)
    )
  }, [sales, search])

  const isVoid = (sale: (typeof sales)[number]) => Number(sale.is_void || 0) === 1 || sale.status === 'VOID'
  const days = useMemo(() => {
    const groups: Array<{ key: string; label: string; rows: typeof visible; total: number; count: number }> = []
    for (const sale of visible) {
      const d = parseAppDate(sale.created_at)
      const key = d.toDateString()
      let group = groups[groups.length - 1]
      if (!group || group.key !== key) {
        group = { key, label: d.toLocaleDateString('en-NG', { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' }), rows: [], total: 0, count: 0 }
        groups.push(group)
      }
      group.rows.push(sale)
      if (!isVoid(sale)) {
        group.total += Number(sale.net_total ?? sale.total ?? 0)
        group.count += 1
      }
    }
    return groups
  }, [visible])
  const rangeTotal = days.reduce((sum, d) => sum + d.total, 0)
  const rangeCount = days.reduce((sum, d) => sum + d.count, 0)

  if (loading) {
    return <PageLoading />
  }

  return (
    <div className="mx-auto max-w-[1180px]">
      <PageHeader
        title="Sales"
        meta={
          <>
            <span className="num text-ink-600">{rangeCount}</span> {rangeCount === 1 ? 'sale' : 'sales'} ·{' '}
            <span className="num text-ink-600">{formatNaira(rangeTotal)}</span>
            {sales.length >= 300 && ' · showing the latest 300'}
          </>
        }
        actions={
          <Segmented
            value={range}
            onChange={(v) => setRange(v)}
            options={[
              { value: 'today', label: 'Today' },
              { value: 'week', label: 'This week' },
              { value: 'month', label: 'This month' },
              { value: 'all', label: 'All' },
            ]}
          />
        }
      />

      <div className="mb-4 max-w-sm">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Find by customer, staff or payment"
          className="h-9 w-full rounded-md border border-border-strong bg-surface-panel px-3 text-sm"
        />
      </div>

      {days.length === 0 ? (
        <div className="rounded-lg border border-border bg-surface-panel">
          <Empty>{search ? 'No sale matches that search.' : 'No sales in this period.'}</Empty>
        </div>
      ) : (
        <div className="rounded-lg border border-border bg-surface-panel px-4">
          <table className="ledger">
            <thead>
              <tr>
                <th className="w-20 !pl-0">Time</th>
                <th>Customer</th>
                <th>Paid by</th>
                {isOwner && <th>Sold by</th>}
                <th className="!text-right">Amount</th>
                <th className="w-16 !pr-0" />
              </tr>
            </thead>
            {days.map((day) => (
              <tbody key={day.key}>
                <tr>
                  <td colSpan={isOwner ? 6 : 5} className="!border-b-border-strong !px-0 !pb-1.5 !pt-5">
                    <div className="flex items-baseline justify-between">
                      <span className="text-[13px] font-semibold text-ink-600">{day.label}</span>
                      <span className="text-[12.5px] text-paper-500">
                        {day.count} {day.count === 1 ? 'sale' : 'sales'} · <span className="num font-semibold text-ink-600">{formatNaira(day.total)}</span>
                      </span>
                    </div>
                  </td>
                </tr>
                {day.rows.map((sale) => {
                  const voided = isVoid(sale)
                  const refunded = Number(sale.total_refund || 0) > 0
                  return (
                    <tr key={sale.id} className="is-link group" onClick={() => navigate(`/sales/${sale.id}`)}>
                      <td className="num !pl-0 text-[12.5px] text-paper-500">
                        {parseAppDate(sale.created_at).toLocaleTimeString('en-NG', { hour: 'numeric', minute: '2-digit' })}
                      </td>
                      <td className={voided ? 'text-paper-400 line-through' : 'text-ink-600'}>
                        {sale.customer_name || <span className="text-paper-500">Walk-in</span>}
                        {voided && <span className="tag tag-bad ml-2 no-underline">Voided</span>}
                        {refunded && !voided && <span className="tag tag-signal ml-2">Part refund</span>}
                      </td>
                      <td className="text-[13px] text-paper-600">{formatPayment(sale.payment_method)}</td>
                      {isOwner && <td className="text-[13px] text-paper-600">{sale.created_by_name || 'Unknown'}</td>}
                      <td className={`fig font-medium ${voided ? 'text-paper-400 line-through' : 'text-ink-600'}`}>
                        {formatNaira(voided ? sale.total : sale.net_total ?? sale.total)}
                      </td>
                      <td className="!pr-0 text-right">
                        <button
                          className="invisible rounded px-2 py-1 text-[12.5px] text-paper-600 hover:bg-paper-100 hover:text-ink-600 group-hover:visible"
                          onClick={(e) => {
                            e.stopPropagation()
                            navigate(`/sales/${sale.id}?print=1`)
                          }}
                        >
                          Print
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            ))}
          </table>
        </div>
      )}
    </div>
  )
}
