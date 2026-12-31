import { describe, expect, it } from 'vitest'
import { TransactionType } from '~/types/enums'
import { TermType } from '~/types/vault'
import type { CashReading } from '~/types/vault'
import { computeCryptoLedger } from '~/utils/cryptoLedger'
import { buildCoinbaseTransactions } from '~/utils/cryptoTransactions'
import type { CoinbaseTransactionRecord } from '~/utils/cryptoTransactions'
import { addDays } from '~/utils/netWorth'
import { BUY, IN, OUT, SELL, cryptoAccount, cryptoPayload, cryptoTx } from '../../helpers/crypto'

const TODAY = '2024-06-30'

function position(result: ReturnType<typeof computeCryptoLedger>, accountId: string, symbol: string) {
  return result.positions.find((p) => p.accountId === accountId && p.symbol === symbol)
}

describe('crypto ledger: tax lots', () => {
  it('sells the newest lot first (LIFO) and keeps the older cost open', () => {
    const payload = cryptoPayload({
      transactions: [
        cryptoTx({ accountId: 'w1', type: BUY, symbol: 'BTC', quantity: 1, price: 10000, date: '2023-01-01T12:00:00' }),
        cryptoTx({ accountId: 'w1', type: BUY, symbol: 'BTC', quantity: 1, price: 20000, date: '2023-02-01T12:00:00' }),
        cryptoTx({ accountId: 'w1', type: SELL, symbol: 'BTC', quantity: 1.5, price: 30000, date: '2023-03-01T12:00:00' }),
      ],
    })

    const result = computeCryptoLedger(payload, TODAY)

    expect(result.closedLots).toHaveLength(2)
    expect(result.closedLots[0]).toMatchObject({
      acquiredDate: '2023-02-01T12:00:00',
      quantity: 1,
      costBasis: 20000,
      proceeds: 30000,
      realizedGainLoss: 10000,
      taxYear: 2023,
    })
    expect(result.closedLots[1]).toMatchObject({
      acquiredDate: '2023-01-01T12:00:00',
      quantity: 0.5,
      costBasis: 5000,
      proceeds: 15000,
      realizedGainLoss: 10000,
    })
    expect(position(result, 'w1', 'BTC')).toMatchObject({ quantity: 0.5, avgCost: 10000 })
  })

  it('keeps lots per wallet: a sale in one wallet does not use the lots of another', () => {
    const payload = cryptoPayload({
      transactions: [
        cryptoTx({ accountId: 'w1', type: BUY, symbol: 'BTC', quantity: 1, price: 10000, date: '2023-01-01T12:00:00' }),
        cryptoTx({ accountId: 'w2', type: SELL, symbol: 'BTC', quantity: 1, price: 30000, date: '2023-03-01T12:00:00' }),
      ],
    })

    const result = computeCryptoLedger(payload, TODAY)

    expect(position(result, 'w1', 'BTC')).toMatchObject({ quantity: 1 })
    expect(result.closedLots).toHaveLength(1)
    expect(result.closedLots[0]).toMatchObject({ accountId: 'w2', costBasis: 0, proceeds: 30000, realizedGainLoss: 30000 })
    expect(result.warnings).toHaveLength(1)
    expect(result.warnings[0]).toMatchObject({ kind: 'missing-lots' })
  })

  it('subtracts the fee from the proceeds and adds a buy fee to the cost', () => {
    const payload = cryptoPayload({
      transactions: [
        cryptoTx({ accountId: 'w1', type: BUY, symbol: 'ETH', quantity: 2, price: 1000, fees: 20, date: '2023-01-01T12:00:00' }),
        cryptoTx({ accountId: 'w1', type: SELL, symbol: 'ETH', quantity: 2, price: 1500, fees: 30, date: '2023-02-01T12:00:00' }),
      ],
    })

    const result = computeCryptoLedger(payload, TODAY)

    expect(result.closedLots[0]).toMatchObject({ costBasis: 2020, proceeds: 2970, realizedGainLoss: 950 })
  })

  it('adds a Coinbase buy fill commission to its lot cost', () => {
    const built = buildCoinbaseTransactions(
      [
        {
          id: 'fill-buy',
          type: 'advanced_trade_fill',
          status: 'completed',
          amount: { amount: '0.5', currency: 'BTC' },
          native_amount: { amount: '15000.00', currency: 'USD' },
          created_at: '2023-01-01T12:00:00Z',
          advanced_trade_fill: { commission: '10.00' },
        },
      ],
      'w1',
    )
    const payload = cryptoPayload({
      transactions: built.transactions.map((tx, index) => ({ ...tx, id: `cb-${index}`, importedAt: '2023-01-01T00:00:00.000Z' })),
    })

    // 0.5 BTC × $30,000 + $10 commission = $15,010.
    const result = computeCryptoLedger(payload, TODAY)

    expect(position(result, 'w1', 'BTC')).toMatchObject({ quantity: 0.5, avgCost: 30020 })
    expect(result.taxLots[0]).toMatchObject({ originalQuantity: 0.5, costBasis: 15010 })
  })

  it('takes a Coinbase sell fill commission out of its proceeds', () => {
    const record = (
      partial: Partial<CoinbaseTransactionRecord> & Pick<CoinbaseTransactionRecord, 'id' | 'amount' | 'native_amount'>,
    ): CoinbaseTransactionRecord => ({
      type: 'advanced_trade_fill',
      status: 'completed',
      created_at: '2023-01-01T12:00:00Z',
      ...partial,
    })
    const built = buildCoinbaseTransactions(
      [
        record({
          id: 'fill-buy',
          amount: { amount: '0.5', currency: 'BTC' },
          native_amount: { amount: '15000.00', currency: 'USD' },
          advanced_trade_fill: { commission: '10.00' },
        }),
        record({
          id: 'fill-sell',
          amount: { amount: '-0.25', currency: 'BTC' },
          native_amount: { amount: '-8000.00', currency: 'USD' },
          created_at: '2023-02-01T12:00:00Z',
          advanced_trade_fill: { commission: '7.50' },
        }),
      ],
      'w1',
    )
    const payload = cryptoPayload({
      transactions: built.transactions.map((tx, index) => ({ ...tx, id: `cb-${index}`, importedAt: '2023-01-01T00:00:00.000Z' })),
    })

    // Buy cost $15,010; selling half takes $7,505 cost against 0.25 × $32,000 − $7.50 = $7,992.50 proceeds.
    const result = computeCryptoLedger(payload, TODAY)

    expect(result.closedLots).toHaveLength(1)
    expect(result.closedLots[0]).toMatchObject({ costBasis: 7505, proceeds: 7992.5, realizedGainLoss: 487.5 })
  })

  it('shares the sale fee across the lots a sale uses', () => {
    const payload = cryptoPayload({
      transactions: [
        cryptoTx({ accountId: 'w1', type: BUY, symbol: 'BTC', quantity: 1, price: 100, date: '2023-01-01T12:00:00' }),
        cryptoTx({ accountId: 'w1', type: BUY, symbol: 'BTC', quantity: 1, price: 200, date: '2023-01-02T12:00:00' }),
        cryptoTx({ accountId: 'w1', type: SELL, symbol: 'BTC', quantity: 2, price: 300, fees: 10, date: '2023-01-03T12:00:00' }),
      ],
    })

    const result = computeCryptoLedger(payload, TODAY)

    expect(result.closedLots.map((l) => l.proceeds)).toEqual([295, 295])
    expect(result.closedLots.reduce((s, l) => s + l.realizedGainLoss, 0)).toBe(290)
  })

  it('marks a lot as long term only when the sale is after the first anniversary of the purchase', () => {
    const buy = (date: string) => cryptoTx({ accountId: 'w1', type: BUY, symbol: 'BTC', quantity: 1, price: 100, date })
    const sell = (date: string) => cryptoTx({ accountId: 'w1', type: SELL, symbol: 'BTC', quantity: 1, price: 200, date })
    const termOf = (acquired: string, sold: string) =>
      computeCryptoLedger(cryptoPayload({ transactions: [buy(`${acquired}T12:00:00`), sell(`${sold}T12:00:00`)] }), TODAY).closedLots[0]!.termType

    // 2024 is a leap year: 15 January 2024 to 15 January 2025 is 366 days, and is still one year.
    expect(termOf('2024-01-15', '2025-01-15')).toBe(TermType.SHORT_TERM)
    expect(termOf('2024-01-15', '2025-01-16')).toBe(TermType.LONG_TERM)
    expect(termOf('2023-03-01', '2024-03-01')).toBe(TermType.SHORT_TERM)
    expect(termOf('2023-03-01', '2024-03-02')).toBe(TermType.LONG_TERM)
    // Bought on 29 February: the anniversary counts as 1 March.
    expect(termOf('2024-02-29', '2025-03-01')).toBe(TermType.SHORT_TERM)
    expect(termOf('2024-02-29', '2025-03-02')).toBe(TermType.LONG_TERM)
  })

  it('marks an open lot as long term by the same rule', () => {
    const payload = cryptoPayload({
      transactions: [cryptoTx({ accountId: 'w1', type: BUY, symbol: 'BTC', quantity: 1, price: 100, date: '2023-06-30T12:00:00' })],
    })

    expect(computeCryptoLedger(payload, '2024-06-30').taxLots[0]!.isLongTerm).toBe(false)
    expect(computeCryptoLedger(payload, '2024-07-01').taxLots[0]!.isLongTerm).toBe(true)
  })

  it('marks a lot held more than a year as long term', () => {
    const payload = cryptoPayload({
      transactions: [
        cryptoTx({ accountId: 'w1', type: BUY, symbol: 'BTC', quantity: 2, price: 100, date: '2021-01-10T12:00:00' }),
        cryptoTx({ accountId: 'w1', type: SELL, symbol: 'BTC', quantity: 1, price: 200, date: '2022-03-01T12:00:00' }),
        cryptoTx({ accountId: 'w1', type: SELL, symbol: 'BTC', quantity: 1, price: 200, date: '2021-06-01T12:00:00' }),
      ],
    })

    const result = computeCryptoLedger(payload, TODAY)
    const bySoldDate = new Map(result.closedLots.map((l) => [l.soldDate.slice(0, 10), l]))

    expect(bySoldDate.get('2022-03-01')!.termType).toBe(TermType.LONG_TERM)
    expect(bySoldDate.get('2021-06-01')!.termType).toBe(TermType.SHORT_TERM)
  })

  it('records a closed lot for each partial sale, not only when a lot is used up', () => {
    const payload = cryptoPayload({
      transactions: [
        cryptoTx({ accountId: 'w1', type: BUY, symbol: 'BTC', quantity: 1, price: 100, date: '2023-01-01T12:00:00' }),
        cryptoTx({ accountId: 'w1', type: SELL, symbol: 'BTC', quantity: 0.25, price: 200, date: '2023-01-05T12:00:00' }),
      ],
    })

    const result = computeCryptoLedger(payload, TODAY)

    expect(result.closedLots).toHaveLength(1)
    expect(result.closedLots[0]).toMatchObject({ quantity: 0.25, costBasis: 25, proceeds: 50, realizedGainLoss: 25 })
    expect(result.taxLots.find((l) => l.openingTransactionId === payload.transactions[0]!.id)).toMatchObject({
      remainingQuantity: 0.75,
      costBasis: 75,
      isOpen: true,
    })
  })

  it('does not depend on the order of the transactions in the file', () => {
    const buy = cryptoTx({ accountId: 'w1', type: BUY, symbol: 'BTC', quantity: 1, price: 100, date: '2023-01-01T12:00:00' })
    const sell = cryptoTx({ accountId: 'w1', type: SELL, symbol: 'BTC', quantity: 1, price: 150, date: '2023-02-01T12:00:00' })

    const result = computeCryptoLedger(cryptoPayload({ transactions: [sell, buy] }), TODAY)

    expect(result.closedLots[0]).toMatchObject({ costBasis: 100, realizedGainLoss: 50 })
    expect(result.warnings).toEqual([])
  })
})

