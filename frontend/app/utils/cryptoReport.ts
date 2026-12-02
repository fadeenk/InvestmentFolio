// ─────────────────────────────────────────────────────────────────────────────
// utils/cryptoReport.ts
//
// The crypto tax report for one tax year: sold lots (like form 8949) and
// income (like the 1099 totals). Reads closedLots and dividends, which the
// crypto ledger writes.
// ─────────────────────────────────────────────────────────────────────────────

import { CRYPTO_INCOME_TYPES } from '@/types/enums'
import type { CryptoIncomeType } from '@/types/enums'
import { TermType } from '@/types/vault'
import type { VaultPayload } from '@/types/vault'
import { cryptoAccountIds } from '@/utils/accounts'

export interface SoldLotRow {
  id: string
  accountId: string
  accountName: string
  symbol: string
  quantity: number
  acquiredDate: string
  soldDate: string
  proceeds: number
  costBasis: number
  gainLoss: number
  term: TermType
}

export interface GainTotals {
  proceeds: number
  costBasis: number
  gainLoss: number
}

export interface IncomeRow {
  type: CryptoIncomeType
  amount: number
}

export interface CryptoTaxReport {
  year: number
  /** Sold lots, oldest sale first. */
  sold: SoldLotRow[]
  shortTerm: GainTotals
  longTerm: GainTotals
  total: GainTotals
  /** Income by type; a type with no income is left out. */
  income: IncomeRow[]
  incomeTotal: number
}

type ReportInput = Pick<VaultPayload, 'assets' | 'closedLots' | 'dividends'>

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

function emptyTotals(): GainTotals {
  return { proceeds: 0, costBasis: 0, gainLoss: 0 }
}

function addTo(totals: GainTotals, row: SoldLotRow): void {
  totals.proceeds += row.proceeds
  totals.costBasis += row.costBasis
  totals.gainLoss += row.gainLoss
}

function rounded(totals: GainTotals): GainTotals {
  return { proceeds: round2(totals.proceeds), costBasis: round2(totals.costBasis), gainLoss: round2(totals.gainLoss) }
}

/** The tax years that have a crypto sale or crypto income, newest first. */
export function cryptoTaxYears(payload: ReportInput): number[] {
  const ids = cryptoAccountIds(payload)
  const years = new Set<number>()
  for (const lot of payload.closedLots) if (ids.has(lot.accountId)) years.add(lot.taxYear)
  for (const record of payload.dividends) if (ids.has(record.accountId) && isCryptoIncome(record.incomeType)) years.add(record.taxYear)
  return [...years].sort((a, b) => b - a)
}

function isCryptoIncome(type: string): type is CryptoIncomeType {
  return (CRYPTO_INCOME_TYPES as readonly string[]).includes(type)
}

export function buildCryptoReport(payload: ReportInput, year: number): CryptoTaxReport {
  const ids = cryptoAccountIds(payload)
  const names = new Map(payload.assets.map((a) => [a.id, a.displayName]))

  const sold: SoldLotRow[] = payload.closedLots
    .filter((lot) => ids.has(lot.accountId) && lot.taxYear === year)
    .map((lot) => ({
      id: lot.id,
      accountId: lot.accountId,
      accountName: names.get(lot.accountId) ?? 'Unknown',
      symbol: lot.symbol,
      quantity: lot.quantity,
      acquiredDate: lot.acquiredDate.slice(0, 10),
      soldDate: lot.soldDate.slice(0, 10),
      proceeds: lot.proceeds,
      costBasis: lot.costBasis,
      gainLoss: lot.realizedGainLoss,
      term: lot.termType,
    }))
    .sort((a, b) => a.soldDate.localeCompare(b.soldDate) || a.symbol.localeCompare(b.symbol))

  const shortTerm = emptyTotals()
  const longTerm = emptyTotals()
  const total = emptyTotals()
  for (const row of sold) {
    addTo(row.term === TermType.LONG_TERM ? longTerm : shortTerm, row)
    addTo(total, row)
  }

  const byType = new Map<CryptoIncomeType, number>()
  for (const record of payload.dividends) {
    if (!ids.has(record.accountId) || record.taxYear !== year || !isCryptoIncome(record.incomeType)) continue
    byType.set(record.incomeType, (byType.get(record.incomeType) ?? 0) + record.amount)
  }
  const income = CRYPTO_INCOME_TYPES.filter((type) => byType.has(type)).map((type) => ({ type, amount: round2(byType.get(type) ?? 0) }))

  return {
    year,
    sold,
    shortTerm: rounded(shortTerm),
    longTerm: rounded(longTerm),
    total: rounded(total),
    income,
    incomeTotal: round2(income.reduce((sum, row) => sum + row.amount, 0)),
  }
}

/** A number in plain form (no exponent), with no trailing zeros. */
function plainNumber(value: number): string {
  return value.toFixed(10).replace(/\.?0+$/, '')
}

function csvCell(value: string | number): string {
  const text = String(value)
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/** The sold lots as CSV, with the columns of form 8949. */
export function soldLotsToCsv(report: CryptoTaxReport): string {
  const header = ['Description', 'Date acquired', 'Date sold', 'Proceeds', 'Cost basis', 'Gain or loss', 'Term', 'Wallet']
  const lines = report.sold.map((row) =>
    [
      `${plainNumber(row.quantity)} ${row.symbol}`,
      row.acquiredDate,
      row.soldDate,
      row.proceeds.toFixed(2),
      row.costBasis.toFixed(2),
      row.gainLoss.toFixed(2),
      row.term === TermType.LONG_TERM ? 'Long' : 'Short',
      row.accountName,
    ]
      .map(csvCell)
      .join(','),
  )
  return [header.map(csvCell).join(','), ...lines].join('\n') + '\n'
}
