import { TransactionType } from '@/types/enums'
import type { IncomeRecord } from '@/types/vault'
import { localDate } from '@/utils/netWorth'

export interface IncomeTotals {
  dividends: number
  interest: number
  /** Staking, Earn, airdrop and mining. */
  cryptoRewards: number
  total: number
}

export type SymbolIncome = IncomeTotals & { symbol: string; priorYearTotal: number }

function roundCents(value: number): number {
  return Math.round(value * 100) / 100
}

/** Each category is rounded first, so the total is the sum of the amounts that the page shows. */
export function totalIncome(records: readonly IncomeRecord[]): IncomeTotals {
  let dividends = 0
  let interest = 0
  let cryptoRewards = 0
  for (const record of records) {
    if (record.incomeType === TransactionType.Dividend) dividends += record.amount
    else if (record.incomeType === TransactionType.Interest) interest += record.amount
    else cryptoRewards += record.amount
  }
  dividends = roundCents(dividends)
  interest = roundCents(interest)
  cryptoRewards = roundCents(cryptoRewards)
  return { dividends, interest, cryptoRewards, total: roundCents(dividends + interest + cryptoRewards) }
}

/** The years that have income, newest first. */
export function incomeYears(records: readonly IncomeRecord[]): number[] {
  return [...new Set(records.filter((r) => r.amount !== 0).map((r) => r.taxYear))].sort((a, b) => b - a)
}

/** The totals of January to December for the records of one year. */
export function incomeByMonth(records: readonly IncomeRecord[]): IncomeTotals[] {
  const months: IncomeRecord[][] = Array.from({ length: 12 }, () => [])
  for (const record of records) months[Number(localDate(record.date, record.date).slice(5, 7)) - 1]?.push(record)
  return months.map(totalIncome)
}

/** The totals of each symbol in one year beside its total in the year before, highest first. */
export function incomeBySymbol(current: readonly IncomeRecord[], prior: readonly IncomeRecord[]): SymbolIncome[] {
  const symbols = new Set([...current, ...prior].flatMap((r) => (r.symbol ? [r.symbol] : [])))
  return [...symbols]
    .map((symbol) => ({
      symbol,
      ...totalIncome(current.filter((r) => r.symbol === symbol)),
      priorYearTotal: totalIncome(prior.filter((r) => r.symbol === symbol)).total,
    }))
    .sort((a, b) => b.total - a.total || b.priorYearTotal - a.priorYearTotal)
}
