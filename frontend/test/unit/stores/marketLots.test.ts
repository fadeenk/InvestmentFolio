import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useDataStore } from '~/stores/data.store'
import { generateBalanceHistories, useMarketStore } from '~/stores/market.store'
import { useVaultStore } from '~/stores/vault.store'
import { ImportSource, TransactionType } from '~/types/enums'
import { VaultStatus } from '~/types/vault'
import type { Account, Transaction } from '~/types/vault'
import { recalculateDerivedDataFromTransactions } from '~/utils/ledger'
import { todayISO } from '~/utils/netWorth'
import { billBuy, buy, deposit, sharesIn, sharesOut, stockPayload } from '../../helpers/stock'

type WorkerGlobal = typeof globalThis & { __FOLIO_WORKER_URL__?: string }

function open(transactions: Transaction[]) {
  setActivePinia(createPinia())
  const vault = useVaultStore()
  vault.payload = stockPayload(transactions)
  recalculateDerivedDataFromTransactions(vault.payload)
  vault.status = VaultStatus.UNLOCKED
  return vault
}

/** The Worker answers with this quote for ABCD and with no history. */
function quote(price: number, previousClose: number): void {
  vi.stubGlobal('fetch', async (url: string) => {
    const body = url.includes('/quotes') ? { ABCD: { price, previousClose } } : { symbol: 'ABCD', candles: [] }
    return new Response(JSON.stringify(body))
  })
}

describe('a market refresh', () => {
  beforeEach(() => {
    ;(globalThis as WorkerGlobal).__FOLIO_WORKER_URL__ = 'https://worker.example'
  })

  afterEach(() => {
    delete (globalThis as WorkerGlobal).__FOLIO_WORKER_URL__
    vi.unstubAllGlobals()
  })

  it('values each open lot at the new price', async () => {
    const vault = open([buy(10, 100, '2026-01-05'), buy(5, 120, '2026-02-05')])
    quote(110, 108.5)

    await useMarketStore().refreshMarketData()

    expect(vault.payload!.positions[0]).toMatchObject({ currentPrice: 110, marketValue: 1650, dayGainLoss: 22.5, pricedOn: todayISO() })
    expect(vault.payload!.taxLots.map((l) => [l.currentValue, l.unrealizedGainLoss])).toEqual([
      [1100, 100],
      [550, -50],
    ])
  })

  it('keeps its day change after the user edits a record', async () => {
    const vault = open([buy(10, 100, '2026-01-05')])
    quote(110, 108.5)
    await useMarketStore().refreshMarketData()
    expect(vault.payload!.positions[0]!.dayGainLoss).toBe(15)

    useDataStore().addManual({
      accountId: 'acc1',
      type: TransactionType.DEPOSIT,
      assetType: buy(1, 1, '2026-01-01').assetType,
      symbol: '',
      description: '',
      quantity: null,
      price: 5,
      date: '2026-06-01',
      fees: 0,
      notes: null,
    })

    expect(vault.payload!.positions[0]).toMatchObject({ currentPrice: 110, marketValue: 1100, dayGainLoss: 15 })
    expect(vault.payload!.lastSyncedAt).toBeNull()
    expect(vault.payload!.transactions.at(-1)!.importSource).toBe(ImportSource.MANUAL)
  })

  it.each([
    ['leaves the symbol out', undefined],
    ['has no price for it', { price: 0, previousClose: 0 }],
  ])('keeps a newer price and its day change when the source %s', async (_name, answer) => {
    const vault = open([buy(10, 100, '2026-01-05')])
    quote(110, 108.5)
    await useMarketStore().refreshMarketData()
    vault.payload!.priceHistory = {
      ABCD: [
        { date: '2026-06-08', close: 100 },
        { date: '2026-06-09', close: 105 },
      ],
    }

    vi.stubGlobal('fetch', async (url: string) => new Response(JSON.stringify(url.includes('/quotes') ? { ABCD: answer } : { symbol: 'ABCD', candles: [] })))
    await useMarketStore().refreshMarketData()

    expect(vault.payload!.positions[0]).toMatchObject({ currentPrice: 110, marketValue: 1100, dayGainLoss: 15, pricedOn: todayISO() })
  })

  it('updates the prices when a saved record has no symbol', async () => {
    const noSymbol = { ...billBuy(1000, 0.99, '2026-01-05'), symbol: undefined as unknown as string }
    const vault = open([noSymbol, buy(10, 100, '2026-01-05')])
    quote(110, 108.5)

    await useMarketStore().refreshMarketData()

    expect(vault.payload!.positions.find((p) => p.symbol === 'ABCD')).toMatchObject({ currentPrice: 110, marketValue: 1100 })
  })

  it('gives no gain to shares whose cost is missing', async () => {
    const vault = open([buy(10, 100, '2026-01-05'), sharesIn(30, '2026-02-05')])
    quote(110, 110)

    await useMarketStore().refreshMarketData()

    expect(vault.payload!.positions[0]).toMatchObject({ marketValue: 4400, unrealizedGainLoss: 100, unrealizedGainLossPct: 10 })
    expect(useDataStore().portfolioSummary).toMatchObject({ totalMarketValue: 4400, totalCostBasis: 1000, totalUnrealizedGainLoss: 100 })
  })
})

describe('the balance history', () => {
  const lastBalance = (transactions: Transaction[]) => {
    const payload = stockPayload(transactions, { priceHistory: { ABCD: [{ date: '2026-06-01', close: 10 }] } })
    generateBalanceHistories(payload, new Map())
    return (payload.assets[0] as Account).balanceHistory!.at(-1)!.balance
  }

  it('counts shares that moved in and out, and no shares that were already counted', () => {
    expect(lastBalance([deposit(50, '2026-01-01'), sharesIn(30, '2026-01-02')])).toBe(350)
    expect(lastBalance([sharesIn(30, '2026-01-02'), sharesOut(10, '2026-01-03')])).toBe(200)
    expect(lastBalance([buy(30, 0, '2026-01-01'), sharesIn(30, '2026-01-02', { sameShares: true })])).toBe(300)
  })
})
