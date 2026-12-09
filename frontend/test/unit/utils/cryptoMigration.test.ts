import { describe, expect, it } from 'vitest'
import { TransactionType } from '~/types/enums'
import type { Transaction } from '~/types/vault'
import { computeCryptoLedger } from '~/utils/cryptoLedger'
import { buildCoinbaseTransactions } from '~/utils/cryptoTransactions'
import type { CoinbaseTransactionRecord } from '~/utils/cryptoTransactions'
import { MIGRATIONS } from '../../helpers/coinbase'
import { BUY, IN, OUT, SELL, cryptoPayload, cryptoTx } from '../../helpers/crypto'

const TODAY = '2026-12-08'

function synced(records: CoinbaseTransactionRecord[], accountId = 'w1'): Transaction[] {
  return buildCoinbaseTransactions(records, accountId).transactions.map((tx, index) => ({
    ...tx,
    id: `${tx.externalId}-${index}`,
    importedAt: '2026-12-08T00:00:00.000Z',
  }))
}

function openLots(result: ReturnType<typeof computeCryptoLedger>, symbol: string) {
  return result.taxLots.filter((lot) => lot.isOpen && lot.symbol === symbol)
}

describe('crypto ledger: a coin migration carries the lots to the new coin', () => {
  it('moves each lot with its date and cost, scaled by the ratio, with no gain and no purchase (MKR to SKY, 1 to 24,000)', () => {
    const payload = cryptoPayload({
      transactions: [
        cryptoTx({ accountId: 'w1', type: BUY, symbol: 'MKR', quantity: 1, price: 1000, date: '2023-01-01T12:00:00' }),
        cryptoTx({ accountId: 'w1', type: BUY, symbol: 'MKR', quantity: 1, price: 2000, date: '2024-01-01T12:00:00' }),
        cryptoTx({ accountId: 'w1', type: OUT, symbol: 'MKR', quantity: 2, price: 1500, date: '2025-01-14T18:00:00', linkId: 'coinbase-migration:m' }),
        cryptoTx({ accountId: 'w1', type: IN, symbol: 'SKY', quantity: 48000, price: 0.0625, date: '2025-01-14T18:00:01', linkId: 'coinbase-migration:m' }),
      ],
    })

    const result = computeCryptoLedger(payload, TODAY)

    expect(result.closedLots).toEqual([])
    expect(result.warnings).toEqual([])
    expect(openLots(result, 'MKR')).toEqual([])
    const sky = openLots(result, 'SKY').sort((a, b) => a.acquiredDate.localeCompare(b.acquiredDate))
    expect(sky.map((lot) => [lot.acquiredDate, lot.remainingQuantity, lot.costBasis])).toEqual([
      ['2023-01-01T12:00:00', 24000, 1000],
      ['2024-01-01T12:00:00', 24000, 2000],
    ])
    expect(result.positions.map((p) => [p.symbol, p.quantity])).toEqual([['SKY', 48000]])
  })

  it('gives the new coin exactly the quantity that arrived, with no rounding warning', () => {
    const payload = cryptoPayload({
      transactions: [
        cryptoTx({ accountId: 'w1', type: BUY, symbol: 'MKR', quantity: 0.1, price: 1000, date: '2023-01-01T12:00:00' }),
        cryptoTx({ accountId: 'w1', type: BUY, symbol: 'MKR', quantity: 0.2, price: 2000, date: '2024-01-01T12:00:00' }),
        cryptoTx({ accountId: 'w1', type: OUT, symbol: 'MKR', quantity: 0.1 + 0.2, price: 1500, date: '2025-01-14T18:00:00', linkId: 'coinbase-migration:m' }),
        cryptoTx({
          accountId: 'w1',
          type: IN,
          symbol: 'SKY',
          quantity: 1234567.891,
          price: 0.0625,
          date: '2025-01-14T18:00:01',
          linkId: 'coinbase-migration:m',
        }),
      ],
    })

    const result = computeCryptoLedger(payload, TODAY)

    expect(result.warnings).toEqual([])
    expect(openLots(result, 'SKY')).toHaveLength(2)
    expect(result.positions.find((p) => p.symbol === 'SKY')!.quantity).toBe(1234567.891)
  })

  it('treats a migration with nothing arriving as coins that left, with no gain', () => {
    const payload = cryptoPayload({
      transactions: [
        cryptoTx({ accountId: 'w1', type: BUY, symbol: 'MKR', quantity: 1, price: 1000, date: '2023-01-01T12:00:00' }),
        cryptoTx({ accountId: 'w1', type: OUT, symbol: 'MKR', quantity: 1, price: 1500, date: '2025-01-14T18:00:00', linkId: 'coinbase-migration:m' }),
        cryptoTx({ accountId: 'w1', type: IN, symbol: 'SKY', quantity: 0, price: 0.0625, date: '2025-01-14T18:00:01', linkId: 'coinbase-migration:m' }),
      ],
    })

    const result = computeCryptoLedger(payload, TODAY)

    expect(result.closedLots).toEqual([])
    expect(result.taxLots.filter((lot) => lot.isOpen)).toEqual([])
  })

  it('sells the moved lots by their first purchase date (LIFO, long term kept)', () => {
    const payload = cryptoPayload({
      transactions: [
        cryptoTx({ accountId: 'w1', type: BUY, symbol: 'MKR', quantity: 1, price: 1000, date: '2023-01-01T12:00:00' }),
        cryptoTx({ accountId: 'w1', type: BUY, symbol: 'MKR', quantity: 1, price: 2000, date: '2024-01-01T12:00:00' }),
        cryptoTx({ accountId: 'w1', type: OUT, symbol: 'MKR', quantity: 2, price: 1500, date: '2025-01-14T18:00:00', linkId: 'coinbase-migration:m' }),
        cryptoTx({ accountId: 'w1', type: IN, symbol: 'SKY', quantity: 48000, price: 0.0625, date: '2025-01-14T18:00:01', linkId: 'coinbase-migration:m' }),
        cryptoTx({ accountId: 'w1', type: SELL, symbol: 'SKY', quantity: 24000, price: 0.1, date: '2025-02-01T12:00:00' }),
      ],
    })

    const result = computeCryptoLedger(payload, TODAY)

    expect(result.closedLots).toHaveLength(1)
    expect(result.closedLots[0]).toMatchObject({
      symbol: 'SKY',
      acquiredDate: '2024-01-01T12:00:00',
      quantity: 24000,
      costBasis: 2000,
      proceeds: 2400,
      termType: 'LONG_TERM',
    })
  })

  it.each([
    ['MATIC to POL', MIGRATIONS.maticToPol, 'MATIC', 'POL', 94.73824968, 94.738249686],
    ['DAI to USDS', MIGRATIONS.daiToUsds, 'DAI', 'USDS', 0.00000489, 0.00000489],
    ['MKR to SKY', MIGRATIONS.mkrToSky, 'MKR', 'SKY', 0.00000098, 0.02352],
  ])('carries the cost of the real %s migration with no gain, no income and no warning', (_name, records, oldCoin, newCoin, oldQuantity, newQuantity) => {
    const bought = cryptoTx({ accountId: 'w1', type: BUY, symbol: oldCoin, quantity: oldQuantity, price: 2, date: '2023-06-01T12:00:00' })
    const payload = cryptoPayload({ transactions: [bought, ...synced(records)] })

    const result = computeCryptoLedger(payload, TODAY)

    expect(result.closedLots).toEqual([])
    expect(result.income).toEqual([])
    expect(result.warnings).toEqual([])
    expect(openLots(result, oldCoin)).toEqual([])
    const lots = openLots(result, newCoin)
    expect(lots).toHaveLength(1)
    expect(lots[0]!.acquiredDate).toBe('2023-06-01T12:00:00')
    expect(lots[0]!.remainingQuantity).toBeCloseTo(newQuantity, 12)
    expect(lots[0]!.costBasis).toBeCloseTo(oldQuantity * 2, 2)
    expect(result.positions.map((p) => p.symbol)).toEqual([newCoin])
  })

  it('treats a linked pair of the same coin as a normal transfer: the network fee is still a sale', () => {
    const payload = cryptoPayload({
      transactions: [
        cryptoTx({ accountId: 'w1', type: BUY, symbol: 'BTC', quantity: 1, price: 100, date: '2023-01-01T12:00:00' }),
        cryptoTx({ accountId: 'w1', type: OUT, symbol: 'BTC', quantity: 1, price: 200, date: '2023-02-01T12:00:00', linkId: 'l1' }),
        cryptoTx({ accountId: 'w2', type: IN, symbol: 'BTC', quantity: 0.99, price: 200, date: '2023-02-01T12:10:00', linkId: 'l1' }),
      ],
    })

    const result = computeCryptoLedger(payload, TODAY)

    expect(result.closedLots).toHaveLength(1)
    expect(result.closedLots[0]!.quantity).toBeCloseTo(0.01, 10)
  })

  it('keeps the type of each leg', () => {
    const legs = synced(MIGRATIONS.maticToPol)
    expect(legs.map((t) => t.type)).toEqual([TransactionType.TRANSFER_OUT, TransactionType.TRANSFER_IN])
  })
})
