import test from 'node:test'
import assert from 'node:assert/strict'
import { emptyVisit, visitDraft, visitScore, visitReady, parseVisitEntries, importVisitCsv, summarizeVisitBuildings, visitDeadline, csvCell, compareVisitRows } from '../src/visit-data.ts'

test('assessment draft defaults to the local calendar date without changing stored dates or visit dates', () => {
  const now = new Date(2026, 11, 4, 0, 5)
  const entry = emptyVisit()
  entry.visitDate = '2027-01-15'
  assert.equal(visitDraft(entry, now).reviewedAt, '2026-12-04')
  assert.equal(visitDraft(entry, now).visitDate, '2027-01-15')
  assert.equal(entry.reviewedAt, '')
  assert.equal(visitDraft(undefined, new Date(2027, 0, 2, 23, 55)).reviewedAt, '2027-01-02')
  entry.reviewedAt = '2026-10-19'
  assert.equal(visitDraft(entry, now).reviewedAt, '2026-10-19')
})

test('unknown criteria are not zero; weights compute exact score and readiness requires evidence', () => {
  const entry = emptyVisit()
  assert.equal(visitScore(entry), null)
  entry.scores = { relation: 4, business: 5, need: 5, economy: 3, geography: 3 }
  assert.equal(visitScore(entry), 4.25)
  assert.equal(visitReady(entry), false)
  entry.reason = 'Portfolio'; entry.purpose = 'Discuss next expiry'; entry.reviewedAt = '2026-12-04'
  for (const key of Object.keys(entry.evidence)) entry.evidence[key] = 'Source and date'
  assert.equal(visitReady(entry), true)
  entry.scores.need = null
  assert.equal(visitScore(entry), null)
  assert.equal(visitReady(entry), false)
})

test('internal import rejects unknown municipalities, invalid scores/dates and preserves records', () => {
  const entry = emptyVisit()
  const payload = { schemaVersion: 1, entries: { 123: entry } }
  assert.deepEqual(parseVisitEntries(payload, ['123']), { 123: entry })
  assert.throws(() => parseVisitEntries(payload, ['456']), /kommune/)
  entry.scores.need = 6
  assert.throws(() => parseVisitEntries(payload, ['123']), /Point/)
  entry.scores.need = null; entry.visitDate = '2026-02-30'
  assert.throws(() => parseVisitEntries(payload, ['123']), /dato/)
})

test('legacy CSV uses quoted fields and Danish decimals; imported scores remain unvalidated', () => {
  const header = 'Nr.;Kommune;Ansvarlig;EM-potentiale m² (2023);Relation (1-5);Forretning (1-5);Behov (1-5);Økonomi (1-5);Geografi (1-5);Vægtet score;Spor;Begrundelse / næste skridt;Prioritet;Status;Besøgsdato'
  const csv = `Historisk udgangspunkt\r\n${header}\r\n1;Test;Team;999.999;4;5;5;3;3;99,99;A+B;"Dialog; afklar ""budget""";Høj;Ikke kontaktet;\r\n`
  const entries = importVisitCsv(csv, [{ cvr: '123', name: 'Test Kommune' }])
  assert.equal(visitScore(entries['123']), 4.25)
  assert.equal(entries['123'].nextStep, 'Dialog; afklar "budget"')
  assert.equal(visitReady(entries['123']), false)
  assert.equal(entries['123'].reviewedAt, '')
  assert.throws(() => importVisitCsv(csv + csv.split('\r\n')[2], [{ cvr: '123', name: 'Test Kommune' }]), /gentaget/)
  assert.throws(() => importVisitCsv(csv, []), /Ukendt/)
  assert.equal(csvCell('=HYPERLINK("url")'), '"\'=HYPERLINK(""url"")"')
})

test('exact 24 month window deduplicates shared reports and keeps missing labels separate', () => {
  assert.equal(visitDeadline('2024-02-29'), '2026-02-28')
  const summary = summarizeVisitBuildings([
    { area: 100, status: 'valid', validTo: '2028-12-01', energyLabel: 'shared' },
    { area: 200, status: 'valid', validTo: '2028-12-01', energyLabel: 'shared' },
    { area: 300, status: 'valid', validTo: '2028-12-02', energyLabel: 'later' },
    { area: 400, status: 'expired', validTo: '2026-11-30', energyLabel: 'old' },
    { area: 500, status: 'unlabelled', validTo: '', energyLabel: '' },
  ], '2026-12-01')
  assert.deepEqual(summary.upcoming, { reports: 1, buildings: 2, area: 300 })
  assert.deepEqual(summary.missing, { reports: 0, buildings: 1, area: 500 })
  assert.equal(summary.expired.reports, 1)
})

test('visit columns sort both directions with Danish names, numeric counts and unknowns last', () => {
  const make = (name, score, status, reports) => {
    const entry = emptyVisit()
    for (const key of Object.keys(entry.scores)) entry.scores[key] = score
    entry.status = status
    return { name, entry, summary: reports === null ? undefined : { upcoming: { reports } } }
  }
  const rows = [
    make('Åby', null, 'Ikke kontaktet', null),
    make('Ærø', 5, 'Besøgt', 2),
    make('Assens', 2, 'Kontaktet', 10),
    make('Øby', 5, 'Afventer', 0),
  ]
  const names = (key, descending) => [...rows].sort((a, b) => compareVisitRows(a, b, key, descending)).map((row) => row.name)
  assert.deepEqual(names('name', false), ['Assens', 'Ærø', 'Øby', 'Åby'])
  assert.deepEqual(names('name', true), ['Åby', 'Øby', 'Ærø', 'Assens'])
  assert.deepEqual(names('score', true), ['Ærø', 'Øby', 'Assens', 'Åby'])
  assert.deepEqual(names('score', false), ['Assens', 'Ærø', 'Øby', 'Åby'])
  assert.deepEqual(names('rank', false), names('score', true))
  assert.deepEqual(names('rank', true), names('score', false))
  assert.deepEqual(names('upcoming', false), ['Øby', 'Ærø', 'Assens', 'Åby'])
  assert.deepEqual(names('upcoming', true), ['Assens', 'Ærø', 'Øby', 'Åby'])
  assert.deepEqual(names('status', false), ['Øby', 'Ærø', 'Åby', 'Assens'])
  assert.deepEqual(names('status', true), ['Assens', 'Åby', 'Ærø', 'Øby'])
})
