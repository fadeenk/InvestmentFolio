import { describe, expect, it } from 'vitest'
import { AssetType, CostBasisMethod, TransactionType } from '~/types/enums'
import { TermType } from '~/types/vault'
import type { Account, Position, Transaction, VaultPayload } from '~/types/vault'
import { recalculateDerivedDataFromTransactions } from '~/utils/ledger'
import { addDays, todayISO } from '~/utils/netWorth'
import { billBuy, billMatured, billSell, buy, deposit, dividend, sell, sharesIn, sharesOut, stockAccount, stockPayload, stockTx } from '../../helpers/stock'

function ledger(transactions: Transaction[], overrides: Partial<VaultPayload> = {}): VaultPayload {
  const payload = stockPayload(transactions, overrides)
  recalculateDerivedDataFromTransactions(payload)
  return payload
}

function account(payload: VaultPayload, id = 'acc1'): Account {
  return payload.assets.find((a) => a.id === id) as Account
}

/** A Position that a price refresh wrote: 10 shares at 110, up 1.50 a share that day. */
function pricedPosition(partial: Partial<Position> = {}): Position {
  return {
    ...ledger([buy(10, 100, '2026-01-05')]).positions[0]!,
    currentPrice: 110,
    marketValue: 1100,
    dayGainLoss: 15,
    dayGainLossPct: 1.38,
    pricedOn: '2026-06-10',
    ...partial,
  }
}

describe('sales', () => {
  it('records the gain of a sale that takes a part of a lot', () => {
    const payload = ledger([buy(20, 100, '2026-01-05'), sell(5, 120, '2026-02-05')])

    expect(payload.closedLots).toHaveLength(1)
    expect(payload.closedLots[0]).toMatchObject({
      quantity: 5,
      costBasis: 500,
      proceeds: 600,
      realizedGainLoss: 100,
      termType: TermType.SHORT_TERM,
      taxYear: 2026,
    })
    expect(payload.taxLots.filter((l) => l.isOpen)).toHaveLength(1)
    expect(payload.taxLots[0]).toMatchObject({ remainingQuantity: 15, adjustedCostBasis: 1500, isOpen: true })
  })

  it('records each lot that a sale takes from, oldest first', () => {
    const payload = ledger([buy(10, 100, '2024-01-05'), buy(10, 110, '2026-01-05'), sell(15, 120, '2026-02-05')])

    expect(payload.closedLots.map((l) => [l.quantity, l.costBasis, l.realizedGainLoss, l.termType])).toEqual([
      [10, 1000, 200, TermType.LONG_TERM],
      [5, 550, 50, TermType.SHORT_TERM],
    ])
    expect(payload.positions[0]).toMatchObject({ quantity: 5, avgCost: 110 })
  })

  it('splits a lot that is sold in 3 parts without losing a cent of its cost', () => {
    const payload = ledger([buy(3, 33.3333, '2026-01-05'), sell(1, 40, '2026-02-05'), sell(1, 40, '2026-03-05'), sell(1, 40, '2026-04-05')])

    expect(payload.closedLots.map((l) => l.realizedGainLoss)).toEqual([6.67, 6.67, 6.67])
    expect(payload.positions).toEqual([])
    expect(payload.taxLots[0]).toMatchObject({ remainingQuantity: 0, adjustedCostBasis: 0, isOpen: false })
  })

  it('sells lots of one day in the order of the file', () => {
    const first = buy(10, 100, '2026-01-05', { id: 'z' })
    const second = buy(10, 110, '2026-01-05', { id: 'a' })
    const payload = ledger([first, second, sell(10, 120, '2026-02-05')])

    expect(payload.closedLots.map((lot) => [lot.openingTransactionId, lot.realizedGainLoss])).toEqual([['z', 200]])
  })

  it('counts a record from late in the evening on its local day', () => {
    const late = (year: number, month: number, day: number) => new Date(year, month, day, 23, 30).toISOString()
    const payload = ledger([sell(10, 120, late(2025, 11, 31)), buy(10, 100, new Date(2025, 11, 31, 0, 0).toISOString())])

    expect(payload.closedLots).toHaveLength(1)
    expect(payload.closedLots[0]).toMatchObject({ taxYear: 2025, realizedGainLoss: 200 })
  })

  it('takes the fee of a sale off the proceeds, shared over the lots', () => {
    const payload = ledger([buy(10, 100, '2026-01-05'), buy(10, 100, '2026-01-06'), sell(20, 110, '2026-02-05', { fees: 2 })])

    expect(payload.closedLots.map((l) => [l.proceeds, l.realizedGainLoss])).toEqual([
      [1099, 99],
      [1099, 99],
    ])
  })

  it('sells the oldest lot first, whatever cost basis method an older file saved', () => {
    const base = stockPayload([])
    const payload = ledger([buy(1, 100, '2026-01-05'), buy(1, 200, '2026-01-06'), sell(1, 300, '2026-02-05')], {
      metadata: {
        ...base.metadata,
        costBasisMethodByAccount: { acc1: CostBasisMethod.AverageCost },
        displayPreferences: { ...base.metadata.displayPreferences, defaultCostBasisMethod: CostBasisMethod.LIFO },
      },
    })

    expect(payload.closedLots[0]).toMatchObject({ costBasis: 100, realizedGainLoss: 200 })
    expect(payload.positions[0]!.costBasisMethod).toBe(CostBasisMethod.FIFO)
  })
})

