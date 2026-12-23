import { AssetKind, AssetType, Bank, ImportSource, TransactionType } from '~/types/enums'
import type { Account, SecurityTransfer, Transaction, VaultPayload } from '~/types/vault'
import { cryptoAccount, cryptoPayload } from './crypto'

/** A Schwab brokerage account. Made-up data only. */
export function stockAccount(id = 'acc1', partial: Partial<Account> = {}): Account {
  return { ...cryptoAccount(id, `Sample brokerage ${id}`), kind: AssetKind.Investment, bank: Bank.SCHWAB, ...partial }
}

let counter = 0

/** A record of a stock account, as a CSV import writes it. */
export function stockTx(partial: Partial<Transaction> & Pick<Transaction, 'type' | 'date'>): Transaction {
  counter++
  return {
    id: `stx-${counter}`,
    externalId: null,
    accountId: 'acc1',
    assetType: AssetType.Stock,
    symbol: 'ABCD',
    description: 'SAMPLE COMPANY',
    quantity: null,
    price: 0,
    fees: 0,
    importSource: ImportSource.CSV_IMPORT,
    importedAt: '2026-01-01T00:00:00.000Z',
    notes: null,
    matchedLotIds: [],
    ...partial,
  }
}

export function buy(quantity: number, price: number, date: string, partial: Partial<Transaction> = {}): Transaction {
  return stockTx({ type: TransactionType.Buy, quantity, price, date, ...partial })
}

export function sell(quantity: number, price: number, date: string, partial: Partial<Transaction> = {}): Transaction {
  return stockTx({ type: TransactionType.Sell, quantity, price, date, ...partial })
}

export function deposit(amount: number, date: string, partial: Partial<Transaction> = {}): Transaction {
  return stockTx({ type: TransactionType.DEPOSIT, symbol: '', price: amount, date, ...partial })
}

export function dividend(amount: number, date: string, partial: Partial<Transaction> = {}): Transaction {
  return stockTx({ type: TransactionType.Dividend, price: amount, date, ...partial })
}

const BILL = { symbol: '912797ZZ9', assetType: AssetType.CashEquivalent }

/** A T-bill purchase. `price` is per $1 of face value. */
export function billBuy(face: number, price: number, date: string, partial: Partial<Transaction> = {}): Transaction {
  return buy(face, price, date, { ...BILL, description: 'US TREASURY BILL26 U S T BILL DUE 07/01/26', ...partial })
}

/** A bill that matured: $1 for each $1 of face value, and no due date in the description. */
export function billMatured(face: number, date: string, partial: Partial<Transaction> = {}): Transaction {
  return sell(face, 1, date, { ...BILL, description: 'US TREASURY BILXXX**MATURED**', ...partial })
}

export function billSell(face: number, price: number, date: string, partial: Partial<Transaction> = {}): Transaction {
  return sell(face, price, date, { ...BILL, description: 'US TREASURY BILL26 U S T BILL DUE 07/01/26', ...partial })
}

export function stockPayload(transactions: Transaction[], overrides: Partial<VaultPayload> = {}): VaultPayload {
  return cryptoPayload({ assets: [stockAccount()], transactions, ...overrides })
}

/** Shares that came from another broker, or left for one, as a Schwab "Security Transfer" row. */
export function sharesIn(quantity: number, date: string, transfer: Partial<SecurityTransfer> = {}, partial: Partial<Transaction> = {}): Transaction {
  const securityTransfer = { sameShares: null, costBasis: null, acquiredOn: null, ...transfer }
  return stockTx({ type: TransactionType.TRANSFER_IN, quantity, date, securityTransfer, ...partial })
}

export function sharesOut(quantity: number, date: string, partial: Partial<Transaction> = {}): Transaction {
  return sharesIn(-quantity, date, {}, { type: TransactionType.TRANSFER_OUT, ...partial })
}
