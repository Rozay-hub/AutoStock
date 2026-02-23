import { fetchWithAuth } from './sync-engine';
import type { ReportPayload } from './report-cache';

export type ReportType =
  | 'revenue'
  | 'profit'
  | 'valuation'
  | 'turnover'
  | 'product-performance'
  | 'customer-analytics';

export type DatePreset =
  | 'today'
  | 'yesterday'
  | 'last7'
  | 'last30'
  | 'thisMonth'
  | 'lastMonth'
  | 'custom';

export interface ReportFilters {
  preset: DatePreset;
  start: string;
  end: string;
  categoryId: string;
  productId: string;
  customerId: string;
  branchId: string;
  deadDays: number;
}

export interface ReportCardDefinition {
  type: ReportType;
  name: string;
  description: string;
  endpoint: string;
  quickKpiLabel: string;
}

export const REPORT_CARDS: ReportCardDefinition[] = [
  {
    type: 'revenue',
    name: 'Revenue Report',
    description: 'Revenue trend, invoice count, category split, and top products.',
    endpoint: '/reports/revenue',
    quickKpiLabel: 'Gross Revenue',
  },
  {
    type: 'profit',
    name: 'Profit Analysis',
    description: 'Gross profit, margin, and daily/category/product profitability.',
    endpoint: '/reports/profit',
    quickKpiLabel: 'Gross Profit',
  },
  {
    type: 'valuation',
    name: 'Inventory Valuation',
    description: 'WAC-based inventory value, category totals, and dead stock.',
    endpoint: '/reports/valuation',
    quickKpiLabel: 'Inventory Value',
  },
  {
    type: 'turnover',
    name: 'Inventory Turnover',
    description: 'Fast/slow/dead stock turnover breakdown by SKU.',
    endpoint: '/reports/turnover',
    quickKpiLabel: 'Overall Turnover',
  },
  {
    type: 'product-performance',
    name: 'Product Performance',
    description: 'Best sellers, revenue leaders, and return counts.',
    endpoint: '/reports/product-performance',
    quickKpiLabel: 'Best Seller Units',
  },
  {
    type: 'customer-analytics',
    name: 'Customer Analytics',
    description: 'Repeat customers, spend/frequency, and recency buckets.',
    endpoint: '/reports/customer-analytics',
    quickKpiLabel: 'Total Customers',
  },
];

export const REPORT_CARD_MAP = Object.fromEntries(
  REPORT_CARDS.map((card) => [card.type, card]),
) as Record<ReportType, ReportCardDefinition>;

export async function fetchReportOnline(reportType: ReportType, filters: ReportFilters): Promise<ReportPayload> {
  const card = REPORT_CARD_MAP[reportType];
  const params = buildQueryParams(reportType, filters);
  const queryText = params.toString();
  const path = queryText ? `${card.endpoint}?${queryText}` : card.endpoint;
  return fetchWithAuth(path, { method: 'GET' }) as Promise<ReportPayload>;
}

function buildQueryParams(reportType: ReportType, filters: ReportFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (reportType === 'valuation') {
    params.set('asOf', filters.end);
  } else {
    params.set('start', filters.start);
    params.set('end', filters.end);
  }

  if (filters.categoryId) params.set('categoryId', filters.categoryId);
  if (filters.productId) params.set('productId', filters.productId);
  if (filters.customerId) params.set('customerId', filters.customerId);
  if (filters.branchId) params.set('branchId', filters.branchId);
  if ((reportType === 'valuation' || reportType === 'turnover') && filters.deadDays > 0) {
    params.set('deadDays', String(filters.deadDays));
  }

  return params;
}
