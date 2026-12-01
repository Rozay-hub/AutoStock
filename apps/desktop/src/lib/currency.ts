/**
 * Format a number as Nigerian Naira currency
 * Rules:
 * - Comma-separated thousands
 * - Dot (.) as decimal separator
 * - Two decimal places only when there are kobo
 *
 * Examples:
 * - 1500 -> ₦1,500
 * - 25000 -> ₦25,000
 * - 1250000.5 -> ₦1,250,000.50
 */
export function formatNaira(amount: number | string | null | undefined): string {
  if (amount === null || amount === undefined) {
    return '₦0'
  }

  const num = typeof amount === 'string' ? parseFloat(amount) : amount

  if (isNaN(num)) {
    return '₦0'
  }

  // Whole naira show without kobo (₦14,000); amounts with kobo keep two places (₦14,000.50).
  const hasKobo = Math.round(num * 100) % 100 !== 0
  const sign = num < 0 ? '-' : ''
  return `${sign}₦${Math.abs(num).toLocaleString('en-NG', {
    minimumFractionDigits: hasKobo ? 2 : 0,
    maximumFractionDigits: 2,
  })}`
}

/**
 * Parse a Naira string back to number
 * Examples:
 * - "₦1,500.00" -> 1500
 * - "1,250,000.50" -> 1250000.5
 */
export function parseNaira(value: string): number {
  // Remove currency symbol, commas, and whitespace
  const cleaned = value.replace(/[₦,\s]/g, '')
  const num = parseFloat(cleaned)
  return isNaN(num) ? 0 : num
}

/**
 * Format number with commas (no currency symbol)
 */
export function formatNumber(num: number): string {
  return num.toLocaleString('en-NG', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
}

/**
 * Format quantity (integer, no decimals)
 */
export function formatQuantity(quantity: number | null | undefined): string {
  if (quantity === null || quantity === undefined) {
    return '0'
  }
  return quantity.toLocaleString('en-NG')
}
