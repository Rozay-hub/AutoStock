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