describe('T-bills', () => {
  const interestOf = (payload: VaultPayload) => payload.dividends.map((d) => [d.incomeType, d.date.slice(0, 10), d.amount])

  it('counts face value minus cost as interest on the day a bill matures', () => {
    const payload = ledger([deposit(9800, '2026-01-01'), billBuy(10000, 0.98, '2026-01-02'), billMatured(10000, '2026-07-01')])

    expect(interestOf(payload)).toEqual([[TransactionType.Interest, '2026-07-01', 200]])
    expect(payload.dividends[0]).toMatchObject({ symbol: '912797ZZ9', taxYear: 2026, accountId: 'acc1' })
    expect(payload.closedLots[0]).toMatchObject({ costBasis: 9800, proceeds: 10000, realizedGainLoss: 0, interest: 200 })
    expect(account(payload).cashBalance).toBe(10000)
  })

  it('counts a sale before the due date as interest up to the discount earned by that day', () => {
    // 181 days from 2026-01-01 to the due date, sold after 91 of them: 200 × 91 ÷ 181 is 100.55.
    const payload = ledger([billBuy(10000, 0.98, '2026-01-01'), billSell(10000, 0.995, '2026-04-02')])

    expect(interestOf(payload)).toEqual([[TransactionType.Interest, '2026-04-02', 100.55]])
    expect(payload.closedLots[0]).toMatchObject({ realizedGainLoss: 49.45, interest: 100.55, termType: TermType.SHORT_TERM })
  })

  it('keeps a loss on an early sale as a capital loss', () => {
    const payload = ledger([billBuy(10000, 0.98, '2026-01-01'), billSell(10000, 0.97, '2026-04-02')])

    expect(payload.dividends).toEqual([])
    expect(payload.closedLots[0]).toMatchObject({ realizedGainLoss: -100 })
    expect(payload.closedLots[0]!.interest).toBeUndefined()
  })

  it('splits the interest over 2 lots, one of them sold in part before the bill matured', () => {
    const payload = ledger([
      billBuy(10000, 0.98, '2026-01-01'),
      billBuy(10000, 0.99, '2026-04-02'),
      billSell(5000, 0.995, '2026-04-02'),
      billMatured(15000, '2026-07-01'),
    ])

    // 5,000 sold early: discount 100, 91 of 181 days, so 50.28 is interest and the other 24.72 a gain. The rest matures: 100 + 100.
    expect(interestOf(payload)).toEqual([
      [TransactionType.Interest, '2026-04-02', 50.28],
      [TransactionType.Interest, '2026-07-01', 200],
    ])
    expect(payload.closedLots.map((l) => [l.quantity, l.realizedGainLoss, l.interest])).toEqual([
      [5000, 24.72, 50.28],
      [5000, 0, 100],
      [10000, 0, 100],
    ])
  })

  it('counts a sale after the due date as a bill that matured', () => {
    const payload = ledger([billBuy(10000, 0.98, '2026-01-02'), billSell(10000, 1, '2026-07-02')])

    expect(interestOf(payload)).toEqual([[TransactionType.Interest, '2026-07-02', 200]])
  })

  it('keeps the gain of another security out of income', () => {
    const payload = ledger([buy(100, 0.98, '2026-01-02'), sell(100, 1, '2026-07-01')])

    expect(payload.dividends).toEqual([])
    expect(payload.closedLots[0]!.realizedGainLoss).toBe(2)
  })
})

