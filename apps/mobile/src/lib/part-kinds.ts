/**
 * The kinds of part a shop stocks per engine. Bearings and thrust washers come from one
 * maker's catalogue; piston rings and cylinder liners are bought by brand (NPR or TP), and a
 * shop can carry both brands for the same engine, so each brand is its own part.
 */
export type PartType = 'main' | 'conrod' | 'thrust_washer' | 'piston_ring' | 'cylinder_liner' | 'other'
export type PartBrand = 'NPR' | 'TP'

export const PART_BRANDS: PartBrand[] = ['NPR', 'TP']

export const PART_TYPE_LABEL: Record<PartType, string> = {
  main: 'Main bearing',
  conrod: 'Conrod bearing',
  thrust_washer: 'Thrust washer',
  piston_ring: 'Piston rings',
  cylinder_liner: 'Cylinder liner',
  other: 'Other part',
}

/** Short plural names for filters and report legends. */
export const PART_TYPE_SHORT: Record<PartType, string> = {
  main: 'Mains',
  conrod: 'Conrods',
  thrust_washer: 'Thrust washers',
  piston_ring: 'Rings',
  cylinder_liner: 'Liners',
  other: 'Other',
}

export const BRANDED_TYPES: PartType[] = ['piston_ring', 'cylinder_liner']

export interface PartPick {
  type: PartType
  brand?: PartBrand
}

/** Everything the engine checklist offers, in the order it shows them. */
export const ENGINE_PART_OPTIONS: PartPick[] = [
  { type: 'main' },
  { type: 'conrod' },
  { type: 'thrust_washer' },
  { type: 'piston_ring', brand: 'NPR' },
  { type: 'piston_ring', brand: 'TP' },
  { type: 'cylinder_liner', brand: 'NPR' },
  { type: 'cylinder_liner', brand: 'TP' },
]

export const DEFAULT_ENGINE_PICKS: PartPick[] = [{ type: 'main' }, { type: 'conrod' }]

export function pickKey(pick: PartPick): string {
  return pick.brand ? `${pick.type}:${pick.brand}` : pick.type
}

/** "1KZ-TE Piston rings NPR", "1KZ-TE Thrust washer". */
export function partName(engineName: string, pick: PartPick): string {
  return `${engineName} ${PART_TYPE_LABEL[pick.type]}${pick.brand ? ` ${pick.brand}` : ''}`
}

export function brandFromName(name: string): PartBrand | undefined {
  if (/\bNPR\b/i.test(name)) return 'NPR'
  if (/\bTP\b|\bTPR\b/i.test(name)) return 'TP'
  return undefined
}

/**
 * Which checklist entries an engine already has, read from its parts. Older engines named
 * their parts "1KZ-TE Main" or "1KZ-TE Main Bearing"; the stored type is what counts.
 */
export function existingPickKeys(parts: Array<{ type: string | null; name: string }>): Set<string> {
  const keys = new Set<string>()
  for (const part of parts) {
    const type = (part.type || 'other') as PartType
    if (BRANDED_TYPES.includes(type)) {
      const brand = brandFromName(part.name)
      if (brand) keys.add(pickKey({ type, brand }))
    } else {
      keys.add(type)
    }
  }
  return keys
}

export function labelForType(type: string | null | undefined): string {
  return PART_TYPE_LABEL[(type || 'other') as PartType] || PART_TYPE_LABEL.other
}

const engineKey = (text: string) => text.toLowerCase().replace(/[-\s.]/g, '')

/**
 * Finds the shop's engine a catalogue entry belongs to. Shop engines can be combined names
 * ("1AZ-FE/2AZ-FE"), so each code in the name counts; "1AZ-FE" from the ring catalogue
 * matches that engine. Falls back to one name containing the other.
 */
export function matchEngine<T extends { id: string; name: string }>(engines: T[], catalogModel: string): T | undefined {
  const wanted = catalogModel.split(/[/,]/).map(engineKey).filter(Boolean)
  if (wanted.length === 0) return undefined
  const exact = engines.find((engine) => {
    const codes = engine.name.split(/[/,]/).map(engineKey)
    return wanted.some((code) => codes.includes(code)) || engineKey(engine.name) === wanted.join('')
  })
  if (exact) return exact
  return engines.find((engine) => {
    const name = engineKey(engine.name)
    return wanted.some((code) => (code.length >= 3 && name.includes(code)) || (name.length >= 3 && code.includes(name)))
  })
}
