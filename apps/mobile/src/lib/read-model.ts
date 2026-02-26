import { getOne, query } from './db';

type DashboardPayload = {
  salesCount?: number;
  revenue?: number;
  profit?: number;
  totalQty?: number;
  negativeVariants?: number;
  outstandingCreditCustomers?: number;
};

function parseDashboardValue(raw: string | null | undefined): DashboardPayload {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(String(raw));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function getStockOnHand(skuId: string): number {
  if (!skuId) return 0;
  try {
    const row = getOne<{ qty_on_hand: number }>(
      `SELECT COALESCE(qty_on_hand, 0) AS qty_on_hand
       FROM stock_on_hand
       WHERE variant_id = ?
       LIMIT 1`,
      [skuId],
    );
    if (row) return Number(row.qty_on_hand || 0);
  } catch {
    // stock_on_hand table may not be populated yet
  }
  try {
    const fallback = getOne<{ quantity: number }>(
      `SELECT COALESCE(quantity, 0) AS quantity FROM product_variants WHERE id = ? LIMIT 1`,
      [skuId],
    );
    return Number(fallback?.quantity || 0);
  } catch {
    return 0;
  }
}

export function getDashboardStats(_businessId?: string): {
  today: DashboardPayload;
  week: DashboardPayload;
  month: DashboardPayload;
  inventory: DashboardPayload;
  employeeBreakdown: { name: string; salesCount: number; revenue: number }[];
  topProductsWeek: { name: string; qty: number; revenue: number }[];
  topProductsMonth: { name: string; qty: number; revenue: number }[];
} {
  const empty = { today: {} as DashboardPayload, week: {} as DashboardPayload, month: {} as DashboardPayload, inventory: {} as DashboardPayload, employeeBreakdown: [] as { name: string; salesCount: number; revenue: number }[], topProductsWeek: [] as { name: string; qty: number; revenue: number }[], topProductsMonth: [] as { name: string; qty: number; revenue: number }[] };
  try {
    const rows = query<{ key: string; value_json: string }>(
      `SELECT key, value_json
       FROM dashboard_stats
       WHERE key IN (?, ?, ?, ?, ?, ?, ?)`,
      ['today', 'week', 'month', 'inventory', 'employeeBreakdown', 'topProductsWeek', 'topProductsMonth'],
    );
    const byKey = new Map<string, any>();
    for (const row of rows) {
      byKey.set(String(row.key || ''), parseDashboardValue(row.value_json));
    }
    const parseArray = (key: string): any[] => {
      const raw = rows.find(r => r.key === key)?.value_json;
      if (!raw) return [];
      try { const arr = JSON.parse(String(raw)); return Array.isArray(arr) ? arr : []; } catch { return []; }
    };
    return {
      today: byKey.get('today') || {},
      week: byKey.get('week') || {},
      month: byKey.get('month') || {},
      inventory: byKey.get('inventory') || {},
      employeeBreakdown: parseArray('employeeBreakdown'),
      topProductsWeek: parseArray('topProductsWeek'),
      topProductsMonth: parseArray('topProductsMonth'),
    };
  } catch {
    return empty;
  }
}

export function getCustomerBalance(customerId: string): number {
  if (!customerId) return 0;
  const row = getOne<{ credit_balance: number }>(
    `SELECT COALESCE(credit_balance, 0) AS credit_balance
     FROM customers
     WHERE id = ?
     LIMIT 1`,
    [customerId],
  );
  return Number(row?.credit_balance || 0);
}
