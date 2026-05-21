import catalogData from '../data/taiho_catalog.json'

export interface CatalogEntry {
  id: string
  manufacturer: string
  engineModel: string
  yearRange: string
  displacement: string
  vehicles: string
  mainBearing: string | null
  conrodBearing: string | null
  thrustWasher: string | null
  camshaftBearing: string | null
  pistonPinBush: string | null
}

export type BearingType = 'main' | 'conrod' | 'thrust' | 'camshaft' | 'pistonpin'

export const BEARING_TYPE_LABELS: Record<BearingType, string> = {
  main: 'Main Bearing',
  conrod: 'Con-rod Bearing',
  thrust: 'Thrust Washer',
  camshaft: 'Camshaft Bearing',
  pistonpin: 'Piston Pin Bush',
}

let _entries: CatalogEntry[] | null = null

function buildEntries(): CatalogEntry[] {
  const entries: CatalogEntry[] = []
  let id = 0

  for (const spec of catalogData.detailed_specs as any[]) {
    entries.push({
      id: `ds_${id++}`,
      manufacturer: spec.manufacturer || '',
      engineModel: spec.engine_model || '',
      yearRange: spec.year_range || '',
      displacement: spec.displacement || '',
      vehicles: spec.vehicles || '',
      mainBearing: spec.main_bearing || null,
      conrodBearing: spec.conrod_bearing || null,
      thrustWasher: spec.thrust_washer || null,
      camshaftBearing: spec.camshaft_bearing || null,
      pistonPinBush: spec.piston_pin_bush || null,
    })
  }

  // Add quick_reference entries not already in detailed_specs
  for (const qr of catalogData.quick_reference as any[]) {
    const engineCode = (qr.engine_model || '').split('/')[0].trim()
    const exists = entries.some(
      (e) =>
        e.manufacturer === qr.manufacturer &&
        e.engineModel.toLowerCase().includes(engineCode.toLowerCase())
    )
    if (!exists) {
      entries.push({
        id: `qr_${id++}`,
        manufacturer: qr.manufacturer || '',
        engineModel: qr.engine_model || '',
        yearRange: '',
        displacement: '',
        vehicles: '',
        mainBearing: qr.main_bearing || null,
        conrodBearing: qr.conrod_bearing || null,
        thrustWasher: qr.thrust_washer || null,
        camshaftBearing: qr.camshaft_bearing || null,
        pistonPinBush: qr.piston_pin_bush || null,
      })
    }
  }

  return entries
}

export function getAllCatalogEntries(): CatalogEntry[] {
  if (!_entries) _entries = buildEntries()
  return _entries
}

export function searchCatalog(query: string, manufacturer?: string): CatalogEntry[] {
  const entries = getAllCatalogEntries()
  const q = query.toLowerCase().trim()

  return entries.filter((e) => {
    const matchesMfr = !manufacturer || e.manufacturer === manufacturer
    if (!matchesMfr) return false
    if (!q) return true

    return (
      e.engineModel.toLowerCase().includes(q) ||
      e.manufacturer.toLowerCase().includes(q) ||
      e.vehicles.toLowerCase().includes(q) ||
      (e.mainBearing && e.mainBearing.toLowerCase().includes(q)) ||
      (e.conrodBearing && e.conrodBearing.toLowerCase().includes(q)) ||
      (e.thrustWasher && e.thrustWasher.toLowerCase().includes(q)) ||
      (e.camshaftBearing && e.camshaftBearing.toLowerCase().includes(q)) ||
      (e.pistonPinBush && e.pistonPinBush.toLowerCase().includes(q))
    )
  })
}

export function getAllManufacturers(): string[] {
  const entries = getAllCatalogEntries()
  return [...new Set(entries.map((e) => e.manufacturer).filter(Boolean))].sort()
}

export function getBearingPartNumber(entry: CatalogEntry, type: BearingType): string | null {
  switch (type) {
    case 'main': return entry.mainBearing
    case 'conrod': return entry.conrodBearing
    case 'thrust': return entry.thrustWasher
    case 'camshaft': return entry.camshaftBearing
    case 'pistonpin': return entry.pistonPinBush
  }
}

export function getAvailableBearingTypes(entry: CatalogEntry): BearingType[] {
  const types: BearingType[] = []
  if (entry.mainBearing) types.push('main')
  if (entry.conrodBearing) types.push('conrod')
  if (entry.thrustWasher) types.push('thrust')
  if (entry.camshaftBearing) types.push('camshaft')
  if (entry.pistonPinBush) types.push('pistonpin')
  return types
}
