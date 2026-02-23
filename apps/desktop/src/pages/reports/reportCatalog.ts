export type ReportType =
  | 'revenue'
  | 'profit'
  | 'valuation'
  | 'turnover'
  | 'product-performance'
  | 'customer-analytics'

export type DatePreset =
  | 'today'
  | 'yesterday'
  | 'last7'
  | 'last30'
  | 'thisMonth'
  | 'lastMonth'
  | 'custom'

export interface ReportFilters {
  preset: DatePreset
  start: string
  end: string
  categoryId: string
  productId: string
  customerId: string
  branchId: string
  deadDays: number
}

export interface ReportCardDefinition {
  type: ReportType
  name: string
  description: string
  endpoint: string
  quickKpiLabel: string
}

export const REPORT_CARDS: ReportCardDefinition[] = [
  {
    type: 'revenue',
    name: 'Revenue Report',
    description: 'Gross revenue, invoice counts, daily trend, category split, and top products.',
    endpoint: '/reports/revenue',
    quickKpiLabel: 'Gross Revenue',
  },
  {
    type: 'profit',
    name: 'Profit Analysis',
    description: 'Gross profit, margin, daily profit trend, and profit leaders/laggards.',
    endpoint: '/reports/profit',
    quickKpiLabel: 'Gross Profit',
  },
  {
    type: 'valuation',
    name: 'Inventory Valuation',
    description: 'Weighted average valuation, category value, and dead stock indicators.',
    endpoint: '/reports/valuation',
    quickKpiLabel: 'Inventory Value',
  },
  {
    type: 'turnover',
    name: 'Inventory Turnover',
    description: 'Turnover rate by SKU with fast/slow/dead stock views.',
    endpoint: '/reports/turnover',
    quickKpiLabel: 'Overall Turnover',
  },
  {
    type: 'product-performance',
    name: 'Product Performance',
    description: 'Best sellers, product revenue, and return/refund counts.',
    endpoint: '/reports/product-performance',
    quickKpiLabel: 'Best Seller Units',
  },
  {
    type: 'customer-analytics',
    name: 'Customer Analytics',
    description: 'Repeat customers, spend distribution, order frequency, and recency.',
    endpoint: '/reports/customer-analytics',
    quickKpiLabel: 'Total Customers',
  },
]

export const REPORT_CARD_MAP = Object.fromEntries(
  REPORT_CARDS.map((card) => [card.type, card]),
) as Record<ReportType, ReportCardDefinition>
