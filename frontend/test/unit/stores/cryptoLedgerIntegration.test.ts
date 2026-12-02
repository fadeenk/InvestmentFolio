import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { useDataStore } from '~/stores/data.store'
import { generateBalanceHistories } from '~/stores/market.store'
import { useVaultStore } from '~/stores/vault.store'
import { AssetKind, AssetType, TransactionType, ValuationMode } from '~/types/enums'
import { VaultStatus } from '~/types/vault'
import type { Account, VaultPayload } from '~/types/vault'
import { backfillClosedLots, recalculateDerivedDataFromTransactions } from '~/utils/ledger'
import { buildNetWorth, todayISO } from '~/utils/netWorth'
import { BUY, SELL, cryptoAccount, cryptoPayload, cryptoTx } from '../../helpers/crypto'

function brokerage(): Account {
  return { ...cryptoAccount('acc1', 'Sample brokerage'), kind: AssetKind.Investment }
}

function mixedPayload(): VaultPayload {
  return cryptoPayload({
    assets: [brokerage(), cryptoAccount('w1', 'Sample exchange')],
    transactions: [
      cryptoTx({ accountId: 'acc1', type: BUY, symbol: 'AAPL', assetType: AssetType.Stock, quantity: 10, price: 100, date: '2024-01-02T12:00:00' }),
      cryptoTx({ accountId: 'acc1', type: SELL, symbol: 'AAPL', assetType: AssetType.Stock, quantity: 10, price: 120, date: '2024-02-02T12:00:00' }),
      cryptoTx({
        accountId: 'acc1',
        type: TransactionType.DEPOSIT,
        symbol: '',
        assetType: AssetType.Cash,
        quantity: null,
        price: 5000,
        date: '2024-01-01T12:00:00',
      }),
      cryptoTx({ accountId: 'w1', type: BUY, symbol: 'BTC', quantity: 1, price: 20000, date: '2024-01-05T12:00:00' }),
      cryptoTx({ accountId: 'w1', type: SELL, symbol: 'BTC', quantity: 0.5, price: 30000, date: '2024-03-05T12:00:00' }),
      cryptoTx({ accountId: 'w1', type: TransactionType.Staking, symbol: 'ETH', quantity: 2, price: 1000, date: '2024-03-06T12:00:00' }),
    ],
  })
}

describe('recalculating the ledger with stock and crypto accounts', () => {
  it('runs the stock rules for stock accounts and the crypto rules for crypto accounts', () => {
    const payload = mixedPayload()

    recalculateDerivedDataFromTransactions(payload)

    const stockClosed = payload.closedLots.filter((l) => l.accountId === 'acc1')
    const cryptoClosed = payload.closedLots.filter((l) => l.accountId === 'w1')
    expect(stockClosed).toHaveLength(1)
    expect(stockClosed[0]).toMatchObject({ symbol: 'AAPL', proceeds: 1200, realizedGainLoss: 200 })
    expect(cryptoClosed).toHaveLength(1)
    expect(cryptoClosed[0]).toMatchObject({ symbol: 'BTC', quantity: 0.5, costBasis: 10000, proceeds: 15000 })
    expect(payload.positions.map((p) => `${p.accountId}:${p.symbol}`).sort()).toEqual(['w1:BTC', 'w1:ETH'])
    expect(payload.dividends.map((d) => d.incomeType)).toEqual([TransactionType.Staking])
  })

  it('does not let a crypto purchase change the cash of a stock account', () => {
    const payload = mixedPayload()

    recalculateDerivedDataFromTransactions(payload)

    const stock = payload.assets.find((a) => a.id === 'acc1') as Account
    // 5000 deposit - 1000 buy + 1200 sell
    expect(stock.cashBalance).toBe(5200)
    expect(stock.currentBalance).toBe(5200)
  })

  it('values a crypto account by its Positions, with no cash, and gives it a balance history', () => {
    const payload = mixedPayload()

    recalculateDerivedDataFromTransactions(payload)

    const wallet = payload.assets.find((a) => a.id === 'w1') as Account
    // 0.5 BTC at the newest own trade price (30,000) + 2 ETH at 1,000
    expect(wallet.cashBalance).toBe(0)
    expect(wallet.currentBalance).toBe(17000)
    expect(wallet.balanceHistory?.length).toBeGreaterThan(1)
    expect(wallet.balanceHistory![wallet.balanceHistory!.length - 1]).toEqual({ date: todayISO(), balance: 17000 })
  })

  it('feeds the net worth: the crypto account counts at its Position value', () => {
    const payload = mixedPayload()
    recalculateDerivedDataFromTransactions(payload)

    const snapshot = buildNetWorth(payload, todayISO())

    const wallet = snapshot.assets.find((a) => a.asset.id === 'w1')!
    expect(wallet.value).toBe(17000)
    expect(snapshot.netWorth).toBe(17000 + 5200)
  })

  it('leaves a typed crypto account at its typed value', () => {
    const payload = mixedPayload()
    const wallet = payload.assets.find((a) => a.id === 'w1') as Account
    wallet.valuationMode = ValuationMode.Typed
    wallet.currentBalance = 123

    recalculateDerivedDataFromTransactions(payload)

    expect(wallet.currentBalance).toBe(123)
  })

  it('keeps the crypto lots when the balance histories are rebuilt for stock accounts', () => {
    const payload = mixedPayload()
    recalculateDerivedDataFromTransactions(payload)
    const before = (payload.assets.find((a) => a.id === 'w1') as Account).currentBalance

    generateBalanceHistories(payload, new Map())

    expect((payload.assets.find((a) => a.id === 'w1') as Account).currentBalance).toBe(before)
  })

  it('does not rebuild crypto closed lots with the stock backfill', () => {
    const payload = mixedPayload()
    payload.closedLots = []

    backfillClosedLots(payload)

    expect(payload.closedLots.every((l) => l.accountId === 'acc1')).toBe(true)
  })
})

describe('wash sales', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('refuses to mark a crypto lot as a wash sale', () => {
    const vault = useVaultStore()
    vault.payload = mixedPayload()
    vault.status = VaultStatus.UNLOCKED
    recalculateDerivedDataFromTransactions(vault.payload)
    const lot = vault.payload.taxLots.find((l) => l.accountId === 'w1')!

    expect(() => useDataStore().markWashSale(lot.id, 10)).toThrow('wash-sale')
    expect(vault.payload.taxLots.find((l) => l.id === lot.id)!.isWashSale).toBe(false)
  })
})
