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
import {
  searchPistonRings,
  getAllPistonRingMakers,
  searchCylinderLiners,
  getAllCylinderLinerMakers,
  type PistonRingEntry,
  type CylinderLinerEntry,
} from '@/lib/pistonRingCatalogService'

export type CatalogCategory = 'bearing' | 'piston_ring' | 'cylinder_liner'

const CATEGORY_LABELS: Record<CatalogCategory, string> = {
  bearing: 'Bearings',
  piston_ring: 'Piston Rings',
  cylinder_liner: 'Cylinder Liners',
}

export type CatalogSelection =
  | {
      kind: 'bearing'
      partNumber: string
      productName: string // e.g. "3F Conrod Bearing"
      bearingType: BearingType
      engineModel: string
      manufacturer: string
    }
  | {
      kind: 'piston_ring'
      partNumber: string
      productName: string
      engineModel: string
      manufacturer: string
    }
  | {
      kind: 'cylinder_liner'
      partNumber: string
      productName: string
      engineModel: string
      manufacturer: string
    }

interface CatalogLookupModalProps {
  isOpen: boolean
  onClose: () => void
  onSelect: (selection: CatalogSelection) => void
  initialCategory?: CatalogCategory
}

type SelectedDetail =
  | { kind: 'bearing'; entry: CatalogEntry; bearingType: BearingType | null }
  | { kind: 'piston_ring'; entry: PistonRingEntry }
  | { kind: 'cylinder_liner'; entry: CylinderLinerEntry }

export function CatalogLookupModal({ isOpen, onClose, onSelect, initialCategory }: CatalogLookupModalProps) {
  const [category, setCategory] = useState<CatalogCategory>(initialCategory || 'bearing')
  const [query, setQuery] = useState('')
  const [manufacturer, setManufacturer] = useState('')
  const [selected, setSelected] = useState<SelectedDetail | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (isOpen) {
      setCategory(initialCategory || 'bearing')
      setQuery('')
      setManufacturer('')
      setSelected(null)
      setTimeout(() => inputRef.current?.focus(), 100)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen])

  useEffect(() => {
    setQuery('')
    setManufacturer('')
    setSelected(null)
  }, [category])

  const manufacturers =
    category === 'bearing'
      ? getAllManufacturers()
      : category === 'piston_ring'
        ? getAllPistonRingMakers()
        : getAllCylinderLinerMakers()

  const bearingResults: CatalogEntry[] =
    category === 'bearing' ? searchCatalog(query.trim(), manufacturer || undefined) : []
  const ringResults: PistonRingEntry[] =
    category === 'piston_ring' ? searchPistonRings(query.trim(), manufacturer || undefined) : []
  const linerResults: CylinderLinerEntry[] =
    category === 'cylinder_liner' ? searchCylinderLiners(query.trim(), manufacturer || undefined) : []

  const handleSelectBearing = (entry: CatalogEntry) => {
    const types = getAvailableBearingTypes(entry)
    setSelected({ kind: 'bearing', entry, bearingType: types[0] ?? null })
  }

  const handleConfirm = () => {
    if (!selected) return

    if (selected.kind === 'bearing') {
      if (!selected.bearingType) return
      const partNumber = getBearingPartNumber(selected.entry, selected.bearingType)
      if (!partNumber) return
      onSelect({
        kind: 'bearing',
        partNumber,
        productName: `${selected.entry.engineModel} ${BEARING_TYPE_LABELS[selected.bearingType]}`,
        bearingType: selected.bearingType,
        engineModel: selected.entry.engineModel,
        manufacturer: selected.entry.manufacturer,
      })
    } else if (selected.kind === 'piston_ring') {
      const e = selected.entry
      onSelect({
        kind: 'piston_ring',
        partNumber: e.catalogCode,
        productName: `${e.maker} ${e.engineModel} Piston Ring Set (${e.brand})`,
        engineModel: e.engineModel,
        manufacturer: e.maker,
      })
    } else {
      const e = selected.entry
      onSelect({
        kind: 'cylinder_liner',
        partNumber: e.catalogCode,
        productName: `${e.maker} ${e.engineModel} Cylinder Liner (${e.brand})`,
        engineModel: e.engineModel,
        manufacturer: e.maker,
      })
    }
    onClose()
  }

  const handleBack = () => setSelected(null)

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Find in bearing catalogue" size="lg">
      {/* Category tabs */}
      <div className="flex gap-1 rounded-lg bg-slate-100 p-1 mb-4">
        {(Object.keys(CATEGORY_LABELS) as CatalogCategory[]).map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setCategory(cat)}
            className={`flex-1 rounded-md py-1.5 text-sm font-semibold transition-colors ${
              category === cat ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'
            }`}
          >
            {CATEGORY_LABELS[cat]}
          </button>
        ))}
      </div>

      {selected ? (
        <div className="space-y-4">
          {selected.kind === 'bearing' && (
            <BearingDetail
              entry={selected.entry}
              bearingType={selected.bearingType}
              onSelectType={(t) => setSelected({ kind: 'bearing', entry: selected.entry, bearingType: t })}
              onBack={handleBack}
              onConfirm={handleConfirm}
            />
          )}
          {selected.kind === 'piston_ring' && (
            <PistonRingDetail entry={selected.entry} onBack={handleBack} onConfirm={handleConfirm} />
          )}
          {selected.kind === 'cylinder_liner' && (
            <CylinderLinerDetail entry={selected.entry} onBack={handleBack} onConfirm={handleConfirm} />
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
          {category === 'bearing' && (
            <BearingResults results={bearingResults} onSelect={handleSelectBearing} />
          )}
          {category === 'piston_ring' && (
            <PistonRingResults results={ringResults} onSelect={(e) => setSelected({ kind: 'piston_ring', entry: e })} />
          )}
          {category === 'cylinder_liner' && (
            <CylinderLinerResults results={linerResults} onSelect={(e) => setSelected({ kind: 'cylinder_liner', entry: e })} />
          )}
        </div>
      )}
    </Modal>
  )
}

