// ─────────────────────────────────────────────────────────────────────────────
// utils/vestwell.ts
//
// Reads a Vestwell "Download Report" transaction CSV. One file holds the
// Traditional and the Roth 401(k) of one plan; the Funding Source column says
// which. A row that cannot be read is left out with its reason, and it adds no
// record, price or stand-in. A missing column, no data rows, or no row that can
// be read rejects the file. So does a readable row whose Funding Source does not
// have exactly one open Vestwell account of its type (`placeVestwellRows`).
// ─────────────────────────────────────────────────────────────────────────────

import { AccountType, AssetType, Bank, ImportSource, TransactionType } from '@/types/enums'
import type { Account, PricePoint } from '@/types/vault'
import { isAccountClosed } from '@/utils/accounts'
import { normalizeDate, parseCsvText, toNumber } from '@/utils/csv'
import type { NewTransaction } from '@/utils/importMatch'
import { todayISO } from '@/utils/netWorth'

export const VESTWELL_COLUMNS = [
  'Transaction Type',
  'Security Ticker',
  'Security Name',
  'Dollars',
  'Units',
  'Unit Price',
  'Trade Date',
  'Settlement Date',
  'Contribution Year',
  'Funding Source',
] as const

/** The funding source of a row, and the account type that holds it. */
const FUNDING_SOURCES: Record<string, { type: AccountType; label: string }> = {
  'salary deferral': { type: AccountType.TRADITIONAL401K, label: 'Traditional 401(k)' },
  'employee roth': { type: AccountType.Roth401K, label: 'Roth 401(k)' },
}

/**
 * Public funds whose data stands in for a Vestwell fund that has no public ticker (its id is a CUSIP).
 * The fund keeps the price from the file; the stand-in only supplies the look-inside-funds data.
 */
export const VESTWELL_FUND_PROXIES: Record<string, string> = {
  '97184W251': 'VOO', // BlackRock Equity Index Fund CL AG (S&P 500)
  '97184W269': 'EFA', // BlackRock EAFE Equity Index Fund CL AG (MSCI EAFE)
  '97184X887': 'VXF', // BlackRock Ext Equity Market Idx Fd CL AG (U.S. extended market)
}

const MAX_REPORTED_ERRORS = 10
/** Dollars may differ from units times unit price by the rounding of the unit price. */
const AMOUNT_TOLERANCE = { flat: 1, ratio: 0.01 }

/** A record that has no account yet: its funding source says which one it goes to. */
export type VestwellRow = Omit<NewTransaction, 'accountId'> & { sourceKey: string }

export interface VestwellFile {
  rows: VestwellRow[]
  /** The rows that are left out: the number and the reason of each. */
  rowErrors: string[]
  /** Unit prices of the funds that have no public ticker (symbol → daily points, oldest first). */
  prices: Record<string, PricePoint[]>
  /** Public stand-in for each fund of the file that has no public ticker (symbol → ticker). */
  proxies: Record<string, string>
  /** Funds with no public ticker that have no stand-in in `VESTWELL_FUND_PROXIES`: the user sets one by hand. */
  unmapped: string[]
}

type Rejected = { ok: false; errors: string[] }

type Kind = 'contribution' | 'buy' | 'dividend' | 'feeSale' | 'fee'

const KIND_BY_TYPE: Record<string, Kind> = {
  'employee contribution': 'contribution',
  'investing saver contribution': 'buy',
  dividend: 'dividend',
  'dividend reinvestment': 'buy',
  'sell for fees': 'feeSale',
  'asset fee': 'fee',
}

const reject = (errors: string[]): Rejected => ({ ok: false, errors })

/** A fund id that is not a public ticker: nine letters and digits (a CUSIP). */
export function hasNoPublicTicker(symbol: string): boolean {
  return /^[0-9A-Z]{9}$/.test(symbol)
}

function parseMoney(raw: string, field: string): number {
  if (raw.trim() === '') throw new Error(`${field} is empty`)
  try {
    return toNumber(raw)
  } catch {
    throw new Error(`${field} "${raw}" is not a number`)
  }
}

