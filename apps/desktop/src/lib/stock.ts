import { useAuthStore } from '@/store/authStore'

/** Used until a shop picks its own level in Settings. */
export const DEFAULT_LOW_STOCK_THRESHOLD = 2

export function normalizeLowStockThreshold(value: unknown): number {
  const n = Number(value)
  return Number.isFinite(n) && n >= 1 ? Math.min(9999, Math.round(n)) : DEFAULT_LOW_STOCK_THRESHOLD
}

/** The shop's running-low level: a size with this many or fewer (but more than zero) is running low. */
export function useLowStockThreshold(): number {
  const business = useAuthStore((s) => s.business)
  return normalizeLowStockThreshold(business?.low_stock_threshold)
}

export function isRunningLow(qty: number, threshold: number): boolean {
  return qty > 0 && qty <= threshold
}

/** "1 or 2 left", "10 or fewer left", "1 left" */
export function runningLowRange(threshold: number): string {
  if (threshold <= 1) return '1 left'
  if (threshold === 2) return '1 or 2 left'
  return `${threshold} or fewer left`
}