// ============================================
// Bearing sub-views
// ============================================

function BearingDetail({
  entry,
  bearingType,
  onSelectType,
  onBack,
  onConfirm,
}: {
  entry: CatalogEntry
  bearingType: BearingType | null
  onSelectType: (t: BearingType) => void
  onBack: () => void
  onConfirm: () => void
}) {
  return (
    <div className="space-y-4">
      <div className="rounded-lg bg-primary-50 border border-primary-200 p-4">
        <div className="flex items-start justify-between">
          <div>
            <p className="text-xs font-medium text-primary-600 uppercase tracking-wide">{entry.manufacturer}</p>
            <p className="text-lg font-bold text-slate-900">{entry.engineModel}</p>
            {entry.yearRange && (
              <p className="text-xs text-slate-500">{entry.yearRange} · {entry.displacement}</p>
            )}
          </div>
          <button type="button" onClick={onBack} className="text-xs text-primary-600 hover:text-primary-800 font-medium">
            ← Back
          </button>
        </div>
        {entry.vehicles && (
          <p className="mt-2 text-sm text-slate-600 leading-relaxed">
            <span className="font-medium">Vehicles: </span>{entry.vehicles}
          </p>
        )}
      </div>

      <div>
        <p className="text-sm font-semibold text-slate-700 mb-2">Available part numbers</p>
        <div className="rounded-lg border border-slate-200 overflow-hidden">
          {getAvailableBearingTypes(entry).map((type) => {
            const partNo = getBearingPartNumber(entry, type)
            if (!partNo) return null
            return (
              <button
                type="button"
                key={type}
                onClick={() => onSelectType(type)}
                className={`w-full flex items-center justify-between px-4 py-3 text-sm border-b border-slate-100 last:border-0 transition-colors ${
                  bearingType === type ? 'bg-primary-50 text-primary-800' : 'hover:bg-slate-50 text-slate-700'
                }`}
              >
                <span className="font-medium">{BEARING_TYPE_LABELS[type]}</span>
                <span className={`font-mono font-bold ${bearingType === type ? 'text-primary-700' : 'text-slate-900'}`}>
                  {partNo}
                </span>
              </button>
            )
          })}
        </div>
      </div>

      {bearingType && (
        <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs text-slate-500">Product name</p>
            <p className="font-semibold text-slate-900">{entry.engineModel} {BEARING_TYPE_LABELS[bearingType]}</p>
            <p className="text-xs text-slate-400 font-mono mt-0.5">Part No: {getBearingPartNumber(entry, bearingType)}</p>
          </div>
          <button
            type="button"
            onClick={onConfirm}
            className="shrink-0 rounded-lg bg-primary-600 hover:bg-primary-700 px-5 py-2 text-sm font-semibold text-white transition-colors"
          >
            Use this
          </button>
        </div>
      )}
    </div>
  )
}