function parseDate(raw: string): { iso: string; day: string } {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw.trim())
  const [month, dayOfMonth, year] = match ? [Number(match[1]), Number(match[2]), Number(match[3])] : [0, 0, 0]
  const calendar = new Date(year, month - 1, dayOfMonth)
  const real = match !== null && calendar.getFullYear() === year && calendar.getMonth() === month - 1 && calendar.getDate() === dayOfMonth
  if (!real) throw new Error(`Trade Date "${raw}" is not a MM/DD/YYYY date`)
  const day = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(dayOfMonth).padStart(2, '0')}`
  return { iso: normalizeDate(`${day}T00:00:00`), day }
}

/** The account of each funding source that the file uses, or the reasons there is none. */
function resolveAccounts(sources: Iterable<string>, accounts: readonly Account[], today: string): { byType: Map<AccountType, string>; errors: string[] } {
  const open = accounts.filter((a) => a.bank === Bank.VESTWELL && !isAccountClosed(a, today))
  const byType = new Map<AccountType, string>()
  const errors: string[] = []
  for (const source of new Set(sources)) {
    const { type, label } = FUNDING_SOURCES[source]!
    const matches = open.filter((a) => a.type === type)
    if (matches.length === 0) errors.push(`The vault has no open Vestwell ${label} account (institution Vestwell, type ${type}) for the "${source}" rows.`)
    else if (matches.length > 1) errors.push(`The vault has more than one open Vestwell ${label} account, so the "${source}" rows have no single account.`)
    else byType.set(type, matches[0]!.id)
  }
  return { byType, errors }
}

/** Give each row the account of its funding source, or say which account the vault does not have. */
export function placeVestwellRows(
  rows: readonly VestwellRow[],
  accounts: readonly Account[],
  today: string = todayISO(),
): { ok: true; transactions: NewTransaction[] } | Rejected {
  const { byType, errors } = resolveAccounts(
    rows.map((row) => row.sourceKey),
    accounts,
    today,
  )
  if (errors.length > 0) return reject(errors)
  return {
    ok: true,
    transactions: rows.map(({ sourceKey, ...row }) => ({ ...row, accountId: byType.get(FUNDING_SOURCES[sourceKey]!.type)! })),
  }
}

export function readVestwellCsv(text: string): { ok: true; file: VestwellFile } | Rejected {
  const rows = parseCsvText(text)
  if (rows.length === 0) return reject(['The Vestwell file has no data rows.'])

  const present = rows[0]!
  const missing = VESTWELL_COLUMNS.filter((column) => !(column.toLowerCase() in present))
  if (missing.length > 0) return reject([`Missing required column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}. Nothing was imported.`])

  const rowErrors: string[] = []
  const drafts: VestwellRow[] = []
  const seenIds = new Map<string, number>()
  const prices = new Map<string, Map<string, number>>()
  const proxies: Record<string, string> = {}
  const unmapped = new Set<string>()
  const addStandIn = (ticker: string): void => {
    if (!hasNoPublicTicker(ticker)) return
    const proxy = VESTWELL_FUND_PROXIES[ticker]
    if (proxy) proxies[ticker] = proxy
    else unmapped.add(ticker)
  }

  rows.forEach((row, index) => {
    const at = `Row ${index + 1}`
    try {
      const field = (name: (typeof VESTWELL_COLUMNS)[number]): string => (row[name.toLowerCase()] ?? '').trim()
      const typeLabel = field('Transaction Type')
      const kind = KIND_BY_TYPE[typeLabel.toLowerCase()]
      if (!kind) throw new Error(`Transaction Type "${typeLabel}" is not one this importer knows`)

      const sourceKey = field('Funding Source').toLowerCase()
      if (!FUNDING_SOURCES[sourceKey]) throw new Error(`Funding Source "${field('Funding Source')}" is not Salary Deferral or Employee Roth`)

      const ticker = field('Security Ticker').toUpperCase()
      const dollars = parseMoney(field('Dollars'), 'Dollars')
      const units = field('Units') === '' ? 0 : parseMoney(field('Units'), 'Units')
      const { iso, day } = parseDate(field('Trade Date'))

      let draft: Omit<VestwellRow, 'sourceKey' | 'externalId'>
      if (kind === 'contribution' || kind === 'fee') {
        if (ticker !== '') throw new Error(`Security Ticker must be empty for ${typeLabel}`)
        if (units !== 0) throw new Error(`Units must be 0 for ${typeLabel}`)
        if (kind === 'contribution' ? dollars <= 0 : dollars >= 0) {
          throw new Error(`Dollars must be ${kind === 'contribution' ? 'above' : 'below'} 0 for ${typeLabel}`)
        }
        draft = {
          type: kind === 'contribution' ? TransactionType.DEPOSIT : TransactionType.WITHDRAWAL,
          assetType: AssetType.Cash,
          symbol: '',
          description: kind === 'contribution' ? typeLabel : `Vestwell ${typeLabel.toLowerCase()}`,
          quantity: null,
          price: Math.abs(dollars),
          date: iso,
          fees: 0,
          importSource: ImportSource.CSV_IMPORT,
          notes: null,
          matchedLotIds: [],
        }
      } else if (kind === 'dividend') {
        if (ticker === '') throw new Error(`Security Ticker is empty for ${typeLabel}`)
        if (dollars <= 0) throw new Error(`Dollars must be above 0 for ${typeLabel}`)
        if (units !== 0) throw new Error(`Units must be 0 for ${typeLabel}`)
        if (field('Unit Price') !== '') throw new Error(`Unit Price must be empty for ${typeLabel}`)
        addStandIn(ticker)
        draft = {
          type: TransactionType.Dividend,
          assetType: AssetType.MutualFund,
          symbol: ticker,
          description: field('Security Name') || ticker,
          quantity: null,
          price: dollars,
          date: iso,
          fees: 0,
          importSource: ImportSource.CSV_IMPORT,
          notes: null,
          matchedLotIds: [],
        }
      } else {
        if (ticker === '') throw new Error(`Security Ticker is empty for ${typeLabel}`)
        const buying = kind === 'buy'
        if (buying ? dollars >= 0 : dollars <= 0) throw new Error(`Dollars must be ${buying ? 'below' : 'above'} 0 for ${typeLabel}`)
        if (buying ? units <= 0 : units >= 0) throw new Error(`Units must be ${buying ? 'above' : 'below'} 0 for ${typeLabel}`)
        const unitPrice = parseMoney(field('Unit Price'), 'Unit Price')
        if (unitPrice <= 0) throw new Error('Unit Price must be above 0')
        const gap = Math.abs(Math.abs(dollars) - Math.abs(units) * unitPrice)
        if (gap > AMOUNT_TOLERANCE.flat + AMOUNT_TOLERANCE.ratio * Math.abs(dollars)) {
          throw new Error('Units times Unit Price does not match Dollars')
        }

        if (hasNoPublicTicker(ticker)) {
          const byDay = prices.get(ticker) ?? new Map()
          // A day has one price point. A row with another price is still a full record, because its price is Dollars ÷ Units.
          if (!byDay.has(day)) byDay.set(day, unitPrice)
          prices.set(ticker, byDay)
          addStandIn(ticker)
        }

        draft = {
          type: buying ? TransactionType.Buy : TransactionType.Sell,
          assetType: AssetType.MutualFund,
          symbol: ticker,
          description: field('Security Name') || ticker,
          quantity: Math.abs(units),
          // Dollars are exact and the unit price is rounded, so the price that keeps the cash right is dollars per unit.
          price: Math.abs(dollars) / Math.abs(units),
          date: iso,
          fees: 0,
          importSource: ImportSource.CSV_IMPORT,
          notes: null,
          matchedLotIds: [],
        }
      }

      // The file has no record id, so rows with the same values here get a number in order of appearance. The Unit Price is not
      // among them, because it changes nothing in the record. The amounts are the parsed numbers, so a copy of the file that a
      // spreadsheet re-wrote ($ or trailing zeros gone) gets the same ids.
      const base = ['vestwell', sourceKey, typeLabel.toLowerCase(), day, ticker, dollars, units].join('|')
      const n = (seenIds.get(base) ?? 0) + 1
      seenIds.set(base, n)

      drafts.push({ ...draft, externalId: `${base}|${n}`, sourceKey })
    } catch (err) {
      rowErrors.push(`${at}: ${err instanceof Error ? err.message : 'could not be read'}.`)
    }
  })

  if (drafts.length === 0) {
    const shown = rowErrors.slice(0, MAX_REPORTED_ERRORS)
    if (rowErrors.length > shown.length) shown.push(`${rowErrors.length - shown.length} more rows have errors.`)
    return reject(shown)
  }

  const priceSeries: Record<string, PricePoint[]> = {}
  for (const [symbol, byDay] of prices) {
    priceSeries[symbol] = [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, close]) => ({ date, close }))
  }
  return { ok: true, file: { rows: drafts, rowErrors, prices: priceSeries, proxies, unmapped: [...unmapped] } }
}
