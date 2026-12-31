import { AssetType, Bank, TransactionType } from '@/types/enums'
import type { SecurityTransfer } from '@/types/vault'
import { isTreasuryBill } from '@/utils/treasuryBills'

export interface CsvRow {
  [key: string]: string
}

export type CsvSchema = {
  requiredColumns: string[]
  mapRow: (row: CsvRow) => {
    rawType: string
    symbol: string
    description: string
    quantity: number | null
    price: number
    date: string
    fees: number
    assetType: AssetType | undefined
    externalId: string | null
    notes: string | null
    /** Set when the row moves shares between brokers. */
    securityTransfer?: SecurityTransfer
  }
  filterRow?: (row: CsvRow) => boolean
}

/** One schema per bank whose file holds one account. A Vestwell file holds two, so `utils/vestwell.ts` reads it. */
export const CSV_SCHEMAS_BY_BANK: Record<Exclude<Bank, Bank.VESTWELL>, CsvSchema> = {
  [Bank.OTHER]: {
    requiredColumns: ['date', 'type', 'action', 'symbol', 'amount', 'price', 'fees', 'total'],
    mapRow: (row) => {
      const rawType = row.type || row.action || ''
      return {
        rawType,
        symbol: (row.symbol ?? '').trim().toUpperCase(),
        description: row.action ?? row.symbol ?? '',
        quantity: toOptionalNumber(row.amount),
        price: toNumber(row.price, 0),
        date: row.date ?? '',
        fees: toNumber(row.fees, 0),
        assetType: toAssetType(row.assettype, row.action ?? row.symbol ?? ''),
        externalId: row.externalid || null,
        notes: row.notes || null,
      }
    },
  },
  [Bank.OPTUM]: {
    requiredColumns: ['date', 'transaction type', 'requested action', 'amount', 'fund name', 'shares', 'share price'],
    mapRow: (row) => {
      // 'Transaction type' describes what happened; 'requested action' describes
      // the funding source. Generic cash-container labels (e.g. CASH RECEIPT for
      // a dividend payout) defer to the source column, otherwise the event wins —
      // e.g. PURCHASE OF SHARES funded by DIVIDEND RECEIVED must import as Buy.
      const txnType = (row['transaction type'] ?? '').trim()
      const requested = (row['requested action'] ?? '').trim()
      const txnNormalized = txnType.toUpperCase().replace(/[\s-]+/g, '_')
      const rawType = OPTUM_CASH_CONTAINER.test(txnNormalized) ? requested || txnType : txnType || requested
      const quantity = toOptionalNumber(row.shares)
      const amount = toOptionalNumber(row.amount)
      const sharePrice = toOptionalNumber(row['share price'])
      // Cash-only legs (e.g. CASH RECEIPT with 0 shares) carry the fund NAV in
      // 'share price' — value them at 'amount' instead.
      const price = quantity ? (sharePrice ?? amount ?? 0) : (amount ?? 0)

      return {
        rawType,
        symbol: (row['fund name'] ?? '').trim().toUpperCase(),
        description: row['fund name'] ?? '',
        quantity,
        price,
        date: row.date ?? '',
        fees: 0,
        assetType: toAssetType(row.assettype, row['fund name'] ?? row['requested action'] ?? ''),
        externalId: row.externalid || null,
        notes: row.notes || null,
      }
    },
  },
  [Bank.SCHWAB]: {
    requiredColumns: ['date', 'action', 'symbol', 'description', 'quantity', 'price', 'fees & comm', 'amount'],
    filterRow: (row) => {
      if (row.action === 'Security Transfer') return isNonZero(row.quantity) || isNonZero(row.amount)
      return row.action !== 'Full Redemption Adj'
    },
    mapRow: (row) => {
      const base = {
        symbol: (row.symbol ?? '').trim().toUpperCase(),
        description: row.description ?? '',
        date: row.date ?? '',
        fees: toNumber(row['fees & comm'], 0),
        assetType: toAssetType(row.assettype, row.description),
        externalId: row.externalid || null,
        notes: row.notes || null,
      }
      if (row.action === 'Security Transfer') return { ...base, ...readSecurityTransfer(row, base.symbol) }
      if (SCHWAB_CHARGES.has(row.action ?? '')) return { ...base, ...readCharge(row) }

      const quantity = row.action === 'Full Redemption' ? toOptionalNumber(row.quantity)! * -1 : toOptionalNumber(row.quantity)
      return {
        ...base,
        rawType: processSchwabAction(row.action, row.description),
        quantity,
        price: getSchwabPrice(row, quantity, base.fees) ?? toOptionalNumber(row.amount) ?? 0,
      }
    },
  },
}

