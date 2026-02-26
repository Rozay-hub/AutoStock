import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Card } from '@/components/ui'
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
  const [lowStock, setLowStock] = useState<Product[]>([])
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

  const loadDashboardData = useCallback(async () => {
    if (!business) return
    try {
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
      setLowStock(lowStockRows)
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
    return (
      <div className="flex items-center justify-center h-64">
        <div className="w-8 h-8 border-4 border-primary-200 border-t-primary-600 rounded-full animate-spin" />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-bold text-gray-900">Dashboard</h1>
        <p className="text-gray-500">Daily, weekly, and monthly performance at a glance.</p>
      </div>

      {/* Sync & Reconciliation Badges */}
      {(negativeStockCount > 0 || unsyncedCount > 0) && (
        <div className="flex flex-wrap gap-3">
          {negativeStockCount > 0 && (
            <Link to="/reconciliation" className="flex items-center gap-2 px-4 py-2 bg-danger-50 border border-danger-200 rounded-lg hover:bg-danger-100 transition-colors">
              <span className="w-2 h-2 rounded-full bg-danger-500" />
              <span className="text-sm font-medium text-danger-700">
                Negative stock variants: {negativeStockCount}
              </span>
            </Link>
          )}
          {unsyncedCount > 0 && (
            <div className="flex items-center gap-2 px-4 py-2 bg-warning-50 border border-yellow-200 rounded-lg">
              <span className="w-2 h-2 rounded-full bg-warning-500" />
              <span className="text-sm font-medium text-yellow-700">
                Unsynced events: {unsyncedCount}
              </span>
            </div>
          )}
          {lastSyncAt && (
            <div className="flex items-center gap-2 px-4 py-2 bg-gray-50 border border-gray-200 rounded-lg">
              <span className="text-sm text-gray-600">
                Last synced: {new Date(lastSyncAt).toLocaleString()}
              </span>
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="bg-gradient-to-br from-slate-900 via-slate-900 to-slate-800 text-white border-0">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-xs uppercase tracking-widest text-gray-300">Today Revenue</p>
              <button
                onClick={toggleProfitVisibility}
                className="p-1.5 rounded-full bg-white/10 text-white hover:bg-white/20"
                title={showProfit ? 'Hide profit' : 'Show profit'}
                aria-label={showProfit ? 'Hide profit' : 'Show profit'}
              >
                {showProfit ? (
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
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
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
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
            <p className="text-3xl font-semibold">{showProfit ? formatNaira(today.revenue) : '••••'}</p>
            <div className="flex items-center justify-between text-sm text-gray-300">
              <span>{today.salesCount} sales</span>
              <span>Avg Order {showProfit ? formatNaira(today.avgOrderValue) : '••••'}</span>
            </div>
          </div>
        </Card>

        <Link to="/reports/revenue">
          <Card className="h-full border border-primary-100 bg-primary-50 hover:border-primary-200 transition-colors">
            <div className="space-y-2">
              <p className="text-xs uppercase tracking-widest text-primary-600">Reports</p>
              <p className="text-2xl font-semibold text-gray-900">View weekly performance</p>
              <p className="text-sm text-gray-600">Tap to explore revenue, profit, and sales details.</p>
            </div>
          </Card>
        </Link>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-4">
        <Card>
          <div className="space-y-2">
            <p className="text-xs uppercase tracking-widest text-gray-500">Week Revenue</p>
            <p className="text-2xl font-semibold text-gray-900">{showProfit ? formatNaira(week.revenue) : '••••'}</p>
            <p className="text-xs text-gray-500">{week.salesCount} sales</p>
          </div>
        </Card>

        <Card>
          <div className="space-y-2">
            <p className="text-xs uppercase tracking-widest text-gray-500">Total Stock</p>
            <p className="text-2xl font-semibold text-gray-900">{formatQuantity(inventoryStats.totalStock)}</p>
            <p className="text-xs text-gray-500">Units on hand</p>
          </div>
        </Card>

        <Card>
          <div className="space-y-2">
            <p className="text-xs uppercase tracking-widest text-gray-500">Products</p>
            <p className="text-2xl font-semibold text-gray-900">{inventoryStats.productCount}</p>
            <p className="text-xs text-gray-500">Active products</p>
          </div>
        </Card>

        <Card>
          <div className="space-y-2">
            <p className="text-xs uppercase tracking-widest text-gray-500">Low Stock</p>
            <p className="text-2xl font-semibold text-danger-500">{inventoryStats.lowStockCount}</p>
            <p className="text-xs text-gray-500">
              Below 50 units{inventoryStats.productCount > 0
                ? ` (${((inventoryStats.lowStockCount / inventoryStats.productCount) * 100).toFixed(1)}%)`
                : ''}
            </p>
          </div>
        </Card>

        <Link to="/customers?filter=outstanding-credit">
          <Card className="hover:border-primary-200 transition-colors">
            <div className="space-y-2">
              <p className="text-xs uppercase tracking-widest text-gray-500">Credit</p>
              <p className="text-2xl font-semibold text-gray-900">{outstandingCreditCustomers}</p>
              <p className="text-xs text-gray-500">Customers With Outstanding Credit</p>
            </div>
          </Card>
        </Link>

      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <Card>
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-lg font-semibold text-gray-900">Top Revenue Products (Week)</h2>
              <p className="text-sm text-gray-500">Highest revenue contributors</p>
            </div>
            <Link to="/reports/revenue" className="text-sm text-primary-600 font-medium">
              View report
            </Link>
          </div>

          {week.topProducts.length === 0 ? (
            <p className="text-gray-500 text-sm text-center py-6">No sales yet this week.</p>
          ) : (
            <div className="space-y-3">
              {week.topProducts.map((item) => (
                <div key={item.name} className="flex items-center justify-between">
                  <div>
                    <p className="font-medium text-gray-900">{item.name}</p>
                    <p className="text-xs text-gray-500">{item.qty} sold</p>
                  </div>
                  <p className="font-medium text-gray-900">{showProfit ? formatNaira(item.revenue) : '••••'}</p>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card>
          <div className="mb-4">
            <h2 className="text-lg font-semibold text-gray-900">Low Stock</h2>
            <p className="text-sm text-gray-500">Items below 50 units</p>
          </div>
          {lowStock.length === 0 ? (
            <p className="text-sm text-gray-500 text-center py-6">All stocked up.</p>
          ) : (
            <div className="space-y-3">
              {lowStock.map((product) => (
                <div key={product.id} className="flex items-center justify-between text-sm">
                  <span className="text-gray-700">{product.name}</span>
                  <span className="font-medium text-danger-500">{formatQuantity(product.quantity)}</span>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card>
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-lg font-semibold text-gray-900">Top Revenue Products (Month)</h2>
              <p className="text-sm text-gray-500">Highest revenue contributors</p>
            </div>
            <Link to="/reports/revenue" className="text-sm text-primary-600 font-medium">
              View report
            </Link>
          </div>

          {month.topProducts.length === 0 ? (
            <p className="text-gray-500 text-sm text-center py-6">No sales yet this month.</p>
          ) : (
            <div className="space-y-3">
              {month.topProducts.map((item) => (
                <div key={item.name} className="flex items-center justify-between">
                  <div>
                    <p className="font-medium text-gray-900">{item.name}</p>
                    <p className="text-xs text-gray-500">{item.qty} sold</p>
                  </div>
                  <p className="font-medium text-gray-900">{showProfit ? formatNaira(item.revenue) : '••••'}</p>
                </div>
              ))}
            </div>
          )}
        </Card>

        {user?.role === 'owner' && (
          <Card>
            <div className="mb-4">
              <h2 className="text-lg font-semibold text-gray-900">Employee Sales (Week)</h2>
              <p className="text-sm text-gray-500">Sales breakdown by team member</p>
            </div>
            {employeeBreakdown.length === 0 ? (
              <p className="text-gray-500 text-sm text-center py-6">No sales this week.</p>
            ) : (
              <div className="space-y-3">
                {employeeBreakdown.map((emp) => (
                  <div key={emp.name} className="flex items-center justify-between">
                    <div>
                      <p className="font-medium text-gray-900">{emp.name}</p>
                      <p className="text-xs text-gray-500">{emp.salesCount} sales</p>
                    </div>
                    <p className="font-medium text-gray-900">{showProfit ? formatNaira(emp.revenue) : '••••'}</p>
                  </div>
                ))}
              </div>
            )}
          </Card>
        )}
      </div>
    </div>
  )
}