describe('prices and lot values', () => {
  it('keeps the last price and the day change', () => {
    const payload = ledger([buy(10, 100, '2026-01-05')], { positions: [pricedPosition()] })

    expect(payload.positions[0]).toMatchObject({ currentPrice: 110, marketValue: 1100, dayGainLoss: 15, dayGainLossPct: 1.38, pricedOn: '2026-06-10' })
    expect(account(payload).currentBalance).toBe(100)
  })

  it('scales the day change with the number of shares', () => {
    const payload = ledger([buy(10, 100, '2026-01-05'), buy(10, 105, '2026-06-01')], { positions: [pricedPosition()] })

    expect(payload.positions[0]).toMatchObject({ quantity: 20, marketValue: 2200, dayGainLoss: 30 })
  })

  it('uses a newer close, with no day change', () => {
    const payload = ledger([buy(10, 100, '2026-01-05')], {
      positions: [pricedPosition()],
      priceHistory: {
        ABCD: [
          { date: '2026-06-09', close: 108 },
          { date: '2026-06-11', close: 112 },
        ],
      },
    })

    expect(payload.positions[0]).toMatchObject({ currentPrice: 112, dayGainLoss: 0, dayGainLossPct: 0, pricedOn: '2026-06-11' })
  })

  it('keeps the price when the newest close is from the same day or before', () => {
    const payload = ledger([buy(10, 100, '2026-01-05')], { positions: [pricedPosition()], priceHistory: { ABCD: [{ date: '2026-06-10', close: 108 }] } })

    expect(payload.positions[0]).toMatchObject({ currentPrice: 110, dayGainLoss: 15 })
  })

  it('gives a new account the last price of a symbol that another account holds', () => {
    const payload = ledger([buy(10, 100, '2026-01-05'), buy(2, 90, '2026-06-01', { accountId: 'acc2' })], {
      assets: [stockAccount('acc1'), stockAccount('acc2')],
      positions: [pricedPosition()],
    })

    expect(payload.positions.find((p) => p.accountId === 'acc2')).toMatchObject({ currentPrice: 110, marketValue: 220, dayGainLoss: 3 })
  })

  it('values each open lot at the price of its Position', () => {
    const payload = ledger([buy(10, 100, '2026-01-05'), buy(5, 120, '2026-02-05')], { positions: [pricedPosition()] })

    expect(payload.taxLots.map((l) => [l.currentValue, l.unrealizedGainLoss, l.unrealizedGainLossPct])).toEqual([
      [1100, 100, 10],
      [550, -50, -8.33],
    ])
  })
})

describe('job times', () => {
  it('leaves the time of the last Sync alone', () => {
    expect(ledger([buy(10, 100, '2026-01-05')], { lastSyncedAt: '2026-01-01T00:00:00.000Z' }).lastSyncedAt).toBe('2026-01-01T00:00:00.000Z')
  })
})

