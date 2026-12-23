import { describe, expect, it } from 'vitest'
import { TransactionType } from '~/types/enums'
import type { IncomeRecord } from '~/types/vault'
import { incomeByMonth, incomeBySymbol, incomeYears, totalIncome } from '~/utils/income'

let counter = 0

function income(amount: number, date: string, partial: Partial<IncomeRecord> = {}): IncomeRecord {
  counter++
  return {
    id: `inc-${counter}`,
    accountId: 'acc1',
    transactionId: `tx-${counter}`,
    date,
    symbol: 'ABCD',
    incomeType: TransactionType.Dividend,
    amount,
    taxYear: Number(date.slice(0, 4)),
    ...partial,
  }
}

describe('totalIncome', () => {
  it('puts every crypto income type in crypto rewards', () => {
    const records = [TransactionType.Staking, TransactionType.Earn, TransactionType.Airdrop, TransactionType.Mining].map((incomeType) =>
      income(10, '2026-03-01', { incomeType: incomeType as IncomeRecord['incomeType'] }),
    )
    expect(totalIncome(records)).toEqual({ dividends: 0, interest: 0, cryptoRewards: 40, total: 40 })
  })

  it('makes the total the sum of the 3 amounts that the page shows', () => {
    const records = [
      income(1.004, '2026-03-01'),
      income(1.004, '2026-03-01', { incomeType: TransactionType.Interest }),
      income(1.004, '2026-03-01', { incomeType: TransactionType.Staking }),
    ]
    expect(totalIncome(records)).toEqual({ dividends: 1, interest: 1, cryptoRewards: 1, total: 3 })
  })
})

describe('incomeYears', () => {
  it('lists each year with income once, newest first', () => {
    expect(incomeYears([income(1, '2023-01-05'), income(1, '2026-01-05'), income(1, '2024-01-05'), income(1, '2026-06-05')])).toEqual([2026, 2024, 2023])
  })

  it('leaves out a year whose records are all 0', () => {
    expect(incomeYears([income(0, '2025-01-05'), income(1, '2024-01-05')])).toEqual([2024])
  })
})

describe('incomeByMonth', () => {
  it('gives 12 months and counts a staking reward in its month', () => {
    const months = incomeByMonth([income(12, '2026-02-10T14:00:00.000Z', { incomeType: TransactionType.Staking }), income(5, '2026-02-11')])
    expect(months).toHaveLength(12)
    expect(months[1]).toEqual({ dividends: 5, interest: 0, cryptoRewards: 12, total: 17 })
    expect(months[2]).toEqual({ dividends: 0, interest: 0, cryptoRewards: 0, total: 0 })
  })
})

describe('incomeBySymbol', () => {
  it('compares each symbol with the year before, highest first', () => {
    const current = [income(5, '2026-02-10'), income(20, '2026-02-10', { symbol: 'WXYZ', incomeType: TransactionType.Staking })]
    const prior = [income(7, '2025-02-10'), income(3, '2025-02-10', { symbol: 'QRST' })]
    expect(incomeBySymbol(current, prior)).toEqual([
      { symbol: 'WXYZ', dividends: 0, interest: 0, cryptoRewards: 20, total: 20, priorYearTotal: 0 },
      { symbol: 'ABCD', dividends: 5, interest: 0, cryptoRewards: 0, total: 5, priorYearTotal: 7 },
      { symbol: 'QRST', dividends: 0, interest: 0, cryptoRewards: 0, total: 0, priorYearTotal: 3 },
    ])
  })

  it('leaves out income with no symbol', () => {
    expect(incomeBySymbol([income(5, '2026-02-10', { symbol: null })], [])).toEqual([])
  })
})
