import { useState } from 'react'
import {
  searchCatalog,
  getAllManufacturers,
  getAvailableBearingTypes,
  getBearingPartNumber,
  BEARING_TYPE_LABELS,
  type CatalogEntry,
} from '@/lib/catalogService'

export function CatalogPage() {
  const [query, setQuery] = useState('')
  const [manufacturer, setManufacturer] = useState('')
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const manufacturers = getAllManufacturers()

  const results = (query.trim() || manufacturer)
    ? searchCatalog(query.trim(), manufacturer || undefined).slice(0, 100)
    : searchCatalog('', manufacturer || undefined).slice(0, 100)

  const toggleExpand = (id: string) => {
    setExpandedId((prev) => (prev === id ? null : id))
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Bearing Catalog</h1>
        <p className="text-sm text-slate-500 mt-1">
          TAIHO Engine Bearings 2023 — Search by engine code, vehicle name, or part number
        </p>
      </div>

      {/* Search bar */}
      <div className="flex gap-3">
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search engine code or vehicle (e.g. 1GR-FE, Hilux, Land Cruiser)..."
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

      {/* Results count */}
      <p className="text-xs text-slate-500">
        {results.length < 100
          ? `${results.length} entr${results.length !== 1 ? 'ies' : 'y'}`
          : 'Showing first 100 entries — refine your search to narrow results'}
      </p>

      {/* Results table */}
      <div className="rounded-xl border border-slate-200 overflow-hidden bg-white">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              <th className="text-left px-4 py-3 font-semibold text-slate-600 w-28">Make</th>
              <th className="text-left px-4 py-3 font-semibold text-slate-600 w-40">Engine</th>
              <th className="text-left px-4 py-3 font-semibold text-slate-600 hidden lg:table-cell">Vehicles</th>
              <th className="text-left px-4 py-3 font-semibold text-slate-600 w-28">Main Brg</th>
              <th className="text-left px-4 py-3 font-semibold text-slate-600 w-28">Con-rod</th>
              <th className="text-center px-4 py-3 font-semibold text-slate-600 w-16"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {results.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-12 text-center text-slate-400 text-sm">
                  No entries found. Try a different search term.
                </td>
              </tr>
            ) : (
              results.map((entry) => (
                <>
                  <tr
                    key={entry.id}
                    className="hover:bg-slate-50 cursor-pointer transition-colors"
                    onClick={() => toggleExpand(entry.id)}
                  >
                    <td className="px-4 py-3">
                      <span className="text-xs font-medium text-primary-600 uppercase">{entry.manufacturer}</span>
                    </td>
                    <td className="px-4 py-3">
                      <div>
                        <p className="font-semibold text-slate-900">{entry.engineModel}</p>
                        {entry.yearRange && (
                          <p className="text-xs text-slate-400">{entry.yearRange}</p>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 hidden lg:table-cell">
                      <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">
                        {entry.vehicles || '—'}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <span className="font-mono text-xs font-semibold text-slate-800">
                        {entry.mainBearing || '—'}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span className="font-mono text-xs font-semibold text-slate-800">
                        {entry.conrodBearing || '—'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-center">
                      <span className="text-slate-400 text-xs">
                        {expandedId === entry.id ? '▲' : '▼'}
                      </span>
                    </td>
                  </tr>
                  {expandedId === entry.id && (
                    <tr key={`${entry.id}-detail`} className="bg-primary-50">
                      <td colSpan={6} className="px-4 py-4">
                        <ExpandedEntry entry={entry} />
                      </td>
                    </tr>
                  )}
                </>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function ExpandedEntry({ entry }: { entry: CatalogEntry }) {
  const types = getAvailableBearingTypes(entry)

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <div>
        <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">Vehicle Applications</p>
        <p className="text-sm text-slate-700 leading-relaxed">
          {entry.vehicles || 'No vehicle data available'}
        </p>
        {entry.displacement && (
          <p className="text-xs text-slate-500 mt-1">Displacement: {entry.displacement}</p>
        )}
      </div>
      <div>
        <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">Part Numbers</p>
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
