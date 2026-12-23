// The 3 income charts of the Investments page. The rules are in section 23 of the design spec.

import { TransactionType } from '@/types/enums'
import type { Account, IncomeRecord } from '@/types/vault'
import { plural } from '@/utils/importText'
import type { BarLine, YearBars } from '@/utils/yearBars'

export interface IncomeCharts {
  byType: YearBars
  dividends: YearBars
  interest: YearBars
}

type Kind = 'dividends' | 'interest'

/** The amounts of one account by year. */
interface AccountIncome extends Record<Kind, Map<number, number>> {
  id: string
  label: string
}

/** This order keeps neighbors in a bar apart for a color-blind reader, in both themes. The order 0 to 4 does not. */
const ACCOUNT_COLORS = [0, 1, 2, 4, 3].map((n) => `var(--chart-${n})`)
const OTHERS_COLOR = 'var(--chart-others)'
const ACCOUNTS_IN_TYPE_BOX = 6
const ACCOUNTS_IN_ACCOUNT_BOX = 10

const roundCents = (value: number): number => Math.round(value * 100) / 100
const sum = (amounts: readonly number[]): number => roundCents(amounts.reduce((total, amount) => total + amount, 0))
const amountIn = (account: AccountIncome, kind: Kind, year: number): number => account[kind].get(year) ?? 0
const peak = (account: AccountIncome, kind: Kind): number => Math.max(0, ...account[kind].values())

function kindOf(record: IncomeRecord): Kind | null {
  if (record.incomeType === TransactionType.Dividend) return 'dividends'
  return record.incomeType === TransactionType.Interest ? 'interest' : null
}

function groupByAccount(records: readonly IncomeRecord[], accounts: readonly Pick<Account, 'id' | 'displayName'>[]): AccountIncome[] {
  const byId = new Map(accounts.map((a): [string, AccountIncome] => [a.id, { id: a.id, label: a.displayName, dividends: new Map(), interest: new Map() }]))
  for (const record of records) {
    const kind = kindOf(record)
    const years = kind && byId.get(record.accountId)?.[kind]
    if (years && record.amount > 0) years.set(record.taxYear, roundCents((years.get(record.taxYear) ?? 0) + record.amount))
  }
  return [...byId.values()]
}

/** The accounts with the highest amount in any one year, so a new large account has a color from its first year. */
function largestAccounts(accounts: readonly AccountIncome[], kind: Kind): AccountIncome[] {
  return accounts
    .filter((account) => peak(account, kind) > 0)
    .sort((a, b) => peak(b, kind) - peak(a, kind) || a.label.localeCompare(b.label))
    .slice(0, ACCOUNT_COLORS.length)
}

/** The color of an account by its id. An account with a color in both charts has the same one. */
function pickColors(accounts: readonly AccountIncome[]): Record<Kind, Map<string, string>> {
  const dividends = new Map(largestAccounts(accounts, 'dividends').map((account, i) => [account.id, ACCOUNT_COLORS[i]!]))
  const inInterest = largestAccounts(accounts, 'interest')
  const shared = new Set(inInterest.map((account) => dividends.get(account.id)))
  const free = ACCOUNT_COLORS.filter((color) => !shared.has(color))
  return { dividends, interest: new Map(inInterest.map(({ id }) => [id, dividends.get(id) ?? free.shift()!])) }
}

/** The accounts of a year, largest first, and one line for those after the first `cap`. */
function accountLines(lines: readonly BarLine[], cap: number): BarLine[] {
  const sorted = lines.filter((line) => line.amount > 0).sort((a, b) => b.amount - a.amount || a.label.localeCompare(b.label))
  const rest = sorted.slice(cap)
  if (rest.length === 0) return sorted
  return [...sorted.slice(0, cap), { label: plural(rest.length, 'more account'), amount: sum(rest.map((line) => line.amount)), color: null }]
}

function chartByType(accounts: readonly AccountIncome[], years: readonly number[]): YearBars {
  const series = [
    { label: 'Dividends', color: 'var(--chart-0)' },
    { label: 'Interest', color: 'var(--chart-1)' },
  ]
  return {
    hasLegend: true,
    series,
    years: years.map((year) => {
      const parts = (['dividends', 'interest'] as const).map((kind) => sum(accounts.map((account) => amountIn(account, kind, year))))
      const perAccount = accounts.map((account) => ({
        label: account.label,
        amount: sum([amountIn(account, 'dividends', year), amountIn(account, 'interest', year)]),
        color: null,
      }))
      return {
        year,
        total: sum(parts),
        parts,
        box: [series.map((line, i) => ({ ...line, amount: parts[i]! })), accountLines(perAccount, ACCOUNTS_IN_TYPE_BOX)],
      }
    }),
  }
}

function chartByAccount(accounts: readonly AccountIncome[], years: readonly number[], kind: Kind, colors: ReadonlyMap<string, string>): YearBars {
  const paid = accounts.filter((account) => peak(account, kind) > 0)
  const parts = ACCOUNT_COLORS.flatMap((color) => {
    const account = paid.find(({ id }) => colors.get(id) === color)
    return account ? [{ label: account.label, color, accounts: [account] }] : []
  })
  const others = paid.filter(({ id }) => !colors.has(id))
  if (others.length > 0) parts.push({ label: plural(others.length, 'other account'), color: OTHERS_COLOR, accounts: others })

  return {
    hasLegend: accounts.length > 1,
    series: parts.map(({ label, color }) => ({ label, color })),
    years: years.map((year) => {
      const amounts = parts.map((part) => sum(part.accounts.map((account) => amountIn(account, kind, year))))
      const lines = paid.map((account) => ({ label: account.label, amount: amountIn(account, kind, year), color: colors.get(account.id) ?? OTHERS_COLOR }))
      return { year, total: sum(amounts), parts: amounts, box: [accountLines(lines, ACCOUNTS_IN_ACCOUNT_BOX)] }
    }),
  }
}

/**
 * Dividends and interest by year, for all accounts or for the one with `selectedId`. The 3 charts have the same years,
 * and a year between them with no income keeps its place. A selected account keeps the color that it has beside the others.
 */
export function incomeCharts(
  records: readonly IncomeRecord[],
  accounts: readonly Pick<Account, 'id' | 'displayName'>[],
  selectedId: string | null = null,
): IncomeCharts {
  const all = groupByAccount(records, accounts)
  let colors = pickColors(all)
  let shown = all
  if (selectedId !== null) {
    shown = all.filter((account) => account.id === selectedId)
    const own = new Map([[selectedId, colors.dividends.get(selectedId) ?? colors.interest.get(selectedId) ?? ACCOUNT_COLORS[0]!]])
    colors = { dividends: own, interest: own }
  }

  const paidIn = shown.flatMap((account) => [...account.dividends.keys(), ...account.interest.keys()])
  const first = Math.min(...paidIn)
  const years = paidIn.length === 0 ? [] : Array.from({ length: Math.max(...paidIn) - first + 1 }, (_, i) => first + i)

  return {
    byType: chartByType(shown, years),
    dividends: chartByAccount(shown, years, 'dividends', colors.dividends),
    interest: chartByAccount(shown, years, 'interest', colors.interest),
  }
}