describe('crypto ledger: coin-for-coin trades', () => {
  it('turns a trade into a linked sale and purchase at the USD value', () => {
    const payload = cryptoPayload({
      transactions: [
        cryptoTx({ accountId: 'w1', type: BUY, symbol: 'ETH', quantity: 2, price: 1000, date: '2023-01-01T12:00:00' }),
        // 1 ETH (worth 1,800 USD) for 0.06 BTC (worth 30,000 each)
        cryptoTx({ accountId: 'w1', type: SELL, symbol: 'ETH', quantity: 1, price: 1800, date: '2023-06-01T12:00:00', linkId: 'trade-1' }),
        cryptoTx({ accountId: 'w1', type: BUY, symbol: 'BTC', quantity: 0.06, price: 30000, date: '2023-06-01T12:00:00', linkId: 'trade-1' }),
      ],
    })

    const result = computeCryptoLedger(payload, TODAY)

    expect(result.closedLots).toHaveLength(1)
    expect(result.closedLots[0]).toMatchObject({ symbol: 'ETH', costBasis: 1000, proceeds: 1800, realizedGainLoss: 800 })
    expect(position(result, 'w1', 'BTC')).toMatchObject({ quantity: 0.06, avgCost: 30000 })
    expect(position(result, 'w1', 'ETH')).toMatchObject({ quantity: 1, avgCost: 1000 })
  })
})

