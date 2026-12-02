/**
 * A set can be priced per size (STD, 0.25, 0.50…). Sizes without their own price sell at
 * the set's main price, the same rule as a part's sizes. Stored on the set as JSON
 * ({"0.25": 95000}) and sent with SET_CREATED / SET_UPDATED as size_prices.
 */
export type SizePrices = Record<string, number>

export function parseSizePrices(raw: unknown): SizePrices {
  if (!raw) return {}
  let value: unknown = raw
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw)
    } catch {
      return {}
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const out: SizePrices = {}
  for (const [label, price] of Object.entries(value as Record<string, unknown>)) {
    const n = Number(price)
    if (label && Number.isFinite(n) && n > 0) out[label] = n
  }
  return out
}

export function setPriceFor(basePrice: number, sizePrices: unknown, label: string | null | undefined): number {
  const prices = parseSizePrices(sizePrices)
  if (label && prices[label] !== undefined) return prices[label]
  return Number(basePrice || 0)
}

/** Turns the form's text boxes into stored prices, dropping empty or zero boxes. */
export function sizePricesFromDrafts(drafts: Record<string, string>): SizePrices {
  const out: SizePrices = {}
  for (const [label, text] of Object.entries(drafts)) {
    const n = parseFloat(String(text).replace(/,/g, ''))
    if (Number.isFinite(n) && n > 0) out[label] = n
  }
  return out
}

export function priceRange(basePrice: number, sizePrices: unknown): { min: number; max: number } {
  const values = [Number(basePrice || 0), ...Object.values(parseSizePrices(sizePrices))].filter((n) => n > 0)
  if (values.length === 0) return { min: 0, max: 0 }
  return { min: Math.min(...values), max: Math.max(...values) }
}
