import { useState, useEffect, useRef } from 'react'
import { Button, Modal, Segmented } from '@/components/ui'
import { searchCatalog, getAllManufacturers, getAllCatalogEntries } from '@/lib/catalogService'
import { EnginePartsChecklist, picksFromKeys } from '@/components/EnginePartsChecklist'
import type { PartPick } from '@/lib/partKinds'

interface EnginePickerModalProps {
  isOpen: boolean
  onClose: () => void
  onSelect: (engineModel: string, manufacturer: string, picks: PartPick[]) => void
  existingNames?: string[]
}

type Tab = 'catalog' | 'manual'

const inputClass =
  'h-10 w-full rounded-md border border-border-strong bg-surface-panel px-3 text-[14px] text-ink-600 placeholder:text-paper-400 focus:border-ink-600 focus:outline-none'

export function EnginePickerModal({ isOpen, onClose, onSelect, existingNames = [] }: EnginePickerModalProps) {
  const [tab, setTab] = useState<Tab>('catalog')
  const [query, setQuery] = useState('')
  const [manufacturer, setManufacturer] = useState('')
  const [manualName, setManualName] = useState('')
  const [chosen, setChosen] = useState<{ model: string; manufacturer: string } | null>(null)
  const [picked, setPicked] = useState<Set<string>>(new Set(['main', 'conrod']))
  const manufacturers = getAllManufacturers()
  const inputRef = useRef<HTMLInputElement>(null)
  const manualRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (isOpen) {
      setTab('catalog')
      setQuery('')
      setManufacturer('')
      setManualName('')
      setChosen(null)
      setPicked(new Set(['main', 'conrod']))
      setTimeout(() => inputRef.current?.focus(), 100)
    }
  }, [isOpen])

  useEffect(() => {
    if (chosen) return
    if (tab === 'manual') setTimeout(() => manualRef.current?.focus(), 50)
    else setTimeout(() => inputRef.current?.focus(), 50)
  }, [tab, chosen])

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
    if (existingSet.has(name.toUpperCase())) return
    setChosen({ model: name, manufacturer: '' })
  }

  const finish = () => {
    if (!chosen || picked.size === 0) return
    onSelect(chosen.model, chosen.manufacturer, picksFromKeys(picked))
    onClose()
  }

  if (chosen) {
    const count = picked.size
    return (
      <Modal isOpen={isOpen} onClose={onClose} title={`What do you sell for ${chosen.model.toUpperCase()}?`} size="lg">
        <p className="mb-4 text-[13px] text-paper-600">
          Each one you tick becomes a part in every size, ready for prices and stock. You can add the rest later from Engines.
        </p>
        <EnginePartsChecklist selected={picked} onChange={setPicked} />
        {picked.has('main') && picked.has('conrod') && (
          <p className="mt-4 text-[12.5px] text-paper-500">The main and conrod bearings also get a set you can sell together.</p>
        )}
        <div className="mt-6 flex items-center justify-between">
          <Button type="button" variant="ghost" onClick={() => setChosen(null)}>
            Back
          </Button>
          <Button type="button" onClick={finish} disabled={count === 0}>
            {count === 0 ? 'Tick at least one part' : `Add engine with ${count} ${count === 1 ? 'part' : 'parts'}`}
          </Button>
        </div>
      </Modal>
    )
  }

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Add engine" size="lg">
      <Segmented
        value={tab}
        onChange={setTab}
        className="mb-4"
        options={[
          { value: 'catalog', label: 'From the catalogue' },
          { value: 'manual', label: 'Type the code' },
        ]}
      />

      {tab === 'manual' ? (
        <form onSubmit={handleManualSubmit} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-[13px] font-medium text-ink-600">Engine code</label>
            <input
              ref={manualRef}
              type="text"
              value={manualName}
              onChange={(e) => setManualName(e.target.value)}
              placeholder="e.g. 1AZ, 2GR, K24, 4G63"
              className={inputClass}
              required
            />
            <p className="mt-1.5 text-[12.5px] text-paper-500">
              {existingSet.has(manualName.trim().toUpperCase())
                ? 'You already have this engine. Add parts to it from the Engines list.'
                : 'For engines the catalogue doesn’t list.'}
            </p>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={!manualName.trim() || existingSet.has(manualName.trim().toUpperCase())}>
              Next: pick parts
            </Button>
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
              placeholder="Engine code or vehicle, e.g. 1GR-FE, Hilux, Isuzu"
              className={inputClass}
            />
            <select
              value={manufacturer}
              onChange={(e) => setManufacturer(e.target.value)}
              className="h-10 rounded-md border border-border-strong bg-surface-panel px-3 text-[14px] text-ink-600 focus:border-ink-600 focus:outline-none"
            >
              <option value="">All makes</option>
              {manufacturers.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          </div>

          <div className="max-h-96 overflow-y-auto rounded-md border border-border">
            {unique.length === 0 ? (
              <p className="py-10 text-center text-[13px] text-paper-500">Nothing matches. Try the engine code alone, or type it in.</p>
            ) : (
              unique.map((entry) => {
                const alreadyAdded = existingSet.has(entry.engineModel.toUpperCase())
                return (
                  <button
                    key={entry.id}
                    type="button"
                    disabled={alreadyAdded}
                    onClick={() => setChosen({ model: entry.engineModel, manufacturer: entry.manufacturer })}
                    className={`flex w-full items-center justify-between gap-3 border-b border-border px-4 py-2.5 text-left last:border-b-0 ${
                      alreadyAdded ? 'cursor-default opacity-50' : 'hover:bg-paper-100'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-ink-600">
                        {entry.engineModel}
                        <span className="ml-2 text-[12px] font-normal text-paper-500">
                          {entry.manufacturer}
                          {entry.yearRange ? ` · ${entry.yearRange}` : ''}
                        </span>
                      </p>
                      {entry.vehicles && <p className="mt-0.5 truncate text-[12px] text-paper-500">{entry.vehicles}</p>}
                    </div>
                    <span className="shrink-0 text-[12.5px] font-medium text-paper-600">{alreadyAdded ? 'Already added' : 'Pick'}</span>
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