describe('crypto ledger: transfers between own wallets', () => {
  const buyLow = () => cryptoTx({ accountId: 'w1', type: BUY, symbol: 'BTC', quantity: 1, price: 10000, date: '2023-01-01T12:00:00' })
  const buyHigh = () => cryptoTx({ accountId: 'w1', type: BUY, symbol: 'BTC', quantity: 1, price: 20000, date: '2023-02-01T12:00:00' })

  it('moves the newest lot and its cost to the other wallet, with no gain', () => {
    const payload = cryptoPayload({
      transactions: [
        buyLow(),
        buyHigh(),
        cryptoTx({ accountId: 'w1', type: OUT, symbol: 'BTC', quantity: 1, price: 30000, date: '2023-03-01T12:00:00', linkId: 'move-1' }),
        cryptoTx({ accountId: 'w2', type: IN, symbol: 'BTC', quantity: 1, price: 30000, date: '2023-03-01T12:05:00', linkId: 'move-1' }),
      ],
    })

    const result = computeCryptoLedger(payload, TODAY)

    expect(result.closedLots).toEqual([])
    expect(position(result, 'w1', 'BTC')).toMatchObject({ quantity: 1, avgCost: 10000 })
    expect(position(result, 'w2', 'BTC')).toMatchObject({ quantity: 1, avgCost: 20000 })
    const moved = result.taxLots.find((l) => l.accountId === 'w2')!
    expect(moved.acquiredDate).toBe('2023-02-01T12:00:00')
  })

  it('keeps the original purchase date, so the holding period carries over', () => {
    const payload = cryptoPayload({
      transactions: [
        cryptoTx({ accountId: 'w1', type: BUY, symbol: 'BTC', quantity: 1, price: 10000, date: '2021-01-10T12:00:00' }),
        cryptoTx({ accountId: 'w1', type: OUT, symbol: 'BTC', quantity: 1, price: 30000, date: '2023-03-01T12:00:00', linkId: 'move-1' }),
        cryptoTx({ accountId: 'w2', type: IN, symbol: 'BTC', quantity: 1, price: 30000, date: '2023-03-01T12:05:00', linkId: 'move-1' }),
        cryptoTx({ accountId: 'w2', type: SELL, symbol: 'BTC', quantity: 1, price: 40000, date: '2023-03-10T12:00:00' }),
      ],
    })

    const result = computeCryptoLedger(payload, TODAY)

    expect(result.closedLots).toHaveLength(1)
    expect(result.closedLots[0]).toMatchObject({ accountId: 'w2', costBasis: 10000, proceeds: 40000, realizedGainLoss: 30000, termType: TermType.LONG_TERM })
  })

  it('sells the coins that the network fee took, at the price of the transfer', () => {
    const payload = cryptoPayload({
      transactions: [
        buyLow(),
        cryptoTx({ accountId: 'w1', type: OUT, symbol: 'BTC', quantity: 1, price: 30000, date: '2023-03-01T12:00:00', linkId: 'move-1' }),
        cryptoTx({ accountId: 'w2', type: IN, symbol: 'BTC', quantity: 0.999, price: 30000, date: '2023-03-01T12:05:00', linkId: 'move-1' }),
      ],
    })

    const result = computeCryptoLedger(payload, TODAY)

    expect(result.closedLots).toHaveLength(1)
    expect(result.closedLots[0]).toMatchObject({ accountId: 'w1', quantity: 0.001, costBasis: 10, proceeds: 30, realizedGainLoss: 20 })
    expect(position(result, 'w2', 'BTC')).toMatchObject({ quantity: 0.999, avgCost: 10000 })
    expect(position(result, 'w1', 'BTC')).toBeUndefined()
  })

  it('handles a transfer in that is dated a little before its transfer out', () => {
    const payload = cryptoPayload({
      transactions: [
        buyLow(),
        cryptoTx({ accountId: 'w1', type: OUT, symbol: 'BTC', quantity: 1, price: 30000, date: '2023-03-01T12:00:00', linkId: 'move-1' }),
        cryptoTx({ accountId: 'w2', type: IN, symbol: 'BTC', quantity: 1, price: 30000, date: '2023-03-01T11:59:00', linkId: 'move-1' }),
      ],
    })

    const result = computeCryptoLedger(payload, TODAY)

    expect(position(result, 'w2', 'BTC')).toMatchObject({ quantity: 1, avgCost: 10000 })
    expect(result.closedLots).toEqual([])
  })

  it('removes the lots of a transfer out with no partner, with no gain', () => {
    const payload = cryptoPayload({
      transactions: [buyLow(), cryptoTx({ accountId: 'w1', type: OUT, symbol: 'BTC', quantity: 1, price: 30000, date: '2023-03-01T12:00:00' })],
    })

    const result = computeCryptoLedger(payload, TODAY)

    expect(result.closedLots).toEqual([])
    expect(position(result, 'w1', 'BTC')).toBeUndefined()
  })

  it('counts coins that arrived but did not leave the other wallet as a purchase, with a warning', () => {
    const payload = cryptoPayload({
      transactions: [
        cryptoTx({ accountId: 'w1', type: BUY, symbol: 'BTC', quantity: 1, price: 10000, date: '2023-01-01T12:00:00' }),
        cryptoTx({ accountId: 'w1', type: OUT, symbol: 'BTC', quantity: 1, price: 30000, date: '2023-03-01T12:00:00', linkId: 'move-1' }),
        cryptoTx({ accountId: 'w2', type: IN, symbol: 'BTC', quantity: 1.2, price: 30000, date: '2023-03-01T12:05:00', linkId: 'move-1' }),
      ],
    })

    const result = computeCryptoLedger(payload, TODAY)

    // 1 BTC moved with its cost; 0.2 BTC arrived from nowhere and cost 0.2 x 30,000.
    expect(position(result, 'w2', 'BTC')).toMatchObject({ quantity: 1.2 })
    expect(position(result, 'w2', 'BTC')!.avgCost).toBeCloseTo((10000 + 6000) / 1.2, 4)
    expect(result.warnings).toHaveLength(1)
    expect(result.warnings[0]).toMatchObject({ kind: 'extra-coins' })
    expect(result.closedLots).toEqual([])
  })

  it('treats a transfer in with no partner as a purchase at its price', () => {
    const payload = cryptoPayload({
      transactions: [cryptoTx({ accountId: 'w1', type: IN, symbol: 'BTC', quantity: 0.5, price: 20000, date: '2023-03-01T12:00:00' })],
    })

    const result = computeCryptoLedger(payload, TODAY)

    expect(position(result, 'w1', 'BTC')).toMatchObject({ quantity: 0.5, avgCost: 20000 })
  })
})

