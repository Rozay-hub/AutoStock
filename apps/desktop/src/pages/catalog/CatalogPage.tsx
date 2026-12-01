import { useState } from 'react'
import {
  searchCatalog,
  getAllManufacturers,
  getAvailableBearingTypes,
  getBearingPartNumber,
  BEARING_TYPE_LABELS,
  type CatalogEntry,
} from '@/lib/catalogService'
import {
  searchPistonRings,
  getAllPistonRingMakers,
  searchCylinderLiners,
  getAllCylinderLinerMakers,
} from '@/lib/pistonRingCatalogService'

type CatalogCategory = 'bearing' | 'piston_ring' | 'cylinder_liner'

const CATEGORY_LABELS: Record<CatalogCategory, string> = {
  bearing: 'Bearings',
  piston_ring: 'Piston Rings',
  cylinder_liner: 'Cylinder Liners',
}

const CATEGORY_SUBTITLE: Record<CatalogCategory, string> = {
  bearing: 'TAIHO Engine Bearings 2023 — Search by engine code, vehicle name, or part number',
  piston_ring: 'NPR & TP Piston Ring Catalogs — Search by engine code, maker, or catalog code',
  cylinder_liner: 'NPR & TP Cylinder Liner Catalogs — Search by engine code, maker, or catalog code',
}

export function CatalogPage() {
  const [category, setCategory] = useState<CatalogCategory>('bearing')
  const [query, setQuery] = useState('')
  const [manufacturer, setManufacturer] = useState('')
  const [expandedId, setExpandedId] = useState<string | null>(null)

  const handleCategoryChange = (cat: CatalogCategory) => {
    setCategory(cat)
    setQuery('')
    setManufacturer('')
    setExpandedId(null)
  }

  const manufacturers =
    category === 'bearing'
      ? getAllManufacturers()
      : category === 'piston_ring'
        ? getAllPistonRingMakers()
        : getAllCylinderLinerMakers()

  const toggleExpand = (id: string) => {
    setExpandedId((prev) => (prev === id ? null : id))
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Bearing catalogue</h1>
        <p className="text-sm text-slate-500 mt-1">{CATEGORY_SUBTITLE[category]}</p>
      </div>

      {/* Category tabs */}
      <div className="flex gap-1 rounded-lg bg-slate-100 p-1 max-w-md">
        {(Object.keys(CATEGORY_LABELS) as CatalogCategory[]).map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => handleCategoryChange(cat)}
            className={`flex-1 rounded-md py-1.5 text-sm font-semibold transition-colors ${
              category === cat ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'
            }`}
          >
            {CATEGORY_LABELS[cat]}
          </button>
        ))}
      </div>

      {/* Search bar */}
      <div className="flex gap-3">
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search engine code or vehicle..."
          className="flex-1 rounded-lg border border-slate-300 px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
          autoFocus
        />
        <select
          value={manufacturer}
          onChange={(e) => setManufacturer(e.target.value)}
          className="rounded-lg border border-slate-300 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 min-w-[140px]"
        >
          <option value="">All Makes</option>
          {manufacturers.map((m) => (
            <option key={m} value={m}>{m}</option>
          ))}
        </select>
        {(query || manufacturer) && (
          <button
            onClick={() => { setQuery(''); setManufacturer('') }}
            className="px-3 py-2 text-sm text-slate-500 hover:text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors"
          >
            Clear
          </button>
        )}
      </div>

      {category === 'bearing' && (
        <BearingTable query={query} manufacturer={manufacturer} expandedId={expandedId} onToggleExpand={toggleExpand} />
      )}
      {category === 'piston_ring' && (
        <PistonRingTable query={query} manufacturer={manufacturer} expandedId={expandedId} onToggleExpand={toggleExpand} />
      )}
      {category === 'cylinder_liner' && (
        <CylinderLinerTable query={query} manufacturer={manufacturer} expandedId={expandedId} onToggleExpand={toggleExpand} />
      )}
    </div>
  )
}

// ============================================
// Bearing table
// ============================================

