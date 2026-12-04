export type MapMeasure = { buildings: number; area: number }
export type MapSummary = {
  total: MapMeasure
  valid: MapMeasure
  expired: MapMeasure
  unlabelled: MapMeasure
  years: Record<string, MapMeasure & { reports: number }>
}
export type MapBuilding = {
  area: number
  status: 'valid' | 'expired' | 'unlabelled'
  validTo: string
  energyLabel: string
}
export type MapShape = { code: string; path: string }
export type MapData = {
  asOf: string
  generatedAt: string
  shapes: MapShape[]
  scopes: Record<string, Record<string, MapSummary>>
}

export const MAP_COLORS = ['#edf8f1', '#b6e2cd', '#76c6aa', '#329f88', '#005b52']
export const MAP_WIDTH = 1000
export const MAP_HEIGHT = 850
export const MAP_MAX_ZOOM = 8
export type MapViewport = { zoom: number; x: number; y: number }
export const INITIAL_MAP_VIEWPORT: MapViewport = { zoom: 1, x: MAP_WIDTH / 2, y: MAP_HEIGHT / 2 }

export function constrainMapViewport(viewport: MapViewport): MapViewport {
  const zoom = Math.max(1, Math.min(MAP_MAX_ZOOM, viewport.zoom))
  const halfWidth = MAP_WIDTH / zoom / 2
  const halfHeight = MAP_HEIGHT / zoom / 2
  return {
    zoom,
    x: Math.max(halfWidth, Math.min(MAP_WIDTH - halfWidth, viewport.x)),
    y: Math.max(halfHeight, Math.min(MAP_HEIGHT - halfHeight, viewport.y)),
  }
}

export function zoomMapAt(
  viewport: MapViewport,
  factor: number,
  point: { x: number; y: number } = viewport,
): MapViewport {
  const zoom = Math.max(1, Math.min(MAP_MAX_ZOOM, viewport.zoom * factor))
  const ratio = viewport.zoom / zoom
  return constrainMapViewport({
    zoom, x: point.x - (point.x - viewport.x) * ratio, y: point.y - (point.y - viewport.y) * ratio,
  })
}
export const MAP_YEAR_BANDS = [
  { minimum: 0, label: '0', color: '#e2e8f0' },
  { minimum: 1, label: '1–10', color: '#dbeafe' },
  { minimum: 11, label: '11–25', color: '#93c5fd' },
  { minimum: 26, label: '26–50', color: '#3b82f6' },
  { minimum: 51, label: '51–100', color: '#1d4ed8' },
  { minimum: 101, label: '101+', color: '#172554' },
] as const

export function peakMapYears(summary: MapSummary): { years: string[]; reports: number } {
  const maximum = Math.max(0, ...Object.values(summary.years).map((value) => value.reports))
  return {
    years: maximum === 0 ? [] : Object.keys(summary.years)
      .filter((year) => summary.years[year].reports === maximum).sort(),
    reports: maximum,
  }
}

export function mapPeakColor(year: string | undefined, allYears: string[]) {
  if (!year) return '#e2e8f0'
  if (!allYears.includes(year)) throw new Error('Udløbsåret mangler i kortets farveskala')
  const first = Math.min(...allYears.map(Number))
  const last = Math.max(...allYears.map(Number))
  const position = last === first ? 0 : (Number(year) - first) / (last - first)
  const dark = [0, 91, 82]
  const light = [217, 238, 226]
  return `#${dark.map((channel, index) => (
    Math.round(channel + (light[index] - channel) * position).toString(16).padStart(2, '0')
  )).join('')}`
}

export function mapYearColor(reports: number) {
  if (!Number.isSafeInteger(reports) || reports < 0) throw new Error('Ugyldigt rapportantal til kortet')
  return [...MAP_YEAR_BANDS].reverse().find((band) => reports >= band.minimum)!.color
}

