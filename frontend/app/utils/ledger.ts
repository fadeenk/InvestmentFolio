// Writes the results of the stock ledger (utils/stockLedger.ts) and of the crypto ledger (utils/cryptoLedger.ts) to the payload.

import { AssetKind, ImportSource, ValuationMode } from '@/types/enums'
import type { Transaction, VaultPayload } from '@/types/vault'
import { accountsOf, cryptoAccountIds } from '@/utils/accounts'
import { computeCryptoLedger } from '@/utils/cryptoLedger'
import { computeStockLedger } from '@/utils/stockLedger'

function roundCurrency(value: number): number {
  return Math.round(value * 100) / 100 + 0
}

/** A record that an API Sync wrote cannot be edited or deleted. A CSV import can: it only uses an id to skip rows it has already read. */
export function isSyncLocked(tx: Pick<Transaction, 'externalId' | 'importSource'>): boolean {
  return Boolean(tx.externalId) && tx.importSource !== ImportSource.CSV_IMPORT
}

function recalculateStockRecords(payload: VaultPayload): void {
  const now = new Date().toISOString()
  const cryptoIds = cryptoAccountIds(payload)
  const isCrypto = (record: { accountId: string }): boolean => cryptoIds.has(record.accountId)
  const stock = computeStockLedger(payload)

  payload.positions = [...stock.positions, ...payload.positions.filter(isCrypto)]
  payload.taxLots = [...stock.taxLots, ...payload.taxLots.filter(isCrypto)]
  payload.closedLots = [...stock.closedLots, ...payload.closedLots.filter(isCrypto)]
  payload.dividends = [...stock.income, ...payload.dividends.filter(isCrypto)]

  for (const account of accountsOf(payload)) {
    if (account.kind === AssetKind.Crypto || account.valuationMode === ValuationMode.Typed) continue
    const cash = stock.cashByAccount.get(account.id)
    if (cash === undefined) continue
    const marketValue = stock.positions.reduce((sum, p) => sum + (p.accountId === account.id ? p.marketValue : 0), 0)
    account.cashBalance = cash
    account.currentBalance = roundCurrency(cash + marketValue)
    account.lastUpdatedAt = now
  }
}

/** Rebuild the lots, sales, income and Positions of the crypto accounts. The stock accounts stay as they are. */
export function recalculateCryptoRecords(payload: VaultPayload): void {
  const now = new Date().toISOString()
  const cryptoIds = cryptoAccountIds(payload)
  const isStock = (record: { accountId: string }): boolean => !cryptoIds.has(record.accountId)
  const crypto = computeCryptoLedger(payload)

  payload.positions = [...payload.positions.filter(isStock), ...crypto.positions]
  payload.taxLots = [...payload.taxLots.filter(isStock), ...crypto.taxLots]
  payload.closedLots = [...payload.closedLots.filter(isStock), ...crypto.closedLots]
  payload.dividends = [...payload.dividends.filter(isStock), ...crypto.income]

  for (const account of accountsOf(payload)) {
    if (account.kind !== AssetKind.Crypto || account.valuationMode === ValuationMode.Typed) continue
    // A crypto account is worth its Positions: the USD it was bought with is not kept in it.
    account.cashBalance = 0
    account.currentBalance = crypto.balanceByAccount.get(account.id) ?? 0
    account.balanceHistory = crypto.balanceHistoryByAccount.get(account.id) ?? []
    account.lastUpdatedAt = now
  }
}

export function recalculateDerivedDataFromTransactions(payload: VaultPayload): void {
  recalculateStockRecords(payload)
  recalculateCryptoRecords(payload)
}
