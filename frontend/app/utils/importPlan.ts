// ─────────────────────────────────────────────────────────────────────────────
// utils/importPlan.ts
//
// What the listed bank files would add to the open data. Pure: the Update page
// shows the plan, and the save calculates it again with the data of that moment.
//
// Rules (docs/superpowers/specs/2026-12-01-net-worth-design.md, section 22):
//   • The files count in list order, so a row that 2 files hold is added once.
//   • An Optum file names a fund and gives no ticker, so the user is asked once.
//     Repeat rows are found by the fund name, whatever the ticker is.
// ─────────────────────────────────────────────────────────────────────────────

import { AssetKind, Bank, ImportSource, ValuationMode } from '@/types/enums'
import type { Account, Transaction, VaultPayload } from '@/types/vault'
import { accountsOf, isAccountClosed } from '@/utils/accounts'
import { FORMAT_NAMES } from '@/utils/bankFile'
import type { BankFile, FileRow } from '@/utils/bankFile'
import { newRows } from '@/utils/importMatch'
import type { NewTransaction } from '@/utils/importMatch'
import { daysBetween, localDate } from '@/utils/netWorth'
import { hasNoPublicTicker, placeVestwellRows } from '@/utils/vestwell'

/** Fund name in upper case → its ticker, or null when the user said that it has none. */
export type FundTickers = Readonly<Record<string, string | null>>

/** A file on the list. `accountId` is the user's pick. */
export interface StagedFile {
  id: string
  name: string
  content: BankFile
  accountId: string | null
}

/** A share price of a fund, to compare a ticker with. */
export interface SharePrice {
  date: string // YYYY-MM-DD
  price: number
}

export interface FundQuestion {
  name: string
  /** A ticker that the user can take over, or an empty text. */
  suggestion: string
  /** The newest one in the file. */
  sample: SharePrice | null
}

/** A fund name whose ticker the user gave, or that has none. */
export interface SavedFund {
  name: string
  ticker: string | null
  records: number
  /** The newest one in the records. */
  sample: SharePrice | null
}

/** Saved records of a fund that get another symbol: the ticker, or the name when it has none. */
export interface FundMove {
  name: string
  ticker: string | null
  count: number
}

export interface FilePlan {
  id: string
  name: string
  bank: Bank | null
  /** `needs-…` waits for the user, and the save waits with it. */
  state: 'ready' | 'needs-account' | 'needs-ticker' | 'no-account' | 'rejected'
  /** The accounts that fit. Empty for a file that finds its accounts by itself. */
  choices: Account[]
  /** Where the records go. */
  accounts: Account[]
  /** Records in the file, without the rows that have an error or are left out. */
  rows: number
  added: NewTransaction[]
  inApp: number
  /** Rows that a file before this one on the list adds. */
  inOtherFile: number
  rowErrors: string[]
  leftOut: number
  /** Why the file cannot go in. */
  reasons: string[]
  /** The new fund names that this file is the first to hold. */
  questions: FundQuestion[]
  /** The fund names of this file that still have no answer. */
  unanswered: string[]
  moves: FundMove[]
  /** Funds with no public ticker and no stand-in for their data. */
  needStandIn: string[]
}

export interface ImportPlan {
  files: FilePlan[]
  /** What the user changed in the saved tickers. */
  changes: FundMove[]
  /** Saved records that get another symbol, by ID. */
  symbols: Map<string, string>
  /** All answers after the save. */
  tickers: Record<string, string | null>
}

export interface ImportAccount {
  account: Account
  lastDate: string | null
  ageDays: number | null
}

const MAX_TICKER_LENGTH = 20

const upper = (text: string | null | undefined): string => (text ?? '').trim().toUpperCase()

