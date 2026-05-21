import { useState, useEffect, useRef } from 'react'
import { Modal } from '@/components/ui'
import { searchCatalog, getAllManufacturers, getAllCatalogEntries } from '@/lib/catalogService'

interface EnginePickerModalProps {
  isOpen: boolean
  onClose: () => void
  onSelect: (engineModel: string, manufacturer: string) => void
  existingNames?: string[]
}

type Tab = 'catalog' | 'manual'

export function EnginePickerModal({ isOpen, onClose, onSelect, existingNames = [] }: EnginePickerModalProps) {
  const [tab, setTab] = useState<Tab>('catalog')
  const [query, setQuery] = useState('')
  const [manufacturer, setManufacturer] = useState('')
  const [manualName, setManualName] = useState('')
  const manufacturers = getAllManufacturers()
  const inputRef = useRef<HTMLInputElement>(null)
  const manualRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (isOpen) {
      setTab('catalog')
      setQuery('')
      setManufacturer('')
      setManualName('')
      setTimeout(() => inputRef.current?.focus(), 100)
    }
  }, [isOpen])

  useEffect(() => {
    if (tab === 'manual') setTimeout(() => manualRef.current?.focus(), 50)
    else setTimeout(() => inputRef.current?.focus(), 50)
  }, [tab])

  const results = (query.trim() || manufacturer)
    ? searchCatalog(query.trim(), manufacturer || undefined).slice(0, 80)
    : getAllCatalogEntries().slice(0, 80)

  const seen = new Set<string>()
  const unique = results.filter((e) => {
    const key = `${e.manufacturer}|${e.engineModel}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })

  const existingSet = new Set(existingNames.map((n) => n.toUpperCase()))

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const name = manualName.trim()
    if (!name) return
    onSelect(name, '')
    onClose()
  }

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Add Engine Type" size="lg">
      {/* Tabs */}
      <div className="flex gap-1 rounded-lg bg-slate-100 p-1 mb-4">
        <button
          onClick={() => setTab('catalog')}
          className={`flex-1 rounded-md py-1.5 text-sm font-semibold transition-colors ${
            tab === 'catalog' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'
          }`}
        >
          📖 From Catalog
        </button>
        <button
          onClick={() => setTab('manual')}
          className={`flex-1 rounded-md py-1.5 text-sm font-semibold transition-colors ${
            tab === 'manual' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'
          }`}
        >
          ✏️ Enter Manually
        </button>
      </div>

      {tab === 'manual' ? (
        <form onSubmit={handleManualSubmit} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Engine Type Name</label>
            <input
              ref={manualRef}
              type="text"
              value={manualName}
              onChange={(e) => setManualName(e.target.value)}
              placeholder="e.g. 1AZ, 2GR, K24, 4G63..."
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
              required
            />
            <p className="text-xs text-slate-400 mt-1">
              Use this for custom or unlisted engine types not found in the catalog.
            </p>
          </div>
          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-semibold text-slate-600 border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!manualName.trim()}
              className="px-4 py-2 text-sm font-semibold text-white bg-primary-600 rounded-lg hover:bg-primary-700 disabled:opacity-40"
            >
              Add Engine Type
            </button>
          </div>
        </form>
      ) : (
        <div className="space-y-3">
          <div className="flex gap-2">
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search engine code or vehicle (e.g. 1GR-FE, Hilux, Isuzu)..."
              className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
            <select
              value={manufacturer}
              onChange={(e) => setManufacturer(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
            >
              <option value="">All Makes</option>
              {manufacturers.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          </div>

          <p className="text-xs text-slate-400">{unique.length} engine{unique.length !== 1 ? 's' : ''} — click one to add it</p>

          <div className="max-h-96 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100">
            {unique.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-400">No results found.</p>
            ) : (
              unique.map((entry) => {
                const alreadyAdded = existingSet.has(entry.engineModel.toUpperCase())
                return (
                  <button
                    key={entry.id}
                    disabled={alreadyAdded}
                    onClick={() => {
                      onSelect(entry.engineModel, entry.manufacturer)
                      onClose()
                    }}
                    className={`w-full text-left px-4 py-3 transition-colors flex items-center justify-between gap-3 ${
                      alreadyAdded
                        ? 'opacity-40 cursor-not-allowed bg-slate-50'
                        : 'hover:bg-primary-50 cursor-pointer'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-primary-600 uppercase">{entry.manufacturer}</span>
                        {entry.yearRange && <span className="text-xs text-slate-400">{entry.yearRange}</span>}
                      </div>
                      <p className="font-semibold text-slate-900">{entry.engineModel}</p>
                      {entry.vehicles && (
                        <p className="text-xs text-slate-500 truncate mt-0.5">{entry.vehicles}</p>
                      )}
                    </div>
                    {alreadyAdded ? (
                      <span className="shrink-0 text-xs text-slate-400 font-medium">Already added</span>
                    ) : (
                      <span className="shrink-0 text-xs text-primary-500 font-semibold">+ Add</span>
                    )}
                  </button>
                )
              })
            )}
          </div>
        </div>
      )}
    </Modal>
  )
}
