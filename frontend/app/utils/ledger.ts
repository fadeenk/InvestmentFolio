// Writes the results of the stock ledger (utils/stockLedger.ts) and of the crypto ledger (utils/cryptoLedger.ts) to the payload.

import { AssetKind, ImportSource, ValuationMode } from '@/types/enums'
import type { Position, Transaction, VaultPayload } from '@/types/vault'
import { accountsOf, cryptoAccountIds } from '@/utils/accounts'
import { cashMovements, cashReadingOn, createCashReader, readingsOf } from '@/utils/cashReadings'
import { computeCryptoLedger } from '@/utils/cryptoLedger'
import { todayISO } from '@/utils/netWorth'
import { computeStockLedger } from '@/utils/stockLedger'

/** Share counts closer than this are equal: a count keeps 6 decimals. */
const SHARE_TOLERANCE = 1.5e-6

function roundCurrency(value: number): number {
  return Math.round(value * 100) / 100 + 0
}

/** A record that an API Sync wrote cannot be edited or deleted. A CSV import can: it only uses an id to skip rows it has already read. */
export function isSyncLocked(tx: Pick<Transaction, 'externalId' | 'importSource'>): boolean {
  return Boolean(tx.externalId) && tx.importSource !== ImportSource.CSV_IMPORT
}

function recalculateStockRecords(payload: VaultPayload, today: string): void {
  const now = new Date().toISOString()
  const cryptoIds = cryptoAccountIds(payload)
  const isCrypto = (record: { accountId: string }): boolean => cryptoIds.has(record.accountId)
  const stock = computeStockLedger(payload, today)

  payload.positions = [...stock.positions, ...payload.positions.filter(isCrypto)]
  payload.taxLots = [...stock.taxLots, ...payload.taxLots.filter(isCrypto)]
  payload.closedLots = [...stock.closedLots, ...payload.closedLots.filter(isCrypto)]
  payload.dividends = [...stock.income, ...payload.dividends.filter(isCrypto)]

  for (const account of accountsOf(payload)) {
    if (account.kind === AssetKind.Crypto || account.valuationMode === ValuationMode.Typed) continue
    const cashReadings = readingsOf(account)
    if (!stock.cashByAccount.has(account.id) && !cashReadingOn({ cashReadings }, today)) continue
    const cash = createCashReader(cashReadings, cashMovements(account, payload.transactions, today))(today)
    const marketValue = stock.positions.reduce((sum, p) => sum + (p.accountId === account.id ? p.marketValue : 0), 0)
    account.cashBalance = cash
    account.currentBalance = roundCurrency(cash + marketValue)
    account.lastUpdatedAt = now
  }
}

export function recalculateCryptoRecords(payload: VaultPayload, today: string = todayISO()): void {
  const now = new Date().toISOString()
  const cryptoIds = cryptoAccountIds(payload)
  const isStock = (record: { accountId: string }): boolean => !cryptoIds.has(record.accountId)
  const crypto = computeCryptoLedger(payload, today)

  payload.positions = [...payload.positions.filter(isStock), ...crypto.positions]
  payload.taxLots = [...payload.taxLots.filter(isStock), ...crypto.taxLots]
  payload.closedLots = [...payload.closedLots.filter(isStock), ...crypto.closedLots]
  payload.dividends = [...payload.dividends.filter(isStock), ...crypto.income]

  for (const account of accountsOf(payload)) {
    if (account.kind !== AssetKind.Crypto || account.valuationMode === ValuationMode.Typed) continue
    account.cashBalance = crypto.cashByAccount.get(account.id) ?? 0
    account.currentBalance = crypto.balanceByAccount.get(account.id) ?? 0
    account.balanceHistory = crypto.balanceHistoryByAccount.get(account.id) ?? []
    account.lastUpdatedAt = now
  }
}

/** Shares by account and symbol. The newest Position of a holding counts. */
function shareCounts(positions: readonly Position[]): Map<string, number> {
  const byAge = [...positions].sort((a, b) => (a.snapshotAt ?? '').localeCompare(b.snapshotAt ?? ''))
  return new Map(byAge.map((p) => [`${p.accountId}::${p.symbol.toUpperCase()}`, p.quantity]))
}

/**
 * Bring the stock records that an older build saved to the current rules. The account balances and their history stay as they are.
 * An account whose saved records do not follow from its transactions keeps them, so opening a file never changes a share count.
 */
export function upgradeStockRecords(payload: VaultPayload): void {
  const stock = computeStockLedger(payload)
  const upgraded = new Set(stock.cashByAccount.keys())

  const before = shareCounts(payload.positions)
  const after = shareCounts(stock.positions)
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    if (Math.abs((before.get(key) ?? 0) - (after.get(key) ?? 0)) > SHARE_TOLERANCE) upgraded.delete(key.slice(0, key.lastIndexOf('::')))
  }

  const transactionIds = new Set(payload.transactions.map((tx) => tx.id))
  for (const lot of payload.taxLots) if (!transactionIds.has(lot.openingTransactionId)) upgraded.delete(lot.accountId)
  for (const lot of payload.closedLots) if (!transactionIds.has(lot.closingTransactionId)) upgraded.delete(lot.accountId)
  for (const record of payload.dividends) if (!transactionIds.has(record.transactionId)) upgraded.delete(record.accountId)

  const replace = <T extends { accountId: string }>(saved: readonly T[], next: readonly T[]): T[] => [
    ...next.filter((record) => upgraded.has(record.accountId)),
    ...saved.filter((record) => !upgraded.has(record.accountId)),
  ]
  payload.positions = replace(payload.positions, stock.positions)
  payload.taxLots = replace(payload.taxLots, stock.taxLots)
  payload.closedLots = replace(payload.closedLots, stock.closedLots)
  payload.dividends = replace(payload.dividends, stock.income)
}

export function recalculateDerivedDataFromTransactions(payload: VaultPayload, today: string = todayISO()): void {
  recalculateStockRecords(payload, today)
  recalculateCryptoRecords(payload, today)
}