/**
 * Optum labels that describe a generic cash container rather than the economic
 * event. For these rows the funding source in 'requested action' (e.g.
 * DIVIDEND RECEIVED) is the meaningful type.
 */
const OPTUM_CASH_CONTAINER = /^(CASH|CASH_RECEIPT|CONTRIBUTION|CONTRIBUTIONS|DISTRIBUTION|DISTRIBUTIONS)$/

/** True when the text holds a digit other than 0. */
function isNonZero(value: string | undefined): boolean {
  return /[1-9]/.test(value ?? '')
}

/** Schwab actions that take money out of the account for a security and move no shares. */
const SCHWAB_CHARGES: ReadonlySet<string> = new Set(['Foreign Tax Paid', 'ADR Mgmt Fee'])

/** A charge moves cash only. A positive amount is a refund. The description names the charge, because the type does not. */
function readCharge(row: CsvRow): { rawType: TransactionType; description: string; quantity: null; price: number; fees: number } {
  const amount = toOptionalNumber(row.amount)
  if (!amount) throw new Error(`The ${row.action} row of ${row.date} has no amount`)
  return {
    rawType: amount < 0 ? TransactionType.WITHDRAWAL : TransactionType.DEPOSIT,
    description: [row.action, row.description].filter(Boolean).join(': '),
    quantity: null,
    price: Math.abs(amount),
    fees: 0,
  }
}

/** A "Security Transfer" row with a quantity moves shares, with no cost. With only an amount it moves cash. The sign gives the direction. */
function readSecurityTransfer(
  row: CsvRow,
  symbol: string,
): { rawType: TransactionType; quantity: number | null; price: number; securityTransfer?: SecurityTransfer } {
  const quantity = toOptionalNumber(row.quantity)
  if (quantity) {
    if (!symbol) throw new Error(`A Security Transfer row of ${row.date} has a quantity and no symbol`)
    return {
      rawType: quantity > 0 ? TransactionType.TRANSFER_IN : TransactionType.TRANSFER_OUT,
      quantity,
      price: 0,
      securityTransfer: { sameShares: null, costBasis: null, acquiredOn: null },
    }
  }
  const amount = toNumber(row.amount)
  return { rawType: amount > 0 ? TransactionType.TRANSFER_IN : TransactionType.TRANSFER_OUT, quantity: null, price: Math.abs(amount) }
}

function getSchwabPrice(row: CsvRow, quantity: number | null, fees: number): number | null {
  if (row.action === 'Full Redemption') return 1
  if (isTreasuryBill(row.description) && (row.action === 'Buy' || row.action === 'Sell')) return getBillPrice(row, quantity, fees)
  return toOptionalNumber(row.price)
}

/** A bill costs less than $1 for each $1 of face value, so a higher price is per $100. */
const MAX_BILL_PRICE = 1.5

/** The price per $1 of face value. Schwab lists some bills per $100 and some per $1, so the Amount decides which one the row has. */
function getBillPrice(row: CsvRow, quantity: number | null, fees: number): number | null {
  const listed = toOptionalNumber(row.price)
  const amount = toOptionalNumber(row.amount)
  if (!amount || !quantity) return listed !== null && listed > MAX_BILL_PRICE ? listed / 100 : listed

  const paid = (Math.abs(amount) + (row.action === 'Buy' ? -fees : fees)) / Math.abs(quantity)
  const fits = [listed, listed === null ? null : listed / 100].find((price) => price !== null && Math.abs(price - paid) <= paid * 0.01)
  return fits ?? Math.round(paid * 1e8) / 1e8
}

const SCHWAB_REINVESTED_INCOME: ReadonlySet<string> = new Set(['Reinvest Dividend', 'Short Term Cap Gain Reinvest', 'Long Term Cap Gain Reinvest'])

function processSchwabAction(action: string | undefined, description: string | undefined): string {
  if (!action) return ''
  else if (action === 'Full Redemption') return TransactionType.Sell
  else if (action === 'Qualified Dividend' || SCHWAB_REINVESTED_INCOME.has(action)) return TransactionType.Dividend
  else if (action === 'Reinvest Shares') return TransactionType.Buy
  else if (action === 'Journal' && description?.startsWith('TRANSFER FUNDS')) return TransactionType.DEPOSIT
  return action
}

function filledLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
}

