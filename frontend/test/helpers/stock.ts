import { AssetKind, AssetType, Bank, ImportSource, TransactionType } from '~/types/enums'
import type { Account, Transaction, VaultPayload } from '~/types/vault'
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

const BILL = { symbol: '912797ZZ9', assetType: AssetType.CashEquivalent }

/** A T-bill purchase. `price` is per $1 of face value. */
export function billBuy(face: number, price: number, date: string, partial: Partial<Transaction> = {}): Transaction {
  return buy(face, price, date, { ...BILL, description: 'US TREASURY BILL26 U S T BILL DUE 07/01/26', ...partial })
}

/** The Schwab row of a bill that matured: a negative quantity at $1, and no due date. */
export function billMatured(face: number, date: string, partial: Partial<Transaction> = {}): Transaction {
  return sell(-face, 1, date, { ...BILL, description: 'US TREASURY BILXXX**MATURED**', ...partial })
}

export function billSell(face: number, price: number, date: string, partial: Partial<Transaction> = {}): Transaction {
  return sell(face, price, date, { ...BILL, description: 'US TREASURY BILL26 U S T BILL DUE 07/01/26', ...partial })
}

export function stockPayload(transactions: Transaction[], overrides: Partial<VaultPayload> = {}): VaultPayload {
  return cryptoPayload({ assets: [stockAccount()], transactions, ...overrides })
}
