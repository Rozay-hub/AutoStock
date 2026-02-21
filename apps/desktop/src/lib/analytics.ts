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
     ),
     sale_net AS (
       SELECT
         s.id,
         CASE
           WHEN vs.sale_id IS NOT NULL THEN 0
           ELSE MAX(0, COALESCE(s.total, 0) - COALESCE(rt.refunded_total, 0))
         END AS net_total,
         CASE
           WHEN vs.sale_id IS NOT NULL THEN 0
           ELSE 1
         END AS counted_sale
       FROM sales s
       LEFT JOIN refund_totals rt ON rt.sale_id = s.id
       LEFT JOIN void_sales vs ON vs.sale_id = s.id
       WHERE s.business_id = ?
         AND datetime(s.created_at) >= datetime(?)
         AND datetime(s.created_at) <= datetime(?)
     )
     SELECT
       COALESCE(SUM(net_total), 0) as revenue,
       COALESCE(SUM(counted_sale), 0) as salesCount,
       COALESCE(SUM(net_total) / NULLIF(SUM(counted_sale), 0), 0) as avgOrderValue
     FROM sale_net`,
    [businessId, businessId, businessId, start, end]
  )

  const topProducts = await query<{ name: string; qty: number; revenue: number }>(
    `WITH return_item_totals AS (
       SELECT
         sri.sale_item_id,
         COALESCE(SUM(sri.quantity), 0) AS returned_qty,
         COALESCE(SUM(sri.subtotal), 0) AS returned_subtotal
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
       si.item_name as name,
       SUM(MAX(0, COALESCE(si.quantity, 0) - COALESCE(ri.returned_qty, 0))) as qty,
       SUM(MAX(0, COALESCE(si.subtotal, 0) - COALESCE(ri.returned_subtotal, 0))) as revenue
     FROM sale_items si
     JOIN sales s ON s.id = si.sale_id
     LEFT JOIN return_item_totals ri ON ri.sale_item_id = si.id
     LEFT JOIN void_sales vs ON vs.sale_id = s.id
     WHERE s.business_id = ?
       AND vs.sale_id IS NULL
       AND datetime(s.created_at) >= datetime(?)
       AND datetime(s.created_at) <= datetime(?)
     GROUP BY si.item_name
     HAVING revenue > 0
     ORDER BY revenue DESC
     LIMIT 5`,
    [businessId, businessId, businessId, start, end]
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
       COALESCE(s.created_by_name, 'Unknown') as name,
       COUNT(CASE WHEN vs.sale_id IS NOT NULL THEN NULL ELSE 1 END) as salesCount,
       COALESCE(SUM(
         CASE
           WHEN vs.sale_id IS NOT NULL THEN 0
           ELSE MAX(0, COALESCE(s.total, 0) - COALESCE(rt.refunded_total, 0))
         END
       ), 0) as revenue
     FROM sales s
     LEFT JOIN refund_totals rt ON rt.sale_id = s.id
     LEFT JOIN void_sales vs ON vs.sale_id = s.id
     WHERE s.business_id = ?
       AND datetime(s.created_at) >= datetime(?)
       AND datetime(s.created_at) <= datetime(?)
     GROUP BY s.created_by
     ORDER BY revenue DESC`,
    [businessId, businessId, businessId, start, end]
  )
}
