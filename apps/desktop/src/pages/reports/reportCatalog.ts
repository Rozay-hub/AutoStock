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
    name: 'Takings',
    description: 'What came in each day, split by part type, with the top sellers.',
    endpoint: '/reports/revenue',
    quickKpiLabel: 'Takings',
  },
  {
    type: 'profit',
    name: 'Profit',
    description: 'What you kept after cost, day by day, and which parts earn the most and least.',
    endpoint: '/reports/profit',
    quickKpiLabel: 'Profit',
  },
  {
    type: 'valuation',
    name: 'Stock value',
    description: 'What the stock on your shelves is worth at cost, and what has stopped moving.',
    endpoint: '/reports/valuation',
    quickKpiLabel: 'Stock value',
  },
  {
    type: 'turnover',
    name: 'Fast and slow movers',
    description: 'How quickly each part sells, so you know what to reorder and what is just sitting.',
    endpoint: '/reports/turnover',
    quickKpiLabel: 'Turnover',
  },
  {
    type: 'product-performance',
    name: 'Parts performance',
    description: 'Units sold, money made and returns for every part.',
    endpoint: '/reports/product-performance',
    quickKpiLabel: 'Top seller units',
  },
  {
    type: 'customer-analytics',
    name: 'Customers',
    description: 'Who buys most, how often, and who has not been back.',
    endpoint: '/reports/customer-analytics',
    quickKpiLabel: 'Customers',
  },
]

export const REPORT_CARD_MAP = Object.fromEntries(
  REPORT_CARDS.map((card) => [card.type, card]),
) as Record<ReportType, ReportCardDefinition>
