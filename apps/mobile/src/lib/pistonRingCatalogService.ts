import nprData from '../data/npr_piston_ring_catalog.json'
import tpData from '../data/tp_piston_ring_catalog.json'

export type CatalogBrand = 'NPR' | 'TP'

export interface PistonRingPosition {
  position: string
  d1: number | null
  h1: number | null
  a1: number | null
  detail: string
  reference: string | null
}

export interface PistonRingEntry {
  id: string
  brand: CatalogBrand
  catalogCode: string
  maker: string
  engineModel: string
  vehicles: string | null
  displacementCc: number | null
  cylinders: string | number | null
  positions: PistonRingPosition[]
}

export interface CylinderLinerEntry {
  id: string
  brand: CatalogBrand
  catalogCode: string
  maker: string
  engineModel: string
  reference: string | null
  displacementCc: number | null
  type: string | null
  boreOrA: number | null
  dims: string
}

let _ringEntries: PistonRingEntry[] | null = null
let _linerEntries: CylinderLinerEntry[] | null = null

function buildRingEntries(): PistonRingEntry[] {
  const groups = new Map<string, PistonRingEntry>()

  for (const row of nprData.piston_ring_sets as any[]) {
    const catalogCode = row.npr_catalog_code
    if (!catalogCode) continue
    const key = `NPR|${row.maker}|${row.engine_type}|${catalogCode}`
    let entry = groups.get(key)
    if (!entry) {
      entry = {
        id: key,
        brand: 'NPR',
        catalogCode,
        maker: row.maker || '',
        engineModel: row.engine_type || '',
        vehicles: row.vehicle_models || null,
        displacementCc: row.displacement_cc ?? null,
        cylinders: row.cylinders ?? null,
        positions: [],
      }
      groups.set(key, entry)
    }
    const detail = [
      row.shape,
      row.material,
      [row.surface_outside, row.surface_upper_lower].filter(Boolean).join('-'),
    ]
      .filter(Boolean)
      .join(' / ')
    entry.positions.push({
      position: row.position || '',
      d1: row.d1 ?? null,
      h1: row.h1 ?? null,
      a1: row.a1 ?? null,
      detail,
      reference: row.reference || null,
    })
  }

  for (const row of tpData.piston_ring_sets as any[]) {
    const catalogCode = row.tp_no
    if (!catalogCode) continue
    const key = `TP|${row.maker}|${row.engine_model}|${catalogCode}`
    let entry = groups.get(key)
    if (!entry) {
      entry = {
        id: key,
        brand: 'TP',
        catalogCode,
        maker: row.maker || '',
        engineModel: row.engine_model || '',
        vehicles: row.vehicle_chassis_model || null,
        displacementCc: row.displacement_cc ?? null,
        cylinders: row.cylinders ?? null,
        positions: [],
      }
      groups.set(key, entry)
    }
    entry.positions.push({
      position: row.position || '',
      d1: row.d1 ?? null,
      h1: row.h1 ?? null,
      a1: row.a1 ?? null,
      detail: row.type || '',
      reference: row.reference || null,
    })
  }

  return Array.from(groups.values())
}

function buildLinerEntries(): CylinderLinerEntry[] {
  const entries: CylinderLinerEntry[] = []
  let id = 0

  for (const row of nprData.cylinder_liners as any[]) {
    const dims = [row.size_b, row.size_c, row.size_d, row.size_e]
      .filter((v) => v !== null && v !== undefined)
      .join(' × ')
    entries.push({
      id: `npr_liner_${id++}`,
      brand: 'NPR',
      catalogCode: row.npr_product_code || '',
      maker: row.maker || '',
      engineModel: row.engine_type || '',
      reference: row.reference || null,
      displacementCc: row.displacement_cc ?? null,
      type: row.type || null,
      boreOrA: row.bore_a ?? null,
      dims,
    })
  }

  for (const row of tpData.cylinder_liners as any[]) {
    const dims = [row.b, row.c, row.d, row.e]
      .filter((v) => v !== null && v !== undefined)
      .join(' × ')
    entries.push({
      id: `tp_liner_${id++}`,
      brand: 'TP',
      catalogCode: row.tp_no || '',
      maker: row.maker || '',
      engineModel: row.engine_model || '',
      reference: row.reference || null,
      displacementCc: row.displacement_cc ?? null,
      type: row.type || null,
      boreOrA: row.a ?? null,
      dims,
    })
  }

  return entries
}

export function getAllPistonRingEntries(): PistonRingEntry[] {
  if (!_ringEntries) _ringEntries = buildRingEntries()
  return _ringEntries
}

export function searchPistonRings(query: string, maker?: string): PistonRingEntry[] {
  const entries = getAllPistonRingEntries()
  const q = query.toLowerCase().trim()

  return entries.filter((e) => {
    if (maker && e.maker !== maker) return false
    if (!q) return true
    return (
      e.maker.toLowerCase().includes(q) ||
      e.engineModel.toLowerCase().includes(q) ||
      (e.vehicles ? e.vehicles.toLowerCase().includes(q) : false) ||
      e.catalogCode.toLowerCase().includes(q) ||
      e.positions.some((p) => p.reference?.toLowerCase().includes(q))
    )
  })
}

export function getAllPistonRingMakers(): string[] {
  const entries = getAllPistonRingEntries()
  return [...new Set(entries.map((e) => e.maker).filter(Boolean))].sort()
}

export function getAllCylinderLinerEntries(): CylinderLinerEntry[] {
  if (!_linerEntries) _linerEntries = buildLinerEntries()
  return _linerEntries
}

export function searchCylinderLiners(query: string, maker?: string): CylinderLinerEntry[] {
  const entries = getAllCylinderLinerEntries()
  const q = query.toLowerCase().trim()

  return entries.filter((e) => {
    if (maker && e.maker !== maker) return false
    if (!q) return true
    return (
      e.maker.toLowerCase().includes(q) ||
      e.engineModel.toLowerCase().includes(q) ||
      e.catalogCode.toLowerCase().includes(q) ||
      (e.reference ? e.reference.toLowerCase().includes(q) : false)
    )
  })
}

export function getAllCylinderLinerMakers(): string[] {
  const entries = getAllCylinderLinerEntries()
  return [...new Set(entries.map((e) => e.maker).filter(Boolean))].sort()
}
