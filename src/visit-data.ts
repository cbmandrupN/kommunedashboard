export const VISIT_CRITERIA = [
  { key: 'relation', label: 'Eksisterende relationer', weight: 25 },
  { key: 'business', label: 'Forretningspotentiale', weight: 25 },
  { key: 'need', label: 'Aktuelle behov', weight: 25 },
  { key: 'economy', label: 'Økonomi og prioriteringer', weight: 15 },
  { key: 'geography', label: 'Geografi og ressourceforbrug', weight: 10 },
] as const
export type Criterion = typeof VISIT_CRITERIA[number]['key']
export const VISIT_STATUSES = ['Ikke kontaktet', 'Kontakt planlagt', 'Kontaktet', 'Møde aftalt', 'Besøgt', 'Afventer', 'Fravalgt'] as const
export type VisitEntry = {
  scores: Record<Criterion, number | null>
  evidence: Record<Criterion, string>
  owner: string
  track: string
  reason: string
  purpose: string
  nextStep: string
  status: typeof VISIT_STATUSES[number]
  visitDate: string
  reviewedAt: string
  source: string
}
export type VisitEntries = Record<string, VisitEntry>
export const emptyVisit = (): VisitEntry => ({
  scores: { relation: null, business: null, need: null, economy: null, geography: null },
  evidence: { relation: '', business: '', need: '', economy: '', geography: '' },
  owner: '', track: '', reason: '', purpose: '', nextStep: '',
  status: 'Ikke kontaktet', visitDate: '', reviewedAt: '', source: '',
})
export function visitDraft(entry: VisitEntry = emptyVisit(), today = new Date()): VisitEntry {
  const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
  return { ...entry, reviewedAt: entry.reviewedAt || date }
}
export function visitScore(entry: VisitEntry): number | null {
  if (VISIT_CRITERIA.some(({ key }) => entry.scores[key] === null)) return null
  return VISIT_CRITERIA.reduce((sum, { key, weight }) => sum + entry.scores[key]! * weight, 0) / 100
}
export type VisitSortKey = 'rank' | 'name' | 'score' | 'status' | 'upcoming'
type VisitSortRow = {
  name: string
  entry: VisitEntry
  summary?: { upcoming: { reports: number } }
}
export function compareVisitRows(a: VisitSortRow, b: VisitSortRow, key: VisitSortKey, descending: boolean): number {
  const value = (row: VisitSortRow): string | number | null => {
    if (key === 'name') return row.name
    if (key === 'status') return row.entry.status
    if (key === 'upcoming') return row.summary?.upcoming.reports ?? null
    const score = visitScore(row.entry)
    return key === 'rank' && score !== null ? -score : score
  }
  const left = value(a), right = value(b)
  if (left === null && right !== null) return 1
  if (right === null && left !== null) return -1
  const order = typeof left === 'string' && typeof right === 'string'
    ? left.localeCompare(right, 'da-DK')
    : typeof left === 'number' && typeof right === 'number' ? left - right : 0
  return (descending ? -order : order) || a.name.localeCompare(b.name, 'da-DK')
}
export function visitReady(entry: VisitEntry): boolean {
  return visitScore(entry) !== null && Boolean(entry.reviewedAt && entry.reason.trim() && entry.purpose.trim())
    && VISIT_CRITERIA.every(({ key }) => Boolean(entry.evidence[key].trim()))
}
export function visitDeadline(asOf: string): string {
  const [year, month, day] = asOf.split('-').map(Number)
  const lastDay = new Date(Date.UTC(year + 2, month, 0)).getUTCDate()
  return `${year + 2}-${String(month).padStart(2, '0')}-${String(Math.min(day, lastDay)).padStart(2, '0')}`
}
export function summarizeVisitBuildings(
  buildings: { area: number; status: string; validTo: string; energyLabel: string }[],
  asOf: string,
) {
  const deadline = visitDeadline(asOf)
  const expired = buildings.filter((row) => row.status === 'expired')
  const missing = buildings.filter((row) => row.status === 'unlabelled')
  const upcoming = buildings.filter((row) => row.status === 'valid' && row.validTo >= asOf && row.validTo <= deadline)
  const sum = (rows: typeof buildings) => ({
    buildings: rows.length, area: rows.reduce((total, row) => total + row.area, 0),
    reports: new Set(rows.map((row) => row.energyLabel).filter(Boolean)).size,
  })
  return { total: sum(buildings), expired: sum(expired), missing: sum(missing), upcoming: sum(upcoming), deadline }
}
function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
function text(value: unknown): string {
  if (typeof value !== 'string' || value.length > 20000) throw new Error('Ugyldigt tekstfelt i prioriteringsfil')
  return value
}
export function parseVisitEntries(value: unknown, cvrs: string[]): VisitEntries {
  if (!object(value) || value.schemaVersion !== 1 || !object(value.entries)) throw new Error('Ukendt prioriteringsfil')
  const result: VisitEntries = {}
  for (const [cvr, row] of Object.entries(value.entries)) {
    if (!cvrs.includes(cvr) || !object(row) || !object(row.scores) || !object(row.evidence)) {
      throw new Error('Prioriteringsfil indeholder ukendt kommune eller ugyldige felter')
    }
    const entry = emptyVisit()
    for (const { key } of VISIT_CRITERIA) {
      const score = row.scores[key]
      if (score !== null && (typeof score !== 'number' || !Number.isInteger(score) || score < 1 || score > 5)) {
        throw new Error('Point skal være 1–5 eller ikke vurderet')
      }
      entry.scores[key] = score
      entry.evidence[key] = text(row.evidence[key])
    }
    for (const key of ['owner', 'track', 'reason', 'purpose', 'nextStep', 'visitDate', 'reviewedAt', 'source'] as const) {
      entry[key] = text(row[key])
    }
    const status = VISIT_STATUSES.find((status) => status === row.status)
    if (!status) throw new Error('Ukendt besøgsstatus')
    entry.status = status
    for (const field of ['visitDate', 'reviewedAt'] as const) {
      const date = new Date(`${entry[field]}T00:00:00Z`)
      if (entry[field] && (!/^\d{4}-\d{2}-\d{2}$/.test(entry[field])
        || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== entry[field])) {
        throw new Error('Ugyldig dato i prioriteringsfil')
      }
    }
    result[cvr] = entry
  }
  return result
}
export function parseSemicolonCsv(content: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [], field = '', quoted = false
  for (let index = 0; index < content.length; index++) {
    const character = content[index]
    if (character === '"') {
      if (quoted && content[index + 1] === '"') { field += '"'; index++ }
      else quoted = !quoted
    } else if (!quoted && (character === ';' || character === '\n' || character === '\r')) {
      row.push(field); field = ''
      if (character !== ';') {
        rows.push(row); row = []
        if (character === '\r' && content[index + 1] === '\n') index++
      }
    } else field += character
  }
  if (quoted) throw new Error('CSV har et uafsluttet tekstfelt')
  if (field || row.length) { row.push(field); rows.push(row) }
  return rows
}
const normalizeName = (value: string) => value.normalize('NFC').replace(/^\uFEFF/, '').trim()
  .replace(/\s+(regions)?kommune$/i, '').toLocaleLowerCase('da-DK')