function BearingResults({ results, onSelect }: { results: CatalogEntry[]; onSelect: (e: CatalogEntry) => void }) {
  if (results.length === 0) {
    return <p className="py-8 text-center text-sm text-slate-500">No results found. Try a different search.</p>
  }
  return (
    <>
      <div className="max-h-96 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100">
        {results.map((entry) => (
          <button
            type="button"
            key={entry.id}
            onClick={() => onSelect(entry)}
            className="w-full text-left px-4 py-3 hover:bg-primary-50 transition-colors"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium text-primary-600 uppercase">{entry.manufacturer}</span>
                  {entry.yearRange && <span className="text-xs text-slate-400">{entry.yearRange}</span>}
                </div>
                <p className="font-semibold text-slate-900 truncate">{entry.engineModel}</p>
                {entry.vehicles && <p className="text-xs text-slate-500 truncate mt-0.5">{entry.vehicles}</p>}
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
      <p className="text-xs text-slate-400 text-right mt-1">{results.length} result{results.length !== 1 ? 's' : ''}</p>
    </>
  )
}

// ============================================
// Piston-ring sub-views
// ============================================

function PistonRingResults({ results, onSelect }: { results: PistonRingEntry[]; onSelect: (e: PistonRingEntry) => void }) {
  if (results.length === 0) {
    return <p className="py-8 text-center text-sm text-slate-500">No results found. Try a different search.</p>
  }
  return (
    <>
      <div className="max-h-96 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100">
        {results.map((entry) => (
          <button
            type="button"
            key={entry.id}
            onClick={() => onSelect(entry)}
            className="w-full text-left px-4 py-3 hover:bg-primary-50 transition-colors"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium text-primary-600 uppercase">{entry.maker}</span>
                  <span className="text-xs text-slate-400 font-semibold">{entry.brand}</span>
                  {entry.displacementCc && <span className="text-xs text-slate-400">{entry.displacementCc}cc</span>}
                </div>
                <p className="font-semibold text-slate-900 truncate">{entry.engineModel}</p>
                {entry.vehicles && <p className="text-xs text-slate-500 truncate mt-0.5">{entry.vehicles}</p>}
              </div>
              <div className="shrink-0 text-right">
                <p className="text-xs text-slate-500">
                  Code: <span className="font-mono font-semibold text-slate-700">{entry.catalogCode}</span>
                </p>
              </div>
            </div>
          </button>
        ))}
      </div>
      <p className="text-xs text-slate-400 text-right mt-1">{results.length} result{results.length !== 1 ? 's' : ''}</p>
    </>
  )
}

function PistonRingDetail({ entry, onBack, onConfirm }: { entry: PistonRingEntry; onBack: () => void; onConfirm: () => void }) {
  return (
    <div className="space-y-4">
      <div className="rounded-lg bg-primary-50 border border-primary-200 p-4">
        <div className="flex items-start justify-between">
          <div>
            <p className="text-xs font-medium text-primary-600 uppercase tracking-wide">{entry.maker} · {entry.brand}</p>
            <p className="text-lg font-bold text-slate-900">{entry.engineModel}</p>
            {entry.displacementCc && (
              <p className="text-xs text-slate-500">{entry.displacementCc}cc{entry.cylinders ? ` · ${entry.cylinders}cyl` : ''}</p>
            )}
          </div>
          <button type="button" onClick={onBack} className="text-xs text-primary-600 hover:text-primary-800 font-medium">
            ← Back
          </button>
        </div>
        {entry.vehicles && (
          <p className="mt-2 text-sm text-slate-600 leading-relaxed">
            <span className="font-medium">Vehicles: </span>{entry.vehicles}
          </p>
        )}
      </div>

      <div>
        <p className="text-sm font-semibold text-slate-700 mb-2">Ring set positions</p>
        <div className="rounded-lg border border-slate-200 overflow-hidden">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="text-left px-3 py-2 font-semibold text-slate-600">Position</th>
                <th className="text-left px-3 py-2 font-semibold text-slate-600">d1 × h1 × a1</th>
                <th className="text-left px-3 py-2 font-semibold text-slate-600">Spec</th>
                <th className="text-left px-3 py-2 font-semibold text-slate-600">Reference</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {entry.positions.map((p, i) => (
                <tr key={i}>
                  <td className="px-3 py-2 font-medium text-slate-800">{p.position}</td>
                  <td className="px-3 py-2 font-mono text-slate-700">
                    {[p.d1, p.h1, p.a1].map((v) => (v ?? '—')).join(' × ')}
                  </td>
                  <td className="px-3 py-2 text-slate-600">{p.detail || '—'}</td>
                  <td className="px-3 py-2 font-mono text-slate-500">{p.reference || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 flex items-center justify-between gap-3">
        <div>
          <p className="text-xs text-slate-500">Product name</p>
          <p className="font-semibold text-slate-900">{entry.maker} {entry.engineModel} Piston Ring Set ({entry.brand})</p>
          <p className="text-xs text-slate-400 font-mono mt-0.5">Catalog Code: {entry.catalogCode}</p>
        </div>
        <button
          type="button"
          onClick={onConfirm}
          className="shrink-0 rounded-lg bg-primary-600 hover:bg-primary-700 px-5 py-2 text-sm font-semibold text-white transition-colors"
        >
          Use this
        </button>
      </div>
    </div>
  )
}

// ============================================
// Cylinder-liner sub-views
// ============================================

function CylinderLinerResults({ results, onSelect }: { results: CylinderLinerEntry[]; onSelect: (e: CylinderLinerEntry) => void }) {
  if (results.length === 0) {
    return <p className="py-8 text-center text-sm text-slate-500">No results found. Try a different search.</p>
  }
  return (
    <>
      <div className="max-h-96 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100">
        {results.map((entry) => (
          <button
            type="button"
            key={entry.id}
            onClick={() => onSelect(entry)}
            className="w-full text-left px-4 py-3 hover:bg-primary-50 transition-colors"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium text-primary-600 uppercase">{entry.maker}</span>
                  <span className="text-xs text-slate-400 font-semibold">{entry.brand}</span>
                  {entry.displacementCc && <span className="text-xs text-slate-400">{entry.displacementCc}cc</span>}
                </div>
                <p className="font-semibold text-slate-900 truncate">{entry.engineModel}</p>
                {entry.type && <p className="text-xs text-slate-500 mt-0.5">Type: {entry.type}</p>}
              </div>
              <div className="shrink-0 text-right">
                <p className="text-xs text-slate-500">
                  Code: <span className="font-mono font-semibold text-slate-700">{entry.catalogCode}</span>
                </p>
              </div>
            </div>
          </button>
        ))}
      </div>
      <p className="text-xs text-slate-400 text-right mt-1">{results.length} result{results.length !== 1 ? 's' : ''}</p>
    </>
  )
}

function CylinderLinerDetail({ entry, onBack, onConfirm }: { entry: CylinderLinerEntry; onBack: () => void; onConfirm: () => void }) {
  return (
    <div className="space-y-4">
      <div className="rounded-lg bg-primary-50 border border-primary-200 p-4">
        <div className="flex items-start justify-between">
          <div>
            <p className="text-xs font-medium text-primary-600 uppercase tracking-wide">{entry.maker} · {entry.brand}</p>
            <p className="text-lg font-bold text-slate-900">{entry.engineModel}</p>
            {entry.displacementCc && <p className="text-xs text-slate-500">{entry.displacementCc}cc</p>}
          </div>
          <button type="button" onClick={onBack} className="text-xs text-primary-600 hover:text-primary-800 font-medium">
            ← Back
          </button>
        </div>
      </div>

      <div className="rounded-lg border border-slate-200 p-4 grid grid-cols-2 gap-3 text-sm">
        {entry.type && (
          <div>
            <p className="text-xs text-slate-500">Type</p>
            <p className="font-mono font-semibold text-slate-800">{entry.type}</p>
          </div>
        )}
        {entry.boreOrA !== null && (
          <div>
            <p className="text-xs text-slate-500">Bore / A (mm)</p>
            <p className="font-mono font-semibold text-slate-800">{entry.boreOrA}</p>
          </div>
        )}
        {entry.dims && (
          <div className="col-span-2">
            <p className="text-xs text-slate-500">Dimensions (mm)</p>
            <p className="font-mono font-semibold text-slate-800">{entry.dims}</p>
          </div>
        )}
      </div>

      <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 flex items-center justify-between gap-3">
        <div>
          <p className="text-xs text-slate-500">Product name</p>
          <p className="font-semibold text-slate-900">{entry.maker} {entry.engineModel} Cylinder Liner ({entry.brand})</p>
          <p className="text-xs text-slate-400 font-mono mt-0.5">Catalog Code: {entry.catalogCode}</p>
        </div>
        <button
          type="button"
          onClick={onConfirm}
          className="shrink-0 rounded-lg bg-primary-600 hover:bg-primary-700 px-5 py-2 text-sm font-semibold text-white transition-colors"
        >
          Use this
        </button>
      </div>
    </div>
  )
}
