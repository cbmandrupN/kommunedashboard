import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MapPin, Minus, Plus, RotateCcw } from 'lucide-react'
import { Button, Card, Select, cn } from './components/ui'
import { fetchDashboardAsset } from './dashboard-assets'
import {
  combineMapSummaries,
  MAP_COLORS,
  mapColor,
  mapShare,
  peakMapYears,
  mapPeakColor,
  mapYearColor,
  MAP_YEAR_BANDS,
  MAP_WIDTH,
  MAP_HEIGHT,
  MAP_MAX_ZOOM,
  INITIAL_MAP_VIEWPORT,
  constrainMapViewport,
  zoomMapAt,
  type MapData,
  type MapViewport,
} from './map-data'

type Municipality = { name: string; cvr: string; municipalityCode: string }
type Props = {
  municipalities: Municipality[]
  selectedCvr: string | null
  directory: string
  asOf: string
  generatedAt: string
  onSelect: (cvr: string | null) => void
  onBuildings: () => void
}
const numbers = new Intl.NumberFormat('da-DK', { maximumFractionDigits: 0 })
const percentages = new Intl.NumberFormat('da-DK', { style: 'percent', maximumFractionDigits: 1 })

export default function MunicipalityMap({
  municipalities, selectedCvr, directory, asOf, generatedAt, onSelect, onBuildings,
}: Props) {
  const [data, setData] = useState<MapData | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [hoveredCvr, setHoveredCvr] = useState<string | null>(null)
  const [mode, setMode] = useState<'peak' | 'year' | 'coverage'>('peak')
  const [year, setYear] = useState('')
  const [viewport, setViewport] = useState(INITIAL_MAP_VIEWPORT)
  const viewportRef = useRef(INITIAL_MAP_VIEWPORT)
  const animationRef = useRef<number | null>(null)
  const [isDragging, setIsDragging] = useState(false)
  const svgRef = useRef<SVGSVGElement>(null)
  const drag = useRef<{ x: number; y: number; centerX: number; centerY: number; scale: number; moved: boolean } | null>(null)
  const suppressClick = useRef(false)
  const stopAnimation = useCallback(() => {
    if (animationRef.current !== null) cancelAnimationFrame(animationRef.current)
    animationRef.current = null
  }, [])
  const applyViewport = useCallback((value: MapViewport) => {
    const next = constrainMapViewport(value)
    viewportRef.current = next
    setViewport(next)
  }, [])
  const animateViewport = useCallback((target: MapViewport) => {
    stopAnimation()
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      applyViewport(target)
      return
    }
    const start = viewportRef.current
    const startedAt = performance.now()
    const frame = (now: number) => {
      const progress = Math.min(1, (now - startedAt) / 180)
      const eased = 1 - (1 - progress) ** 3
      applyViewport({
        zoom: start.zoom + (target.zoom - start.zoom) * eased,
        x: start.x + (target.x - start.x) * eased,
        y: start.y + (target.y - start.y) * eased,
      })
      animationRef.current = progress < 1 ? requestAnimationFrame(frame) : null
    }
    animationRef.current = requestAnimationFrame(frame)
  }, [applyViewport, stopAnimation])

  useEffect(() => stopAnimation, [stopAnimation])

  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return
    const wheel = (event: WheelEvent) => {
      if (drag.current?.moved) return
      const matrix = svg.getScreenCTM()
      if (!matrix) return
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? svg.clientHeight : 1)
      if (!delta) return
      const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse())
      const current = viewportRef.current
      const next = zoomMapAt(current, Math.exp(-Math.max(-120, Math.min(120, delta)) * 0.003), point)
      if (next.zoom === current.zoom) {
        if (event.ctrlKey) event.preventDefault()
        return
      }
      event.preventDefault()
      stopAnimation()
      applyViewport(next)
    }
    svg.addEventListener('wheel', wheel, { passive: false })
    return () => svg.removeEventListener('wheel', wheel)
  }, [data, applyViewport, stopAnimation])

  useEffect(() => {
    const controller = new AbortController()
    setData(null)
    setError('')
    fetchDashboardAsset('map-summary.json', { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`Kortdata kunne ikke hentes (${response.status})`)
        const payload: MapData = await response.json()
        if (payload.asOf !== asOf || payload.generatedAt !== generatedAt
          || !Array.isArray(payload.shapes) || payload.shapes.length !== 98 || !payload.scopes
          || Object.values(payload.scopes).some((scope) => Object.values(scope).some((row) => (
            !row.years || Object.values(row.years).some((value) => (
              !Number.isSafeInteger(value.reports) || value.reports <= 0
              || value.reports > value.buildings
            ))
          )))) {
          throw new Error('Kortdata og dashboard har ikke samme datagrundlag. Genindlæs siden.')
        }
        if (!controller.signal.aborted) setData(payload)
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return
        setError(reason instanceof Error ? reason.message : 'Kortdata kunne ikke hentes')
      })
    return () => controller.abort()
  }, [asOf, generatedAt, attempt])

  const summaries = data?.scopes[directory]
  const selected = municipalities.find((row) => row.cvr === selectedCvr)
  const summary = useMemo(() => summaries
    ? selected ? summaries[selected.cvr] : combineMapSummaries(Object.values(summaries))
    : undefined, [summaries, selected])
  const municipalitiesByCode = new Map(municipalities.map((row) => [row.municipalityCode, row]))
  const hovered = municipalities.find((row) => row.cvr === hoveredCvr)
  const hoveredSummary = hovered && summaries?.[hovered.cvr]
  const share = summary ? mapShare(summary) : null
  const allYears = useMemo(() => [...new Set([
    asOf.slice(0, 4),
    ...Object.values(data?.scopes ?? {}).flatMap((scope) => (
      Object.values(scope).flatMap((row) => Object.keys(row.years))
    )),
  ])].sort(), [asOf, data])
  const nationalSummary = useMemo(() => summaries
    ? combineMapSummaries(Object.values(summaries)) : null, [summaries])
  const nationalPeak = nationalSummary ? peakMapYears(nationalSummary) : { years: [], reports: 0 }
  const selectedYear = allYears.includes(year) ? year : nationalPeak.years[0] ?? allYears[0]
  const peak = summary ? peakMapYears(summary) : { years: [], reports: 0 }
  const yearRows = summary ? Object.entries(summary.years).sort(([a], [b]) => a.localeCompare(b)) : []
  const rankedMunicipalities = municipalities.map((row) => ({
    ...row, reports: summaries?.[row.cvr]?.years[selectedYear]?.reports ?? 0,
  })).filter((row) => row.reports > 0)
    .sort((a, b) => b.reports - a.reports || a.name.localeCompare(b.name, 'da-DK'))
  const describeSummary = (value: NonNullable<typeof summary>) => {
    if (mode === 'coverage') {
      const percent = mapShare(value)
      return percent === null ? 'ingen bygninger med opvarmet areal'
        : `${percentages.format(percent)} af arealet med gyldigt mærke`
    }
    if (mode === 'year') {
      return `${numbers.format(value.years[selectedYear]?.reports ?? 0)} rapporter udløber i ${selectedYear}`
    }
    const peak = peakMapYears(value)
    return peak.reports
      ? `flest udløb i ${peak.years.join(' og ')} · ${numbers.format(peak.reports)} rapporter${peak.years.length > 1 ? ' i hvert år' : ''}`
      : 'ingen gyldige mærker med kommende udløb'
  }
  const width = MAP_WIDTH / viewport.zoom
  const height = MAP_HEIGHT / viewport.zoom
  const resetMap = () => animateViewport(INITIAL_MAP_VIEWPORT)
  const chooseMunicipality = (cvr: string) => {
    if (!suppressClick.current) onSelect(cvr)
  }
  const missingData = data && (!summaries
    || municipalities.some((row) => !summaries[row.cvr])
    || data.shapes.some((shape) => !municipalitiesByCode.has(shape.code)))

  if (error || missingData) {
    return (
      <Card className="p-6">
        <p role="alert" className="text-sm text-red-700">
          {error || 'Kortet mangler kommuner i den valgte afgrænsning.'}
        </p>
        <Button variant="secondary" className="mt-4" onClick={() => setAttempt((value) => value + 1)}>
          Prøv igen
        </Button>
      </Card>
    )
  }
  if (!data || !summaries || !summary) {
    return <Card className="p-8 text-sm text-slate-600" role="status">Henter Danmarkskort…</Card>
  }

  return (
    <Card className="overflow-hidden" aria-label="Danmarkskort over energimærker">
      <div className="border-b border-slate-200 px-5 py-4">
        <h2 className="text-lg font-semibold text-slate-950">
          {mode === 'peak' ? 'Hvornår har kommunerne flest udløb?'
            : mode === 'year' ? `Hvor udløber flest energimærker i ${selectedYear}?`
              : 'Energimærker på tværs af Danmark'}
        </h2>
        <p className="mt-1 text-sm text-slate-600">
          {mode === 'peak' ? 'Mørkegrøn viser de nærmeste udløbsår; farven bliver lysere, jo længere frem kommunens største udløbsår ligger.'
            : mode === 'year' ? 'Jo mørkere blå, jo flere energimærkningsrapporter udløber i det valgte år.'
              : 'Farven viser andelen af opvarmet BBR-areal med gyldigt energimærke.'}
          {' '}Vælg en kommune for at se dens udløbsplan.
        </p>
        <div className="mt-4 flex flex-wrap items-end gap-6">
          <div>
            <p className="mb-1.5 text-xs font-medium text-slate-600">Kortvisning</p>
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-1" role="group" aria-label="Vælg kortvisning">
              {([['peak', 'Største udløbsår'], ['year', 'Udløb i valgt år'], ['coverage', 'Gyldigt areal']] as const).map(([value, label]) => (
                <button key={value} type="button" aria-pressed={mode === value} onClick={() => setMode(value)}
                  className={cn(
                    'h-8 rounded-md px-3 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600',
                    mode === value ? 'bg-white text-slate-950 shadow-sm' : 'text-slate-600 hover:text-slate-950',
                  )}>{label}</button>
              ))}
            </div>
          </div>
          {mode === 'year' && <div>
            <label htmlFor="map-expiry-year" className="mb-1.5 block text-xs font-medium text-slate-600">Udløbsår</label>
            <Select id="map-expiry-year" value={selectedYear} onChange={(event) => setYear(event.target.value)}>
              {allYears.map((value) => <option key={value} value={value}>{value}</option>)}
            </Select>
          </div>}
        </div>
      </div>
      <div className="grid lg:grid-cols-[minmax(0,1fr)_350px]">
        <div className="flex min-w-0 flex-col bg-slate-50">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
            <p className="text-xs text-slate-600">Rul for at zoome · Dobbeltklik for at zoome ind · Træk for at flytte</p>
            <div className="flex items-center gap-1" role="group" aria-label="Kortets zoom">
              <Button variant="secondary" size="sm" aria-label="Zoom ud" disabled={viewport.zoom <= 1} onClick={() => animateViewport(zoomMapAt(viewportRef.current, 1 / 1.35))}>
                <Minus size={15} aria-hidden="true" />
              </Button>
              <output className="w-12 text-center text-xs tabular-nums text-slate-600" aria-label="Kortets zoomniveau">{Math.round(viewport.zoom * 100)} %</output>
              <Button variant="secondary" size="sm" aria-label="Zoom ind" disabled={viewport.zoom >= MAP_MAX_ZOOM} onClick={() => animateViewport(zoomMapAt(viewportRef.current, 1.35))}>
                <Plus size={15} aria-hidden="true" />
              </Button>
              <Button variant="secondary" size="sm" onClick={resetMap}>
                <RotateCcw size={13} aria-hidden="true" /> Nulstil kort
              </Button>
            </div>
          </div>
          <div className="relative flex flex-1 select-none items-center justify-center overflow-hidden">
            <svg
              ref={svgRef}
              viewBox={`${viewport.x - width / 2} ${viewport.y - height / 2} ${width} ${height}`}
              className="municipality-map h-[430px] w-full sm:h-[600px] lg:h-[640px]"
              style={{ touchAction: viewport.zoom > 1 ? 'none' : 'pan-y', cursor: isDragging ? 'grabbing' : viewport.zoom > 1 ? 'grab' : undefined }}
              role="group"
              aria-label="Vælg kommune. Brug tabulatortasten og Enter, eller kommunelisten."
              onDoubleClick={(event) => {
                if (drag.current?.moved) return
                const matrix = event.currentTarget.getScreenCTM()
                if (!matrix) return
                event.preventDefault()
                const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse())
                animateViewport(zoomMapAt(viewportRef.current, event.shiftKey ? 1 / 1.8 : 1.8, point))
              }}
              onPointerDown={(event) => {
                suppressClick.current = false
                if (viewportRef.current.zoom <= 1 || event.button !== 0) return
                stopAnimation()
                const matrix = event.currentTarget.getScreenCTM()
                if (!matrix) return
                drag.current = {
                  x: event.clientX, y: event.clientY, centerX: viewportRef.current.x,
                  centerY: viewportRef.current.y, scale: matrix.a, moved: false,
                }
              }}
              onPointerMove={(event) => {
                const start = drag.current
                const svg = svgRef.current
                if (!start || !svg) return
                const dx = event.clientX - start.x
                const dy = event.clientY - start.y
                if (Math.abs(dx) + Math.abs(dy) < 5 && !start.moved) return
                if (!start.moved) setIsDragging(true)
                start.moved = true
                suppressClick.current = true
                svg.setPointerCapture(event.pointerId)
                applyViewport({
                  zoom: viewportRef.current.zoom,
                  x: start.centerX - dx / start.scale, y: start.centerY - dy / start.scale,
                })
              }}
              onPointerUp={(event) => {
                drag.current = null
                setIsDragging(false)
                if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
              }}
              onPointerCancel={() => { drag.current = null; setIsDragging(false) }}
              onLostPointerCapture={() => { drag.current = null; setIsDragging(false) }}
            >
              {data.shapes.map((shape) => {
                const municipality = municipalitiesByCode.get(shape.code)!
                const value = summaries[municipality.cvr]
                const peak = peakMapYears(value)
                const label = `${municipality.name}: ${describeSummary(value)}`
                return (
                  <path
                    key={shape.code}
                    d={shape.path}
                    fill={mode === 'coverage' ? mapColor(mapShare(value))
                      : mode === 'year' ? mapYearColor(value.years[selectedYear]?.reports ?? 0)
                        : mapPeakColor(peak.years[0], allYears)}
                    fillRule="evenodd"
                    vectorEffect="non-scaling-stroke"
                    stroke={selectedCvr === municipality.cvr ? '#1d4ed8' : '#475569'}
                    strokeWidth={selectedCvr === municipality.cvr ? 2.5 : 0.7}
                    role="button"
                    tabIndex={0}
                    aria-label={label}
                    aria-pressed={selectedCvr === municipality.cvr}
                    className="municipality-shape"
                    onMouseEnter={() => setHoveredCvr(municipality.cvr)}
                    onMouseLeave={() => setHoveredCvr(null)}
                    onFocus={() => setHoveredCvr(municipality.cvr)}
                    onBlur={() => setHoveredCvr(null)}
                    onClick={() => chooseMunicipality(municipality.cvr)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        onSelect(municipality.cvr)
                      }
                    }}
                  >
                    <title>{label}</title>
                  </path>
                )
              })}
            </svg>
            {hovered && hoveredSummary && !isDragging && (
              <div className="pointer-events-none absolute bottom-3 left-3 right-3 w-fit max-w-[calc(100%-1.5rem)] rounded-md border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 shadow-sm" role="status">
                <strong>{hovered.name}</strong>
                <span className="ml-2">
                  {describeSummary(hoveredSummary)}
                </span>
              </div>
            )}
          </div>
          <div className="border-t border-slate-200 bg-white px-5 py-4">
            <h3 className="text-xs font-semibold text-slate-800">
              {mode === 'peak' ? 'Året med flest udløb'
                : mode === 'year' ? `Antal rapporter med udløb i ${selectedYear}` : 'Andel af m² med gyldigt mærke'}
            </h3>
            <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-2 text-xs text-slate-600">
              {mode === 'coverage' ? MAP_COLORS.map((color, index) => (
                <li key={color} className="flex items-center gap-1.5">
                  <span className="h-3 w-5 rounded-sm border border-slate-500/30" style={{ backgroundColor: color }} />
                  {index * 20}–{(index + 1) * 20} %
                </li>
              )) : mode === 'year' ? MAP_YEAR_BANDS.map((band) => (
                <li key={band.minimum} className="flex items-center gap-1.5">
                  <span className="h-3 w-5 rounded-sm border border-slate-500/30" style={{ backgroundColor: band.color }} />{band.label}
                </li>
              )) : allYears.filter((value) => Object.values(summaries).some((row) => peakMapYears(row).years[0] === value)).map((value) => (
                <li key={value} className="flex items-center gap-1.5">
                  <span className="h-3 w-5 rounded-sm border border-slate-500/30" style={{ backgroundColor: mapPeakColor(value, allYears) }} />{value}
                </li>
              ))}
              {mode !== 'year' && <li className="flex items-center gap-1.5">
                <span className="h-3 w-5 rounded-sm border border-slate-300 bg-slate-200" />
                {mode === 'peak' ? 'Ingen kommende udløb' : 'Intet opvarmet areal'}
              </li>}
            </ul>
            <p className="mt-2 text-[11px] leading-4 text-slate-500">
              {mode === 'coverage' ? '20, 40, 60 og 80 % hører til næste interval. 100 % er med i sidste interval.'
                : mode === 'peak' ? 'Mørkegrøn = nærmest nu · lysegrøn = længst frem. Ved lige mange rapporter i flere år bruges det tidligste til farven; alle delte førstepladser vises ved valg eller markering.'
                  : 'Skalaen viser absolutte rapportantal og er ens for alle år og afgrænsninger.'}
              {' '}Kort: <a href="https://www.geoboundaries.org/" target="_blank" rel="noreferrer" className="underline">geoBoundaries</a>
              {' '}/ Wikimedia Commons, kommunegrænser fra 2018 (Public Domain).
            </p>
          </div>
        </div>
        <aside className="min-w-0 border-t border-slate-200 bg-white p-5 lg:border-l lg:border-t-0" aria-label="Oplysninger om valgt kommune">
          <label htmlFor="map-municipality" className="mb-1.5 block text-xs font-semibold text-slate-700">Vælg kommune</label>
          <Select id="map-municipality" className="w-full" value={selectedCvr ?? ''} onChange={(event) => onSelect(event.target.value || null)}>
            <option value="">Alle kommuner</option>
            {municipalities.map((row) => <option key={row.cvr} value={row.cvr}>{row.name}</option>)}
          </Select>
          <div className="mt-6" aria-live="polite" aria-atomic="true">
            <h3 className="flex items-start gap-2 text-base font-semibold text-slate-950">
              <MapPin size={18} className="mt-0.5 shrink-0 text-blue-600" aria-hidden="true" />
              {selected?.name ?? 'Alle kommuner'}
            </h3>
            {mode === 'coverage' ? <>
              <p className="mt-3 text-3xl font-semibold tracking-tight text-emerald-800">
                {share === null ? 'Intet areal' : percentages.format(share)}
              </p>
              <p className="mt-1 text-xs leading-5 text-slate-600">
                {share === null ? 'Ingen bygninger med opvarmet areal i denne afgrænsning.'
                  : 'af det opvarmede BBR-areal har et gyldigt energimærke.'}
              </p>
            </> : <div data-testid="map-expiry-summary">
              <p className="mt-3 text-xs font-medium text-slate-600">
                {mode === 'year' ? `Udløb i ${selectedYear}` : peak.years.length > 1 ? 'Delte største udløbsår' : 'Største udløbsår'}
              </p>
              <p className="mt-1 text-2xl font-semibold tracking-tight text-slate-950">
                {mode === 'year' ? `${numbers.format(summary.years[selectedYear]?.reports ?? 0)} rapporter`
                  : peak.reports ? peak.years.join(' / ') : 'Ingen kommende udløb'}
              </p>
              <p className="mt-1 text-xs leading-5 text-slate-600">
                {mode === 'year'
                  ? `${numbers.format(summary.years[selectedYear]?.buildings ?? 0)} bygninger er omfattet.`
                  : peak.reports ? `${numbers.format(peak.reports)} rapporter${peak.years.length > 1 ? ' i hvert år' : ''}.` : 'Udløbne og manglende mærker vises i statustabellen.'}
              </p>
              {!selected && <p className="mt-2 text-[11px] leading-4 text-slate-600">Landstal er summen af kommunerne. En fælles rapport tælles én gang pr. kommune.</p>}
            </div>}
          </div>
          {mode === 'year' && !selected && <div className="mt-5">
            <h4 className="text-xs font-semibold text-slate-800">Flest udløb i {selectedYear}</h4>
            {rankedMunicipalities.length ? <ol className="mt-2 space-y-1">
              {rankedMunicipalities.slice(0, 5).map((row) => <li key={row.cvr}>
                <button type="button" className="flex w-full items-center justify-between gap-3 rounded px-2 py-2 text-left text-xs text-blue-700 hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-blue-600" onClick={() => onSelect(row.cvr)}>
                  <span>{row.name}</span><span className="font-semibold tabular-nums">{numbers.format(row.reports)}</span>
                </button>
              </li>)}
            </ol> : <p className="mt-2 text-xs text-slate-600">Ingen rapporter udløber i dette år.</p>}
          </div>}
          <div className="mt-5 overflow-x-auto">
            <table aria-label="Energimærkestatus i valgt kommune">
              <thead><tr><th className="pl-0">Status</th><th className="num">Bygninger</th><th className="num pr-0">m²</th></tr></thead>
              <tbody>
                {([['valid', 'Gyldigt'], ['expired', 'Udløbet'], ['unlabelled', 'Mangler']] as const).map(([key, label]) => (
                  <tr key={key}><td className="pl-0">{label}</td><td className="num">{numbers.format(summary[key].buildings)}</td><td className="num pr-0">{numbers.format(summary[key].area)}</td></tr>
                ))}
                <tr className="font-semibold"><td className="pl-0">I alt</td><td className="num">{numbers.format(summary.total.buildings)}</td><td className="num pr-0">{numbers.format(summary.total.area)}</td></tr>
              </tbody>
            </table>
          </div>
          <h4 className="mb-2 mt-6 text-xs font-semibold text-slate-800">Udløbsplan · vælg et år på kortet</h4>
          {yearRows.length ? (
            <div className="max-h-72 overflow-auto">
              <table aria-label="Udløbsår for gyldige energimærker">
                <thead><tr><th className="pl-0">År</th><th className="num">Rapporter</th><th className="num pr-0">{mode === 'coverage' ? 'm²' : 'Bygninger'}</th></tr></thead>
                <tbody>{yearRows.map(([value, counts]) => (
                  <tr key={value} className={cn(mode === 'year' && value === selectedYear && 'selected-municipality')}>
                    <td className="pl-0">
                      <button type="button" aria-label={`Vis udløb i ${value} på kortet`} aria-pressed={mode === 'year' && value === selectedYear}
                        className="rounded-sm font-medium text-blue-700 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-blue-600"
                        onClick={() => { setYear(value); setMode('year') }}>{value}</button>
                      {peak.years.includes(value) && <span className="ml-1 text-[10px] font-semibold text-slate-600">Flest</span>}
                    </td>
                    <td className="num font-semibold">{numbers.format(counts.reports)}</td>
                    <td className="num pr-0">{numbers.format(mode === 'coverage' ? counts.area : counts.buildings)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          ) : <p className="text-xs text-slate-600">Ingen gyldige mærker i denne afgrænsning.</p>}
          <Button className="mt-5 w-full" disabled={!selected} onClick={onBuildings}>
            <MapPin size={14} aria-hidden="true" /> Vis bygningsliste
          </Button>
          {!selected && <p className="mt-2 text-xs text-slate-600">Vælg en kommune for at åbne dens bygninger.</p>}
          <p className="mt-4 text-[11px] leading-5 text-slate-600">
            Udløbsår bygger på nuværende gyldige mærker, ikke en prognose for nye ordrer.
            Hvert EM-nummer tælles én gang pr. kommune, selv om det dækker flere bygninger.
            Udløbne og manglende mærker indgår ikke i årsfarverne.
            {' '}
            Areal = BBR-boligareal + erhvervsareal. Procenten er arealvægtet, ikke andelen af bygninger.
            Mangler betyder, at intet mærke er fundet i kilderne, ikke et fastslået lovbrud.
          </p>
        </aside>
      </div>
    </Card>
  )
}