export function importVisitCsv(content: string, municipalities: { cvr: string; name: string }[]): VisitEntries {
  const rows = parseSemicolonCsv(content)
  const headerIndex = rows.findIndex((row) => row.includes('Kommune') && row.includes('Relation (1-5)'))
  if (headerIndex < 0) throw new Error('CSV mangler kolonneoverskrifter fra prioriteringsarket')
  const header = rows[headerIndex]
  const column = (row: string[], label: string) => {
    const index = header.indexOf(label)
    if (index < 0 || index >= row.length) throw new Error(`CSV mangler ${label}`)
    return row[index].trim()
  }
  const result: VisitEntries = {}
  for (const row of rows.slice(headerIndex + 1)) {
    if (row.every((value) => !value.trim())) continue
    const name = column(row, 'Kommune')
    const municipality = municipalities.find((item) => normalizeName(item.name) === normalizeName(name))
    if (!municipality || result[municipality.cvr]) throw new Error(`Ukendt eller gentaget kommune i CSV: ${name}`)
    const entry = emptyVisit()
    const labels = ['Relation (1-5)', 'Forretning (1-5)', 'Behov (1-5)', 'Økonomi (1-5)', 'Geografi (1-5)']
    VISIT_CRITERIA.forEach(({ key }, index) => {
      const value = column(row, labels[index])
      const score = value ? Number(value) : null
      if (score !== null && (!Number.isInteger(score) || score < 1 || score > 5)) throw new Error(`Ugyldige point for ${name}`)
      entry.scores[key] = score
    })
    entry.owner = column(row, 'Ansvarlig')
    entry.track = column(row, 'Spor')
    entry.nextStep = column(row, 'Begrundelse / næste skridt')
    const status = column(row, 'Status')
    const knownStatus = VISIT_STATUSES.find((value) => value === status)
    if (!knownStatus) throw new Error(`Ukendt status for ${name}`)
    entry.status = knownStatus
    const visitDate = column(row, 'Besøgsdato')
    if (visitDate) throw new Error('CSV med besøgsdato kræver dato i den interne JSON-fil; ingen datoer importeres tvetydigt')
    entry.source = 'CSV · historisk screening fra 2023 · point ikke valideret'
    result[municipality.cvr] = entry
  }
  if (!Object.keys(result).length) throw new Error('CSV indeholder ingen kommuner')
  return result
}
export function csvCell(value: string | number): string {
  const text = String(value)
  return `"${(/^[\s]*[=+\-@]/.test(text) ? "'" : '') + text.replaceAll('"', '""')}"`
}
