import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import {
  combineMapSummaries, MAP_COLORS, mapColor, mapShare, parseMapShapes, summarizeMapBuildings,
  peakMapYears, mapPeakColor, mapYearColor, MAP_YEAR_BANDS,
  constrainMapViewport, zoomMapAt, INITIAL_MAP_VIEWPORT, MAP_MAX_ZOOM,
} from '../src/map-data.ts'

test('area-weighted shares include valid labels beyond the dashboard horizon', () => {
  const summary = summarizeMapBuildings([
    { area: 600, status: 'valid', validTo: '2040-01-01', energyLabel: '1' },
    { area: 100, status: 'valid', validTo: '2027-01-01', energyLabel: '2' },
    { area: 200, status: 'expired', validTo: '2025-01-01' },
    { area: 100, status: 'unlabelled', validTo: '' },
  ])
  assert.equal(summary.total.buildings, 4)
  assert.equal(summary.total.area, 1000)
  assert.equal(summary.years['2040'].area, 600)
  assert.equal(mapShare(summary), 0.7)
  assert.equal(summary.valid.buildings / summary.total.buildings, 0.5)
  assert.equal(summary.valid.area + summary.expired.area + summary.unlabelled.area, summary.total.area)
  assert.equal(mapShare(summarizeMapBuildings([])), null)
  assert.deepEqual(combineMapSummaries([summary, summary]).total, { buildings: 8, area: 2000 })
  assert.equal(combineMapSummaries([summary, summary]).years['2040'].area, 1200)
  assert.throws(() => summarizeMapBuildings([{ area: -1, status: 'valid', validTo: '' }]))
  assert.throws(() => summarizeMapBuildings([{ area: 1, status: 'valid', validTo: '' }]))
  assert.throws(() => summarizeMapBuildings([{ area: 1, status: 'unknown', validTo: '' }]))
})

test('zoom stays anchored to cursor, reverses exactly away from edges and clamps pan/zoom bounds', () => {
  const start = { zoom: 2, x: 500, y: 425 }
  const cursor = { x: 620, y: 350 }
  const zoomed = zoomMapAt(start, 1.4, cursor)
  assert.ok(Math.abs((cursor.x - start.x) * start.zoom - (cursor.x - zoomed.x) * zoomed.zoom) < 1e-8)
  assert.ok(Math.abs((cursor.y - start.y) * start.zoom - (cursor.y - zoomed.y) * zoomed.zoom) < 1e-8)
  const restored = zoomMapAt(zoomed, 1 / 1.4, cursor)
  assert.ok(Math.abs(restored.x - start.x) < 1e-8)
  assert.ok(Math.abs(restored.y - start.y) < 1e-8)
  assert.equal(zoomMapAt(INITIAL_MAP_VIEWPORT, 0.1).zoom, 1)
  assert.equal(zoomMapAt(start, 100).zoom, MAP_MAX_ZOOM)
  assert.deepEqual(constrainMapViewport({ zoom: 1, x: -100, y: 9000 }), INITIAL_MAP_VIEWPORT)
  assert.deepEqual(constrainMapViewport({ zoom: 2, x: -100, y: 9000 }), { zoom: 2, x: 250, y: 637.5 })
  assert.deepEqual(zoomMapAt(start, 1.35), { zoom: 2.7, x: 500, y: 425 })
})

test('expiry peaks count distinct reports, not buildings or area, including tied and distant years', () => {
  const summary = summarizeMapBuildings([
    ...Array.from({ length: 5 }, () => ({ area: 1000, status: 'valid', validTo: '2029-01-01', energyLabel: 'shared' })),
    { area: 100, status: 'valid', validTo: '2034-01-01', energyLabel: 'a' },
    { area: 100, status: 'valid', validTo: '2034-02-01', energyLabel: 'b' },
    { area: 10, status: 'valid', validTo: '2040-01-01', energyLabel: 'c' },
    { area: 10, status: 'valid', validTo: '2040-02-01', energyLabel: 'd' },
    { area: 500, status: 'expired', validTo: '2025-01-01', energyLabel: 'old' },
    { area: 500, status: 'unlabelled', validTo: '', energyLabel: '' },
  ])
  assert.equal(summary.years['2029'].buildings, 5)
  assert.equal(summary.years['2029'].reports, 1)
  assert.deepEqual(peakMapYears(summary), { years: ['2034', '2040'], reports: 2 })
  assert.deepEqual(peakMapYears(summarizeMapBuildings([])), { years: [], reports: 0 })
  const combined = combineMapSummaries([summary, summary])
  assert.equal(combined.years['2029'].reports, 2)
  assert.deepEqual(peakMapYears(combined), { years: ['2034', '2040'], reports: 4 })
  assert.throws(() => summarizeMapBuildings([
    { area: 1, status: 'valid', validTo: '2029-01-01', energyLabel: 'same' },
    { area: 1, status: 'valid', validTo: '2030-01-01', energyLabel: 'same' },
  ]), /modstridende/)
  assert.throws(() => summarizeMapBuildings([{ area: 1, status: 'valid', validTo: '2029-01-01', energyLabel: '' }]), /rapportnummer/)
})

