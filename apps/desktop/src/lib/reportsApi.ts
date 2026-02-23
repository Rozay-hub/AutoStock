import { REPORT_CARD_MAP, type ReportFilters, type ReportType } from '@/pages/reports/reportCatalog'
import type { ReportPayload } from '@/lib/reportCache'

export async function fetchReportOnline(reportType: ReportType, filters: ReportFilters): Promise<ReportPayload> {
  const card = REPORT_CARD_MAP[reportType]
  const params = buildQueryParams(reportType, filters)
  const queryText = params.toString()
  const path = queryText ? `${card.endpoint}?${queryText}` : card.endpoint

  const result = await window.electronAPI.reports.get(path)
  if (!result.success || !result.data) {
    throw new Error(result.error || 'Failed to fetch report')
  }
  return result.data as ReportPayload
}

function buildQueryParams(reportType: ReportType, filters: ReportFilters): URLSearchParams {
  const params = new URLSearchParams()

  if (reportType === 'valuation') {
    params.set('asOf', filters.end)
  } else {
    params.set('start', filters.start)
    params.set('end', filters.end)
  }

  if (filters.categoryId) params.set('categoryId', filters.categoryId)
  if (filters.productId) params.set('productId', filters.productId)
  if (filters.customerId) params.set('customerId', filters.customerId)
  if (filters.branchId) params.set('branchId', filters.branchId)
  if ((reportType === 'valuation' || reportType === 'turnover') && filters.deadDays > 0) {
    params.set('deadDays', String(filters.deadDays))
  }

  return params
}

