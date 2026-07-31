import { useState } from 'react'

export interface VariantMatrixRow {
  variantId: string | null
  label: string
  numericValue: number | null
  currentQuantity: number
  currentPriceOverride: number | null
  isActive: boolean
  updatedAt?: string | null
  priceOverrideDraft: string
  stockDeltaDraft: string
}

interface VariantMatrixProps {
  rows: VariantMatrixRow[]
  mode: 'create' | 'edit'
  onChangeRow: (index: number, patch: Partial<VariantMatrixRow>) => void
}

export function VariantMatrix({ rows, mode, onChangeRow }: VariantMatrixProps) {
  const [bulkPrice, setBulkPrice] = useState('')

  const applyBulkPrice = () => {
    rows.forEach((_, index) => onChangeRow(index, { priceOverrideDraft: bulkPrice }))
  }

  return (
    <div className="rounded-lg border border-gray-200 p-3 space-y-3">
      <p className="text-sm font-semibold text-gray-800">Variants</p>
      <p className="text-xs text-gray-500">
        Leave price blank to use the base price. Stock change is added to (or subtracted from) current stock — it does not overwrite it.
      </p>

      <div className="flex items-end gap-2">
        <div className="flex-1">
          <label className="mb-1 block text-xs font-medium text-gray-600">Same price for all variants</label>
          <input
            className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
            type="number"
            min="0"
            step="0.01"
            value={bulkPrice}
            onChange={(e) => setBulkPrice(e.target.value)}
            placeholder="0.00"
          />
        </div>
        <button
          type="button"
          onClick={applyBulkPrice}
          className="shrink-0 rounded-lg border border-primary-300 bg-primary-50 px-3 py-2 text-xs font-semibold text-primary-700 hover:bg-primary-100 transition-colors whitespace-nowrap"
        >
          Apply to all
        </button>
      </div>

      <div className="grid grid-cols-[64px_1fr_1fr_72px] gap-2 text-xs font-medium text-gray-500 px-1">
        <span>Variant</span>
        <span>Price override</span>
        <span>Stock change</span>
        <span className="text-right">On hand</span>
      </div>

      <div className="space-y-2">
        {rows.map((row, index) => {
          const delta = parseInt(row.stockDeltaDraft, 10) || 0
          const resultingQty = row.currentQuantity + delta
          return (
            <div key={row.variantId ?? row.label} className="grid grid-cols-[64px_1fr_1fr_72px] items-center gap-2">
              <span className="text-sm font-medium text-gray-700">{row.label}</span>
              <input
                className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
                type="number"
                min="0"
                step="0.01"
                value={row.priceOverrideDraft}
                onChange={(e) => onChangeRow(index, { priceOverrideDraft: e.target.value })}
                placeholder="Use base"
              />
              <input
                className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
                type="number"
                step="1"
                value={row.stockDeltaDraft}
                onChange={(e) => onChangeRow(index, { stockDeltaDraft: e.target.value })}
                placeholder="0"
              />
              <span className={`text-xs text-right ${resultingQty < 0 ? 'text-danger-600 font-semibold' : 'text-gray-500'}`}>
                {mode === 'create' ? resultingQty : resultingQty}
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}