function BearingTable({
  query, manufacturer, expandedId, onToggleExpand,
}: { query: string; manufacturer: string; expandedId: string | null; onToggleExpand: (id: string) => void }) {
  const results = searchCatalog(query.trim(), manufacturer || undefined)

  return (
    <>
      <p className="text-xs text-slate-500">{results.length} entr{results.length !== 1 ? 'ies' : 'y'}</p>
      <div className="rounded-xl border border-slate-200 overflow-hidden bg-white">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              <th className="text-left px-4 py-3 font-semibold text-slate-600 w-28">Make</th>
              <th className="text-left px-4 py-3 font-semibold text-slate-600 w-40">Engine</th>
              <th className="text-left px-4 py-3 font-semibold text-slate-600 hidden lg:table-cell">Vehicles</th>
              <th className="text-left px-4 py-3 font-semibold text-slate-600 w-28">Main brg</th>
              <th className="text-left px-4 py-3 font-semibold text-slate-600 w-28">Con-rod</th>
              <th className="text-center px-4 py-3 font-semibold text-slate-600 w-16"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {results.length === 0 ? (
              <tr><td colSpan={6} className="px-4 py-12 text-center text-slate-400 text-sm">No entries found. Try a different search term.</td></tr>
            ) : (
              results.map((entry) => (
                <>
                  <tr key={entry.id} className="hover:bg-slate-50 cursor-pointer transition-colors" onClick={() => onToggleExpand(entry.id)}>
                    <td className="px-4 py-3"><span className="text-xs font-medium text-primary-600 uppercase">{entry.manufacturer}</span></td>
                    <td className="px-4 py-3">
                      <div>
                        <p className="font-semibold text-slate-900">{entry.engineModel}</p>
                        {entry.yearRange && <p className="text-xs text-slate-400">{entry.yearRange}</p>}
                      </div>
                    </td>
                    <td className="px-4 py-3 hidden lg:table-cell"><p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">{entry.vehicles || '—'}</p></td>
                    <td className="px-4 py-3"><span className="font-mono text-xs font-semibold text-slate-800">{entry.mainBearing || '—'}</span></td>
                    <td className="px-4 py-3"><span className="font-mono text-xs font-semibold text-slate-800">{entry.conrodBearing || '—'}</span></td>
                    <td className="px-4 py-3 text-center"><span className="text-slate-400 text-xs">{expandedId === entry.id ? '▲' : '▼'}</span></td>
                  </tr>
                  {expandedId === entry.id && (
                    <tr key={`${entry.id}-detail`} className="bg-primary-50">
                      <td colSpan={6} className="px-4 py-4"><BearingExpandedEntry entry={entry} /></td>
                    </tr>
                  )}
                </>
              ))
            )}
          </tbody>
        </table>
      </div>
    </>
  )
}