/** Null for an empty text. */
export function parseTicker(text: string): { ticker: string } | { error: string } | null {
  const ticker = upper(text)
  if (ticker === '') return null
  if (hasNoPublicTicker(ticker)) return { error: 'This is a fund ID with 9 characters, not a ticker.' }
  if (!/^[A-Z0-9][A-Z0-9.-]*$/.test(ticker) || ticker.length > MAX_TICKER_LENGTH) return { error: 'This is not a ticker. Example: VTSAX.' }
  return { ticker }
}

/** A cash account with a typed balance does not follow its records, so a file cannot update it. */
function isFillable(account: Account, today: string): boolean {
  return !isAccountClosed(account, today) && !(account.kind === AssetKind.Cash && account.valuationMode === ValuationMode.Typed)
}

/**
 * The fund of a record in an Optum account, or null when it is none of `names`. A file writes the fund name as the
 * description, and it stays there when the symbol becomes a ticker.
 */
function fundOf(tx: NewTransaction, names: ReadonlySet<string>): string | null {
  const description = upper(tx.description)
  if (tx.importSource === ImportSource.CSV_IMPORT && names.has(description)) return description
  const symbol = upper(tx.symbol)
  return names.has(symbol) ? symbol : null
}

/**
 * Finds the fund of a record by the saved tickers too. A record that the user typed, or whose description the user changed,
 * has only its ticker. It is of no fund when 2 funds have that ticker.
 */
function savedFundFinder(saved: FundTickers): (tx: NewTransaction) => string | null {
  const names = new Set(Object.keys(saved))
  const byTicker = new Map<string, string | null>()
  for (const [name, ticker] of Object.entries(saved)) byTicker.set(ticker ?? name, byTicker.has(ticker ?? name) ? null : name)
  return (tx) => fundOf(tx, names) ?? byTicker.get(upper(tx.symbol)) ?? null
}

function optumAccountIds(p: VaultPayload): Set<string> {
  return new Set(accountsOf(p).flatMap((account) => (account.bank === Bank.OPTUM ? [account.id] : [])))
}

/** Move the records of a fund that `isOfFund` finds. Records that moved already stay. */
function moveRecords(
  transactions: readonly Transaction[],
  symbols: Map<string, string>,
  name: string,
  ticker: string | null,
  isOfFund: (tx: Transaction) => boolean,
): FundMove {
  const symbol = ticker ?? name
  let count = 0
  for (const tx of transactions) {
    if (symbols.has(tx.id) || upper(tx.symbol) === symbol || !isOfFund(tx)) continue
    symbols.set(tx.id, symbol)
    count++
  }
  return { name, ticker, count }
}

/** A changed ticker counts in every Optum account, because the answer does. */
function planChanges(p: VaultPayload, answers: FundTickers, symbols: Map<string, string>): FundMove[] {
  const saved: FundTickers = p.fundTickers ?? {}
  const findFund = savedFundFinder(saved)
  const optumIds = optumAccountIds(p)
  const changes: FundMove[] = []
  for (const [name, old] of Object.entries(saved)) {
    const ticker = answers[name]
    if (ticker === undefined || ticker === old) continue
    changes.push(moveRecords(p.transactions, symbols, name, ticker, (tx) => optumIds.has(tx.accountId) && findFund(tx) === name))
  }
  return changes
}

function newestPrice(rows: readonly FileRow[]): SharePrice | null {
  const priced = rows.filter((row) => row.quantity && row.price > 0)
  const newest = priced.reduce<FileRow | null>((last, row) => (last === null || row.date > last.date ? row : last), null)
  return newest ? { date: localDate(newest.date, newest.date.slice(0, 10)), price: newest.price } : null
}

function questionOf(p: VaultPayload, accountIds: ReadonlySet<string>, rows: readonly FileRow[], name: string): FundQuestion {
  const names = new Set([name])
  const renamed = p.transactions.find((tx) => accountIds.has(tx.accountId) && upper(tx.symbol) !== name && fundOf(tx, names) === name)
  // A word is only a ticker by its look, so the user still has to take it over.
  const suggested = renamed ? parseTicker(renamed.symbol) : name.length <= 6 ? parseTicker(name) : null
  return {
    name,
    suggestion: suggested && 'ticker' in suggested ? suggested.ticker : '',
    sample: newestPrice(rows.filter((row) => row.symbol === name)),
  }
}

