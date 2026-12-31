import { AssetKind } from '@/types/enums'
import type { Asset, VaultPayload } from '@/types/vault'
import { buildBreakdowns, wholeAssetClass } from '@/utils/allocation'
import { CLASS_LABELS } from '@/utils/fundTables'
import { holdingsOn } from '@/utils/holdingsOn'
import { addDays, buildNetWorth, buildValuationIndex, earliestDataDate, totalsOn } from '@/utils/netWorth'
import { BALANCE_HISTORY_START } from '@/utils/stockBalances'

export interface RecapYear {
  year: number
  growthPct: number | null
  height: number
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

const FIRST_YEAR = 2019
const YEARS_BEFORE = 6
const FIRST_YEAR_WITH_CLASSES = yearOf(BALANCE_HISTORY_START)

function yearOf(date: string): number {
  return Number(date.slice(0, 4))
}

function lastDayOf(year: number): string {
  return `${year}-12-31`
}

function growth(start: number, end: number): number | null {
  return start > 0 ? ((end - start) / start) * 100 : null
}

export function recapYears(payload: VaultPayload, today: string): number[] {
  const last = yearOf(today)
  const oldest = earliestDataDate(payload)
  const first = oldest === null ? last : Math.min(last, Math.max(FIRST_YEAR, yearOf(addDays(oldest, 1))))
  return Array.from({ length: last - first + 1 }, (_, i) => first + i)
}

function weeksOf(year: number, endsOn: string): string[] {
  const days: string[] = []
  for (let day = lastDayOf(year - 1); day < endsOn; day = addDays(day, 7)) days.push(day)
  return [...days, endsOn]
}

function groupOf(asset: Asset): Omit<RecapGroup, 'pct'> {
  if (asset.kind === AssetKind.Investment) return { key: 'investments', label: 'Investments' }
  const key = wholeAssetClass(asset)
  return { key, label: CLASS_LABELS[key] }
}

function ownedByKind(payload: VaultPayload, date: string, today: string): RecapGroup[] {
  const groups = new Map<string, { label: string; amount: number }>()
  let total = 0
  for (const line of buildNetWorth(payload, date, today).assets) {
    const equity = Math.max(0, line.equity ?? line.counted)
    if (line.belowTotal || equity === 0) continue
    const { key, label } = groupOf(line.asset)
    groups.set(key, { label, amount: (groups.get(key)?.amount ?? 0) + equity })
    total += equity
  }
  return [...groups]
    .map(([key, { label, amount }]) => ({ key, label, pct: (amount / total) * 100 }))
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

  const ends = recapYears(payload, today)
    .filter((of) => of <= year && of >= year - YEARS_BEFORE)
    .map((of) => ({ of, worth: worthOn(endOf(of)) }))
  const tallest = Math.max(...ends.map(({ worth }) => Math.abs(worth)))
  const years = ends.map(({ of, worth }) => {
    const pct = growth(worthOn(lastDayOf(of - 1)), worth)
    return { year: of, growthPct: pct === null ? null : Math.round(pct) + 0, height: tallest > 0 ? worth / tallest : 0 }
  })
  const endsOn = endOf(year)
  const start = worthOn(lastDayOf(year - 1))

  return {
    year,
    endsOn,
    growthPct: years.at(-1)?.growthPct ?? null,
    years,
    line: start > 0 ? weeksOf(year, endsOn).map((date) => ({ date, pct: growth(start, worthOn(date))! })) : [],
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