function BearingExpandedEntry({ entry }: { entry: CatalogEntry }) {
  const types = getAvailableBearingTypes(entry)
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <div>
        <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">Vehicle applications</p>
        <p className="text-sm text-slate-700 leading-relaxed">{entry.vehicles || 'No vehicle data available'}</p>
        {entry.displacement && <p className="text-xs text-slate-500 mt-1">Displacement: {entry.displacement}</p>}
      </div>
      <div>
        <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">Part numbers</p>
        <div className="grid grid-cols-2 gap-1">
          {types.map((type) => {
            const partNo = getBearingPartNumber(entry, type)
            if (!partNo) return null
            return (
              <div key={type} className="flex items-center justify-between rounded-lg bg-white border border-slate-200 px-3 py-2">
                <span className="text-xs text-slate-500">{BEARING_TYPE_LABELS[type]}</span>
                <span className="font-mono text-xs font-bold text-slate-900 ml-2">{partNo}</span>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

// ============================================
// Piston ring table
// ============================================

function PistonRingTable({
  query, manufacturer, expandedId, onToggleExpand,
}: { query: string; manufacturer: string; expandedId: string | null; onToggleExpand: (id: string) => void }) {
  const results = searchPistonRings(query.trim(), manufacturer || undefined)

  return (
    <>
      <p className="text-xs text-slate-500">{results.length} entr{results.length !== 1 ? 'ies' : 'y'}</p>
      <div className="rounded-xl border border-slate-200 overflow-hidden bg-white">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              <th className="text-left px-4 py-3 font-semibold text-slate-600 w-24">Brand</th>
              <th className="text-left px-4 py-3 font-semibold text-slate-600 w-28">Make</th>
              <th className="text-left px-4 py-3 font-semibold text-slate-600 w-40">Engine</th>
              <th className="text-left px-4 py-3 font-semibold text-slate-600 hidden lg:table-cell">Vehicles</th>
              <th className="text-left px-4 py-3 font-semibold text-slate-600 w-32">Catalog code</th>
              <th className="text-center px-4 py-3 font-semibold text-slate-600 w-16"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {results.length === 0 ? (
              <tr><td colSpan={6} className="px-4 py-12 text-center text-slate-400 text-sm">No entries found. Try a different search term.</td></tr>
            ) : (
              results.map((entry) => (
                <>
                  <tr key={entry.id} className="hover:bg-slate-50 cursor-pointer transition-colors" onClick={() => onToggleExpand(entry.id)}>
                    <td className="px-4 py-3"><span className="text-xs font-semibold text-slate-500">{entry.brand}</span></td>
                    <td className="px-4 py-3"><span className="text-xs font-medium text-primary-600 uppercase">{entry.maker}</span></td>
                    <td className="px-4 py-3">
                      <div>
                        <p className="font-semibold text-slate-900">{entry.engineModel}</p>
                        {entry.displacementCc && <p className="text-xs text-slate-400">{entry.displacementCc}cc{entry.cylinders ? ` · ${entry.cylinders}cyl` : ''}</p>}
                      </div>
                    </td>
                    <td className="px-4 py-3 hidden lg:table-cell"><p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">{entry.vehicles || '—'}</p></td>
                    <td className="px-4 py-3"><span className="font-mono text-xs font-semibold text-slate-800">{entry.catalogCode}</span></td>
                    <td className="px-4 py-3 text-center"><span className="text-slate-400 text-xs">{expandedId === entry.id ? '▲' : '▼'}</span></td>
                  </tr>
                  {expandedId === entry.id && (
                    <tr key={`${entry.id}-detail`} className="bg-primary-50">
                      <td colSpan={6} className="px-4 py-4">
                        <div className="rounded-lg border border-slate-200 overflow-hidden bg-white">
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
                                  <td className="px-3 py-2 font-mono text-slate-700">{[p.d1, p.h1, p.a1].map((v) => v ?? '—').join(' × ')}</td>
                                  <td className="px-3 py-2 text-slate-600">{p.detail || '—'}</td>
                                  <td className="px-3 py-2 font-mono text-slate-500">{p.reference || '—'}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </td>
                    </tr>
                  )}
                </>
              ))
            )}
          </tbody>
        </table>
      </div>
    </>
  )
}

// ============================================
// Cylinder liner table
// ============================================

function CylinderLinerTable({
  query, manufacturer, expandedId, onToggleExpand,
}: { query: string; manufacturer: string; expandedId: string | null; onToggleExpand: (id: string) => void }) {
  const results = searchCylinderLiners(query.trim(), manufacturer || undefined)

  return (
    <>
      <p className="text-xs text-slate-500">{results.length} entr{results.length !== 1 ? 'ies' : 'y'}</p>
      <div className="rounded-xl border border-slate-200 overflow-hidden bg-white">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              <th className="text-left px-4 py-3 font-semibold text-slate-600 w-24">Brand</th>
              <th className="text-left px-4 py-3 font-semibold text-slate-600 w-28">Make</th>
              <th className="text-left px-4 py-3 font-semibold text-slate-600 w-40">Engine</th>
              <th className="text-left px-4 py-3 font-semibold text-slate-600">Type</th>
              <th className="text-left px-4 py-3 font-semibold text-slate-600 w-32">Catalog code</th>
              <th className="text-center px-4 py-3 font-semibold text-slate-600 w-16"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {results.length === 0 ? (
              <tr><td colSpan={6} className="px-4 py-12 text-center text-slate-400 text-sm">No entries found. Try a different search term.</td></tr>
            ) : (
              results.map((entry) => (
                <>
                  <tr key={entry.id} className="hover:bg-slate-50 cursor-pointer transition-colors" onClick={() => onToggleExpand(entry.id)}>
                    <td className="px-4 py-3"><span className="text-xs font-semibold text-slate-500">{entry.brand}</span></td>
                    <td className="px-4 py-3"><span className="text-xs font-medium text-primary-600 uppercase">{entry.maker}</span></td>
                    <td className="px-4 py-3">
                      <div>
                        <p className="font-semibold text-slate-900">{entry.engineModel}</p>
                        {entry.displacementCc && <p className="text-xs text-slate-400">{entry.displacementCc}cc</p>}
                      </div>
                    </td>
                    <td className="px-4 py-3"><span className="font-mono text-xs text-slate-700">{entry.type || '—'}</span></td>
                    <td className="px-4 py-3"><span className="font-mono text-xs font-semibold text-slate-800">{entry.catalogCode}</span></td>
                    <td className="px-4 py-3 text-center"><span className="text-slate-400 text-xs">{expandedId === entry.id ? '▲' : '▼'}</span></td>
                  </tr>
                  {expandedId === entry.id && (
                    <tr key={`${entry.id}-detail`} className="bg-primary-50">
                      <td colSpan={6} className="px-4 py-4">
                        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-sm">
                          {entry.boreOrA !== null && (
                            <div><p className="text-xs text-slate-500">Bore / A (mm)</p><p className="font-mono font-semibold text-slate-800">{entry.boreOrA}</p></div>
                          )}
                          {entry.dims && (
                            <div className="col-span-2 lg:col-span-3"><p className="text-xs text-slate-500">Dimensions (mm)</p><p className="font-mono font-semibold text-slate-800">{entry.dims}</p></div>
                          )}
                          {entry.reference && (
                            <div className="col-span-2 lg:col-span-4"><p className="text-xs text-slate-500">Reference</p><p className="font-mono text-slate-700">{entry.reference}</p></div>
                          )}
                        </div>
                      </td>
                    </tr>
                  )}
                </>
              ))
            )}
          </tbody>
        </table>
      </div>
    </>
  )
}