describe('crypto ledger: income', () => {
  it.each([TransactionType.Staking, TransactionType.Earn, TransactionType.Airdrop, TransactionType.Mining])(
    '%s is income at the USD value and starts a lot',
    (type) => {
      const payload = cryptoPayload({
        transactions: [
          cryptoTx({ accountId: 'w1', type, symbol: 'ETH', quantity: 0.5, price: 2000, date: '2024-03-01T12:00:00' }),
          cryptoTx({ accountId: 'w1', type: SELL, symbol: 'ETH', quantity: 0.5, price: 3000, date: '2024-04-01T12:00:00' }),
        ],
      })

      const result = computeCryptoLedger(payload, TODAY)

      expect(result.income).toHaveLength(1)
      expect(result.income[0]).toMatchObject({ incomeType: type, amount: 1000, taxYear: 2024, symbol: 'ETH', accountId: 'w1' })
      expect(result.closedLots[0]).toMatchObject({ costBasis: 1000, proceeds: 1500, realizedGainLoss: 500 })
    },
  )

  it('counts a reward in the tax year of its date', () => {
    const payload = cryptoPayload({
      transactions: [cryptoTx({ accountId: 'w1', type: TransactionType.Staking, symbol: 'ETH', quantity: 1, price: 100, date: '2023-12-31T23:30:00' })],
    })

    const result = computeCryptoLedger(payload, TODAY)

    expect(result.income[0]!.taxYear).toBe(2023)
  })
})