export function summarizeMapBuildings(buildings: MapBuilding[]): MapSummary {
  const summary: MapSummary = {
    total: { buildings: 0, area: 0 },
    valid: { buildings: 0, area: 0 },
    expired: { buildings: 0, area: 0 },
    unlabelled: { buildings: 0, area: 0 },
    years: {},
  }
  const reportYears = new Map<string, string>()
  for (const building of buildings) {
    if (!Number.isFinite(building.area) || building.area < 0
      || !['valid', 'expired', 'unlabelled'].includes(building.status)) {
      throw new Error('Ugyldige bygningsdata til kortet')
    }
    summary.total.buildings += 1
    summary.total.area += building.area
    summary[building.status].buildings += 1
    summary[building.status].area += building.area
    if (building.status === 'valid') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(building.validTo)
        || typeof building.energyLabel !== 'string' || !building.energyLabel.trim()) {
        throw new Error('Gyldigt mærke mangler udløbsdato eller rapportnummer')
      }
      const year = building.validTo.slice(0, 4)
      const previousYear = reportYears.get(building.energyLabel)
      if (previousYear && previousYear !== year) {
        throw new Error('Samme energimærke har modstridende udløbsår')
      }
      const bucket = summary.years[year] ??= { buildings: 0, area: 0, reports: 0 }
      bucket.buildings += 1
      bucket.area += building.area
      if (!previousYear) {
        bucket.reports += 1
        reportYears.set(building.energyLabel, year)
      }
    }
  }
  return summary
}

export function combineMapSummaries(summaries: MapSummary[]): MapSummary {
  const total = summarizeMapBuildings([])
  for (const summary of summaries) {
    for (const key of ['total', 'valid', 'expired', 'unlabelled'] as const) {
      total[key].buildings += summary[key].buildings
      total[key].area += summary[key].area
    }
    for (const [year, value] of Object.entries(summary.years)) {
      const bucket = total.years[year] ??= { buildings: 0, area: 0, reports: 0 }
      bucket.buildings += value.buildings
      bucket.area += value.area
      bucket.reports += value.reports
    }
  }
  return total
}

export function mapShare(summary: MapSummary): number | null {
  return summary.total.area > 0 ? summary.valid.area / summary.total.area : null
}

export function mapColor(share: number | null) {
  if (share === null) return '#e2e8f0'
  return MAP_COLORS[Math.min(4, Math.max(0, Math.floor(share * 5)))]
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

export function parseMapShapes(
  payload: unknown,
  municipalities: { name: string; municipalityCode: string }[],
): MapShape[] {
  if (!record(payload) || payload.type !== 'FeatureCollection' || !Array.isArray(payload.features)) {
    throw new Error('Kortkilden returnerede et ukendt format')
  }
  const aliases: Record<string, string> = {
    Copenhagen: 'Københavns',
    Bornholm: 'Bornholms',
    Nordfyn: 'Nordfyns',
    Vesthimmerland: 'Vesthimmerlands',
  }
  const normalize = (name: string) => name.replace(/\s+(regions)?kommune$/i, '').toLocaleLowerCase('da-DK')
  const codes = new Map(municipalities.map((row) => [normalize(row.name), row.municipalityCode]))
  const shapes = payload.features.map((feature: unknown) => {
    if (!record(feature) || !record(feature.properties) || !record(feature.geometry)
      || typeof feature.properties.shapeName !== 'string') {
      throw new Error('Kortkilden mangler kommunegrænser')
    }
    const name = feature.properties.shapeName
    const code = codes.get(normalize(aliases[name] ?? name))
    if (!code) throw new Error(`Kommunegrænsen kunne ikke matches: ${name}`)
    const geometry = feature.geometry
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates]
      : geometry.type === 'MultiPolygon' && Array.isArray(geometry.coordinates) ? geometry.coordinates : null
    if (!polygons) throw new Error('Ukendt type kommunegrænse')
    const paths: string[] = []
    for (const polygon of polygons) {
      if (!Array.isArray(polygon)) throw new Error('Ugyldig kommunegrænse')
      for (const ring of polygon) {
        if (!Array.isArray(ring) || ring.length < 4) throw new Error('Ugyldig kommunegrænse')
        const points = ring.map((point: unknown, index: number) => {
          if (!Array.isArray(point) || point.length < 2
            || typeof point[0] !== 'number' || typeof point[1] !== 'number'
            || !Number.isFinite(point[0]) || !Number.isFinite(point[1])
            || point[0] < 7 || point[0] > 16 || point[1] < 54 || point[1] > 59) {
            throw new Error('Kortkilden bruger ukendte koordinater')
          }
          return `${index === 0 ? 'M' : 'L'}${((point[0] - 7.7) * 128).toFixed(2)},${((58.1 - point[1]) * 220).toFixed(2)}`
        })
        paths.push(`${points.join('')}Z`)
      }
    }
    return { code, path: paths.join('') }
  })
  if (shapes.length !== municipalities.length
    || new Set(shapes.map((shape) => shape.code)).size !== municipalities.length) {
    throw new Error('Kortet skal dække hver kommune præcis én gang')
  }
  return shapes
}