export function planImport(p: VaultPayload, staged: readonly StagedFile[], answers: FundTickers, today: string): ImportPlan {
  const accounts = accountsOf(p)
  const symbols = new Map<string, string>()
  const saved: FundTickers = p.fundTickers ?? {}
  const tickers: Record<string, string | null> = { ...saved }
  const changes = planChanges(p, answers, symbols)
  for (const { name, ticker } of changes) tickers[name] = ticker

  const asked = new Set<string>()
  /** What the files before this one add. Fund records have the name as symbol here. */
  const earlier: NewTransaction[] = []

  /** `findNew` gives the rows that are not among the saved records and `more`. */
  const count = (file: FilePlan, rows: number, findNew: (more: readonly NewTransaction[]) => NewTransaction[]): void => {
    const fresh = findNew([])
    file.added = earlier.length > 0 && fresh.length > 0 ? findNew(earlier) : fresh
    file.inApp = rows - fresh.length
    file.inOtherFile = fresh.length - file.added.length
    earlier.push(...file.added)
  }

  const planAccountFile = (file: FilePlan, bank: Bank, rows: readonly FileRow[], pick: string | null): void => {
    file.choices = accounts.filter((account) => account.bank === bank && isFillable(account, today))
    if (file.choices.length === 0) {
      file.state = 'no-account'
      file.reasons = [
        bank === Bank.OTHER
          ? 'No open account takes a general file. Add an account in Settings and set its bank to Other.'
          : `No open ${FORMAT_NAMES[bank]} account. Add one in Settings, or open the closed one again.`,
      ]
      return
    }
    // The rows of a file become coins in a crypto account, so the app never picks one by itself.
    const only = file.choices.length === 1 && file.choices[0]!.kind !== AssetKind.Crypto ? file.choices[0] : undefined
    const account = only ?? file.choices.find(({ id }) => id === pick)

    const funds = bank === Bank.OPTUM ? new Set(rows.map((row) => row.symbol).filter(Boolean)) : new Set<string>()
    const possible = new Set((account ? [account] : file.choices).map(({ id }) => id))
    for (const name of funds) {
      if (saved[name] !== undefined) continue
      if (!asked.has(name)) file.questions.push(questionOf(p, possible, rows, name))
      asked.add(name)
      if (answers[name] === undefined) file.unanswered.push(name)
      else tickers[name] = answers[name]
    }
    file.state = !account ? 'needs-account' : file.unanswered.length > 0 ? 'needs-ticker' : 'ready'
    if (!account) return

    file.accounts = [account]
    const incoming = rows.map((row) => ({ ...row, accountId: account.id }))
    if (bank !== Bank.OPTUM) return count(file, rows.length, (more) => newRows([...p.transactions, ...more], incoming))

    const names = new Set([...funds, ...Object.keys(saved)])
    const findFund = savedFundFinder(saved)
    /** Records of a known fund, with the name as symbol. */
    const named: NewTransaction[] = []
    /** The others. One whose description the user changed has only a ticker, and no saved fund or more than one has that. */
    const others: NewTransaction[] = []
    for (const tx of p.transactions) {
      const fund = tx.accountId === account.id ? (fundOf(tx, names) ?? findFund(tx)) : null
      if (fund === null) others.push(tx)
      else named.push({ ...tx, symbol: fund })
    }
    const tickerNow = (name: string): string => (saved[name] === undefined ? tickers[name] : saved[name]) ?? name
    count(file, rows.length, (more) => {
      const fresh = newRows([...named, ...others, ...more], incoming)
      const byTicker = new Map(fresh.filter((row) => tickerNow(row.symbol) !== row.symbol).map((row) => [{ ...row, symbol: tickerNow(row.symbol) }, row]))
      const isNew = new Set(newRows(others, [...byTicker.keys()]).map((row) => byTicker.get(row)))
      return fresh.filter((row) => tickerNow(row.symbol) === row.symbol || isNew.has(row))
    })
    file.added = file.added.map((row) => ({ ...row, symbol: tickers[row.symbol] ?? row.symbol }))
    for (const name of funds) {
      const ticker = tickers[name]
      if (!ticker) continue
      const move = moveRecords(p.transactions, symbols, name, ticker, (tx) => tx.accountId === account.id && fundOf(tx, names) === name)
      if (move.count > 0) file.moves.push(move)
    }
  }

  const files = staged.map(({ id, name, content, accountId }): FilePlan => {
    const file: FilePlan = {
      id,
      name,
      bank: null,
      state: 'ready',
      choices: [],
      accounts: [],
      rows: 0,
      added: [],
      inApp: 0,
      inOtherFile: 0,
      rowErrors: [],
      leftOut: 0,
      reasons: [],
      questions: [],
      unanswered: [],
      moves: [],
      needStandIn: [],
    }
    if (content.kind === 'rejected') return { ...file, bank: content.bank, state: 'rejected', reasons: content.reasons }

    if (content.kind === 'account') {
      Object.assign(file, { bank: content.bank, rows: content.rows.length, rowErrors: content.rowErrors, leftOut: content.leftOut })
      planAccountFile(file, content.bank, content.rows, accountId)
      return file
    }

    Object.assign(file, { bank: Bank.VESTWELL, rows: content.file.rows.length, rowErrors: content.file.rowErrors })
    const placed = placeVestwellRows(content.file.rows, accounts, today)
    if (!placed.ok) return { ...file, state: 'no-account', reasons: placed.errors }
    const filled = new Set(placed.transactions.map((row) => row.accountId))
    file.accounts = accounts.filter((account) => filled.has(account.id))
    file.needStandIn = content.file.unmapped.filter((symbol) => !p.fundOverrides[symbol]?.proxy)
    count(file, placed.transactions.length, (more) => newRows([...p.transactions, ...more], placed.transactions))
    return file
  })

  return { files, changes, symbols, tickers }
}

