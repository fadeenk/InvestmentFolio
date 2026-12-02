import { describe, expect, it } from 'vitest'
import { TransactionType } from '~/types/enums'
import { TermType } from '~/types/vault'
import type { ClosedLot, IncomeRecord } from '~/types/vault'
import { buildCryptoReport, cryptoTaxYears, soldLotsToCsv } from '~/utils/cryptoReport'
import { cryptoPayload } from '../../helpers/crypto'

function closed(partial: Partial<ClosedLot> & Pick<ClosedLot, 'id' | 'accountId' | 'taxYear' | 'soldDate' | 'proceeds' | 'costBasis'>): ClosedLot {
  return {
    symbol: 'BTC',
    openingLotId: 'lot',
    openingTransactionId: 'tx',
    closingTransactionId: 'tx2',
    acquiredDate: '2022-01-01T12:00:00',
    quantity: 1,
    realizedGainLoss: partial.proceeds - partial.costBasis,
    termType: TermType.SHORT_TERM,
    isWashSale: false,
    washSaleDisallowedLoss: 0,
    ...partial,
  }
}

function income(id: string, accountId: string, taxYear: number, incomeType: IncomeRecord['incomeType'], amount: number): IncomeRecord {
  return { id, accountId, transactionId: id, date: `${taxYear}-05-01T12:00:00`, symbol: 'ETH', incomeType, amount, taxYear }
}

describe('crypto tax report', () => {
  const payload = cryptoPayload({
    closedLots: [
      closed({ id: 'c1', accountId: 'w1', taxYear: 2023, soldDate: '2023-06-01T12:00:00', proceeds: 3000, costBasis: 1000 }),
      closed({ id: 'c2', accountId: 'w2', taxYear: 2023, soldDate: '2023-02-01T12:00:00', proceeds: 500, costBasis: 800, termType: TermType.LONG_TERM }),
      closed({ id: 'c3', accountId: 'w1', taxYear: 2022, soldDate: '2022-02-01T12:00:00', proceeds: 10, costBasis: 5 }),
      closed({ id: 'stock', accountId: 'brokerage', taxYear: 2023, soldDate: '2023-03-01T12:00:00', proceeds: 99999, costBasis: 1 }),
    ],
    dividends: [
      income('i1', 'w1', 2023, TransactionType.Staking, 100.126),
      income('i2', 'w1', 2023, TransactionType.Staking, 50),
      income('i3', 'w2', 2023, TransactionType.Earn, 20),
      income('i4', 'w1', 2022, TransactionType.Mining, 7),
      income('i5', 'brokerage', 2023, TransactionType.Dividend, 5000),
    ],
  })

  it('lists the sold lots of the year, oldest sale first, and leaves other years and stock accounts out', () => {
    const report = buildCryptoReport(payload, 2023)

    expect(report.sold.map((r) => r.id)).toEqual(['c2', 'c1'])
    expect(report.sold[1]).toMatchObject({
      symbol: 'BTC',
      soldDate: '2023-06-01',
      acquiredDate: '2022-01-01',
      proceeds: 3000,
      costBasis: 1000,
      gainLoss: 2000,
      accountName: 'Sample wallet w1',
    })
  })

  it('totals short-term and long-term sales apart', () => {
    const report = buildCryptoReport(payload, 2023)

    expect(report.shortTerm).toEqual({ proceeds: 3000, costBasis: 1000, gainLoss: 2000 })
    expect(report.longTerm).toEqual({ proceeds: 500, costBasis: 800, gainLoss: -300 })
    expect(report.total).toEqual({ proceeds: 3500, costBasis: 1800, gainLoss: 1700 })
  })

  it('totals the income of the year by type and leaves out stock dividends', () => {
    const report = buildCryptoReport(payload, 2023)

    expect(report.income).toEqual([
      { type: TransactionType.Staking, amount: 150.13 },
      { type: TransactionType.Earn, amount: 20 },
    ])
    expect(report.incomeTotal).toBe(170.13)
  })

  it('gives an empty report for a year with nothing', () => {
    const report = buildCryptoReport(payload, 2019)

    expect(report.sold).toEqual([])
    expect(report.income).toEqual([])
    expect(report.total).toEqual({ proceeds: 0, costBasis: 0, gainLoss: 0 })
    expect(report.incomeTotal).toBe(0)
  })

  it('lists the years that have crypto activity, newest first', () => {
    expect(cryptoTaxYears(payload)).toEqual([2023, 2022])
    expect(cryptoTaxYears(cryptoPayload())).toEqual([])
  })

  it('writes the sold lots as CSV with the columns of form 8949', () => {
    const csv = soldLotsToCsv(buildCryptoReport(payload, 2023))

    expect(csv.split('\n')[0]).toBe('Description,Date acquired,Date sold,Proceeds,Cost basis,Gain or loss,Term,Wallet')
    expect(csv.split('\n')[2]).toBe('1 BTC,2022-01-01,2023-06-01,3000.00,1000.00,2000.00,Short,Sample wallet w1')
    expect(csv.endsWith('\n')).toBe(true)
  })

  it('writes a small quantity in plain form, never as an exponent', () => {
    const tiny = cryptoPayload({
      closedLots: [closed({ id: 'c1', accountId: 'w1', taxYear: 2023, soldDate: '2023-06-01T12:00:00', proceeds: 1, costBasis: 1, quantity: 0.000021 })],
    })

    const csv = soldLotsToCsv(buildCryptoReport(tiny, 2023))
    const small = cryptoPayload({
      closedLots: [closed({ id: 'c2', accountId: 'w1', taxYear: 2023, soldDate: '2023-06-01T12:00:00', proceeds: 1, costBasis: 1, quantity: 4.2e-7 })],
    })

    expect(csv.split('\n')[1]!.startsWith('0.000021 BTC,')).toBe(true)
    expect(soldLotsToCsv(buildCryptoReport(small, 2023)).split('\n')[1]!.startsWith('0.00000042 BTC,')).toBe(true)
  })

  it('quotes a wallet name that holds a comma', () => {
    const named = cryptoPayload({
      closedLots: [closed({ id: 'c1', accountId: 'w1', taxYear: 2023, soldDate: '2023-06-01T12:00:00', proceeds: 1, costBasis: 1 })],
    })
    named.assets[0]!.displayName = 'Exchange, main'

    expect(soldLotsToCsv(buildCryptoReport(named, 2023))).toContain('"Exchange, main"')
  })
})
