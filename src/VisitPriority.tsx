import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUpDown, Check, ChevronDown, ChevronUp, Download, Upload, Save, Search } from 'lucide-react'
import { Button, Card, Input, Select, cn } from './components/ui'
import { fetchDashboardAsset } from './dashboard-assets'
import {
  VISIT_CRITERIA, VISIT_STATUSES, emptyVisit, visitDraft, visitScore, visitReady,
  parseVisitEntries, importVisitCsv, csvCell, compareVisitRows,
  type Criterion, type VisitEntries, type VisitEntry, type VisitSortKey, type summarizeVisitBuildings,
} from './visit-data'

type Municipality = { cvr: string; name: string }
type Summary = ReturnType<typeof summarizeVisitBuildings>
type Data = { asOf: string; generatedAt: string; scopes: Record<string, Record<string, Summary>> }
const STORAGE_KEY = 'kommunedashboard-visit-priority-v1'
const EDITOR_TABS = [['assessment', 'Vurdering'], ['plan', 'Besøgsplan'], ['data', 'Datagrundlag']] as const
const numbers = new Intl.NumberFormat('da-DK')
const scores = new Intl.NumberFormat('da-DK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const scoreLabel = (entry: VisitEntry) => {
  const score = visitScore(entry)
  return score === null ? 'Ikke vurderet' : `${scores.format(score)} / 5`
}
const shortDate = (value: string) => new Intl.DateTimeFormat('da-DK').format(new Date(`${value}T12:00:00`))
const download = (name: string, content: string, type: string) => {
  const url = URL.createObjectURL(new Blob([content], { type }))
  const anchor = document.createElement('a')
  anchor.href = url; anchor.download = name; anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export default function VisitPriority({ municipalities, directory, asOf, generatedAt, onInspect }: {
  municipalities: Municipality[]; directory: string; asOf: string; generatedAt: string
  onInspect: (cvr: string) => void
}) {
  const firstCvr = [...municipalities].sort((a, b) => a.name.localeCompare(b.name, 'da-DK'))[0].cvr
  const [entries, setEntries] = useState<VisitEntries>({})
  const [selectedCvr, setSelectedCvr] = useState(firstCvr)
  const [draft, setDraft] = useState<VisitEntry>(() => visitDraft())
  const [dirty, setDirty] = useState(false)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [sortKey, setSortKey] = useState<VisitSortKey>('rank')
  const [sortDescending, setSortDescending] = useState(false)
  const [data, setData] = useState<Data | null>(null)
  const [dataError, setDataError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [pendingImport, setPendingImport] = useState<VisitEntries | null>(null)
  const [editorTab, setEditorTab] = useState<typeof EDITOR_TABS[number][0]>('assessment')
  const [activeCriterion, setActiveCriterion] = useState<Criterion | null>(null)
  const editorScroll = useRef<HTMLDivElement>(null)
  const storageRaw = useRef<string | null>(null)
  const cvrs = useMemo(() => municipalities.map((row) => row.cvr), [municipalities])
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY)
      const loaded = raw ? parseVisitEntries(JSON.parse(raw), cvrs) : {}
      storageRaw.current = raw
      setEntries(loaded)
      setDraft(visitDraft(loaded[firstCvr]))
      setReady(true)
    } catch (reason: unknown) {
      setError(`${reason instanceof Error ? reason.message : 'Lokal fil kunne ikke læses'}. Intet overskrives. Kontrollér browserens lagring eller brug en anden browserprofil.`)
    }
  }, [cvrs, firstCvr])
  useEffect(() => {
    editorScroll.current?.scrollTo({ top: 0 })
  }, [selectedCvr, editorTab])
  useEffect(() => {
    const controller = new AbortController()
    setData(null); setDataError('')
    fetchDashboardAsset('visit-summary.json', { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`Prioriteringsgrundlag kunne ikke hentes (${response.status})`)
        const payload: Data = await response.json()
        if (payload.asOf !== asOf || payload.generatedAt !== generatedAt || !payload.scopes
          || Object.values(payload.scopes).some((scope) => (
            Object.keys(scope).length !== cvrs.length || cvrs.some((cvr) => {
              const row = scope[cvr]
              return !row || !row.deadline || ['total', 'expired', 'missing', 'upcoming'].some((key) => {
                const value = row[key as 'total']
                return !value || Object.values(value).some((number) => !Number.isSafeInteger(number) || number < 0)
              })
            })
          ))) throw new Error('Prioriteringsgrundlaget er ufuldstændigt eller matcher ikke opdateringen')
        if (!controller.signal.aborted) setData(payload)
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setDataError(reason instanceof Error ? reason.message : 'Datagrundlaget kunne ikke læses')
      })
    return () => controller.abort()
  }, [asOf, generatedAt, cvrs, attempt])
  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])
  const persist = (next: VisitEntries) => {
    try {
      if (localStorage.getItem(STORAGE_KEY) !== storageRaw.current) throw new Error('En anden browserfane har ændret listen. Eksportér dine aktuelle vurderinger, og genindlæs før du gemmer')
      const raw = JSON.stringify({ schemaVersion: 1, entries: next })
      localStorage.setItem(STORAGE_KEY, raw)
      storageRaw.current = raw; setEntries(next); setError('')
      return true
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : 'Lagringen fejlede. Eksportér en intern sikkerhedskopi.')
      return false
    }
  }
  const change = (next: VisitEntry) => { setDraft(next); setDirty(true); setNotice('') }
  const select = (cvr: string) => {
    if (cvr === selectedCvr) return
    if (dirty && !window.confirm('Du har ugemte ændringer. Skift kommune uden at gemme?')) return
    setSelectedCvr(cvr); setDraft(visitDraft(entries[cvr])); setDirty(false); setNotice('')
  }
  const active = municipalities.find((row) => row.cvr === selectedCvr)!
  const assessed = VISIT_CRITERIA.filter(({ key }) => draft.scores[key] !== null).length
  const documented = VISIT_CRITERIA.filter(({ key }) => draft.evidence[key].trim()).length
  const summaries = data?.scopes[directory]
  const summary = summaries?.[selectedCvr]
  const sortBy = (key: VisitSortKey) => {
    setSortDescending(key === sortKey ? !sortDescending : key === 'score' || key === 'upcoming')
    setSortKey(key)
  }
  const ranked = municipalities.map((row) => ({ ...row, entry: entries[row.cvr] ?? emptyVisit(), summary: summaries?.[row.cvr] }))
    .sort((a, b) => {
      const scoreA = visitScore(a.entry), scoreB = visitScore(b.entry)
      if (scoreA !== null && scoreB === null) return -1
      if (scoreB !== null && scoreA === null) return 1
      return (scoreB ?? 0) - (scoreA ?? 0) || a.name.localeCompare(b.name, 'da-DK')
    })
  const visible = ranked.filter((row) => (
    (!query || [row.name, row.entry.owner].some((value) => value.toLocaleLowerCase('da-DK').includes(query.toLocaleLowerCase('da-DK'))))
    && (filter === 'all' || (filter === 'ready' ? visitReady(row.entry)
      : filter === 'unknown' ? visitScore(row.entry) === null : row.entry.status === filter))
  )).sort((a, b) => compareVisitRows(a, b, sortKey, sortDescending))
  const exportEntries = () => {
    const current = dirty ? { ...entries, [selectedCvr]: draft } : entries
    download(`kommuneprioritering-intern-${asOf}.json`, JSON.stringify({ schemaVersion: 1, entries: current }, null, 2), 'application/json')
    setNotice(dirty ? 'Intern fil eksporteret inklusive ugemt kladde. Browserens gemte liste er uændret.' : 'Intern fil eksporteret. Del den kun via jeres interne kanaler.')
  }
  const exportReport = () => {
    const header = ['Rang', 'Kommune', 'Score', 'Vurdering', ...VISIT_CRITERIA.map((row) => row.label),
      ...VISIT_CRITERIA.map((row) => `${row.label}: dokumentation`),
      'Ansvarlig', 'Spor', 'Begrundelse', 'Mødeformål', 'Næste skridt', 'Status', 'Besøgsdato', 'Vurderet den', 'Kilde',
      'Data pr.', 'Afgrænsning (datafil)', 'Udløb til og med', 'Bygninger', 'Opvarmet m²', 'Udløbne rapporter', 'Bygninger uden mærke', 'Rapportudløb næste 24 måneder']
    const rows = visible.map((row) => [
      visitScore(row.entry) === null ? '' : String(ranked.filter((item) => (visitScore(item.entry) ?? -1) > visitScore(row.entry)!).length + 1),
      row.name, visitScore(row.entry) === null ? '' : scores.format(visitScore(row.entry)!),
      visitReady(row.entry) ? 'Begrundet' : 'Foreløbig / ikke vurderet',
      ...VISIT_CRITERIA.map(({ key }) => row.entry.scores[key] ?? ''),
      ...VISIT_CRITERIA.map(({ key }) => row.entry.evidence[key]),
      row.entry.owner, row.entry.track, row.entry.reason, row.entry.purpose, row.entry.nextStep,
      row.entry.status, row.entry.visitDate, row.entry.reviewedAt, row.entry.source, asOf, directory, row.summary?.deadline ?? '', row.summary?.total.buildings ?? '',
      row.summary?.total.area ?? '', row.summary?.expired.reports ?? '', row.summary?.missing.buildings ?? '',
      row.summary?.upcoming.reports ?? '',
    ])
    download(`besoegsprioritering-${asOf}.csv`, '\uFEFF' + [header, ...rows].map((row) => row.map(csvCell).join(';')).join('\r\n'), 'text/csv;charset=utf-8')
  }
  const importFile = async (file: File) => {
    try {
      if (file.size > 5_000_000) throw new Error('Importfilen er for stor (maks. 5 MB)')
      const bytes = await file.arrayBuffer()
      let content = new TextDecoder('utf-8', { fatal: false }).decode(bytes)
      if (content.includes('\uFFFD')) content = new TextDecoder('windows-1252').decode(bytes)
      const imported = file.name.toLowerCase().endsWith('.csv')
        ? importVisitCsv(content, municipalities) : parseVisitEntries(JSON.parse(content), cvrs)
      if (!Object.keys(imported).length) throw new Error('Importfilen indeholder ingen vurderinger')
      setPendingImport(parseVisitEntries({ schemaVersion: 1, entries: imported }, cvrs)); setError('')
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : 'Importen fejlede. Ingen vurderinger er ændret.')
    }
  }
  return (
    <section aria-label="Besøgsprioritering" className="flex h-full min-h-0 flex-col gap-2">
      <div className="flex shrink-0 items-center justify-between gap-4">
        <h1 className="text-lg font-semibold text-slate-950">Besøgsprioritering <span className="ml-2 text-sm font-normal text-slate-600">98 kommuner</span></h1>
        <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" disabled={!ready} onClick={exportEntries} aria-label="Intern fil · del/backup"><Download size={14} /> Del / backup</Button>
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 focus-within:outline-2 focus-within:outline-blue-600">
              <Upload size={14} /> Importér
              <input className="sr-only" type="file" accept=".csv,.json" disabled={!ready} aria-label="Importér prioriteringsfil"
                onChange={(event) => { const file = event.target.files?.[0]; if (file) void importFile(file); event.target.value = '' }} />
            </label>
            <Button variant="secondary" size="sm" disabled={!ready || !summaries || dirty} onClick={exportReport} aria-label="Eksportér liste til Excel (CSV)"><Download size={14} /> Excel (CSV)</Button>
        </div>
      </div>
      <div className="flex shrink-0 items-start justify-between gap-4 text-xs text-slate-600">
        <p>Gemmes kun i denne browserprofil · del med kollegaer via en intern fil.</p>
        <details className="max-w-2xl">
          <summary className="cursor-pointer rounded-sm text-right text-blue-700 focus-visible:outline-2 focus-visible:outline-blue-600">Sådan vurderes og deles listen</summary>
          <div className="mt-2 max-h-28 overflow-auto rounded-md border border-slate-200 bg-white p-3 text-sm leading-6">
            <p>Point 1–5: 1 = lavt, 3 = middel, 5 = højt. Mailens vægte er 25/25/25/15/10 %.
              Ukendte forhold er <strong>ikke vurderet</strong>, ikke nul. Lige scores deler rang.
              Scoren er foreløbig, indtil hvert kriterium har dokumentation, en besøgsbegrundelse,
              et konkret mødeformål og en vurderingsdato.</p>
            <p className="mt-2">Vurderinger sendes ikke til GitHub eller en server og synkroniseres ikke.
              Del / backup eksporterer en intern JSON-fil, inklusive en eventuel ugemt kladde.
              Excel eksporterer den filtrerede, gemte liste. Browserrydning kan slette vurderingerne;
              opbevar en intern sikkerhedskopi. Brug ikke personfølsomme oplysninger.</p>
            <p className="mt-2">CSV’en fra 2023 er inspiration, ikke aktuelle fakta. Areal er ikke omsætning,
              og firma på et energimærke er ikke bevis på en relation. Budgetter, renovering, EPBD,
              energistrategi og rejsetid skal vurderes særskilt. Areal- og ejerskabsvalg opdaterer
              datagrundlaget, ikke de manuelle point.</p>
          </div>
        </details>
      </div>
      {error && <p role="alert" className="max-h-20 shrink-0 overflow-auto text-sm text-red-700">{error}</p>}
      {notice && <p role="status" className="shrink-0 text-xs text-emerald-800">{notice}</p>}
      {pendingImport && <Card className="shrink-0 border-amber-300 p-3">
        <p className="text-sm text-slate-800">Import af {Object.keys(pendingImport).length} kommuner.
          {' '}{Object.keys(pendingImport).filter((cvr) => entries[cvr]).length} eksisterende vurderinger vil blive erstattet;
          øvrige kommuner bevares. En ugemt kladde vil blive kasseret ved import.</p>
        <div className="mt-3 flex gap-2">
          <Button size="sm" onClick={() => {
            const next = { ...entries, ...pendingImport }
            if (persist(next)) { setDraft(visitDraft(next[selectedCvr])); setDirty(false); setPendingImport(null); setNotice('Import gemt lokalt. Historiske CSV-point er fortsat foreløbige.') }
          }}>Bekræft import</Button>
          <Button variant="secondary" size="sm" onClick={() => setPendingImport(null)}>Annullér import</Button>
        </div>
      </Card>}
      {dataError ? <Card className="shrink-0 p-3"><p role="alert" className="text-sm text-red-700">{dataError}. Ingen potentialetal vises.</p>
        <Button variant="secondary" size="sm" className="mt-2" onClick={() => setAttempt((value) => value + 1)}>Hent datagrundlag igen</Button></Card>
        : !summaries && <p role="status" className="shrink-0 text-xs text-slate-600">Henter aktuelle kommunetal…</p>}
      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_minmax(400px,0.8fr)] gap-4">
        <Card className="flex min-h-0 flex-col overflow-hidden shadow-none">
          <div className="shrink-0 border-b border-slate-200 p-3">
            <div className="mb-2 flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold text-slate-950">Kommuneliste</h2>
              <p className="text-xs text-slate-600">{visible.length} vist · {ranked.filter((row) => visitReady(row.entry)).length} begrundede</p>
            </div>
            <div className="flex gap-2">
              <div className="relative flex-1"><Search size={14} className="absolute left-3 top-3 text-slate-500" />
                <Input className="w-full pl-9" aria-label="Søg prioriteret kommune eller ansvarlig" placeholder="Søg kommune eller ansvarlig" value={query} onChange={(event) => setQuery(event.target.value)} /></div>
              <Select aria-label="Filtrér besøgsprioritering" value={filter} onChange={(event) => setFilter(event.target.value)}>
                <option value="all">Alle kommuner</option><option value="ready">Begrundede</option><option value="unknown">Ikke vurderet</option>
                {VISIT_STATUSES.map((value) => <option key={value}>{value}</option>)}
              </Select>
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-auto" aria-label="Rul kommuneliste">
            <table aria-label="Prioriteret kommuneliste" className="table-fixed [&_td]:py-2">
              <thead><tr>{([
                ['rank', 'Rang', 'w-14'],
                ['name', 'Kommune', ''],
                ['score', 'Score / 5', 'num w-24'],
                ['status', 'Status', 'w-28'],
                ['upcoming', 'Udløb 24 mdr.', 'num w-28'],
              ] as const).map(([key, label, className]) => <th key={key} className={cn('px-2', className)}
                aria-sort={sortKey === key ? sortDescending ? 'descending' : 'ascending' : 'none'}>
                <button type="button" aria-label={`Sortér efter ${label}`}
                  title={key === 'upcoming' ? 'Rapporter med udløb inden for de næste 24 måneder · klik for at sortere' : `Sortér efter ${label}`}
                  className={cn('inline-flex items-center gap-0.5 rounded-sm text-xs font-semibold hover:text-slate-950 focus-visible:outline-2 focus-visible:outline-blue-600',
                    sortKey === key && 'text-blue-700')}
                  onClick={() => sortBy(key)}>
                  {label}
                  {sortKey !== key ? <ArrowUpDown size={12} aria-hidden="true" />
                    : sortDescending ? <ChevronDown size={12} aria-hidden="true" /> : <ChevronUp size={12} aria-hidden="true" />}
                </button>
              </th>)}</tr></thead>
              <tbody>{visible.map((row) => {
                const score = visitScore(row.entry)
                const rank = score === null ? '—' : ranked.filter((item) => (visitScore(item.entry) ?? -1) > score).length + 1
                return <tr key={row.cvr} className={cn('cursor-pointer', row.cvr === selectedCvr && 'selected-municipality')}
                  onClick={() => select(row.cvr)}>
                  <td>{rank}</td><td>
                    <button type="button" title={row.name} className="block max-w-full truncate rounded-sm text-left font-semibold text-blue-700 hover:underline focus-visible:outline-2 focus-visible:outline-blue-600" aria-pressed={row.cvr === selectedCvr}
                      onClick={(event) => { event.stopPropagation(); select(row.cvr) }}>{row.name}</button>
                    {row.entry.reason && <p className="mt-0.5 truncate text-xs text-slate-600" title={row.entry.reason}>{row.entry.reason}</p>}
                    {row.entry.owner && !row.entry.reason && <p className="mt-0.5 truncate text-xs text-slate-600" title={row.entry.owner}>{row.entry.owner}</p>}
                  </td><td className="num">
                    {score === null ? <span className="text-slate-500" aria-label="Ikke vurderet">—</span> : <>
                      <p className="font-semibold">{scores.format(score)}</p>
                      <p className={cn('text-[11px]', visitReady(row.entry) ? 'text-emerald-800' : 'text-slate-600')}>{visitReady(row.entry) ? 'Begrundet' : 'Foreløbig'}</p>
                    </>}
                  </td><td className="truncate text-xs text-slate-600" title={row.entry.status}>{row.entry.status}</td>
                  <td className="num">{row.summary ? numbers.format(row.summary.upcoming.reports) : '—'}</td>
                </tr>
              })}</tbody>
            </table>
            {!visible.length && <p className="p-6 text-sm text-slate-600">Ingen kommuner matcher de valgte filtre.</p>}
          </div>
        </Card>
        <Card className="flex min-h-0 flex-col overflow-hidden shadow-none" aria-label="Kommunens besøgsplan">
          <div className="shrink-0 px-4 py-3">
            <div className="flex items-center justify-between gap-3">
              <h2 className="truncate font-semibold text-slate-950" title={active.name}>{active.name}</h2>
              <span className="shrink-0 text-sm font-semibold text-slate-900">{scoreLabel(draft)}</span>
            </div>
            <p className="mt-1 text-xs text-slate-600">
              {visitReady(draft) ? 'Begrundet vurdering' : `${assessed}/5 kriterier vurderet · ${documented}/5 dokumenteret · foreløbig`}
            </p>
            {summary && <p className="mt-2 text-xs text-slate-700">
              <strong>{numbers.format(summary.upcoming.reports)}</strong> rapportudløb næste 24 mdr.
              {' · '}<strong>{numbers.format(summary.expired.reports)}</strong> udløbne
              {' · '}<strong>{numbers.format(summary.missing.buildings)}</strong> bygninger uden mærke
            </p>}
            {draft.source && !entries[selectedCvr]?.reviewedAt && <p className="mt-1 truncate text-xs text-amber-800" title={draft.source}>Historisk import · skal valideres</p>}
          </div>
          <div role="tablist" aria-label="Redigér kommunens prioritering" className="flex shrink-0 border-y border-slate-200 px-3"
            onKeyDown={(event) => {
              const index = EDITOR_TABS.findIndex(([key]) => key === editorTab)
              const nextIndex = event.key === 'ArrowRight' ? (index + 1) % EDITOR_TABS.length
                : event.key === 'ArrowLeft' ? (index + EDITOR_TABS.length - 1) % EDITOR_TABS.length
                : event.key === 'Home' ? 0 : event.key === 'End' ? EDITOR_TABS.length - 1 : -1
              if (nextIndex < 0) return
              event.preventDefault()
              const next = EDITOR_TABS[nextIndex][0]
              setEditorTab(next)
              document.getElementById(`visit-tab-${next}`)?.focus()
            }}>
            {EDITOR_TABS.map(([key, label]) => <button key={key} id={`visit-tab-${key}`} type="button" role="tab"
              aria-selected={editorTab === key} aria-controls={`visit-panel-${key}`} tabIndex={editorTab === key ? 0 : -1}
              className={cn('border-b-2 px-3 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-blue-600',
                editorTab === key ? 'border-blue-600 text-blue-700' : 'border-transparent text-slate-600 hover:text-slate-950')}
              onClick={() => setEditorTab(key)}>{label}</button>)}
          </div>
          <form className="flex min-h-0 flex-1 flex-col" onSubmit={(event) => {
            event.preventDefault()
            try {
              const checked = parseVisitEntries({ schemaVersion: 1, entries: { [selectedCvr]: draft } }, cvrs)
              if (persist({ ...entries, ...checked })) { setDirty(false); setNotice(`${active.name} gemt lokalt.`) }
            } catch (reason: unknown) { setError(reason instanceof Error ? reason.message : 'Vurderingen kunne ikke gemmes') }
          }}>
            <div ref={editorScroll} className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
              <div id="visit-panel-assessment" role="tabpanel" aria-labelledby="visit-tab-assessment" hidden={editorTab !== 'assessment'}>
                <p className="mb-2 text-xs text-slate-600">1 = lavt · 3 = middel · 5 = højt. Klik på et kriterium for at dokumentere.</p>
                {VISIT_CRITERIA.map(({ key, label, weight }) => <fieldset key={key} className="border-b border-slate-200 py-1 text-sm">
                  <legend className="sr-only">{label} · {weight} %</legend>
                  <div className="grid grid-cols-[minmax(0,1fr)_144px] items-center gap-3">
                    <button type="button" className="flex min-w-0 items-center gap-2 rounded-sm text-left text-sm font-medium text-slate-800 focus-visible:outline-2 focus-visible:outline-blue-600"
                      aria-expanded={activeCriterion === key} aria-controls={`visit-evidence-${key}`}
                      onClick={() => setActiveCriterion(activeCriterion === key ? null : key)}>
                      <ChevronDown size={14} className={cn('shrink-0 transition-transform', activeCriterion === key && 'rotate-180')} />
                      <span>{label} <span className="text-xs font-normal text-slate-600">{weight} %</span></span>
                      {draft.evidence[key].trim() && <Check size={14} className="shrink-0 text-emerald-700" aria-label="Dokumentation tilføjet" />}
                    </button>
                    <Select className="w-full" aria-label={`${label}: point`} value={draft.scores[key] ?? ''} onChange={(event) => {
                      change({ ...draft, scores: { ...draft.scores, [key]: event.target.value ? Number(event.target.value) : null } })
                      setActiveCriterion(key)
                    }}>
                      <option value="">Ikke vurderet</option>{[1, 2, 3, 4, 5].map((score) => <option key={score} value={score}>{score} / 5</option>)}
                    </Select>
                  </div>
                  <div id={`visit-evidence-${key}`} hidden={activeCriterion !== key} className="mt-2">
                    <textarea className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm placeholder:text-slate-500 focus:outline-2 focus:outline-blue-600" rows={2} maxLength={20000} aria-label={`${label}: dokumentation`}
                      placeholder="Begrund vurderingen · kilde og dato" value={draft.evidence[key]} onChange={(event) => change({ ...draft, evidence: { ...draft.evidence, [key]: event.target.value } })} />
                  </div>
                </fieldset>)}
                <label className="mt-2 flex items-center gap-3 text-xs font-semibold text-slate-800">
                  Vurderet den<Input className="min-w-0 flex-1" type="date" value={draft.reviewedAt} onChange={(event) => change({ ...draft, reviewedAt: event.target.value })} />
                </label>
              </div>
              <div id="visit-panel-plan" role="tabpanel" aria-labelledby="visit-tab-plan" hidden={editorTab !== 'plan'} className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  {([['owner', 'Ansvarlig'], ['track', 'Spor / ydelse'], ['visitDate', 'Besøgsdato']] as const).map(([key, label]) => <label key={key} className="block text-xs font-semibold text-slate-800">
                    {label}<Input className="mt-1 w-full" type={key === 'visitDate' ? 'date' : 'text'} maxLength={20000} value={draft[key]} onChange={(event) => change({ ...draft, [key]: event.target.value })} />
                  </label>)}
                  <label className="block text-xs font-semibold text-slate-800">Status<Select className="mt-1 w-full" value={draft.status} onChange={(event) => {
                    const status = VISIT_STATUSES.find((value) => value === event.target.value)
                    if (status) change({ ...draft, status })
                  }}>{VISIT_STATUSES.map((status) => <option key={status}>{status}</option>)}</Select></label>
                </div>
                {([['reason', 'Hvorfor besøge denne kommune?'], ['purpose', 'Konkret mødeformål'], ['nextStep', 'Næste skridt']] as const).map(([key, label]) => <label key={key} className="block text-xs font-semibold text-slate-800">
                  {label}<textarea className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-normal focus:outline-2 focus:outline-blue-600" rows={2} maxLength={20000} value={draft[key]} onChange={(event) => change({ ...draft, [key]: event.target.value })} />
                </label>)}
              </div>
              <div id="visit-panel-data" role="tabpanel" aria-labelledby="visit-tab-data" hidden={editorTab !== 'data'} className="text-sm leading-6 text-slate-700">
                {draft.source && <p className="mb-3 text-xs text-amber-800">{draft.source}</p>}
                {summary ? <>
                  <h3 className="font-semibold text-slate-950">Kommunens bygningsgrundlag</h3>
                  <p className="mt-1 text-xs text-slate-600">Pr. {shortDate(asOf)} · valgt areal og ejerskab</p>
                  <dl className="mt-3 grid grid-cols-[1fr_auto] gap-x-3 gap-y-2 border-y border-slate-200 py-3 text-sm">
                    <dt>Bygninger</dt><dd className="text-right font-medium tabular-nums">{numbers.format(summary.total.buildings)}</dd>
                    <dt>Opvarmet BBR-areal</dt><dd className="text-right font-medium tabular-nums">{numbers.format(summary.total.area)} m²</dd>
                    <dt>Udløbne mærker</dt><dd className="text-right font-medium tabular-nums">{numbers.format(summary.expired.reports)} rapporter / {numbers.format(summary.expired.buildings)} bygninger</dd>
                    <dt>Uden fundet mærke</dt><dd className="text-right font-medium tabular-nums">{numbers.format(summary.missing.buildings)} bygninger</dd>
                    <dt>Areal uden fundet mærke</dt><dd className="text-right font-medium tabular-nums">{numbers.format(summary.missing.area)} m²</dd>
                    <dt>Udløb frem til {shortDate(summary.deadline)}</dt><dd className="text-right font-medium tabular-nums">{numbers.format(summary.upcoming.reports)} rapporter</dd>
                    <dt>Bygninger med disse udløb</dt><dd className="text-right font-medium tabular-nums">{numbers.format(summary.upcoming.buildings)}</dd>
                    <dt>Areal med disse udløb</dt><dd className="text-right font-medium tabular-nums">{numbers.format(summary.upcoming.area)} m²</dd>
                  </dl>
                  <Button type="button" variant="secondary" size="sm" className="mt-3" onClick={() => {
                    if (!dirty || window.confirm('Åbn bygningsdata med ugemt kladde? Kladden bevares i denne fane.')) onInspect(selectedCvr)
                  }}>Se bygninger og nuværende firmaer</Button>
                  <p className="mt-3 text-xs leading-5 text-slate-600">Rapporter tælles én gang pr. kommune. Areal er screeningsgrundlag, ikke omsætning.
                    Firma på et energimærke dokumenterer ikke en aktuel relation.</p>
                </> : <p>{dataError ? 'Datagrundlaget kunne ikke hentes.' : 'Henter aktuelle kommunetal…'}</p>}
              </div>
            </div>
            <div className="flex shrink-0 items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-4 py-3">
              <span className="text-xs text-slate-600">{dirty ? 'Ugemt kladde' : 'Ingen ugemte ændringer'}</span>
              <Button type="submit" size="sm" disabled={!ready || !dirty}><Save size={14} /> Gem vurdering</Button>
            </div>
          </form>
        </Card>
      </div>
    </section>
  )
}