/** The funds of the Optum files that went in, for the list where the user changes a ticker. */
export function savedFunds(p: VaultPayload): SavedFund[] {
  const saved: FundTickers = p.fundTickers ?? {}
  const tickers = Object.entries(saved)
  if (tickers.length === 0) return []
  const findFund = savedFundFinder(saved)
  const optumIds = optumAccountIds(p)
  const byName = new Map<string, Transaction[]>()
  for (const tx of p.transactions) {
    const name = optumIds.has(tx.accountId) ? findFund(tx) : null
    if (name !== null) byName.set(name, [...(byName.get(name) ?? []), tx])
  }
  return tickers.map(([name, ticker]) => {
    const records = byName.get(name) ?? []
    return { name, ticker, records: records.length, sample: newestPrice(records) }
  })
}

/** The accounts that files fill, with the age of their newest record. An account with an exchange connection updates itself. */
export function importAccounts(p: VaultPayload, today: string): ImportAccount[] {
  const newest = new Map<string, string>()
  const fromFile = new Set<string>()
  for (const tx of p.transactions) {
    if (tx.date > (newest.get(tx.accountId) ?? '')) newest.set(tx.accountId, tx.date)
    if (tx.importSource === ImportSource.CSV_IMPORT) fromFile.add(tx.accountId)
  }
  const connected = new Set(p.exchangeConnections.map((connection) => connection.accountId))
  return accountsOf(p)
    .filter((account) => isFillable(account, today) && !connected.has(account.id) && (account.kind === AssetKind.Investment || fromFile.has(account.id)))
    .map((account) => {
      const last = newest.get(account.id)
      const lastDate = last === undefined ? null : localDate(last, today)
      return { account, lastDate, ageDays: lastDate === null ? null : daysBetween(lastDate, today) }
    })
}
