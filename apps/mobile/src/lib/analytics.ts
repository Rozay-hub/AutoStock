import { query, getOne } from './db';
import { guardLegacySnapshotReadPath } from './snapshot-read-guard';

interface BasicStats {
  salesCount: number;
  revenue: number;
  profit: number;
}

interface TodayStats extends BasicStats {
  costTotal: number;
}

interface TopProduct {
  name: string;
  totalQty: number;
  totalRevenue: number;
}

interface PaymentBreakdownRow {
  method: string;
  count: number;
  total: number;
}

export function getTodayStats(businessId: string): TodayStats {
  if (guardLegacySnapshotReadPath('analytics.getTodayStats')) {
    return { salesCount: 0, revenue: 0, costTotal: 0, profit: 0 };
  }
  const row = getOne<{
    salesCount: number;
    revenue: number;
    costTotal: number;
    profit: number;
  }>(
    `SELECT
       COUNT(DISTINCT s.id) AS salesCount,
       COALESCE(SUM(si.subtotal), 0) AS revenue,
       COALESCE(SUM(si.cost_total), 0) AS costTotal,
       COALESCE(SUM(si.subtotal), 0) - COALESCE(SUM(si.cost_total), 0) AS profit
     FROM sales s
     LEFT JOIN sale_items si ON si.sale_id = s.id
     WHERE s.business_id = ? AND date(s.created_at) = date('now')`,
    [businessId],
  );

  return row ?? { salesCount: 0, revenue: 0, costTotal: 0, profit: 0 };
}

export function getWeeklyStats(businessId: string): BasicStats {
  if (guardLegacySnapshotReadPath('analytics.getWeeklyStats')) {
    return { salesCount: 0, revenue: 0, profit: 0 };
  }
  const row = getOne<BasicStats>(
    `SELECT
       COUNT(DISTINCT s.id) AS salesCount,
       COALESCE(SUM(si.subtotal), 0) AS revenue,
       COALESCE(SUM(si.subtotal), 0) - COALESCE(SUM(si.cost_total), 0) AS profit
     FROM sales s
     LEFT JOIN sale_items si ON si.sale_id = s.id
     WHERE s.business_id = ? AND s.created_at >= datetime('now', '-7 days')`,
    [businessId],
  );

  return row ?? { salesCount: 0, revenue: 0, profit: 0 };
}

export function getMonthlyStats(businessId: string): BasicStats {
  if (guardLegacySnapshotReadPath('analytics.getMonthlyStats')) {
    return { salesCount: 0, revenue: 0, profit: 0 };
  }
  const row = getOne<BasicStats>(
    `SELECT
       COUNT(DISTINCT s.id) AS salesCount,
       COALESCE(SUM(si.subtotal), 0) AS revenue,
       COALESCE(SUM(si.subtotal), 0) - COALESCE(SUM(si.cost_total), 0) AS profit
     FROM sales s
     LEFT JOIN sale_items si ON si.sale_id = s.id
     WHERE s.business_id = ? AND s.created_at >= datetime('now', '-30 days')`,
    [businessId],
  );

  return row ?? { salesCount: 0, revenue: 0, profit: 0 };
}

export function getTopProducts(
  businessId: string,
  limit = 5,
): TopProduct[] {
  if (guardLegacySnapshotReadPath('analytics.getTopProducts')) {
    return [];
  }
  return query<TopProduct>(
    `SELECT
       COALESCE(p.name, si.item_name) AS name,
       SUM(si.quantity) AS totalQty,
       SUM(si.subtotal) AS totalRevenue
     FROM sale_items si
     JOIN sales s ON s.id = si.sale_id
     LEFT JOIN products p ON p.id = si.product_id
     WHERE s.business_id = ?
     GROUP BY COALESCE(si.product_id, si.item_name)
     ORDER BY totalQty DESC
     LIMIT ?`,
    [businessId, limit],
  );
}

export function getPaymentBreakdown(
  businessId: string,
  days: number,
): PaymentBreakdownRow[] {
  if (guardLegacySnapshotReadPath('analytics.getPaymentBreakdown')) {
    return [];
  }
  return query<PaymentBreakdownRow>(
    `SELECT
       COALESCE(s.payment_method, 'Unknown') AS method,
       COUNT(*) AS count,
       COALESCE(SUM(s.total), 0) AS total
     FROM sales s
     WHERE s.business_id = ? AND s.created_at >= datetime('now', '-' || ? || ' days')
     GROUP BY s.payment_method
     ORDER BY total DESC`,
    [businessId, days],
  );
}

export function getDateRangeStats(
  businessId: string,
  startDate: string,
  endDate: string,
): BasicStats {
  if (guardLegacySnapshotReadPath('analytics.getDateRangeStats')) {
    return { salesCount: 0, revenue: 0, profit: 0 };
  }
  const row = getOne<BasicStats>(
    `SELECT
       COUNT(DISTINCT s.id) AS salesCount,
       COALESCE(SUM(si.subtotal), 0) AS revenue,
       COALESCE(SUM(si.subtotal), 0) - COALESCE(SUM(si.cost_total), 0) AS profit
     FROM sales s
     LEFT JOIN sale_items si ON si.sale_id = s.id
     WHERE s.business_id = ? AND date(s.created_at) >= ? AND date(s.created_at) <= ?`,
    [businessId, startDate, endDate],
  );

  return row ?? { salesCount: 0, revenue: 0, profit: 0 };
}