test('year legends distinguish no expiry and keep fixed, inclusive count boundaries', () => {
  const years = ['2026', '2029', '2040']
  assert.equal(mapPeakColor(undefined, years), '#e2e8f0')
  assert.notEqual(mapPeakColor('2026', years), mapPeakColor('2029', years))
  assert.throws(() => mapPeakColor('2050', years), /farveskala/)
  assert.equal(mapYearColor(0), '#e2e8f0')
  for (let index = 1; index < MAP_YEAR_BANDS.length; index++) {
    const band = MAP_YEAR_BANDS[index]
    assert.equal(mapYearColor(band.minimum), band.color)
    assert.equal(mapYearColor(band.minimum - 1), MAP_YEAR_BANDS[index - 1].color)
  }
  assert.equal(mapYearColor(10000), MAP_YEAR_BANDS.at(-1).color)
  assert.throws(() => mapYearColor(-1))
  assert.throws(() => mapYearColor(1.5))
})

test('peak year greens lighten monotonically by calendar distance without cycling', () => {
  const years = Array.from({ length: 31 }, (_, index) => String(2026 + index))
  const rgb = (color) => color.slice(1).match(/../g).map((value) => parseInt(value, 16))
  assert.equal(mapPeakColor('2026', years), '#005b52')
  assert.equal(mapPeakColor('2056', years), '#d9eee2')
  for (let index = 1; index < years.length; index++) {
    const previous = rgb(mapPeakColor(years[index - 1], years))
    const current = rgb(mapPeakColor(years[index], years))
    assert.ok(current.every((channel, channelIndex) => channel > previous[channelIndex]))
  }
  assert.equal(mapPeakColor('2041', ['2056', '2041', '2026']), mapPeakColor('2041', years))
  assert.equal(mapPeakColor('2026', ['2026']), '#005b52')
  assert.equal(mapPeakColor(undefined, years), '#e2e8f0')
})

test('legend includes exact interval boundaries and distinguishes no data from zero percent', () => {
  for (let index = 0; index < 5; index++) {
    assert.equal(mapColor(index / 5), MAP_COLORS[index])
    assert.equal(mapColor((index + 1) / 5 - 0.000001), MAP_COLORS[index])
  }
  assert.equal(mapColor(1), MAP_COLORS[4])
  assert.equal(mapColor(null), '#e2e8f0')
  assert.notEqual(mapColor(0), mapColor(null))
})

test('geometry covers every current municipality exactly once, including Copenhagen and islands', async () => {
  const geometry = JSON.parse(await readFile(new URL('../data/municipalities.geojson', import.meta.url), 'utf8'))
  const dashboard = JSON.parse(await readFile(new URL('../src/data/dashboard-data.json', import.meta.url), 'utf8'))
  const shapes = parseMapShapes(geometry, dashboard.municipalities)
  assert.equal(shapes.length, 98)
  assert.deepEqual(new Set(shapes.map((row) => row.code)), new Set(dashboard.municipalities.map((row) => row.municipalityCode)))
  for (const code of ['101', '400', '320', '779', '480', '820']) {
    assert.ok(shapes.find((row) => row.code === code)?.path.startsWith('M'))
  }
  assert.throws(() => parseMapShapes({}, dashboard.municipalities))
  assert.throws(() => parseMapShapes(geometry, dashboard.municipalities.slice(1)))
})

test('Polygon and MultiPolygon retain holes and reject non-geographic coordinates', () => {
  const ring = [[8, 55], [9, 55], [9, 56], [8, 55]]
  const municipalities = [{ name: 'Test Kommune', municipalityCode: '123' }]
  const payload = { type: 'FeatureCollection', features: [
    { properties: { shapeName: 'Test' }, geometry: { type: 'Polygon', coordinates: [ring, ring] } },
  ] }
  assert.equal(parseMapShapes(payload, municipalities)[0].path.split('M').length, 3)
  payload.features[0].geometry = { type: 'MultiPolygon', coordinates: [[ring], [ring]] }
  assert.equal(parseMapShapes(payload, municipalities)[0].path.split('M').length, 3)
  payload.features[0].geometry = { type: 'Polygon', coordinates: [[[8000, 55], ...ring]] }
  assert.throws(() => parseMapShapes(payload, municipalities))
})
