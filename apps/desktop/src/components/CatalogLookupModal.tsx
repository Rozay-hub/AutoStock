import { useState, useEffect, useRef } from 'react'
import { Modal } from '@/components/ui'
import {
  searchCatalog,
  getAllManufacturers,
  getAvailableBearingTypes,
  getBearingPartNumber,
  BEARING_TYPE_LABELS,
  type CatalogEntry,
  type BearingType,
} from '@/lib/catalogService'

export interface CatalogSelection {
  partNumber: string
  productName: string   // e.g. "3F Conrod Bearing"
  bearingType: BearingType
  engineModel: string
  manufacturer: string
}

interface CatalogLookupModalProps {
  isOpen: boolean
  onClose: () => void
  onSelect: (selection: CatalogSelection) => void
}

export function CatalogLookupModal({ isOpen, onClose, onSelect }: CatalogLookupModalProps) {
  const [query, setQuery] = useState('')
  const [manufacturer, setManufacturer] = useState('')
  const [results, setResults] = useState<CatalogEntry[]>([])
  const [selectedEntry, setSelectedEntry] = useState<CatalogEntry | null>(null)
  const [selectedBearingType, setSelectedBearingType] = useState<BearingType | null>(null)
  const manufacturers = getAllManufacturers()
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (isOpen) {
      setQuery('')
      setManufacturer('')
      setSelectedEntry(null)
      setSelectedBearingType(null)
      setTimeout(() => inputRef.current?.focus(), 100)
    }
  }, [isOpen])

  useEffect(() => {
    const hits = searchCatalog(query.trim(), manufacturer || undefined)
    setResults(hits.slice(0, 60))
  }, [query, manufacturer])

  const handleSelectEntry = (entry: CatalogEntry) => {
    setSelectedEntry(entry)
    const types = getAvailableBearingTypes(entry)
    setSelectedBearingType(types[0] ?? null)
  }

  const handleConfirm = () => {
    if (!selectedEntry || !selectedBearingType) return
    const partNumber = getBearingPartNumber(selectedEntry, selectedBearingType)
    if (!partNumber) return
    onSelect({
      partNumber,
      productName: `${selectedEntry.engineModel} ${BEARING_TYPE_LABELS[selectedBearingType]}`,
      bearingType: selectedBearingType,
      engineModel: selectedEntry.engineModel,
      manufacturer: selectedEntry.manufacturer,
    })
    onClose()
  }

  const handleBack = () => {
    setSelectedEntry(null)
    setSelectedBearingType(null)
  }

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Bearing Catalog Lookup" size="lg">
      {selectedEntry ? (
        <div className="space-y-4">
          {/* Entry detail view */}
          <div className="rounded-lg bg-primary-50 border border-primary-200 p-4">
            <div className="flex items-start justify-between">
              <div>
                <p className="text-xs font-medium text-primary-600 uppercase tracking-wide">
                  {selectedEntry.manufacturer}
                </p>
                <p className="text-lg font-bold text-slate-900">{selectedEntry.engineModel}</p>
                {selectedEntry.yearRange && (
                  <p className="text-xs text-slate-500">{selectedEntry.yearRange} · {selectedEntry.displacement}</p>
                )}
              </div>
              <button
                type="button"
                onClick={handleBack}
                className="text-xs text-primary-600 hover:text-primary-800 font-medium"
              >
                ← Back
              </button>
            </div>
            {selectedEntry.vehicles && (
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                <span className="font-medium">Vehicles: </span>{selectedEntry.vehicles}
              </p>
            )}
          </div>

          {/* Bearing codes table */}
          <div>
            <p className="text-sm font-semibold text-slate-700 mb-2">Available Part Numbers</p>
            <div className="rounded-lg border border-slate-200 overflow-hidden">
              {getAvailableBearingTypes(selectedEntry).map((type) => {
                const partNo = getBearingPartNumber(selectedEntry, type)
                if (!partNo) return null
                return (
                  <button
                    type="button"
                    key={type}
                    onClick={() => setSelectedBearingType(type)}
                    className={`w-full flex items-center justify-between px-4 py-3 text-sm border-b border-slate-100 last:border-0 transition-colors ${
                      selectedBearingType === type
                        ? 'bg-primary-50 text-primary-800'
                        : 'hover:bg-slate-50 text-slate-700'
                    }`}
                  >
                    <span className="font-medium">{BEARING_TYPE_LABELS[type]}</span>
                    <span className={`font-mono font-bold ${selectedBearingType === type ? 'text-primary-700' : 'text-slate-900'}`}>
                      {partNo}
                    </span>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Selected summary + confirm */}
          {selectedBearingType && (
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 flex items-center justify-between gap-3">
              <div>
                <p className="text-xs text-slate-500">Product name</p>
                <p className="font-semibold text-slate-900">
                  {selectedEntry.engineModel} {BEARING_TYPE_LABELS[selectedBearingType]}
                </p>
                <p className="text-xs text-slate-400 font-mono mt-0.5">
                  Part No: {getBearingPartNumber(selectedEntry, selectedBearingType)}
                </p>
              </div>
              <button
                type="button"
                onClick={handleConfirm}
                className="shrink-0 rounded-lg bg-primary-600 hover:bg-primary-700 px-5 py-2 text-sm font-semibold text-white transition-colors"
              >
                Use This
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {/* Search controls */}
          <div className="flex gap-2">
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search engine code or vehicle (e.g. 1GR-FE, Hilux, Land Cruiser)"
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

          {/* Results */}
          {results.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">
              No results found. Try a different search.
            </p>
          ) : (
            <div className="max-h-96 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100">
              {results.map((entry) => (
                <button
                  type="button"
                  key={entry.id}
                  onClick={() => handleSelectEntry(entry)}
                  className="w-full text-left px-4 py-3 hover:bg-primary-50 transition-colors"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-medium text-primary-600 uppercase">
                          {entry.manufacturer}
                        </span>
                        {entry.yearRange && (
                          <span className="text-xs text-slate-400">{entry.yearRange}</span>
                        )}
                      </div>
                      <p className="font-semibold text-slate-900 truncate">{entry.engineModel}</p>
                      {entry.vehicles && (
                        <p className="text-xs text-slate-500 truncate mt-0.5">{entry.vehicles}</p>
                      )}
                    </div>
                    <div className="shrink-0 text-right">
                      {entry.mainBearing && (
                        <p className="text-xs text-slate-500">
                          Main: <span className="font-mono font-semibold text-slate-700">{entry.mainBearing}</span>
                        </p>
                      )}
                      {entry.conrodBearing && (
                        <p className="text-xs text-slate-500">
                          Con-rod: <span className="font-mono font-semibold text-slate-700">{entry.conrodBearing}</span>
                        </p>
                      )}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}

          {results.length > 0 && (
            <p className="text-xs text-slate-400 text-right">{results.length} result{results.length !== 1 ? 's' : ''}</p>
          )}
        </div>
      )}
    </Modal>
  )
}
