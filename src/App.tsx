import { useEffect, useMemo, useState } from 'react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import {
  Building2,
  CalendarClock,
  ChevronDown,
  CheckCircle2,
  CircleAlert,
  Download,
  ExternalLink,
  MapPin,
  Search,
} from 'lucide-react'
import { Badge, Button, Card, Input, Select, cn } from './components/ui'
import { fetchDashboardAsset } from './dashboard-assets'
import MunicipalityMap from './MunicipalityMap'
import MarketActivity from './MarketActivity'
import UpdateReport from './UpdateReport'
import PropertyList from './PropertyList'
import VisitPriority from './VisitPriority'
import { groupProperties, parsePropertySummaries } from './properties'
import dashboardJson from './data/dashboard-data.json'

const YEARS = [
  '2026', '2027', '2028', '2029', '2030', '2031',
  '2032', '2033', '2034', '2035', '2036', '2037',
] as const

type Year = typeof YEARS[number]
type Horizon = Year
type ChartBucket = Horizon | 'expired' | 'unlabelled'
type Bucket = 'expired' | Year
type Metric = Record<Bucket, number>
type SortKey = 'name' | 'selected' | 'share' | 'valid' | 'expired' | 'unlabelled'
type TableMode = 'year' | 'expired' | 'unlabelled'
type BuildingStatus = 'valid' | 'expired' | 'unlabelled'
type BuildingFilter = 'all' | BuildingStatus | Year
type ChartMetric = 'buildings' | 'area'
type AreaScope = 'current' | 'from60' | 'from60to250'
type OwnershipScope = 'direct' | 'withCoowners'
type CompanyExpiry = Record<Bucket | 'later', number>

type BuildingRecord = {
  municipalityCode: string
  ownershipType?: 'direct' | 'co-owner'
  primaryOwner?: string
  address: string
  postalCode: string
  bfe: string
  buildingNumber: string
  area: number
  energyLabel: string
  validTo: string
  reportUrl: string
  companyName?: string
  status: BuildingStatus
}

type MunicipalityBuildingData = {
  schemaVersion: number
  asOf: string
  municipality: { name: string; cvr: string }
  buildings: BuildingRecord[]
}

type Municipality = {
  name: string
  cvr: string
  municipalityCode: string
  metrics: {
    labels: Metric
    buildings: Metric
    area: Metric
  }
  unlabelled: { buildings: number; area: number }
  missingLabel: { buildings: number; area: number }
  eligibleBuildings: number
  validLabelBuildings: number
}

type CompanyMunicipality = {
  name: string
  cvr: string
  reports: number
  buildings: number
  area: number
}

type CompanyRecord = {
  name: string
  reports: number
  buildings: number
  area: number
  expiry: CompanyExpiry
  municipalities: CompanyMunicipality[]
}

type CompanyAnalysis = {
  totalReports: number
  attributedReports: number
  attributedBuildings: number
  attributedArea: number
  companies: CompanyRecord[]
}

type DashboardScope = {
  totals: {
    labels: Metric
    buildings: Metric
    area: Metric
  }
  totalsMissingLabel: { buildings: number; area: number }
  municipalities: Municipality[]
  companyAnalysis?: CompanyAnalysis
  quality: {
    municipalityCount: number
    uniqueEnergyLabels: number
    inventoryBuildings: number
    municipalInventoryBuildings: number
    exemptUseCodeBuildings: number
    outsidePublicAreaThresholdBuildings: number
    noHeatingInstallationBuildings: number
    protectedBuildings: number
    coOwnedBuildings?: number
    availableCoOwnedBuildings?: number
    expandedAreaScopeBuildings?: number
    addedAreaScopeBuildings?: number
    sourceLabelFallbackBuildings?: number
    unmatchedEnergyLabels?: number
    unmatchedGeographicEnergyLabels?: number
  }
}

type DashboardScopeVariant = DashboardScope & {
  minimumArea?: number
  maximumAddedArea?: number
  maximumArea?: number
  includeCoOwners?: boolean
}

type DashboardData = DashboardScope & {
  schemaVersion: number
  generatedAt: string
  asOf: string
  source: string
  years: Year[]
  coOwnedScope?: DashboardScopeVariant
  expandedAreaScope?: DashboardScopeVariant
  expandedAreaAndCoOwnedScope?: DashboardScopeVariant
  area60To250Scope?: DashboardScopeVariant
  area60To250AndCoOwnedScope?: DashboardScopeVariant
}

const dashboard = dashboardJson as DashboardData
const DASHBOARD_SCOPES: Record<AreaScope, Record<OwnershipScope, DashboardScope | undefined>> = {
  current: { direct: dashboard, withCoowners: dashboard.coOwnedScope },
  from60: {
    direct: dashboard.expandedAreaScope,
    withCoowners: dashboard.expandedAreaAndCoOwnedScope,
  },
  from60to250: {
    direct: dashboard.area60To250Scope,
    withCoowners: dashboard.area60To250AndCoOwnedScope,
  },
}
const AREA_SCOPE_LABELS: Record<AreaScope, string> = {
  current: 'Over 250 m²',
  from60: 'Fra 60 m²',
  from60to250: '60–250 m²',
}
const AREA_SCOPE_OPTIONS = [
  ['current', AREA_SCOPE_LABELS.current],
  ['from60', AREA_SCOPE_LABELS.from60],
  ['from60to250', AREA_SCOPE_LABELS.from60to250],
] as const
const EMPTY_COMPANIES: CompanyRecord[] = []
const numberFormat = new Intl.NumberFormat('da-DK', { maximumFractionDigits: 0 })
const compactFormat = new Intl.NumberFormat('da-DK', { notation: 'compact', maximumFractionDigits: 1 })
const percentageFormat = new Intl.NumberFormat('da-DK', { style: 'percent', maximumFractionDigits: 1 })
const dateFormat = new Intl.DateTimeFormat('da-DK', { day: 'numeric', month: 'long', year: 'numeric' })
const updateDateFormat = new Intl.DateTimeFormat('da-DK', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'Europe/Copenhagen',
})
const shortDateFormat = new Intl.DateTimeFormat('da-DK')
const BUILDING_PAGE_SIZE = 100

const horizonLabels: Record<Horizon, string> = {
  '2026': 'Udløber i 2026',
  '2027': 'Udløber i 2027',
  '2028': 'Udløber i 2028',
  '2029': 'Udløber i 2029',
  '2030': 'Udløber i 2030',
  '2031': 'Udløber i 2031',
  '2032': 'Udløber i 2032',
  '2033': 'Udløber i 2033',
  '2034': 'Udløber i 2034',
  '2035': 'Udløber i 2035',
  '2036': 'Udløber i 2036',
  '2037': 'Udløber i 2037',
}

const chartColors: Record<Horizon, string> = {
  '2026': '#f97316',
  '2027': '#eab308',
  '2028': '#65a30d',
  '2029': '#16a34a',
  '2030': '#059669',
  '2031': '#0d9488',
  '2032': '#0891b2',
  '2033': '#0284c7',
  '2034': '#2563eb',
  '2035': '#4f46e5',
  '2036': '#7c3aed',
  '2037': '#9333ea',
}

function valueFor(row: Municipality, horizon: Horizon) {
  return row.metrics.buildings[horizon]
}

function shareFor(row: Municipality, horizon: Horizon) {
  return row.eligibleBuildings === 0
    ? 0
    : valueFor(row, horizon) / row.eligibleBuildings
}

function expiredFor(row: Municipality) {
  return row.metrics.buildings.expired
}

function unlabelledFor(row: Municipality) {
  return row.unlabelled.buildings
}

function formatArea(value: number) {
  return `${numberFormat.format(value)} m²`
}

function formatExpiryDate(value: string) {
  return value ? shortDateFormat.format(new Date(`${value}T12:00:00`)) : '—'
}

function buildingMatchesFilter(building: Pick<BuildingRecord, 'status' | 'validTo'>, filter: BuildingFilter) {
  if (filter === 'all') return true
  if (filter === 'valid' || filter === 'expired' || filter === 'unlabelled') {
    return building.status === filter
  }
  return building.status === 'valid' && building.validTo.startsWith(filter)
}