describe('crypto ledger: wash sales', () => {
  it('leaves crypto out of the wash-sale check', () => {
    const payload = cryptoPayload({
      transactions: [
        cryptoTx({ accountId: 'w1', type: BUY, symbol: 'BTC', quantity: 1, price: 30000, date: '2023-01-01T12:00:00' }),
        cryptoTx({ accountId: 'w1', type: SELL, symbol: 'BTC', quantity: 1, price: 20000, date: '2023-02-01T12:00:00' }),
        cryptoTx({ accountId: 'w1', type: BUY, symbol: 'BTC', quantity: 1, price: 20000, date: '2023-02-05T12:00:00' }),
      ],
    })

    const result = computeCryptoLedger(payload, TODAY)

    expect(result.closedLots[0]).toMatchObject({ realizedGainLoss: -10000, isWashSale: false, washSaleDisallowedLoss: 0 })
    for (const lot of result.taxLots) {
      expect(lot.isWashSale).toBe(false)
      expect(lot.adjustedCostBasis).toBe(lot.costBasis)
    }
  })
})

describe('crypto ledger: Positions and values', () => {
  it('values a Position at the newest Yahoo price and totals each account', () => {
    const payload = cryptoPayload({
      priceHistory: {
        'BTC-USD': [
          { date: '2024-06-28', close: 60000 },
          { date: '2024-06-29', close: 65000 },
        ],
      },
      transactions: [
        cryptoTx({ accountId: 'w1', type: BUY, symbol: 'BTC', quantity: 0.5, price: 20000, date: '2023-01-01T12:00:00' }),
        cryptoTx({ accountId: 'w2', type: BUY, symbol: 'BTC', quantity: 0.1, price: 25000, date: '2023-01-01T12:00:00' }),
      ],
    })

    const result = computeCryptoLedger(payload, TODAY)

    expect(position(result, 'w1', 'BTC')).toMatchObject({ currentPrice: 65000, marketValue: 32500, unrealizedGainLoss: 22500 })
    expect(result.balanceByAccount.get('w1')).toBe(32500)
    expect(result.balanceByAccount.get('w2')).toBe(6500)
  })

  it('falls back to the prices of the own trades when Yahoo has no price', () => {
    const payload = cryptoPayload({
      transactions: [
        cryptoTx({ accountId: 'w1', type: BUY, symbol: 'OBSCURE', quantity: 100, price: 2, date: '2023-01-01T12:00:00' }),
        cryptoTx({ accountId: 'w1', type: BUY, symbol: 'OBSCURE', quantity: 100, price: 3, date: '2023-02-01T12:00:00' }),
      ],
    })

    const result = computeCryptoLedger(payload, TODAY)

    expect(position(result, 'w1', 'OBSCURE')).toMatchObject({ quantity: 200, currentPrice: 3, marketValue: 600 })
  })

  it('values a worthless coin at 0 and keeps its cost', () => {
    const payload = cryptoPayload({
      worthlessCoins: ['DEAD'],
      transactions: [cryptoTx({ accountId: 'w1', type: BUY, symbol: 'DEAD', quantity: 10, price: 5, date: '2023-01-01T12:00:00' })],
    })

    const result = computeCryptoLedger(payload, TODAY)

    expect(position(result, 'w1', 'DEAD')).toMatchObject({ marketValue: 0, avgCost: 5, unrealizedGainLoss: -50 })
    expect(result.balanceByAccount.get('w1')).toBe(0)
  })

  it('gives an account with no records a balance of 0', () => {
    const result = computeCryptoLedger(cryptoPayload(), TODAY)

    expect(result.balanceByAccount.get('w1')).toBe(0)
    expect(result.balanceHistoryByAccount.get('w1')).toEqual([])
  })

  it('builds a balance history from holdings and prices, ending with today', () => {
    const payload = cryptoPayload({
      priceHistory: {
        'BTC-USD': [
          { date: '2024-06-01', close: 100 },
          { date: '2024-06-10', close: 200 },
          { date: '2024-06-29', close: 300 },
        ],
      },
      transactions: [cryptoTx({ accountId: 'w1', type: BUY, symbol: 'BTC', quantity: 2, price: 100, date: '2024-06-01T12:00:00' })],
    })

    const history = computeCryptoLedger(payload, TODAY).balanceHistoryByAccount.get('w1')!

    expect(history[0]).toEqual({ date: '2024-06-01', balance: 200 })
    expect(history.find((p) => p.date === '2024-06-10')).toEqual({ date: '2024-06-10', balance: 400 })
    expect(history[history.length - 1]).toEqual({ date: TODAY, balance: 600 })
    const dates = history.map((p) => p.date)
    expect(dates).toEqual([...dates].sort())
    expect(new Set(dates).size).toBe(dates.length)
  })

  describe('with cash readings', () => {
    const bought = cryptoTx({ accountId: 'w1', type: BUY, symbol: 'BTC', quantity: 2, price: 100, date: '2024-01-03T12:00:00' })
    const priceHistory = { 'BTC-USD': [{ date: '2024-01-03', close: 100 }] }
    const ledger = (cashReadings: CashReading[] | undefined, transactions = [bought]) =>
      computeCryptoLedger(cryptoPayload({ assets: [{ ...cryptoAccount('w1'), ...(cashReadings ? { cashReadings } : {}) }], priceHistory, transactions }), TODAY)
    const historyOf = (result: ReturnType<typeof ledger>) => result.balanceHistoryByAccount.get('w1')!
    const on = (result: ReturnType<typeof ledger>, day: string) => historyOf(result).findLast((p) => p.date <= day)?.balance

    it('keeps the days before the first reading, and adds the cash from its day on', () => {
      const plain = ledger(undefined)
      const result = ledger([
        { date: '2024-03-01', amount: 50 },
        { date: '2024-06-20', amount: 7.5 },
      ])
      const before = (history: ReturnType<typeof historyOf>) => history.filter((p) => p.date < '2024-03-01')
      expect(before(historyOf(result))).toEqual(before(historyOf(plain)))
      expect(['2024-02-29', '2024-03-01', '2024-06-19', '2024-06-20', TODAY].map((day) => on(result, day))).toEqual([200, 250, 250, 207.5, 207.5])
      expect(result.cashByAccount.get('w1')).toBe(7.5)
      expect(result.balanceByAccount.get('w1')).toBe(207.5)
      const dates = historyOf(result).map((p) => p.date)
      expect(dates).toEqual([...new Set(dates)].sort())
    })

    it('starts at a reading that is older than the first record, or that has no record at all', () => {
      const older = ledger([{ date: '2023-12-20', amount: 50 }])
      expect(['2023-12-19', '2023-12-20', '2024-01-02', '2024-01-03', TODAY].map((day) => on(older, day))).toEqual([undefined, 50, 50, 250, 250])
      expect(
        historyOf(older)
          .filter((p) => p.date >= '2024-01-03')
          .map((p) => p.date),
      ).toEqual(historyOf(ledger(undefined)).map((p) => p.date))

      const alone = ledger([{ date: '2024-06-20', amount: 50 }], [])
      expect(historyOf(alone)[0]).toEqual({ date: '2024-06-20', balance: 50 })
      expect(alone.balanceByAccount.get('w1')).toBe(50)

      const today = ledger([{ date: TODAY, amount: 50 }], [])
      expect(historyOf(today)).toEqual([{ date: TODAY, balance: 50 }])
    })

    it('waits for the day of a reading that a device in another time zone dated tomorrow', () => {
      const result = ledger([{ date: addDays(TODAY, 1), amount: 50 }], [])
      expect(result.balanceByAccount.get('w1')).toBe(0)
      expect(historyOf(result)).toEqual([])
    })
  })

  it('has a point on each December 31, so the value at the end of a year stays the same later', () => {
    const payload = cryptoPayload({
      priceHistory: {
        'BTC-USD': [
          { date: '2022-06-01', close: 100 },
          { date: '2022-12-31', close: 170 },
          { date: '2023-12-31', close: 420 },
        ],
      },
      transactions: [cryptoTx({ accountId: 'w1', type: BUY, symbol: 'BTC', quantity: 2, price: 100, date: '2022-06-01T12:00:00' })],
    })

    const history = computeCryptoLedger(payload, TODAY).balanceHistoryByAccount.get('w1')!

    expect(history.filter((p) => p.date.endsWith('-12-31'))).toEqual([
      { date: '2022-12-31', balance: 340 },
      { date: '2023-12-31', balance: 840 },
    ])
  })

  it('ignores records of accounts that are not crypto accounts', () => {
    const payload = cryptoPayload({
      transactions: [cryptoTx({ accountId: 'not-an-account', type: BUY, symbol: 'BTC', quantity: 1, price: 1, date: '2023-01-01T12:00:00' })],
    })

    const result = computeCryptoLedger(payload, TODAY)

    expect(result.positions).toEqual([])
    expect(result.taxLots).toEqual([])
  })
})
