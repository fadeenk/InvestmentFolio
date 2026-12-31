import { AssetKind } from '@/types/enums'
import type { VaultPayload } from '@/types/vault'
import { buildBreakdowns } from '@/utils/allocation'
import { holdingsOn } from '@/utils/holdingsOn'
import { addDays, buildNetWorth, buildValuationIndex, earliestDataDate, totalsOn } from '@/utils/netWorth'
import { BALANCE_HISTORY_START } from '@/utils/stockBalances'

export interface RecapYear {
  year: number
  growthPct: number | null
}

export interface RecapPoint {
  date: string
  pct: number
}

export interface RecapGroup {
  key: string
  label: string
  pct: number
}

export interface Recap {
  year: number
  endsOn: string
  growthPct: number | null
  years: RecapYear[]
  line: RecapPoint[]
  owned: RecapGroup[]
}

const FIRST_YEAR_WITH_CLASSES = yearOf(BALANCE_HISTORY_START)

const TOTAL_GROUPS = [
  { key: 'investments', label: 'Investments' },
  { key: 'cash', label: 'Cash' },
  { key: 'crypto', label: 'Crypto' },
  { key: 'real-estate', label: 'Real estate' },
  { key: 'other', label: 'Other' },
]

const GROUP_BY_KIND: Partial<Record<AssetKind, string>> = {
  [AssetKind.Investment]: 'investments',
  [AssetKind.Cash]: 'cash',
  [AssetKind.Crypto]: 'crypto',
  [AssetKind.Property]: 'real-estate',
}

function yearOf(date: string): number {
  return Number(date.slice(0, 4))
}

function lastDayOf(year: number): string {
  return `${year}-12-31`
}

function growth(start: number, end: number): number | null {
  return start > 0 ? ((end - start) / start) * 100 : null
}

function roundTo(value: number, decimals: number): number {
  const scale = 10 ** decimals
  return Math.round(value * scale) / scale + 0
}

export function recapYears(payload: VaultPayload, today: string): number[] {
  const last = yearOf(today)
  const oldest = earliestDataDate(payload)
  const first = oldest === null ? last : Math.min(last, yearOf(addDays(oldest, 1)))
  return Array.from({ length: last - first + 1 }, (_, i) => first + i)
}

function weeksOf(year: number, endsOn: string): string[] {
  const days: string[] = []
  for (let day = lastDayOf(year - 1); day < endsOn; day = addDays(day, 7)) days.push(day)
  return [...days, endsOn]
}

function ownedByKind(payload: VaultPayload, date: string, today: string): RecapGroup[] {
  const amounts = new Map<string, number>()
  let total = 0
  for (const line of buildNetWorth(payload, date, today).assets) {
    const equity = Math.max(0, line.equity ?? line.counted)
    if (line.belowTotal || equity === 0) continue
    const key = GROUP_BY_KIND[line.asset.kind] ?? 'other'
    amounts.set(key, (amounts.get(key) ?? 0) + equity)
    total += equity
  }
  return TOTAL_GROUPS.filter(({ key }) => amounts.has(key))
    .map((group) => ({ ...group, pct: (amounts.get(group.key)! / total) * 100 }))
    .sort((a, b) => Number(a.key === 'other') - Number(b.key === 'other') || b.pct - a.pct)
}

function ownedByClass(payload: VaultPayload, date: string, today: string): RecapGroup[] {
  const input = { ...payload, ...holdingsOn(payload, date, today) }
  return buildBreakdowns(input, { subtractLinkedDebts: true, valuesOn: date, today })
    .assetClass.filter(({ pct }) => pct > 0)
    .map(({ key, label, pct }) => ({ key, label, pct }))
}

export function buildRecap(payload: VaultPayload, year: number, today: string): Recap {
  const index = buildValuationIndex(payload.valuations)
  const worthOn = (date: string): number => totalsOn(payload, index, date, today).netWorth
  const endOf = (of: number): string => (lastDayOf(of) < today ? lastDayOf(of) : today)

  const years = recapYears(payload, today).map((of) => {
    const pct = growth(worthOn(lastDayOf(of - 1)), worthOn(endOf(of)))
    return { year: of, growthPct: pct === null ? null : roundTo(pct, 0) }
  })
  const endsOn = endOf(year)
  const start = worthOn(lastDayOf(year - 1))

  return {
    year,
    endsOn,
    growthPct: years.find((of) => of.year === year)?.growthPct ?? null,
    years,
    line: start > 0 ? weeksOf(year, endsOn).map((date) => ({ date, pct: roundTo(growth(start, worthOn(date))!, 1) })) : [],
    owned: year < FIRST_YEAR_WITH_CLASSES ? ownedByKind(payload, endsOn, today) : ownedByClass(payload, endsOn, today),
  }
}

const wholeNumber = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })

export function formatGrowth(pct: number | null): string {
  if (pct === null) return '—'
  const rounded = Math.round(pct)
  const sign = rounded > 0 ? '+' : rounded < 0 ? '−' : ''
  return `${sign}${wholeNumber.format(Math.abs(rounded))}%`
}

export function formatPart(pct: number): string {
  return pct < 1 ? '<1%' : `${Math.round(pct)}%`
}