async function downloadMunicipalityExport(
  municipality: Municipality,
  areaScope: AreaScope,
  ownershipScope: OwnershipScope,
) {
  const directory = scopeDirectory('exports', areaScope, ownershipScope)
  const response = await fetchDashboardAsset(`${directory}/${municipality.cvr}.xlsx`)
  if (!response.ok) throw new Error(`Excel-udtrækket kunne ikke hentes (${response.status})`)
  const url = URL.createObjectURL(await response.blob())
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `${municipality.name.toLocaleLowerCase('da-DK').replaceAll(' ', '-')}-bygninger.xlsx`
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

function scopeDirectory(
  base: 'buildings' | 'exports',
  areaScope: AreaScope,
  ownershipScope: OwnershipScope,
) {
  const areaSuffix = areaScope === 'from60' ? '-from-60'
    : areaScope === 'from60to250' ? '-60-250' : ''
  const ownershipSuffix = ownershipScope === 'withCoowners' ? '-with-coowners' : ''
  return `${base}${areaSuffix}${ownershipSuffix}`
}

function downloadCsv(
  rows: Municipality[],
  areaScope: AreaScope,
  ownershipScope: OwnershipScope,
  entityMode: 'buildings' | 'properties',
) {
  const header = ['Kommune', 'CVR', 'Kommunekode', 'Enhed', ...YEARS]
  const lines = rows.map((row) => [
    row.name,
    row.cvr,
    row.municipalityCode,
    entityMode === 'properties' ? 'Ejendomme (adressegrupper)' : 'Bygninger',
    ...YEARS.map((year) => row.metrics.buildings[year]),
  ].map((value) => `"${String(value).replaceAll('"', '""')}"`).join(';'))
  const blob = new Blob([`\uFEFF${[header.join(';'), ...lines].join('\n')}`], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  const scopeSuffix = areaScope === 'from60' ? '-fra-60-m2'
    : areaScope === 'from60to250' ? '-60-250-m2' : '-over-250-m2'
  const ownershipSuffix = ownershipScope === 'withCoowners'
    ? '-med-medejerskab'
    : '-direkte-ejerskab'
  anchor.download = `udloebsplan-${entityMode === 'properties' ? 'ejendomme' : 'bygninger'}${scopeSuffix}${ownershipSuffix}-${dashboard.asOf}.csv`
  anchor.click()
  URL.revokeObjectURL(url)
}

export default function App() {
  const [view, setView] = useState<'overview' | 'map' | 'market' | 'visits'>('overview')
  const [visitsOpened, setVisitsOpened] = useState(false)
  const [horizon, setHorizon] = useState<Horizon>('2026')
  const [areaScope, setAreaScope] = useState<AreaScope>('current')
  const [ownershipScope, setOwnershipScope] = useState<OwnershipScope>('direct')
  const [query, setQuery] = useState('')
  const [sortKey, setSortKey] = useState<SortKey>('selected')
  const [sortDescending, setSortDescending] = useState(true)
  const [selectedCvr, setSelectedCvr] = useState<string | null>(null)
  const [tableMode, setTableMode] = useState<TableMode>('year')
  const [chartMetric, setChartMetric] = useState<ChartMetric>('buildings')
  const [entityMode, setEntityMode] = useState<'buildings' | 'properties'>('buildings')
  const [propertyPayload, setPropertyPayload] = useState<unknown>(null)
  const [propertyError, setPropertyError] = useState<string | null>(null)
  const [propertyRetry, setPropertyRetry] = useState(0)
  const [buildingRows, setBuildingRows] = useState<BuildingRecord[]>([])
  const [buildingQuery, setBuildingQuery] = useState('')
  const [buildingCompanyFilter, setBuildingCompanyFilter] = useState('')
  const [buildingFilter, setBuildingFilter] = useState<BuildingFilter>('2026')
  const [visibleBuildingCount, setVisibleBuildingCount] = useState(BUILDING_PAGE_SIZE)
  const [buildingLoading, setBuildingLoading] = useState(false)
  const [buildingError, setBuildingError] = useState<string | null>(null)
  const [exportLoading, setExportLoading] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)
  const expandedAreaScope = dashboard.expandedAreaScope
  const activeDashboard = DASHBOARD_SCOPES[areaScope][ownershipScope] ?? dashboard
  const buildingDataDirectory = scopeDirectory('buildings', areaScope, ownershipScope)
  const propertyData = useMemo(() => {
    if (!propertyPayload) return null
    try {
      return { rows: parsePropertySummaries(propertyPayload, {
        asOf: dashboard.asOf, generatedAt: dashboard.generatedAt,
        directory: buildingDataDirectory,
        cvrs: activeDashboard.municipalities.map((row) => row.cvr),
      }), error: null }
    } catch (error: unknown) {
      return { rows: null, error: error instanceof Error ? error.message : 'Ejendomsdata kunne ikke læses' }
    }
  }, [activeDashboard, buildingDataDirectory, propertyPayload])
  const propertyMode = entityMode === 'properties' && view === 'overview'
  const countDataReady = !propertyMode || Boolean(propertyData?.rows)
  const unitLabel = propertyMode ? 'ejendomme' : 'bygninger'
  const formatUnits = (value: number) => `${numberFormat.format(value)} ${unitLabel}`
  const municipalities = useMemo(() => activeDashboard.municipalities.map((row) => {
    const property = propertyMode ? propertyData?.rows?.[row.cvr] : null
    if (!property) return row
    const counts = { ...row.metrics.buildings }
    counts.expired = property.expired
    for (const year of YEARS) counts[year] = property.expiry[year] ?? 0
    return {
      ...row, metrics: { ...row.metrics, buildings: counts },
      unlabelled: { ...row.unlabelled, buildings: property.unlabelled },
      missingLabel: { ...row.missingLabel, buildings: property.expired + property.unlabelled },
      eligibleBuildings: property.total, validLabelBuildings: property.valid,
    }
  }), [activeDashboard, propertyData, propertyMode])
  const companyAnalysis = activeDashboard.companyAnalysis
  const companies = companyAnalysis?.companies ?? EMPTY_COMPANIES
  const [companyQuery, setCompanyQuery] = useState('')
  const [selectedCompanyName, setSelectedCompanyName] = useState(
    companies[0]?.name ?? '',
  )
  const totals = useMemo(() => {
    const counts = { ...activeDashboard.totals.buildings }
    for (const bucket of ['expired', ...YEARS] as const) {
      counts[bucket] = municipalities.reduce((sum, row) => sum + row.metrics.buildings[bucket], 0)
    }
    return counts
  }, [activeDashboard, municipalities])
  const selectedMunicipality = municipalities.find((row) => row.cvr === selectedCvr)
  const summaryBuildings = selectedMunicipality?.metrics.buildings ?? totals
  const chartMetrics = selectedMunicipality?.metrics[chartMetric]
    ?? (chartMetric === 'buildings' ? totals : activeDashboard.totals.area)

  useEffect(() => {
    if (!propertyMode || propertyPayload) return
    const controller = new AbortController()
    setPropertyError(null)
    fetchDashboardAsset('property-summary.json', { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error(`Ejendomsdata kunne ikke hentes (${response.status})`)
        return response.json() as Promise<unknown>
      })
      .then(setPropertyPayload)
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        setPropertyError(error instanceof Error ? error.message : 'Ejendomsdata kunne ikke hentes')
      })
    return () => controller.abort()
  }, [propertyMode, propertyPayload, propertyRetry])

  useEffect(() => {
    if (!selectedCvr) {
      setBuildingRows([])
      setBuildingError(null)
      setBuildingLoading(false)
      return
    }

    const controller = new AbortController()
    setBuildingRows([])
    setBuildingLoading(true)
    setBuildingError(null)
    fetchDashboardAsset(`${buildingDataDirectory}/${selectedCvr}.json`, {
      signal: controller.signal,
    })
      .then((response) => {
        if (!response.ok) {
          throw new Error(`Bygningsdata kunne ikke hentes (${response.status})`)
        }
        return response.json() as Promise<MunicipalityBuildingData>
      })
      .then((payload) => setBuildingRows(payload.buildings))
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') return
        setBuildingRows([])
        setBuildingError(
          error instanceof Error ? error.message : 'Bygningsdata kunne ikke hentes',
        )
      })
      .finally(() => {
        if (!controller.signal.aborted) setBuildingLoading(false)
      })

    return () => controller.abort()
  }, [buildingDataDirectory, selectedCvr])

  useEffect(() => {
    setVisibleBuildingCount(BUILDING_PAGE_SIZE)
  }, [
    areaScope,
    buildingCompanyFilter,
    buildingFilter,
    buildingQuery,
    ownershipScope,
    selectedCvr,
    entityMode,
  ])

  useEffect(() => {
    if (companies.some((company) => company.name === selectedCompanyName)) return
    setSelectedCompanyName(companies[0]?.name ?? '')
  }, [companies, selectedCompanyName])

  const selectMunicipality = (cvr: string | null, companyName = '') => {
    setSelectedCvr(cvr)
    setBuildingCompanyFilter(companyName)
    setBuildingQuery('')
    if (companyName) setBuildingFilter('all')
  }

  const selectHorizon = (value: Horizon) => {
    setHorizon(value)
    setTableMode('year')
    setBuildingFilter(value)
    setSortKey('selected')
    setSortDescending(true)
  }

  const selectExpiredLabels = () => {
    setTableMode('expired')
    setBuildingFilter('expired')
    setSortKey('expired')
    setSortDescending(true)
  }

  const selectUnlabelled = () => {
    setTableMode('unlabelled')
    setBuildingFilter('unlabelled')
    setSortKey('unlabelled')
    setSortDescending(true)
  }

  const filteredRows = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase('da-DK')
    return municipalities
      .filter((row) => {
        const matchesQuery = !normalizedQuery
          || row.name.toLocaleLowerCase('da-DK').includes(normalizedQuery)
          || row.cvr.includes(normalizedQuery)
        const hasRelevantBuildings = tableMode === 'expired'
          ? expiredFor(row) > 0
          : tableMode === 'unlabelled'
            ? unlabelledFor(row) > 0
            : valueFor(row, horizon) > 0
        return matchesQuery && hasRelevantBuildings
      })
      .sort((a, b) => {
        let result = 0
        if (sortKey === 'name') result = a.name.localeCompare(b.name, 'da')
        if (sortKey === 'selected') result = valueFor(a, horizon) - valueFor(b, horizon)
        if (sortKey === 'share') result = shareFor(a, horizon) - shareFor(b, horizon)
        if (sortKey === 'valid') result = a.validLabelBuildings - b.validLabelBuildings
        if (sortKey === 'expired') result = expiredFor(a) - expiredFor(b)
        if (sortKey === 'unlabelled') result = unlabelledFor(a) - unlabelledFor(b)
        return sortDescending ? -result : result
      })
  }, [horizon, municipalities, query, sortDescending, sortKey, tableMode])

  const filteredBuildingRows = useMemo(() => {
    const normalizedQuery = buildingQuery.trim().toLocaleLowerCase('da-DK')
    return buildingRows.filter((building) => {
      if (buildingCompanyFilter && building.companyName !== buildingCompanyFilter) {
        return false
      }
      if (!buildingMatchesFilter(building, buildingFilter)) return false
      if (!normalizedQuery) return true
      return [
        building.address,
        building.postalCode,
        building.bfe,
        building.buildingNumber,
        building.energyLabel,
        building.companyName ?? '',
        building.primaryOwner ?? '',
      ].some((value) => value.toLocaleLowerCase('da-DK').includes(normalizedQuery))
    })
  }, [buildingCompanyFilter, buildingFilter, buildingQuery, buildingRows])

  const propertyRows = useMemo(() => groupProperties(buildingRows), [buildingRows])
  const filteredPropertyRows = useMemo(() => {
    const normalizedQuery = buildingQuery.trim().toLocaleLowerCase('da-DK')
    return propertyRows.filter((property) => (
      buildingMatchesFilter(property, buildingFilter)
      && property.buildings.some((building) => (
        (!buildingCompanyFilter || building.companyName === buildingCompanyFilter)
        && (!normalizedQuery || [
          building.address, building.postalCode, building.bfe, building.buildingNumber,
          building.energyLabel, building.companyName ?? '', building.primaryOwner ?? '',
        ].some((value) => value.toLocaleLowerCase('da-DK').includes(normalizedQuery)))
      ))
    ))
  }, [propertyRows, buildingCompanyFilter, buildingFilter, buildingQuery])
  const filteredUnitCount = propertyMode ? filteredPropertyRows.length : filteredBuildingRows.length
  const totalUnitCount = propertyMode ? propertyRows.length : buildingRows.length

  const companySummary = useMemo(() => {
    const companies = new Map<string, { reports: Set<string>; buildings: number }>()
    buildingRows.forEach((building) => {
      if (!building.companyName || !building.energyLabel) return
      const current = companies.get(building.companyName) ?? {
        reports: new Set<string>(),
        buildings: 0,
      }
      current.reports.add(building.energyLabel)
      current.buildings += 1
      companies.set(building.companyName, current)
    })
    return Array.from(companies, ([name, values]) => ({
      name,
      reports: values.reports.size,
      buildings: values.buildings,
    })).sort((a, b) => (
      b.reports - a.reports
      || b.buildings - a.buildings
      || a.name.localeCompare(b.name, 'da')
    ))
  }, [buildingRows])

  const filteredCompanies = useMemo(() => {
    const normalizedQuery = companyQuery.trim().toLocaleLowerCase('da-DK')
    if (!normalizedQuery) return companies
    return companies.filter((company) => (
      company.name.toLocaleLowerCase('da-DK').includes(normalizedQuery)
      || company.municipalities.some((municipality) => (
        municipality.name.toLocaleLowerCase('da-DK').includes(normalizedQuery)
      ))
    ))
  }, [companies, companyQuery])

  const selectedCompany = companies.find(
    (company) => company.name === selectedCompanyName,
  ) ?? companies[0]
  const selectedCompanyShare = selectedCompany && companyAnalysis?.attributedReports
    ? selectedCompany.reports / companyAnalysis.attributedReports
    : 0
  const companyExpiryData = selectedCompany
    ? [
        {
          name: 'Udløbet',
          value: selectedCompany.expiry.expired,
          color: '#ea580c',
        },
        ...YEARS.map((year) => ({
          name: year,
          value: selectedCompany.expiry[year],
          color: chartColors[year],
        })),
        {
          name: 'Efter 2037',
          value: selectedCompany.expiry.later,
          color: '#64748b',
        },
      ].filter((item) => item.value > 0)
    : []

  const totalUnlabelledBuildings = municipalities.reduce(
    (sum, row) => sum + unlabelledFor(row),
    0,
  )
  const totalUnlabelledChartValue = municipalities.reduce(
    (sum, row) => sum + row.unlabelled[chartMetric],
    0,
  )
  const chartMetricLabel = chartMetric === 'buildings'
    ? `antal ${unitLabel}`
    : 'samlet opvarmet BBR-areal'
  const formatChartValue = chartMetric === 'buildings'
    ? formatUnits
    : formatArea
  const timelineData: Array<{
    name: string
    bucket: ChartBucket
    value: number
    color: string
  }> = [
    ...YEARS.map((bucket) => ({
      name: bucket,
      bucket,
      value: chartMetrics[bucket],
      color: tableMode === 'year' && bucket === horizon ? '#0f172a' : chartColors[bucket],
    })),
    {
      name: 'Udløbet',
      bucket: 'expired',
      value: chartMetrics.expired,
      color: tableMode === 'expired' ? '#0f172a' : '#ea580c',
    },
    {
      name: 'Mangler',
      bucket: 'unlabelled',
      value: selectedMunicipality
        ? selectedMunicipality.unlabelled[chartMetric]
        : totalUnlabelledChartValue,
      color: tableMode === 'unlabelled' ? '#0f172a' : '#dc2626',
    },
  ]

  const affectedMunicipalities = municipalities.filter(
    (row) => valueFor(row, horizon) > 0,
  ).length
  const municipalitiesWithExpiredLabels = municipalities.filter(
    (row) => expiredFor(row) > 0,
  ).length
  const municipalitiesWithoutLabels = municipalities.filter(
    (row) => unlabelledFor(row) > 0,
  ).length
  const nextPeak = YEARS.reduce((best, year) => (
    summaryBuildings[year] > summaryBuildings[best]
      ? year
      : best
  ), YEARS[0])
  const hasUpcomingExpiry = summaryBuildings[nextPeak] > 0
  const sourceDate = dateFormat.format(new Date(`${dashboard.asOf}T12:00:00`))
  const lastUpdated = updateDateFormat.format(new Date(dashboard.generatedAt))
  const selectedLabel = tableMode === 'expired'
    ? 'Udløbet mærke'
    : tableMode === 'unlabelled'
      ? 'Mangler mærke'
      : horizonLabels[horizon]
  const tableTitle = tableMode === 'expired'
    ? `Kommuner med ${unitLabel}, hvor energimærket er udløbet`
    : tableMode === 'unlabelled'
      ? `Kommuner med ${unitLabel} uden fundet energimærke`
      : 'Kommuner med udløb i den valgte periode'
  const tableSummary = tableMode === 'expired'
    ? `${municipalitiesWithExpiredLabels} kommuner · ${formatUnits(totals.expired)} · mærket er udløbet`
    : tableMode === 'unlabelled'
      ? `${municipalitiesWithoutLabels} kommuner · ${formatUnits(totalUnlabelledBuildings)} · intet mærke fundet`
      : `${affectedMunicipalities} kommuner · ${formatUnits(totals[horizon])} · Andel af ${unitLabel} i det valgte scenarie`
  const areaScopeLabel = AREA_SCOPE_LABELS[areaScope]
  const ownershipScopeLabel = ownershipScope === 'withCoowners'
    ? 'Direkte ejer og medejer'
    : 'Kun direkte ejer'
  const addedAreaScopeBuildings = dashboard.quality.addedAreaScopeBuildings
    ?? Math.max(
      0,
      (expandedAreaScope?.quality.inventoryBuildings ?? dashboard.quality.inventoryBuildings)
        - dashboard.quality.inventoryBuildings,
    )

  const setSort = (key: SortKey) => {
    if (sortKey === key) setSortDescending((value) => !value)
    else {
      setSortKey(key)
      setSortDescending(key !== 'name')
    }
  }

  return (
    <div className={cn('min-h-screen bg-slate-50 text-slate-800', view === 'visits' && 'flex h-dvh flex-col overflow-hidden')}>
      <header className="shrink-0 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-[1500px] flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-600 text-white shadow-sm">
              <Building2 size={18} />
            </div>
            <div>
              <div className="text-sm font-semibold text-slate-950">Kommunedashboard</div>
              <div className="text-[11px] text-slate-500">Planlægning af bygningers energimærker</div>
            </div>
          </div>
          <aside aria-label="Dataopdatering" className="flex max-w-full items-start gap-1.5 text-[11px] leading-4 text-slate-600 sm:ml-auto">
            <CalendarClock size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
            <div className="sm:text-right">
              <p className="font-medium text-slate-800">
                {view === 'market' ? 'Kommunedata sidst opdateret: ' : 'Data sidst opdateret: '}
                <time dateTime={dashboard.generatedAt}>{lastUpdated}</time> (dansk tid)
              </p>
              <p>Opdatering planlagt den 1. og 15. i hver måned.</p>
            </div>
          </aside>
        </div>
      </header>

      <main className={cn('mx-auto flex w-full max-w-[1500px] flex-col', view === 'visits' ? 'min-h-0 flex-1 gap-2 p-3' : 'gap-5 p-4 sm:p-6')}>
        {view !== 'visits' && <section className="overflow-hidden rounded-2xl bg-slate-950 text-white shadow-sm">
          <div className="relative px-5 py-6 sm:px-7">
            <div className="absolute inset-y-0 right-0 hidden w-1/3 bg-[radial-gradient(circle_at_center,rgba(37,99,235,0.35),transparent_70%)] lg:block" />
            <div className="relative flex flex-col justify-between gap-5 lg:flex-row lg:items-end">
              <div>
                <div className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-blue-300">
                  <MapPin size={14} /> {view === 'market' ? 'National markedsaktivitet' : 'National udløbsplan'}
                </div>
                <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{view === 'market' ? 'Aktiviteten på energimærkningsmarkedet' : 'Hvornår udløber bygningernes energimærker?'}</h1>
                <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-300">
                  {view === 'market'
                    ? 'Følg firmaernes fundne energimærker måned for måned siden januar 2025 — på tværs af ejerskab og bygningstyper.'
                    : view === 'map'
                    ? 'Se kommunernes energimærker på Danmarkskortet, og vælg en kommune for at undersøge dens bygninger.'
                    : 'Klik på et år og se de kommuner, der har flest bygninger, hvor energimærket udløber.'}
                </p>
              </div>
              <div className={view === 'market' ? 'hidden' : 'flex flex-wrap items-center gap-2'}>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!countDataReady}
                  onClick={() => downloadCsv(
                    filteredRows,
                    areaScope,
                    ownershipScope,
                    propertyMode ? 'properties' : 'buildings',
                  )}
                >
                  <Download size={14} /> Eksportér plan
                </Button>
              </div>
            </div>
          </div>
        </section>}

        <nav aria-label="Dashboardvisning" className="flex shrink-0 gap-1 border-b border-slate-200">
          {([['overview', 'Oversigt'], ['map', 'Kort'], ['market', 'Markedsaktivitet'], ['visits', 'Besøgsprioritering']] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={view === value}
              onClick={() => { setView(value); if (value === 'visits') setVisitsOpened(true) }}
              className={cn(
                'border-b-2 px-5 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600',
                view === 'visits' ? 'py-2' : 'py-3',
                view === value ? 'border-blue-600 text-blue-700' : 'border-transparent text-slate-600 hover:text-slate-950',
              )}
            >{label}</button>
          ))}
        </nav>

        {view !== 'market' && <section
          className={cn('flex shrink-0 flex-col rounded-xl border border-slate-200 bg-white',
            view === 'visits' ? 'px-3 py-1' : 'gap-4 px-4 py-4 shadow-sm')}
          aria-label={view === 'visits' ? 'Afgrænsning af prioriteringsgrundlag' : undefined}
          aria-labelledby={view === 'visits' ? undefined : 'scope-title'}
        >
          <div className="max-w-4xl" hidden={view === 'visits'}>
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="scope-title" className="text-sm font-semibold text-slate-950">
                Afgrænsning
              </h2>
              <Badge color="amber">Muligt scenarie fra november</Badge>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Se de {numberFormat.format(addedAreaScopeBuildings)} direkte ejede bygninger
              med 60–250 m² opvarmet BBR-areal separat eller sammen med de større bygninger.
              Medejerskab kan tilvælges uafhængigt.
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-3 lg:flex-nowrap lg:gap-6">
            {view === 'overview' && <ScopeControl
              label="Optælling"
              ariaLabel="Vælg mellem bygninger og ejendomme"
              value={entityMode}
              options={[['buildings', 'Bygninger'], ['properties', 'Ejendomme']]}
              onChange={(value) => setEntityMode(value as 'buildings' | 'properties')}
            />}
            <ScopeControl
              label={view === 'visits' ? 'Opvarmet areal' : 'Opvarmet BBR-areal'}
              compact={view === 'visits'}
              ariaLabel="Vælg interval for opvarmet BBR-areal"
              value={areaScope}
              options={AREA_SCOPE_OPTIONS}
              onChange={(value) => setAreaScope(value as AreaScope)}
              disabledValues={AREA_SCOPE_OPTIONS
                .filter(([value]) => !DASHBOARD_SCOPES[value][ownershipScope])
                .map(([value]) => value)}
            />
            <ScopeControl
              label="Ejerskab"
              compact={view === 'visits'}
              ariaLabel="Vælg ejerskab"
              value={ownershipScope}
              options={[
                ['direct', 'Direkte ejer'],
                ['withCoowners', 'Inkl. medejerskab'],
              ]}
              onChange={(value) => setOwnershipScope(value as OwnershipScope)}
              disabledValues={DASHBOARD_SCOPES[areaScope].withCoowners ? [] : ['withCoowners']}
            />
          </div>
        </section>}

        {view === 'overview' && propertyMode && (
          <section aria-label="Sådan tælles ejendomme" className="text-sm leading-6 text-slate-600">
            <p><strong>Ejendomme = adressegrupper.</strong> Bygninger med samme adresse og postnummer
              samles inden for hver kommune og den valgte afgrænsning — ikke efter juridisk BFE-ejendom.
              Hver adresse tælles én gang: først under Mangler, hvis en bygning mangler mærke,
              ellers Udløbet, hvis et mærke er udløbet, ellers ved det tidligste gyldige udløb.
              Ukendte adresser holdes adskilt.</p>
            <p className="mt-1 text-xs">Valget gælder nøgletal, antal i grafen, kommuneoversigt,
              ejendomsliste og CSV-plan. Arealgraf, kort, ændringsrapport, firmaanalyse og Excel
              viser fortsat bygningernes data.</p>
            {!countDataReady && (propertyError || propertyData?.error
              ? <div role="alert" className="mt-2 text-red-700">
                  {propertyError || propertyData?.error}.{' '}
                  <Button variant="secondary" size="sm" onClick={() => {
                    setPropertyPayload(null)
                    setPropertyRetry((value) => value + 1)
                  }}>Prøv igen</Button>
                </div>
              : <p role="status" className="mt-2">Henter ejendomsoptælling…</p>)}
          </section>
        )}

        {view === 'market' && <MarketActivity />}
        {visitsOpened && <div hidden={view !== 'visits'} className={view === 'visits' ? 'min-h-0 flex-1' : undefined}>
          <VisitPriority municipalities={dashboard.municipalities} directory={buildingDataDirectory}
            asOf={dashboard.asOf} generatedAt={dashboard.generatedAt} onInspect={(cvr) => {
              selectMunicipality(cvr)
              setBuildingFilter('all')
              setView('overview')
            }} />
        </div>}

        {view === 'map' && (
          <MunicipalityMap
            municipalities={activeDashboard.municipalities}
            selectedCvr={selectedCvr}
            directory={buildingDataDirectory}
            asOf={dashboard.asOf}
            generatedAt={dashboard.generatedAt}
            onSelect={selectMunicipality}
            onBuildings={() => {
              setBuildingFilter('all')
              setBuildingCompanyFilter('')
              setBuildingQuery('')
              setView('overview')
              requestAnimationFrame(() => document.getElementById('bygningsliste')?.scrollIntoView({ block: 'start' }))
            }}
          />
        )}

        <div hidden={view !== 'overview' || !countDataReady} className={view === 'overview' ? 'flex flex-col gap-5' : undefined}>
        <section
          aria-label={selectedMunicipality
            ? `Nøgletal for ${selectedMunicipality.name}`
            : 'Nøgletal for alle kommuner'}
          className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5"
        >
          <DeadlineCard
            icon={<CalendarClock size={18} />}
            label="Udløber i 2026"
            value={formatUnits(summaryBuildings['2026'])}
            note={selectedMunicipality?.name
              ?? `${municipalities.filter((row) => row.metrics.buildings['2026'] > 0).length} kommuner`}
            tone="orange"
            active={tableMode === 'year' && horizon === '2026'}
            onClick={() => selectHorizon('2026')}
          />
          <DeadlineCard
            icon={<CalendarClock size={18} />}
            label="Udløber i 2027"
            value={formatUnits(summaryBuildings['2027'])}
            note={selectedMunicipality?.name
              ?? `${municipalities.filter((row) => row.metrics.buildings['2027'] > 0).length} kommuner`}
            tone="yellow"
            active={tableMode === 'year' && horizon === '2027'}
            onClick={() => selectHorizon('2027')}
          />
          <DeadlineCard
            icon={<CheckCircle2 size={18} />}
            label="Største kommende år"
            value={hasUpcomingExpiry
              ? `${nextPeak} · ${numberFormat.format(summaryBuildings[nextPeak])}`
              : 'Ingen udløb'}
            note={hasUpcomingExpiry
              ? selectedMunicipality?.name ?? `${unitLabel}, hvor energimærket udløber`
              : `${selectedMunicipality ? `${selectedMunicipality.name} · ` : ''}2026–2037`}
            tone="green"
            active={hasUpcomingExpiry && tableMode === 'year' && horizon === nextPeak}
            disabled={!hasUpcomingExpiry}
            onClick={() => selectHorizon(nextPeak)}
          />
          <DeadlineCard
            icon={<CalendarClock size={18} />}
            label="Udløbet mærke"
            value={formatUnits(summaryBuildings.expired)}
            note={selectedMunicipality?.name ?? `${municipalitiesWithExpiredLabels} kommuner`}
            tone="orange"
            active={tableMode === 'expired'}
            onClick={selectExpiredLabels}
          />
          <DeadlineCard
            icon={<CircleAlert size={18} />}
            label="Mangler mærke"
            value={formatUnits(selectedMunicipality
              ? unlabelledFor(selectedMunicipality)
              : totalUnlabelledBuildings)}
            note={`${selectedMunicipality?.name ?? `${municipalitiesWithoutLabels} kommuner`} · intet mærke fundet`}
            tone="red"
            active={tableMode === 'unlabelled'}
            onClick={selectUnlabelled}
          />
        </section>

        <details className="group text-xs leading-5 text-slate-600">
          <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-600 [&::-webkit-details-marker]:hidden">
            <span>
              {formatUnits(municipalities.reduce((sum, row) => sum + row.eligibleBuildings, 0))}
              {' · '}{areaScopeLabel}{' · '}{ownershipScopeLabel}
            </span>
            <span className="inline-flex items-center gap-1 font-medium text-blue-700">
              Om datagrundlaget
              <ChevronDown size={14} className="group-open:rotate-180" aria-hidden="true" />
            </span>
          </summary>
          <div className="mt-2 max-w-4xl">
            Arealet er beregnet som boligareal plus erhvervsareal registreret i BBR.
            Anvendelseskoder, fredede bygninger og bygninger registreret uden varmeinstallation er frasorteret efter{' '}
            <a className="font-medium text-blue-700 underline" href="https://www.hbemo.dk/vejledning/faq/bekendtgoerelse-om-energimaerkning-af-bygninger" target="_blank" rel="noreferrer">HBEMO</a>
            {' '}og den gældende{' '}
            <a className="font-medium text-blue-700 underline" href="https://www.retsinformation.dk/eli/lta/2023/549" target="_blank" rel="noreferrer">bekendtgørelse</a>.
            {activeDashboard.quality.sourceLabelFallbackBuildings
              ? ` For ${numberFormat.format(activeDashboard.quality.sourceLabelFallbackBuildings)} bygninger uden EMOData-match anvendes mærket fra det oprindelige kommunale udtræk.`
              : ''}
            {' '}Direkte kommunalt ejede bygninger er medtaget.
            {activeDashboard.quality.coOwnedBuildings
              ? ` Derudover er ${numberFormat.format(activeDashboard.quality.coOwnedBuildings)} bygninger medtaget via et kommunalt medejerskab.`
              : ''}
            {' '}Forhold som nedrivningshensigt, opvarmet delareal og mangler i klimaskærmen kræver manuel kontrol.
          </div>
        </details>

        {view === 'overview' && <UpdateReport
          directory={buildingDataDirectory}
          selectedCvr={selectedCvr}
          municipalityName={selectedMunicipality?.name}
          generatedAt={dashboard.generatedAt}
          asOf={dashboard.asOf}
        />}

        <Card className="p-5">
          <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-[15px] font-semibold text-slate-900">
                {selectedMunicipality
                  ? `${selectedMunicipality.name}: udløb og manglende energimærker`
                  : 'Udløb og manglende gyldige energimærker frem til 2037'}
              </h2>
              <p className="mt-1 text-xs text-slate-500">
                {selectedMunicipality
                  ? `Grafen viser ${chartMetricLabel} for den valgte kommune. Klik på et år, Udløbet eller Mangler.`
                  : `Grafen viser ${chartMetricLabel} på tværs af kommunerne. Klik på en kommune i tabellen for at afgrænse grafen.`}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {selectedMunicipality && (
                <>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={exportLoading}
                    onClick={async () => {
                      setExportLoading(true)
                      setExportError(null)
                      try {
                        await downloadMunicipalityExport(
                          selectedMunicipality,
                          areaScope,
                          ownershipScope,
                        )
                      } catch (error: unknown) {
                        setExportError(
                          error instanceof Error ? error.message : 'Excel-udtrækket kunne ikke hentes',
                        )
                      } finally {
                        setExportLoading(false)
                      }
                    }}
                  >
                    <Download size={14} /> {exportLoading ? 'Henter Excel-udtræk…' : propertyMode ? 'Hent Excel · bygninger' : 'Hent Excel-udtræk'}
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => selectMunicipality(null)}>
                    Vis alle kommuner
                  </Button>
                </>
              )}
              <div
                className="inline-flex rounded-md border border-slate-200 bg-slate-100 p-0.5"
                role="group"
                aria-label="Vælg måleenhed for grafen"
              >
                {([
                  ['buildings', propertyMode ? 'Ejendomme' : 'Bygninger'],
                  ['area', 'Opvarmet m²'],
                ] as const).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setChartMetric(value)}
                    aria-pressed={chartMetric === value}
                    className={cn(
                      'h-7 rounded px-2.5 text-xs font-semibold transition-colors',
                      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40',
                      chartMetric === value
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-500 hover:text-slate-800',
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="rounded-md bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700">
                Valgt: {selectedLabel}
              </div>
            </div>
          </div>
          <ResponsiveContainer width="100%" height={390}>
            <BarChart data={timelineData} margin={{ top: 18, right: 8, left: 12, bottom: 0 }}>
              <CartesianGrid stroke="#eef2f7" strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="name" interval={0} fontSize={11} tickLine={false} axisLine={{ stroke: '#e2e8f0' }} />
              <YAxis tickFormatter={(value) => compactFormat.format(Number(value))} width={54} fontSize={11} tickLine={false} axisLine={false} />
              <Tooltip
                formatter={(value) => formatChartValue(Number(value))}
                labelFormatter={(label) => label === 'Udløbet'
                  ? 'Udløbet mærke'
                  : label === 'Mangler'
                    ? 'Mangler mærke'
                    : `Udløber i ${label}`}
              />
              <Bar
                dataKey="value"
                name={chartMetric === 'buildings' ? propertyMode ? 'Ejendomme' : 'Bygninger' : 'Opvarmet BBR-areal'}
                radius={[5, 5, 0, 0]}
                maxBarSize={72}
                minPointSize={3}
              >
                {timelineData.map((item) => (
                  <Cell
                    key={item.name}
                    fill={item.color}
                    className="cursor-pointer"
                    onClick={() => item.bucket === 'expired'
                      ? selectExpiredLabels()
                      : item.bucket === 'unlabelled'
                        ? selectUnlabelled()
                        : selectHorizon(item.bucket)}
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </Card>

        {companyAnalysis && companies.length > 0 && selectedCompany && (
          <Card className="order-last overflow-hidden">
            <div className="flex flex-col gap-3 border-b border-slate-200 p-5 lg:flex-row lg:items-center">
              <div className="mr-auto">
                <h2 className="text-[15px] font-semibold text-slate-900">
                  Udvidet firmaanalyse
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  {numberFormat.format(companyAnalysis.attributedReports)} af{' '}
                  {numberFormat.format(companyAnalysis.totalReports)} rapporter har et sikkert firmamatch.
                  Markedsandel beregnes blandt disse rapporter.
                </p>
              </div>
              <div className="relative w-full lg:w-80">
                <Search className="pointer-events-none absolute left-3 top-2.5 text-slate-400" size={15} />
                <Input
                  value={companyQuery}
                  onChange={(event) => setCompanyQuery(event.target.value)}
                  placeholder="Søg firma eller kommune"
                  aria-label="Søg firma eller kommune i firmaanalysen"
                  className="w-full pl-9"
                />
              </div>
            </div>

            <div className="grid xl:grid-cols-[minmax(0,1.05fr)_minmax(460px,0.95fr)]">
              <div className="border-b border-slate-200 xl:border-b-0 xl:border-r">
                <div className="max-h-[560px] overflow-auto">
                  <table className="min-w-[900px]">
                    <thead>
                      <tr>
                        <th>Firma</th>
                        <th className="num">Markedsandel</th>
                        <th className="num">Rapporter</th>
                        <th className="num">Bygninger</th>
                        <th className="num">Opvarmet BBR-areal</th>
                        <th className="num">Kommuner</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredCompanies.map((company) => (
                        <tr
                          key={company.name}
                          className={cn(
                            'cursor-pointer',
                            selectedCompany.name === company.name && 'selected-company',
                          )}
                          onClick={() => setSelectedCompanyName(company.name)}
                        >
                          <td>
                            <button
                              className="font-medium text-slate-900 underline-offset-2 hover:text-blue-700 hover:underline focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40"
                              onClick={() => setSelectedCompanyName(company.name)}
                              aria-pressed={selectedCompany.name === company.name}
                            >
                              {company.name}
                            </button>
                          </td>
                          <td className="num font-semibold text-blue-700">
                            {percentageFormat.format(
                              company.reports / companyAnalysis.attributedReports,
                            )}
                          </td>
                          <td className="num text-slate-700">
                            {numberFormat.format(company.reports)}
                          </td>
                          <td className="num text-slate-700">
                            {numberFormat.format(company.buildings)}
                          </td>
                          <td className="num text-slate-700">{formatArea(company.area)}</td>
                          <td className="num text-slate-700">
                            {numberFormat.format(company.municipalities.length)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {filteredCompanies.length === 0 && (
                  <div className="px-5 py-12 text-center text-sm text-slate-500">
                    Ingen firmaer eller kommuner matcher søgningen.
                  </div>
                )}
              </div>

              <div className="min-w-0 bg-slate-50/50 p-5">
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-blue-600">
                    Valgt firma
                  </div>
                  <h3 className="mt-1 text-lg font-semibold text-slate-950">
                    {selectedCompany.name}
                  </h3>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
                  <CompanyMetric
                    label="Markedsandel"
                    value={percentageFormat.format(selectedCompanyShare)}
                  />
                  <CompanyMetric
                    label="Rapporter"
                    value={numberFormat.format(selectedCompany.reports)}
                  />
                  <CompanyMetric
                    label="Bygninger"
                    value={numberFormat.format(selectedCompany.buildings)}
                  />
                  <CompanyMetric
                    label="Opvarmet BBR-areal"
                    value={formatArea(selectedCompany.area)}
                  />
                  <CompanyMetric
                    label="Kommuner"
                    value={numberFormat.format(selectedCompany.municipalities.length)}
                  />
                </div>

                <div className="mt-5">
                  <h4 className="text-sm font-semibold text-slate-900">
                    Rapporternes udløbsår
                  </h4>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Antal unikke EM-numre fordelt efter seneste gyldighedsdato.
                  </p>
                  <ResponsiveContainer width="100%" height={220}>
                    <BarChart
                      data={companyExpiryData}
                      margin={{ top: 18, right: 4, left: 0, bottom: 0 }}
                    >
                      <CartesianGrid stroke="#e2e8f0" strokeDasharray="3 3" vertical={false} />
                      <XAxis
                        dataKey="name"
                        interval={0}
                        fontSize={10}
                        tickLine={false}
                        axisLine={{ stroke: '#cbd5e1' }}
                      />
                      <YAxis
                        allowDecimals={false}
                        width={38}
                        fontSize={10}
                        tickLine={false}
                        axisLine={false}
                      />
                      <Tooltip formatter={(value) => `${numberFormat.format(Number(value))} rapporter`} />
                      <Bar dataKey="value" name="Rapporter" radius={[4, 4, 0, 0]} maxBarSize={36}>
                        {companyExpiryData.map((item) => (
                          <Cell key={item.name} fill={item.color} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>

                <div className="mt-4">
                  <h4 className="text-sm font-semibold text-slate-900">
                    Kommuner
                  </h4>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Klik på en kommune for at åbne dens bygninger filtreret på firmaet.
                  </p>
                  <div className="mt-3 max-h-[280px] overflow-auto rounded-md border border-slate-200 bg-white">
                    <table className="min-w-[580px]">
                      <thead>
                        <tr>
                          <th>Kommune</th>
                          <th className="num">Rapporter</th>
                          <th className="num">Bygninger</th>
                          <th className="num">Opvarmet BBR-areal</th>
                        </tr>
                      </thead>
                      <tbody>
                        {selectedCompany.municipalities.map((municipality) => (
                          <tr key={municipality.cvr}>
                            <td>
                              <button
                                className="font-medium text-slate-900 underline-offset-2 hover:text-blue-700 hover:underline focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40"
                                onClick={() => selectMunicipality(
                                  municipality.cvr,
                                  selectedCompany.name,
                                )}
                              >
                                {municipality.name}
                              </button>
                            </td>
                            <td className="num text-slate-700">
                              {numberFormat.format(municipality.reports)}
                            </td>
                            <td className="num text-slate-700">
                              {numberFormat.format(municipality.buildings)}
                            </td>
                            <td className="num text-slate-700">
                              {formatArea(municipality.area)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          </Card>
        )}

        {exportError && (
          <p role="alert" className="text-sm text-red-700">{exportError}. Prøv at hente udtrækket igen.</p>
        )}

        {selectedMunicipality && (
          <Card id="bygningsliste" className="overflow-hidden">
            <div className="flex flex-col gap-3 border-b border-slate-200 p-4 lg:flex-row lg:items-center">
              <div className="mr-auto">
                <h2 className="text-[15px] font-semibold text-slate-900">
                  {selectedMunicipality.name}: {propertyMode ? 'ejendomsliste' : 'bygningsliste'}
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  {buildingLoading
                    ? 'Henter bygninger…'
                    : `${numberFormat.format(filteredUnitCount)} af ${numberFormat.format(totalUnitCount)} ${unitLabel}`}
                </p>
              </div>
              <div className="relative w-full lg:w-80">
                <Search className="pointer-events-none absolute left-3 top-2.5 text-slate-400" size={15} />
                <Input
                  value={buildingQuery}
                  onChange={(event) => setBuildingQuery(event.target.value)}
                  placeholder="Søg adresse, ejer, firma, BFE eller EM-nummer"
                  className="w-full pl-9"
                />
              </div>
              <Select
                value={buildingFilter}
                onChange={(event) => setBuildingFilter(event.target.value as BuildingFilter)}
              >
                <option value="all">{propertyMode ? 'Alle ejendomme' : 'Alle bygninger'}</option>
                <option value="unlabelled">Mangler mærke</option>
                <option value="expired">Udløbet mærke</option>
                <option value="valid">Alle gyldige mærker</option>
                {YEARS.map((year) => (
                  <option key={year} value={year}>Udløber i {year}</option>
                ))}
              </Select>
              {buildingCompanyFilter && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setBuildingCompanyFilter('')}
                >
                  Vis alle firmaer
                </Button>
              )}
            </div>

            {buildingCompanyFilter && (
              <div className="border-b border-blue-200 bg-blue-50 px-4 py-2 text-xs text-blue-800">
                Firmafilter: <span className="font-semibold">{buildingCompanyFilter}</span>
              </div>
            )}

            {!buildingLoading && !buildingError && companySummary.length > 0 && (
              <div className="border-b border-slate-200 bg-slate-50/60 p-4">
                <h3 className="text-sm font-semibold text-slate-900">
                  Energimærkningsfirmaer
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  Seneste fundne energimærker i kommunen. Hvert EM-nummer tælles én gang.
                </p>
                <div className="mt-3 max-h-[280px] overflow-auto rounded-md border border-slate-200 bg-white">
                  <table className="min-w-full">
                    <thead>
                      <tr>
                        <th>Firma</th>
                        <th className="num">Rapporter</th>
                        <th className="num">Omfattede bygninger</th>
                      </tr>
                    </thead>
                    <tbody>
                      {companySummary.map((company) => (
                        <tr key={company.name}>
                          <td className="font-medium text-slate-900">{company.name}</td>
                          <td className="num text-slate-700">{numberFormat.format(company.reports)}</td>
                          <td className="num text-slate-700">{numberFormat.format(company.buildings)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {buildingError && (
              <div className="border-b border-red-200 bg-red-50 px-5 py-4 text-sm text-red-700">
                {buildingError}. Excel-udtrækket kan stadig hentes ovenfor.
              </div>
            )}

            {!buildingError && (
              <>
                {propertyMode ? <PropertyList properties={filteredPropertyRows.slice(0, visibleBuildingCount)} /> : <div className="max-h-[620px] overflow-auto">
                  <table className="min-w-[1400px]">
                    <thead>
                      <tr>
                        <th>Adresse</th>
                        <th>Ejerskab</th>
                        <th>Status</th>
                        <th>Gyldig til</th>
                        <th>EM-nummer</th>
                        <th>Firma</th>
                        <th>Rapport</th>
                        <th>BFE-nummer</th>
                        <th className="num">Bygning</th>
                        <th className="num">Opvarmet BBR-areal</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredBuildingRows
                        .slice(0, visibleBuildingCount)
                        .map((building, index) => (
                          <tr key={`${building.bfe}-${building.buildingNumber}-${index}`}>
                            <td>
                              <div className="font-medium text-slate-900">
                                {building.address || 'Adresse ikke oplyst'}
                              </div>
                              <div className="text-[11px] text-slate-400">
                                {building.postalCode || 'Postnr. ikke oplyst'}
                              </div>
                            </td>
                            <td>
                              {building.ownershipType === 'co-owner' ? (
                                <>
                                  <Badge color="blue">Medejer</Badge>
                                  <div className="mt-1 max-w-44 text-[11px] leading-4 text-slate-500">
                                    Primær ejer: {building.primaryOwner || 'ikke oplyst'}
                                  </div>
                                </>
                              ) : (
                                <span className="text-xs text-slate-500">Direkte ejer</span>
                              )}
                            </td>
                            <td><BuildingStatusBadge status={building.status} /></td>
                            <td className="whitespace-nowrap text-slate-600">
                              {formatExpiryDate(building.validTo)}
                            </td>
                            <td className="text-slate-600">{building.energyLabel || '—'}</td>
                            <td className="text-slate-600">{building.companyName || '—'}</td>
                            <td>
                              {building.reportUrl ? (
                                <a
                                  href={building.reportUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 whitespace-nowrap font-medium text-blue-700 hover:underline"
                                >
                                  Åbn rapport
                                  <ExternalLink size={13} aria-hidden="true" />
                                </a>
                              ) : '—'}
                            </td>
                            <td className="text-slate-600">{building.bfe || '—'}</td>
                            <td className="num text-slate-600">{building.buildingNumber || '—'}</td>
                            <td className="num text-slate-600">{numberFormat.format(building.area)} m²</td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>}
                {!buildingLoading && filteredUnitCount === 0 && (
                  <div className="px-5 py-12 text-center text-sm text-slate-500">
                    Ingen {unitLabel} matcher søgningen og det valgte filter.
                  </div>
                )}
                {visibleBuildingCount < filteredUnitCount && (
                  <div className="flex items-center justify-between gap-3 border-t border-slate-200 px-4 py-3">
                    <span className="text-xs text-slate-500">
                      Viser {numberFormat.format(visibleBuildingCount)} af {numberFormat.format(filteredUnitCount)}
                    </span>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setVisibleBuildingCount((count) => count + BUILDING_PAGE_SIZE)}
                    >
                      Vis flere
                    </Button>
                  </div>
                )}
              </>
            )}
          </Card>
        )}

        <Card className="overflow-hidden">
          <div className="flex flex-col gap-3 border-b border-slate-200 p-4 lg:flex-row lg:items-center">
            <div className="mr-auto">
              <h2 className="text-[15px] font-semibold text-slate-900">
                {tableTitle}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                {tableSummary}
              </p>
            </div>
            <div className="relative w-full lg:w-72">
              <Search className="pointer-events-none absolute left-3 top-2.5 text-slate-400" size={15} />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Søg kommune eller CVR"
                className="w-full pl-9"
              />
            </div>
            <Select value={horizon} onChange={(event) => selectHorizon(event.target.value as Horizon)}>
              {Object.entries(horizonLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </Select>
          </div>

          <div className="max-h-[650px] overflow-auto">
            <table className="min-w-[1100px]">
              <thead>
                <tr>
                  <SortableHeader label="Kommune" active={sortKey === 'name'} descending={sortDescending} onClick={() => setSort('name')} />
                  <SortableHeader label={`${propertyMode ? 'Ejendomme' : 'Bygninger'} · ${horizon}`} active={sortKey === 'selected'} descending={sortDescending} onClick={() => setSort('selected')} align="right" />
                  <SortableHeader label={`Andel · ${horizon}`} active={sortKey === 'share'} descending={sortDescending} onClick={() => setSort('share')} align="right" />
                  <SortableHeader label="Gyldige mærker" active={sortKey === 'valid'} descending={sortDescending} onClick={() => setSort('valid')} align="right" />
                  <SortableHeader label="Udløbet mærke" active={sortKey === 'expired'} descending={sortDescending} onClick={() => setSort('expired')} align="right" />
                  <SortableHeader label="Mangler mærke" active={sortKey === 'unlabelled'} descending={sortDescending} onClick={() => setSort('unlabelled')} align="right" />
                </tr>
              </thead>
              <tbody>
                {filteredRows.map((row) => {
                  return (
                    <tr
                      key={row.cvr}
                      className={cn('cursor-pointer', selectedCvr === row.cvr && 'selected-municipality')}
                      onClick={() => selectMunicipality(row.cvr)}
                    >
                      <td>
                        <button
                          className="font-medium text-slate-900 underline-offset-2 hover:text-blue-700 hover:underline focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40"
                          onClick={() => selectMunicipality(row.cvr)}
                          aria-pressed={selectedCvr === row.cvr}
                        >
                          {row.name}
                        </button>
                        <div className="text-[11px] text-slate-400">CVR {row.cvr} · kommunekode {row.municipalityCode}</div>
                      </td>
                      <td className="num font-semibold text-slate-950">{formatUnits(valueFor(row, horizon))}</td>
                      <td className="num font-semibold text-blue-700">{percentageFormat.format(shareFor(row, horizon))}</td>
                      <td className="num text-slate-500">{formatUnits(row.validLabelBuildings)}</td>
                      <td className="num font-semibold text-orange-700">{formatUnits(expiredFor(row))}</td>
                      <td className="num font-semibold text-red-700">{formatUnits(unlabelledFor(row))}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {filteredRows.length === 0 && (
            <div className="px-5 py-12 text-center text-sm text-slate-500">
              {tableMode === 'expired'
                ? `Ingen kommuner har ${unitLabel} med et udløbet energimærke.`
                : tableMode === 'unlabelled'
                  ? `Ingen kommuner har ${unitLabel} uden et fundet energimærke.`
                  : `Ingen kommuner har ${unitLabel}, hvor energimærket udløber i den valgte periode.`}
            </div>
          )}
        </Card>
        </div>
      </main>

      {view !== 'visits' && <footer className="mx-auto flex max-w-[1500px] flex-wrap justify-between gap-2 px-6 pb-8 pt-2 text-xs text-slate-400">
        <span>{view === 'market' ? 'Kilde: EMOData · opgørelse efter gyldighedsstart' : 'Kilde: kommunalt bygningsudtræk og EMOData'}</span>
        <span>{view === 'market' ? 'Markedsperioden starter 1. januar 2025' : `Opgjort pr. ${sourceDate}`}</span>
      </footer>}
    </div>
  )
}

function ScopeControl({
  label,
  ariaLabel,
  value,
  options,
  onChange,
  disabledValues = [],
  compact = false,
}: {
  label: string
  ariaLabel: string
  value: string
  options: ReadonlyArray<readonly [string, string]>
  onChange: (value: string) => void
  disabledValues?: string[]
  compact?: boolean
}) {
  return (
    <div className={cn('min-w-0 max-w-full', compact && 'flex items-center gap-2')}>
      <div className={cn('text-xs font-medium text-slate-600', !compact && 'mb-1.5')}>
        {label}
      </div>
      <div
        className="inline-flex w-fit max-w-full flex-wrap rounded-lg border border-slate-200 bg-slate-100 p-1"
        role="group"
        aria-label={ariaLabel}
      >
        {options.map(([optionValue, optionLabel]) => (
          <button
            key={optionValue}
            type="button"
            onClick={() => onChange(optionValue)}
            aria-pressed={value === optionValue}
            disabled={disabledValues.includes(optionValue)}
            className={cn(
              'h-8 whitespace-nowrap rounded-md px-3 text-xs font-semibold transition-colors',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40',
              'disabled:cursor-not-allowed disabled:opacity-50',
              value === optionValue
                ? 'bg-white text-slate-950 shadow-sm'
                : 'text-slate-600 hover:text-slate-950',
            )}
          >
            {optionLabel}
          </button>
        ))}
      </div>
    </div>
  )
}

function BuildingStatusBadge({ status }: { status: BuildingStatus }) {
  if (status === 'unlabelled') return <Badge color="red">Mangler mærke</Badge>
  if (status === 'expired') return <Badge color="amber">Udløbet</Badge>
  return <Badge color="green">Gyldigt</Badge>
}

function CompanyMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-3">
      <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
        {label}
      </div>
      <div className="mt-1 text-base font-semibold text-slate-950">{value}</div>
    </div>
  )
}

function DeadlineCard({
  icon,
  label,
  value,
  note,
  tone,
  active,
  disabled = false,
  onClick,
}: {
  icon: React.ReactNode
  label: string
  value: string
  note: string
  tone: 'orange' | 'yellow' | 'green' | 'red'
  active: boolean
  disabled?: boolean
  onClick: () => void
}) {
  const tones = {
    orange: 'bg-orange-50 text-orange-700',
    yellow: 'bg-yellow-50 text-yellow-700',
    green: 'bg-green-50 text-green-700',
    red: 'bg-red-50 text-red-700',
  }
  return (
    <button onClick={onClick} disabled={disabled} className="text-left">
      <Card className={cn('h-full p-4 transition-all sm:p-5', active ? 'border-blue-500 ring-2 ring-blue-500/15' : 'hover:border-slate-300 hover:shadow-md')}>
        <div className={cn('mb-3 flex h-9 w-9 items-center justify-center rounded-lg', tones[tone])}>{icon}</div>
        <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</div>
        <div className="mt-1 text-xl font-semibold tracking-tight text-slate-950 sm:text-2xl">{value}</div>
        <div className="mt-1 line-clamp-2 text-[11px] text-slate-400">{note}</div>
      </Card>
    </button>
  )
}

function SortableHeader({
  label,
  active,
  descending,
  onClick,
  align = 'left',
}: {
  label: string
  active: boolean
  descending: boolean
  onClick: () => void
  align?: 'left' | 'right'
}) {
  return (
    <th className={align === 'right' ? 'num' : undefined}>
      <button
        onClick={onClick}
        className={cn('inline-flex items-center gap-1 hover:text-slate-900', align === 'right' && 'ml-auto')}
      >
        {label}
        <span className={active ? 'text-blue-600' : 'text-slate-300'}>{active ? (descending ? '↓' : '↑') : '↕'}</span>
      </button>
    </th>
  )
}
