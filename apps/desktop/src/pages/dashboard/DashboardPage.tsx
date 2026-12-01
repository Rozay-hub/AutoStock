import React, { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Empty, PageHeader, PageLoading, SectionHeading } from '@/components/ui'
import { formatNaira, formatQuantity } from '@/lib/currency'
import { query } from '@/lib/db'
import { getDashboardStats } from '@/lib/read-model'
import { useAuthStore } from '@/store/authStore'
import type { Product } from '@/types'

export function DashboardPage() {
  const { business, user } = useAuthStore()
  const [showProfit, setShowProfit] = useState(() => {
    try {
      const stored = localStorage.getItem('autostock_show_profit')
      return stored === null ? true : stored === 'true'
    } catch {
      return true
    }
  })
  const [loading, setLoading] = useState(true)
  const [today, setToday] = useState({
    revenue: 0,
    salesCount: 0,
    avgOrderValue: 0,
    topProducts: [] as { name: string; qty: number; revenue: number }[],
  })
  const [week, setWeek] = useState({
    revenue: 0,
    salesCount: 0,
    avgOrderValue: 0,
    topProducts: [] as { name: string; qty: number; revenue: number }[],
  })
  const [month, setMonth] = useState({
    revenue: 0,
    salesCount: 0,
    avgOrderValue: 0,
    topProducts: [] as { name: string; qty: number; revenue: number }[],
  })
  const [inventoryStats, setInventoryStats] = useState({
    totalStock: 0,
    productCount: 0,
    lowStockCount: 0,
  })
  const [negativeStockCount, setNegativeStockCount] = useState(0)
  const [unsyncedCount, setUnsyncedCount] = useState(0)
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null)
  const [employeeBreakdown, setEmployeeBreakdown] = useState<{ name: string; salesCount: number; revenue: number }[]>([])
  const [outstandingCreditCustomers, setOutstandingCreditCustomers] = useState(0)
  const [todayProfit, setTodayProfit] = useState(0)
  const [owedTotal, setOwedTotal] = useState(0)
  const [outOfStockSizes, setOutOfStockSizes] = useState(0)
  const [runningLow, setRunningLow] = useState<Array<{ product_id: string; name: string; label: string; qty: number }>>([])

  const loadDashboardData = useCallback(async () => {
    if (!business) return
    try {
      const sizeStock = `COALESCE((SELECT s.qty_on_hand FROM stock_on_hand s WHERE s.variant_id = v.variant_id LIMIT 1), v.quantity, 0)`
      const [lowSizes, outCount, owed] = await Promise.all([
        query<{ product_id: string; name: string; label: string; qty: number }>(
          `SELECT p.id AS product_id, p.name, v.label, ${sizeStock} AS qty
           FROM product_variants v
           JOIN products p ON p.id = v.product_id
           WHERE v.business_id = ? AND COALESCE(v.is_active, 1) = 1 AND p.is_active = 1
             AND ${sizeStock} BETWEEN 1 AND 2
           ORDER BY qty ASC, p.name ASC
           LIMIT 8`,
          [business.id]
        ).catch(() => []),
        query<{ count: number }>(
          `SELECT COUNT(*) AS count
           FROM product_variants v
           JOIN products p ON p.id = v.product_id
           WHERE v.business_id = ? AND COALESCE(v.is_active, 1) = 1 AND p.is_active = 1
             AND ${sizeStock} <= 0`,
          [business.id]
        ).catch(() => [{ count: 0 }]),
        query<{ total: number }>(
          `SELECT COALESCE(SUM(credit_balance), 0) AS total FROM customers
           WHERE business_id = ? AND COALESCE(is_active, 1) = 1 AND COALESCE(credit_balance, 0) > 0`,
          [business.id]
        ).catch(() => [{ total: 0 }]),
      ])
      setRunningLow(lowSizes)
      setOutOfStockSizes(Number(outCount[0]?.count || 0))
      setOwedTotal(Number(owed[0]?.total || 0))

      const [dashboardStats, lowStockRows, productCountRows, lowStockCountRows] = await Promise.all([
        getDashboardStats(business.id),
        query<Product>(
          `SELECT * FROM products
           WHERE business_id = ? AND is_active = 1 AND quantity < 50
           ORDER BY quantity ASC
           LIMIT 10`,
          [business.id]
        ),
        query<{ count: number }>(
          `SELECT COUNT(*) as count FROM products WHERE business_id = ? AND is_active = 1`,
          [business.id]
        ),
        query<{ count: number }>(
          `SELECT COUNT(*) as count FROM products WHERE business_id = ? AND is_active = 1 AND quantity < 50`,
          [business.id]
        ),
      ])
      const todayRevenue = Number(dashboardStats.today?.revenue ?? 0)
      const todaySalesCount = Number(dashboardStats.today?.salesCount ?? 0)
      const todayAvgOrder = todaySalesCount > 0
        ? todayRevenue / todaySalesCount
        : 0
      const weekRevenue = Number(dashboardStats.week?.revenue ?? 0)
      const weekSalesCount = Number(dashboardStats.week?.salesCount ?? 0)
      const monthRevenue = Number(dashboardStats.month?.revenue ?? 0)
      const monthSalesCount = Number(dashboardStats.month?.salesCount ?? 0)
      setTodayProfit(Number(dashboardStats.today?.profit ?? 0))
      setToday({
        revenue: todayRevenue,
        salesCount: todaySalesCount,
        avgOrderValue: todayAvgOrder,
        topProducts: [],
      })
      setWeek({
        revenue: weekRevenue,
        salesCount: weekSalesCount,
        avgOrderValue: weekSalesCount > 0 ? weekRevenue / weekSalesCount : 0,
        topProducts: dashboardStats.topProductsWeek || [],
      })
      setMonth({
        revenue: monthRevenue,
        salesCount: monthSalesCount,
        avgOrderValue: monthSalesCount > 0 ? monthRevenue / monthSalesCount : 0,
        topProducts: dashboardStats.topProductsMonth || [],
      })
      void lowStockRows
      setInventoryStats({
        totalStock: Number(dashboardStats.inventory?.totalQty ?? 0),
        productCount: productCountRows[0]?.count || 0,
        lowStockCount: lowStockCountRows[0]?.count || 0,
      })
      setEmployeeBreakdown(dashboardStats.employeeBreakdown || [])
      setNegativeStockCount(Number(dashboardStats.inventory?.negativeVariants ?? 0))
      setOutstandingCreditCustomers(Number(dashboardStats.inventory?.outstandingCreditCustomers ?? 0))

      // Load sync status
      try {
        const syncResult = await window.electronAPI.sync.status()
        if (syncResult.success && syncResult.data) {
          setUnsyncedCount(syncResult.data.pendingCount)
          setLastSyncAt(syncResult.data.lastSyncAt)
        }
      } catch {}
    } catch (error) {
      console.error('Failed to load dashboard data:', error)
    } finally {
      setLoading(false)
    }
  }, [business])

  useEffect(() => {
    loadDashboardData()
  }, [loadDashboardData])

  useEffect(() => {
    const interval = setInterval(() => {
      loadDashboardData()
    }, 5000)

    const onWindowFocus = () => {
      loadDashboardData()
    }
    window.addEventListener('focus', onWindowFocus)

    return () => {
      clearInterval(interval)
      window.removeEventListener('focus', onWindowFocus)
    }
  }, [loadDashboardData])

  const toggleProfitVisibility = () => {
    const next = !showProfit
    setShowProfit(next)
    try {
      localStorage.setItem('autostock_show_profit', String(next))
    } catch {}
  }

  if (loading) {
    return <PageLoading />
  }

  const hide = (value: string) => (showProfit ? value : '₦ ••••••')
  const dateLine = new Date().toLocaleDateString('en-NG', { weekday: 'long', day: 'numeric', month: 'long' })
  const attention: Array<{ key: string; text: React.ReactNode; to?: string; tone: 'bad' | 'signal' | 'default' }> = []
  if (negativeStockCount > 0) {
    attention.push({ key: 'neg', tone: 'bad', to: '/reconciliation', text: <><b className="num">{negativeStockCount}</b> {negativeStockCount === 1 ? 'size shows' : 'sizes show'} below-zero stock. Count and correct.</> })
  }
  if (outOfStockSizes > 0) {
    attention.push({ key: 'out', tone: 'signal', to: '/inventory/products?filter=out', text: <><b className="num">{outOfStockSizes}</b> {outOfStockSizes === 1 ? 'size is' : 'sizes are'} sold out</> })
  }
  if (outstandingCreditCustomers > 0) {
    attention.push({ key: 'credit', tone: 'default', to: '/customers?filter=outstanding-credit', text: <><b className="num">{hide(formatNaira(owedTotal))}</b> owed by {outstandingCreditCustomers} {outstandingCreditCustomers === 1 ? 'customer' : 'customers'}</> })
  }
  if (unsyncedCount > 0) {
    attention.push({ key: 'sync', tone: 'default', text: <><b className="num">{unsyncedCount}</b> {unsyncedCount === 1 ? 'change hasn\'t' : 'changes haven\'t'} reached the server yet</> })
  }

  return (
    <div className="mx-auto max-w-[1180px]">
      <PageHeader
        title="Today"
        meta={<>{dateLine}{lastSyncAt ? <> · synced {new Date(lastSyncAt).toLocaleTimeString('en-NG', { hour: 'numeric', minute: '2-digit' })}</> : null}</>}
        actions={
          <button
            onClick={toggleProfitVisibility}
            className="h-8 rounded-md border border-border-strong bg-surface-panel px-3 text-[13px] text-paper-700 hover:border-paper-400 hover:text-ink-600"
            title="Hide money figures when customers can see the screen"
          >
            {showProfit ? 'Hide figures' : 'Show figures'}
          </button>
        }
      />

      <div className="grid gap-px overflow-hidden rounded-lg border border-border bg-border lg:grid-cols-[7fr_5fr]">
        <section className="bg-surface-panel px-6 py-6">
          <p className="label">Taken today</p>
          <p className="display num mt-2 text-[52px] font-semibold leading-none tracking-[-0.02em] text-ink-600">
            {hide(formatNaira(today.revenue))}
          </p>
          <p className="mt-3 text-[13.5px] text-paper-600">
            <span className="num text-ink-600">{today.salesCount}</span> {today.salesCount === 1 ? 'sale' : 'sales'}
            {today.salesCount > 0 && (
              <>
                <span className="mx-2 text-paper-300">/</span>
                average <span className="num text-ink-600">{hide(formatNaira(today.avgOrderValue))}</span>
                <span className="mx-2 text-paper-300">/</span>
                profit <span className="num text-green-600">{hide(formatNaira(todayProfit))}</span>
              </>
            )}
          </p>
          <div className="mt-6 grid grid-cols-2 gap-6 border-t border-border pt-4">
            <Link to="/reports/revenue" className="group">
              <p className="label">This week</p>
              <p className="num mt-1 text-lg font-semibold text-ink-600 group-hover:underline">{hide(formatNaira(week.revenue))}</p>
              <p className="text-[12px] text-paper-500">{week.salesCount} sales</p>
            </Link>
            <Link to="/reports/revenue" className="group">
              <p className="label">This month</p>
              <p className="num mt-1 text-lg font-semibold text-ink-600 group-hover:underline">{hide(formatNaira(month.revenue))}</p>
              <p className="text-[12px] text-paper-500">{month.salesCount} sales</p>
            </Link>
          </div>
        </section>

        <section className="bg-surface-panel px-6 py-6">
          <p className="label">Needs attention</p>
          {attention.length === 0 ? (
            <p className="mt-3 text-[13.5px] text-paper-600">Nothing right now. Stock, credit and sync are all clear.</p>
          ) : (
            <ul className="mt-2 divide-y divide-border">
              {attention.map((item) => {
                const body = (
                  <span className="flex items-start gap-2.5 py-2.5 text-[13.5px] text-paper-700">
                    <span className={`mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full ${item.tone === 'bad' ? 'bg-red-500' : item.tone === 'signal' ? 'bg-amber-500' : 'bg-paper-400'}`} />
                    <span className="flex-1 [&_b]:font-semibold [&_b]:text-ink-600">{item.text}</span>
                    {item.to && <span className="text-paper-400 group-hover:text-ink-600">→</span>}
                  </span>
                )
                return (
                  <li key={item.key}>
                    {item.to ? <Link to={item.to} className="group block hover:bg-paper-50">{body}</Link> : body}
                  </li>
                )
              })}
            </ul>
          )}
          <div className="mt-4 flex gap-4 border-t border-border pt-3 text-[13px]">
            <span className="text-paper-500"><span className="num text-ink-600">{inventoryStats.productCount}</span> parts</span>
            <span className="text-paper-500"><span className="num text-ink-600">{formatQuantity(inventoryStats.totalStock)}</span> pieces on hand</span>
          </div>
        </section>
      </div>

      <div className="mt-8 grid gap-8 lg:grid-cols-[7fr_5fr]">
        <section>
          <SectionHeading title="Best sellers" meta="last 7 days" action={<Link to="/reports/products" className="text-paper-600 hover:text-ink-600 hover:underline">Full report</Link>} />
          {week.topProducts.length === 0 ? (
            <Empty>No sales in the last 7 days.</Empty>
          ) : (
            <table className="ledger">
              <thead>
                <tr>
                  <th className="w-8 !pl-0">#</th>
                  <th>Part</th>
                  <th className="!text-right">Qty</th>
                  <th className="!pr-0 !text-right">Sales</th>
                </tr>
              </thead>
              <tbody>
                {week.topProducts.map((item, i) => (
                  <tr key={item.name}>
                    <td className="num !pl-0 text-paper-400">{i + 1}</td>
                    <td className="font-medium text-ink-600">{item.name}</td>
                    <td className="fig text-paper-600">{item.qty}</td>
                    <td className="fig !pr-0 font-medium text-ink-600">{hide(formatNaira(item.revenue))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section>
          <SectionHeading title="Running low" meta="1 or 2 left" action={<Link to="/inventory/products" className="text-paper-600 hover:text-ink-600 hover:underline">All parts</Link>} />
          {runningLow.length === 0 ? (
            <Empty>No sizes are down to their last two.</Empty>
          ) : (
            <table className="ledger">
              <thead>
                <tr>
                  <th className="!pl-0">Part</th>
                  <th>Size</th>
                  <th className="!pr-0 !text-right">Left</th>
                </tr>
              </thead>
              <tbody>
                {runningLow.map((row) => (
                  <tr key={`${row.product_id}-${row.label}`}>
                    <td className="!pl-0 text-ink-600">{row.name}</td>
                    <td><span className="tag num">{row.label}</span></td>
                    <td className="fig !pr-0 font-semibold text-amber-700">{row.qty}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>

      <div className="mt-8 grid gap-8 pb-4 lg:grid-cols-[7fr_5fr]">
        <section>
          <SectionHeading title="Best sellers" meta="this month" />
          {month.topProducts.length === 0 ? (
            <Empty>No sales this month yet.</Empty>
          ) : (
            <table className="ledger">
              <tbody>
                {month.topProducts.map((item, i) => (
                  <tr key={item.name}>
                    <td className="num w-8 !pl-0 text-paper-400">{i + 1}</td>
                    <td className="text-ink-600">{item.name}</td>
                    <td className="fig text-paper-600">{item.qty}</td>
                    <td className="fig !pr-0 font-medium text-ink-600">{hide(formatNaira(item.revenue))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        {user?.role === 'owner' && (
          <section>
            <SectionHeading title="Staff" meta="this week" action={<Link to="/settings/employees" className="text-paper-600 hover:text-ink-600 hover:underline">Manage</Link>} />
            {employeeBreakdown.length === 0 ? (
              <Empty>No sales recorded this week.</Empty>
            ) : (
              <table className="ledger">
                <tbody>
                  {employeeBreakdown.map((emp) => (
                    <tr key={emp.name}>
                      <td className="!pl-0 text-ink-600">{emp.name}</td>
                      <td className="fig text-paper-600">{emp.salesCount} sales</td>
                      <td className="fig !pr-0 font-medium text-ink-600">{hide(formatNaira(emp.revenue))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        )}
      </div>
    </div>
  )
}
