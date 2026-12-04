import { useEffect, useMemo, useRef, useState } from 'react'
import { Download, Upload, Save, Search } from 'lucide-react'
import { Button, Card, Input, Select, cn } from './components/ui'
import { fetchDashboardAsset } from './dashboard-assets'
import {
  VISIT_CRITERIA, VISIT_STATUSES, emptyVisit, visitScore, visitReady,
  parseVisitEntries, importVisitCsv, csvCell,
  type VisitEntries, type VisitEntry, type summarizeVisitBuildings,
} from './visit-data'

type Municipality = { cvr: string; name: string }
type Summary = ReturnType<typeof summarizeVisitBuildings>
type Data = { asOf: string; generatedAt: string; scopes: Record<string, Record<string, Summary>> }
const STORAGE_KEY = 'kommunedashboard-visit-priority-v1'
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
  const [entries, setEntries] = useState<VisitEntries>({})
  const [selectedCvr, setSelectedCvr] = useState(municipalities[0].cvr)
  const [draft, setDraft] = useState<VisitEntry>(emptyVisit)
  const [dirty, setDirty] = useState(false)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [data, setData] = useState<Data | null>(null)
  const [dataError, setDataError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [pendingImport, setPendingImport] = useState<VisitEntries | null>(null)
  const storageRaw = useRef<string | null>(null)
  const cvrs = useMemo(() => municipalities.map((row) => row.cvr), [municipalities])
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY)
      const loaded = raw ? parseVisitEntries(JSON.parse(raw), cvrs) : {}
      storageRaw.current = raw
      setEntries(loaded)
      setDraft(loaded[cvrs[0]] ?? emptyVisit())
      setReady(true)
    } catch (reason: unknown) {
      setError(`${reason instanceof Error ? reason.message : 'Lokal fil kunne ikke læses'}. Intet overskrives. Kontrollér browserens lagring eller brug en anden browserprofil.`)
    }
  }, [cvrs])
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
    if (dirty && !window.confirm('Du har ugemte ændringer. Skift kommune uden at gemme?')) return
    setSelectedCvr(cvr); setDraft(entries[cvr] ?? emptyVisit()); setDirty(false); setNotice('')
  }
  const active = municipalities.find((row) => row.cvr === selectedCvr)!
  const summaries = data?.scopes[directory]
  const summary = summaries?.[selectedCvr]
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
  ))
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
    <section aria-label="Besøgsprioritering" className="flex flex-col gap-5">
      <Card className="p-5">
        <div className="flex items-start justify-between gap-6">
          <div className="max-w-3xl">
            <h2 className="text-lg font-semibold text-slate-950">Hvilke kommuner er et besøg værd?</h2>
            <p className="mt-2 text-sm leading-6 text-slate-600">
              Alle 98 kommuner · begrundet prioritering, ikke flest mulige besøg.
              Point 1–5 vurderes manuelt med vægte på 25/25/25/15/10 %. Ukendte forhold er
              <strong> ikke vurderet</strong>, ikke nul. En score er foreløbig, indtil hvert kriterium
              har dokumentation, en begrundelse, et mødeformål og en vurderingsdato.
            </p>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-2">
            <Button variant="secondary" size="sm" disabled={!ready} onClick={exportEntries}><Download size={14} /> Intern fil · del/backup</Button>
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 focus-within:outline-2 focus-within:outline-blue-600">
              <Upload size={14} /> Importér CSV / intern fil
              <input className="sr-only" type="file" accept=".csv,.json" disabled={!ready} aria-label="Importér prioriteringsfil"
                onChange={(event) => { const file = event.target.files?.[0]; if (file) void importFile(file); event.target.value = '' }} />
            </label>
            <Button variant="secondary" size="sm" disabled={!ready || !summaries || dirty} onClick={exportReport}><Download size={14} /> Eksportér liste til Excel (CSV)</Button>
          </div>
        </div>
        <p className="mt-4 border-t border-slate-200 pt-3 text-xs leading-5 text-slate-600">
          <strong>Kun lokalt i denne browserprofil.</strong> Vurderinger sendes ikke til GitHub eller en server
          og deles ikke automatisk med kollegaer. Brug en intern JSON-fil til overførsel og backup.
          Browserrydning kan slette data. CSV’en fra 2023 er inspiration; historiske arealer og
          prioriteringer erstatter aldrig de aktuelle dashboardtal. Brug ikke personfølsomme oplysninger.
        </p>
      </Card>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {notice && <p role="status" className="text-sm text-emerald-800">{notice}</p>}
      {pendingImport && <Card className="border-amber-300 p-4">
        <p className="text-sm text-slate-800">Import af {Object.keys(pendingImport).length} kommuner.
          {' '}{Object.keys(pendingImport).filter((cvr) => entries[cvr]).length} eksisterende vurderinger vil blive erstattet;
          øvrige kommuner bevares. En ugemt kladde vil blive kasseret ved import.</p>
        <div className="mt-3 flex gap-2">
          <Button size="sm" onClick={() => {
            const next = { ...entries, ...pendingImport }
            if (persist(next)) { setDraft(next[selectedCvr] ?? emptyVisit()); setDirty(false); setPendingImport(null); setNotice('Import gemt lokalt. Historiske CSV-point er fortsat foreløbige.') }
          }}>Bekræft import</Button>
          <Button variant="secondary" size="sm" onClick={() => setPendingImport(null)}>Annullér import</Button>
        </div>
      </Card>}
      {dataError ? <Card className="p-4"><p role="alert" className="text-sm text-red-700">{dataError}. Ingen potentialetal vises.</p>
        <Button variant="secondary" size="sm" className="mt-2" onClick={() => setAttempt((value) => value + 1)}>Hent datagrundlag igen</Button></Card>
        : !summaries && <p role="status" className="text-sm text-slate-600">Henter aktuelle kommunetal…</p>}
      <div className="grid grid-cols-[minmax(0,1fr)_480px] items-start gap-5">
        <Card className="overflow-hidden">
          <div className="border-b border-slate-200 p-4">
            <h3 className="font-semibold text-slate-950">Prioriteret kommuneliste</h3>
            <p className="mt-1 text-xs text-slate-600">{visible.length} af 98 kommuner · {ranked.filter((row) => visitReady(row.entry)).length} begrundede
              {' · '}{ranked.filter((row) => visitScore(row.entry) !== null).length} med fuld score. Lige scores deler rang.</p>
            <div className="mt-3 flex gap-3">
              <div className="relative flex-1"><Search size={14} className="absolute left-3 top-3 text-slate-500" />
                <Input className="w-full pl-9" aria-label="Søg prioriteret kommune eller ansvarlig" placeholder="Søg kommune eller ansvarlig" value={query} onChange={(event) => setQuery(event.target.value)} /></div>
              <Select aria-label="Filtrér besøgsprioritering" value={filter} onChange={(event) => setFilter(event.target.value)}>
                <option value="all">Alle kommuner</option><option value="ready">Begrundede</option><option value="unknown">Ikke vurderet</option>
                {VISIT_STATUSES.map((value) => <option key={value}>{value}</option>)}
              </Select>
            </div>
          </div>
          <div className="max-h-[850px] overflow-auto">
            <table aria-label="Prioriteret kommuneliste">
              <thead><tr><th>Rang</th><th>Kommune / begrundelse</th><th className="num">Score</th><th className="num">Udløb ≤ 24 mdr.</th></tr></thead>
              <tbody>{visible.map((row) => {
                const score = visitScore(row.entry)
                const rank = score === null ? '—' : ranked.filter((item) => (visitScore(item.entry) ?? -1) > score).length + 1
                return <tr key={row.cvr} className={cn(row.cvr === selectedCvr && 'selected-municipality')}>
                  <td>{rank}</td><td className="whitespace-normal">
                    <button type="button" className="rounded-sm font-semibold text-blue-700 hover:underline focus-visible:outline-2 focus-visible:outline-blue-600" aria-pressed={row.cvr === selectedCvr} onClick={() => select(row.cvr)}>{row.name}</button>
                    <p className="mt-1 text-[11px] text-slate-600">{row.entry.owner || 'Ansvarlig ikke valgt'} · {row.entry.status}</p>
                    <p className="mt-1 text-xs leading-5 text-slate-600">{row.entry.reason || 'Besøgsbegrundelse mangler'}</p>
                  </td><td className="num"><p className="font-semibold">{scoreLabel(row.entry)}</p>
                    <p className="mt-1 text-[11px] text-slate-600">{visitReady(row.entry) ? 'Begrundet' : score === null ? 'Afventer vurdering' : 'Foreløbig'}</p>
                  </td><td className="num">{row.summary ? numbers.format(row.summary.upcoming.reports) : '—'}</td>
                </tr>
              })}</tbody>
            </table>
            {!visible.length && <p className="p-6 text-sm text-slate-600">Ingen kommuner matcher de valgte filtre.</p>}
          </div>
        </Card>
        <Card className="p-5" aria-label="Kommunens besøgsplan">
          <h3 className="text-lg font-semibold text-slate-950">{active.name}</h3>
          <p className="mt-1 text-sm font-semibold text-emerald-800">{scoreLabel(draft)} · {visitReady(draft) ? 'Begrundet' : 'Foreløbig / ikke vurderet'}</p>
          {draft.source && <p className="mt-2 text-xs text-amber-800">{draft.source}</p>}
          {summary && <div className="mt-4 border-y border-slate-200 py-3 text-xs leading-6 text-slate-600">
            <p className="font-semibold text-slate-900">Datagrundlag pr. {shortDate(asOf)} · valgt areal og ejerskab</p>
            <p>{numbers.format(summary.total.buildings)} bygninger · {numbers.format(summary.total.area)} opvarmede m²</p>
            <p>Udløbet: {numbers.format(summary.expired.reports)} rapporter / {numbers.format(summary.expired.buildings)} bygninger</p>
            <p>Uden fundet mærke: {numbers.format(summary.missing.buildings)} bygninger / {numbers.format(summary.missing.area)} m²</p>
            <p>Udløb frem til {shortDate(summary.deadline)}: {numbers.format(summary.upcoming.reports)} rapporter / {numbers.format(summary.upcoming.buildings)} bygninger / {numbers.format(summary.upcoming.area)} m²</p>
            <Button variant="secondary" size="sm" className="mt-2" onClick={() => {
              if (!dirty || window.confirm('Åbn bygningsdata med ugemt kladde? Kladden bevares i denne fane.')) onInspect(selectedCvr)
            }}>Se bygninger og nuværende firmaer</Button>
          </div>}
          <p className="mt-3 text-xs leading-5 text-slate-600">1 = lavt, 3 = middel, 5 = højt. Dokumentér kilden og datoen.
            Areal er ikke omsætning; firma på et mærke er ikke bevis på en aktuel relation.
            Budgetter, renovering, EPBD, energistrategi og rejsetid skal vurderes særskilt.</p>
          <form className="mt-4 space-y-4" onSubmit={(event) => {
            event.preventDefault()
            try {
              const checked = parseVisitEntries({ schemaVersion: 1, entries: { [selectedCvr]: draft } }, cvrs)
              if (persist({ ...entries, ...checked })) { setDirty(false); setNotice(`${active.name} gemt lokalt.`) }
            } catch (reason: unknown) { setError(reason instanceof Error ? reason.message : 'Vurderingen kunne ikke gemmes') }
          }}>
            {VISIT_CRITERIA.map(({ key, label, weight }) => <fieldset key={key}>
              <legend className="mb-1 text-xs font-semibold text-slate-800">{label} · {weight} %</legend>
              <Select className="w-full" aria-label={`${label}: point`} value={draft.scores[key] ?? ''} onChange={(event) => change({ ...draft, scores: { ...draft.scores, [key]: event.target.value ? Number(event.target.value) : null } })}>
                <option value="">Ikke vurderet</option>{[1, 2, 3, 4, 5].map((score) => <option key={score} value={score}>{score} / 5</option>)}
              </Select>
              <textarea className="mt-2 w-full rounded-md border border-slate-300 px-3 py-2 text-xs focus:outline-2 focus:outline-blue-600" rows={2} maxLength={20000} aria-label={`${label}: dokumentation`}
                placeholder="Begrund vurderingen · kilde og dato" value={draft.evidence[key]} onChange={(event) => change({ ...draft, evidence: { ...draft.evidence, [key]: event.target.value } })} />
            </fieldset>)}
            {([['owner', 'Ansvarlig'], ['track', 'Spor / ydelse'], ['visitDate', 'Besøgsdato'], ['reviewedAt', 'Vurderet den']] as const).map(([key, label]) => <label key={key} className="block text-xs font-semibold text-slate-800">
              {label}<Input className="mt-1 w-full" type={key.endsWith('Date') || key === 'reviewedAt' ? 'date' : 'text'} maxLength={20000} value={draft[key]} onChange={(event) => change({ ...draft, [key]: event.target.value })} />
            </label>)}
            <label className="block text-xs font-semibold text-slate-800">Status<Select className="mt-1 w-full" value={draft.status} onChange={(event) => change({ ...draft, status: event.target.value as VisitEntry['status'] })}>{VISIT_STATUSES.map((status) => <option key={status}>{status}</option>)}</Select></label>
            {([['reason', 'Hvorfor besøge denne kommune?'], ['purpose', 'Konkret mødeformål'], ['nextStep', 'Næste skridt']] as const).map(([key, label]) => <label key={key} className="block text-xs font-semibold text-slate-800">
              {label}<textarea className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 font-normal focus:outline-2 focus:outline-blue-600" rows={3} maxLength={20000} value={draft[key]} onChange={(event) => change({ ...draft, [key]: event.target.value })} />
            </label>)}
            <div className="sticky bottom-0 flex items-center justify-between gap-3 border-t border-slate-200 bg-white py-3">
              <span className="text-xs text-slate-600">{dirty ? 'Ugemt kladde' : 'Ingen ugemte ændringer'}</span>
              <Button type="submit" size="sm" disabled={!ready || !dirty}><Save size={14} /> Gem vurdering</Button>
            </div>
          </form>
        </Card>
      </div>
    </section>
  )
}
