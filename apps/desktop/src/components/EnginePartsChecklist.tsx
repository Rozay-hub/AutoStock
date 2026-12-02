import { PART_BRANDS, PART_TYPE_LABEL, pickKey, type PartPick, type PartType } from '@/lib/partKinds'

/**
 * The parts a shop can stock for one engine, as tick boxes: the three bearings-side parts,
 * then rings and liners by brand. Parts the engine already has show as added and can't be
 * ticked again.
 */
export function EnginePartsChecklist({
  selected,
  onChange,
  existing = new Set<string>(),
}: {
  selected: Set<string>
  onChange: (next: Set<string>) => void
  existing?: Set<string>
}) {
  const toggle = (key: string) => {
    const next = new Set(selected)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    onChange(next)
  }

  const box = (pick: PartPick, label: string) => {
    const key = pickKey(pick)
    const added = existing.has(key)
    const on = added || selected.has(key)
    return (
      <button
        key={key}
        type="button"
        disabled={added}
        onClick={() => toggle(key)}
        aria-pressed={on}
        className={`flex h-10 items-center gap-2.5 rounded-md border px-3 text-left text-[13.5px] transition-[background-color,border-color] duration-100 ${
          added
            ? 'cursor-default border-border bg-paper-100 text-paper-500'
            : on
              ? 'border-ink-600 bg-ink-600 text-paper-50'
              : 'border-border-strong bg-surface-panel text-ink-600 hover:border-ink-600'
        }`}
      >
        <span
          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px] border text-[11px] leading-none ${
            added ? 'border-paper-400 text-paper-500' : on ? 'border-paper-50 text-paper-50' : 'border-border-strong'
          }`}
        >
          {on ? '✓' : ''}
        </span>
        <span className="font-medium">{label}</span>
        {added && <span className="ml-auto text-[12px]">added</span>}
      </button>
    )
  }

  const branded = (type: PartType) => (
    <div>
      <p className="mb-1.5 text-[12.5px] font-medium text-paper-600">{PART_TYPE_LABEL[type]}</p>
      <div className="grid grid-cols-2 gap-2">
        {PART_BRANDS.map((brand) => box({ type, brand }, brand))}
      </div>
    </div>
  )

  return (
    <div className="space-y-4">
      <div>
        <p className="mb-1.5 text-[12.5px] font-medium text-paper-600">Bearings</p>
        <div className="grid grid-cols-3 gap-2">
          {box({ type: 'main' }, 'Main')}
          {box({ type: 'conrod' }, 'Conrod')}
          {box({ type: 'thrust_washer' }, 'Thrust washer')}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-4">
        {branded('piston_ring')}
        {branded('cylinder_liner')}
      </div>
    </div>
  )
}

/** Turns ticked keys ("piston_ring:NPR") back into picks, in checklist order. */
export function picksFromKeys(keys: Set<string>): PartPick[] {
  const order = ['main', 'conrod', 'thrust_washer', 'piston_ring:NPR', 'piston_ring:TP', 'cylinder_liner:NPR', 'cylinder_liner:TP']
  return order
    .filter((key) => keys.has(key))
    .map((key) => {
      const [type, brand] = key.split(':')
      return brand ? { type: type as PartType, brand: brand as PartPick['brand'] } : { type: type as PartType }
    })
}
