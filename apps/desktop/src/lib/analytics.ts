import { query } from '@/lib/db'

export type RangeKey = 'today' | 'week' | 'month' | 'all'

export function getRangeBounds(range: RangeKey) {
  const now = new Date()
  let start = new Date(now)

  if (range === 'today') {
    start.setHours(0, 0, 0, 0)
  } else if (range === 'week') {
    const day = start.getDay()
    start.setDate(start.getDate() - day)
    start.setHours(0, 0, 0, 0)
  } else if (range === 'month') {
    start = new Date(now.getFullYear(), now.getMonth(), 1)
    start.setHours(0, 0, 0, 0)
  } else if (range === 'all') {
    start = new Date(1970, 0, 1)
    start.setHours(0, 0, 0, 0)
  }

  return {
    start: start.toISOString(),
    end: now.toISOString(),
  }
}

export async function getDashboardMetrics(businessId: string, range: RangeKey) {
  const { start, end } = getRangeBounds(range)

  const summary = await query<{ revenue: number; salesCount: number; avgOrderValue: number }>(
    `SELECT
      COALESCE(SUM(si.subtotal), 0) as revenue,
      COUNT(DISTINCT s.id) as salesCount,
      COALESCE(SUM(si.subtotal) / NULLIF(COUNT(DISTINCT s.id), 0), 0) as avgOrderValue
     FROM sales s
     JOIN sale_items si ON si.sale_id = s.id
     WHERE s.business_id = ?
       AND datetime(s.created_at) >= datetime(?)
       AND datetime(s.created_at) <= datetime(?)`,
    [businessId, start, end]
  )

  const topProducts = await query<{ name: string; qty: number; revenue: number }>(
    `SELECT si.item_name as name,
      SUM(si.quantity) as qty,
      SUM(si.subtotal) as revenue
     FROM sale_items si
     JOIN sales s ON s.id = si.sale_id
     WHERE s.business_id = ?
       AND datetime(s.created_at) >= datetime(?)
       AND datetime(s.created_at) <= datetime(?)
     GROUP BY si.item_name
     ORDER BY revenue DESC
     LIMIT 5`,
    [businessId, start, end]
  )

  return {
    range,
    revenue: summary[0]?.revenue || 0,
    salesCount: summary[0]?.salesCount || 0,
    avgOrderValue: summary[0]?.avgOrderValue || 0,
    topProducts,
  }
}

export async function getEmployeeSalesBreakdown(businessId: string, range: RangeKey) {
  const { start, end } = getRangeBounds(range)

  return query<{ name: string; salesCount: number; revenue: number }>(
    `SELECT
      COALESCE(s.created_by_name, 'Unknown') as name,
      COUNT(DISTINCT s.id) as salesCount,
      COALESCE(SUM(si.subtotal), 0) as revenue
     FROM sales s
     JOIN sale_items si ON si.sale_id = s.id
     WHERE s.business_id = ?
       AND datetime(s.created_at) >= datetime(?)
       AND datetime(s.created_at) <= datetime(?)
     GROUP BY s.created_by
     ORDER BY revenue DESC`,
    [businessId, start, end]
  )
}