const columnsOf = (line: string): string[] => splitCsvLine(line).map((column) => column.trim().toLowerCase())

/** The column names in lower case, from the first line that is not blank. */
export function csvColumns(text: string): string[] {
  const first = filledLines(text)[0]
  return first === undefined ? [] : columnsOf(first)
}

export function parseCsvText(text: string): CsvRow[] {
  const lines = filledLines(text)

  if (lines.length < 2) {
    return []
  }

  const headers = columnsOf(lines[0] ?? '')
  const rows: CsvRow[] = []

  for (let i = 1; i < lines.length; i += 1) {
    const parts = splitCsvLine(lines[i] ?? '')
    const row: CsvRow = {}

    headers.forEach((header, index) => {
      row[header] = (parts[index] ?? '').trim()
    })

    rows.push(row)
  }

  return rows
}

function splitCsvLine(line: string): string[] {
  const values: string[] = []
  let current = ''
  let inQuotes = false

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]

    if (ch === '"') {
      const next = line[i + 1]
      if (inQuotes && next === '"') {
        current += '"'
        i += 1
      } else {
        inQuotes = !inQuotes
      }
      continue
    }

    if (ch === ',' && !inQuotes) {
      values.push(current)
      current = ''
      continue
    }

    current += ch
  }

  values.push(current)
  return values
}

export function toTransactionType(rawType: string): TransactionType {
  const normalized = rawType
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_')

  switch (normalized) {
    case 'BUY':
    case 'PURCHASE':
    case 'PURCHASE_OF_SHARES':
      return TransactionType.Buy
    case 'SELL':
    case 'SALE':
    case 'SALE_OF_SHARES':
      return TransactionType.Sell
    case 'DIVIDEND':
    case 'DIV':
    case 'CASH_DIVIDEND':
    case 'DIVIDEND_RECEIVED':
    case 'DIVIDENDS_RECEIVED':
      return TransactionType.Dividend
    case 'INTEREST':
    case 'CREDIT_INTEREST':
      return TransactionType.Interest
    case 'SPLIT':
      return TransactionType.Split
    case 'DEPOSIT':
    case 'FUNDS_RECEIVED':
    case 'CONTRIBUTION':
    case 'CONTRIBUTIONS':
      return TransactionType.DEPOSIT
    case 'WITHDRAWAL':
      return TransactionType.WITHDRAWAL
    case 'TRANSFER_IN':
      return TransactionType.TRANSFER_IN
    case 'TRANSFER_OUT':
      return TransactionType.TRANSFER_OUT
    case 'JOURNAL':
      return TransactionType.Journal
    default:
      throw new Error(`Unsupported transaction type: ${rawType}`)
  }
}

export function toAssetType(rawAssetType: string | undefined, description: string | undefined): AssetType {
  const normalized = (rawAssetType ?? '').trim().toUpperCase()
  if (isTreasuryBill(description)) return AssetType.CashEquivalent

  switch (normalized) {
    case 'BOND':
      return AssetType.Bond
    case 'ETF':
      return AssetType.ETF
    case 'MUTUALFUND':
    case 'MUTUAL_FUND':
      return AssetType.MutualFund
    case 'CASH':
      return AssetType.Cash
    case 'CRYPTO':
      return AssetType.Crypto
    case 'STOCK':
    default:
      return AssetType.Stock
  }
}

export function toNumber(value: string | undefined, defaultValue = 0): number {
  if (!value || value.trim() === '') {
    return defaultValue
  }

  let normalized = value.trim()
  let isNegative = false

  if (/^\(.*\)$/.test(normalized)) {
    isNegative = true
    normalized = normalized.slice(1, -1)
  }

  if (normalized.endsWith('-')) {
    isNegative = !isNegative
    normalized = normalized.slice(0, -1)
  }

  normalized = normalized.replace(/[$,\s]/g, '')

  if (normalized.startsWith('-')) {
    isNegative = !isNegative
    normalized = normalized.slice(1)
  } else if (normalized.startsWith('+')) {
    normalized = normalized.slice(1)
  }

  const parsed = Number(normalized)
  if (!Number.isFinite(parsed)) {
    throw new Error(`Invalid number: ${value}`)
  }

  return isNegative ? -Math.abs(parsed) : parsed
}

export function toOptionalNumber(value: string | undefined): number | null {
  if (!value || value.trim() === '') {
    return null
  }

  return toNumber(value)
}

export function normalizeDate(rawDate: string): string {
  const date = new Date(rawDate)
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid date: ${rawDate}`)
  }

  return date.toISOString()
}