describe('cash records that name a symbol', () => {
  const charge = (date: string) => stockTx({ type: TransactionType.WITHDRAWAL, price: 2, date })

  it('changes only the cash, and leaves the Position, the lots and the income as they are', () => {
    const records = [deposit(2000, '2026-01-01'), buy(10, 100, '2026-01-05', { assetType: AssetType.ETF }), dividend(20, '2026-02-05')]
    const before = ledger(records)
    const after = ledger([...records, charge('2026-02-05')])

    const undated = (p: VaultPayload) => ({ ...p.positions[0], lastUpdated: null })
    expect(before.positions[0]!.assetType).toBe(AssetType.ETF)
    expect(undated(after)).toEqual(undated(before))
    expect(after.taxLots).toEqual(before.taxLots)
    expect(after.closedLots).toEqual([])
    expect(after.dividends).toEqual(before.dividends)
    expect(account(before).cashBalance).toBe(1020)
    expect(account(after).cashBalance).toBe(1018)
  })

  it('makes no Position for a symbol with no shares', () => {
    expect(ledger([charge('2026-02-05')]).positions).toEqual([])
  })
})

describe('security transfers', () => {
  const checksOf = async (payload: VaultPayload) => {
    const { computeStockLedger } = await import('~/utils/stockLedger')
    return computeStockLedger(payload).checks
  }

  it('opens a lot with no cost: it adds value and no gain', () => {
    const payload = ledger([buy(10, 100, '2026-01-05'), sharesIn(30, '2026-02-05')], { positions: [pricedPosition()] })

    expect(payload.positions[0]).toMatchObject({
      quantity: 40,
      marketValue: 4400,
      avgCost: 100,
      costBasis: 1000,
      costMissingQuantity: 30,
      unrealizedGainLoss: 100,
      unrealizedGainLossPct: 10,
    })
    expect(payload.taxLots[1]).toMatchObject({ remainingQuantity: 30, currentValue: 3300, unrealizedGainLoss: 0, unrealizedGainLossPct: 0, costMissing: true })
    expect(payload.taxLots[0]!.costMissing).toBeUndefined()
  })

  it('does not move cash', () => {
    expect(account(ledger([deposit(500, '2026-01-01'), sharesIn(30, '2026-02-05'), sharesOut(10, '2026-02-06')])).cashBalance).toBe(500)
  })

  it('marks a sale of shares with no cost, and leaves it out of the gains', () => {
    const payload = ledger([sharesIn(10, '2026-01-05'), sell(4, 120, '2026-02-05')])

    expect(payload.closedLots[0]).toMatchObject({ quantity: 4, proceeds: 480, costBasis: 0, realizedGainLoss: 0, costMissing: true })
  })

  it('gives the gain once the cost is typed, also after the sale', () => {
    const payload = ledger([sharesIn(10, '2026-01-05', { costBasis: 900, acquiredOn: '2020-03-01' }), sell(4, 120, '2026-02-05')])

    expect(payload.closedLots[0]).toMatchObject({ costBasis: 360, realizedGainLoss: 120, termType: TermType.LONG_TERM, acquiredDate: '2020-03-01' })
    expect(payload.closedLots[0]!.costMissing).toBeUndefined()
    expect(payload.positions[0]).toMatchObject({ avgCost: 90, costBasis: 540 })
    expect(payload.positions[0]!.costMissingQuantity).toBeUndefined()
  })

  it('counts a typed cost of 0 as a cost', () => {
    const payload = ledger([sharesIn(10, '2026-01-05', { costBasis: 0 }), sell(4, 120, '2026-02-05')])

    expect(payload.closedLots[0]).toMatchObject({ realizedGainLoss: 480 })
    expect(payload.closedLots[0]!.costMissing).toBeUndefined()
  })

  it('sells the shares with the oldest typed purchase date first', () => {
    const payload = ledger([buy(10, 100, '2024-01-05'), sharesIn(10, '2026-01-05', { costBasis: 500, acquiredOn: '2020-03-01' }), sell(10, 120, '2026-02-05')])

    expect(payload.closedLots[0]).toMatchObject({ costBasis: 500, acquiredDate: '2020-03-01' })
  })

  it('takes shares that leave from the oldest lots, with no closed lot and no gain', () => {
    const payload = ledger([buy(10, 100, '2026-01-05'), buy(10, 110, '2026-01-06'), sharesOut(12, '2026-02-05')])

    expect(payload.positions[0]).toMatchObject({ quantity: 8, avgCost: 110 })
    expect(payload.closedLots).toEqual([])
    expect(payload.dividends).toEqual([])
  })

  it('asks when the account already holds as many shares from purchases, and counts them until the answer', async () => {
    const transfer = sharesIn(10, '2026-02-05')
    const payload = ledger([buy(10, 100, '2026-01-05'), transfer])

    expect(await checksOf(payload)).toEqual([
      { transactionId: transfer.id, kind: 'same-shares', accountId: 'acc1', symbol: 'ABCD', date: '2026-02-05', quantity: 10, heldQuantity: 10 },
    ])
    expect(payload.positions[0]!.quantity).toBe(20)
  })

  it('opens no lot after yes, and asks no more after yes or no', async () => {
    const yes = ledger([buy(10, 100, '2026-01-05'), sharesIn(10, '2026-02-05', { sameShares: true })])
    const no = ledger([buy(10, 100, '2026-01-05'), sharesIn(10, '2026-02-05', { sameShares: false })])

    expect(yes.positions[0]!.quantity).toBe(10)
    expect(yes.taxLots).toHaveLength(1)
    expect(await checksOf(yes)).toEqual([])
    expect(no.positions[0]!.quantity).toBe(20)
    expect(await checksOf(no)).toEqual([])
  })

  it.each([
    ['fewer shares were bought', () => [buy(9, 100, '2026-01-05'), sharesIn(10, '2026-02-05')]],
    ['the shares were bought later', () => [sharesIn(10, '2026-02-05'), buy(10, 100, '2026-03-05')]],
    ['the bought shares were sold before', () => [buy(10, 100, '2026-01-05'), sell(5, 110, '2026-01-20'), sharesIn(10, '2026-02-05')]],
    ['the shares came from another transfer', () => [sharesIn(10, '2026-01-05'), sharesIn(10, '2026-02-05')]],
    ['another account bought them', () => [buy(10, 100, '2026-01-05', { accountId: 'acc2' }), sharesIn(10, '2026-02-05')]],
  ])('does not ask when %s', async (_name, transactions) => {
    expect(await checksOf(ledger(transactions(), { assets: [stockAccount('acc1'), stockAccount('acc2')] }))).toEqual([])
  })

  it('asks about shares that an older build counted as arrived although the file said they left', async () => {
    const payload = ledger([buy(10, 100, '2026-01-05'), sharesIn(-4, '2026-02-05')])

    expect(payload.positions[0]!.quantity).toBe(14)
    expect((await checksOf(payload)).map((c) => [c.kind, c.quantity])).toEqual([['left-account', 4]])
  })

  it('keeps a transfer with no marker as cash', () => {
    const payload = ledger([buy(1, 0, '2026-01-01'), deposit(700, '2026-01-02', { type: TransactionType.TRANSFER_IN })])

    expect(account(payload).cashBalance).toBe(700)
  })

  it('counts days held to today', () => {
    const payload = ledger([
      sharesIn(10, addDays(todayISO(), -10), { costBasis: 5, acquiredOn: addDays(todayISO(), -400) }),
      buy(1, 1, addDays(todayISO(), -365)),
    ])

    expect(payload.taxLots.map((l) => [l.daysHeld, l.isLongTerm]).sort()).toEqual([
      [365, false],
      [400, true],
    ])
  })
})
