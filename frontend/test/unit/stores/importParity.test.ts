import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useImportStore } from '~/stores/import.store'
import { useVaultStore } from '~/stores/vault.store'
import { AccountType, Bank } from '~/types/enums'
import type { PricePoint, Transaction, VaultPayload } from '~/types/vault'
import { accountsOf } from '~/utils/accounts'
import { applyImport } from '~/utils/importApply'
import { recalculateDerivedDataFromTransactions } from '~/utils/ledger'
import { addDays, localDate, todayISO } from '~/utils/netWorth'
import { generateBalanceHistories } from '~/utils/stockBalances'
import parity from '../../fixtures/import-parity.json'
import { FUND, SECOND_FUND, csvFile, general, optum, optumBuy, schwab, staged, vestwell } from '../../helpers/bankFiles'
import { buy, deposit, stockAccount, stockPayload } from '../../helpers/stock'

const NOW = new Date(2026, 11, 22, 10)

/** Local midnight, as a CSV date is read. */
const at = (day: string): string => new Date(`${day}T00:00:00`).toISOString()

function closes(from: string, count: number, first: number): PricePoint[] {
  return Array.from({ length: count }, (_, i) => ({ date: addDays(from, i), close: first + i / 4 }))
}

interface Scenario {
  text: string
  payload: () => VaultPayload
  accountId: string
}

const withResults = (p: VaultPayload): VaultPayload => {
  recalculateDerivedDataFromTransactions(p)
  generateBalanceHistories(p)
  return p
}

const SCENARIOS: Record<string, Scenario> = {
  schwab: {
    accountId: 'a',
    payload: () =>
      withResults(
        stockPayload(
          [
            deposit(5000, at('2026-01-05'), { accountId: 'a' }),
            buy(10, 100, at('2026-01-06'), { accountId: 'a' }),
            buy(5, 110, at('2026-02-02'), { accountId: 'a' }),
            buy(3, 20, at('2026-02-03'), { accountId: 'other', symbol: 'WXYZ' }),
          ],
          { assets: [stockAccount('a'), stockAccount('other', { bank: Bank.OPTUM })], priceHistory: { ABCD: closes('2026-01-05', 200, 100) } },
        ),
      ),
    text: schwab(
      '02/02/2026,Buy,ABCD,SAMPLE COMPANY,5,$110.00,,-$550.00',
      '02/09/2026,Sell,ABCD,SAMPLE COMPANY,12,$120.00,$0.10,"$1,439.90"',
      '02/10/2026,Qualified Dividend,ABCD,SAMPLE COMPANY,,,,$4.20',
      '02/10/2026,Qualified Dividend,ABCD,SAMPLE COMPANY,,,,$4.20',
      '02/11/2026,Credit Interest,,SAMPLE INTEREST,,,,$1.15',
      '02/12/2026,Buy,WXYZ,SAMPLE HOLDINGS,8,$25.00,$0.05,-$200.05',
      '02/16/2026,Buy,912797ZZ9,US TREASURY BILL26 U S T BILL DUE 07/01/26,"2,000",98.00,,"-$1,960.00"',
      '07/01/2026,Full Redemption Adj,912797ZZ9,US TREASURY BILXXX**MATURED**,,,,"$2,000.00"',
      '07/01/2026,Full Redemption,912797ZZ9,US TREASURY BILXXX**MATURED**,"-2,000",,,',
      '07/02/2026,Security Transfer,ABCD,SAMPLE COMPANY,40,,,',
      '07/03/2026,Security Transfer,,SAMPLE CASH,,,,$75.00',
      '07/06/2026,Gift,ABCD,SAMPLE COMPANY,1,,,',
    ),
  },
  optum: {
    accountId: 'hsa',
    payload: () => {
      const fund = (day: string, shares: number, price: number, partial: Partial<Transaction> = {}) =>
        buy(shares, price, at(day), { accountId: 'hsa', symbol: FUND, description: FUND, ...partial })
      return withResults(
        stockPayload([fund('2026-01-05', 2, 50), fund('2026-01-05', 1, 50), deposit(20, at('2026-01-02'), { accountId: 'hsa' })], {
          assets: [stockAccount('hsa', { bank: Bank.OPTUM, type: AccountType.BROKERAGE })],
        }),
      )
    },
    text: optum(
      optumBuy(FUND, '1/5/2026', 2, 50),
      optumBuy(FUND, '2/2/2026', 1.5, 51),
      optumBuy(SECOND_FUND, '2/2/2026', 4, 10),
      `3/2/2026,PURCHASE OF SHARES,DIVIDEND RECEIVED,$2.55,${FUND},0.050,$51.00`,
      `3/2/2026,CASH RECEIPT,DIVIDEND RECEIVED,$2.55,${FUND},0.000,$51.00`,
      `4/1/2026,SALE OF SHARES,DISTRIBUTION,$104.00,${FUND},2,$52.00`,
      '4/2/2026,CONTRIBUTIONS,CONTRIBUTIONS,$150.00,,,',
    ),
  },
  general: {
    accountId: 'g',
    payload: () =>
      withResults(
        stockPayload([buy(4, 30, at('2025-06-02'), { accountId: 'g', symbol: 'EFGH', description: 'BUY' })], {
          assets: [stockAccount('g', { bank: Bank.OTHER })],
          priceHistory: { EFGH: closes('2025-06-02', 30, 30) },
        }),
      ),
    text: general(
      '01/05/2026,DEPOSIT,DEPOSIT,,,1000,0,1000',
      '01/06/2026,BUY,BUY,EFGH,3,33.5,1.25,101.75',
      '01/07/2026,SELL,SELL,EFGH,5,34,1,169',
      '01/08/2026,DIVIDEND,DIVIDEND,EFGH,,2.75,0,2.75',
      '01/09/2026,WITHDRAWAL,WITHDRAWAL,,,50,0,50',
    ),
  },
  vestwell: {
    accountId: 'trad',
    payload: () =>
      withResults(
        stockPayload([], {
          assets: [
            stockAccount('trad', { bank: Bank.VESTWELL, type: AccountType.TRADITIONAL401K }),
            stockAccount('roth', { bank: Bank.VESTWELL, type: AccountType.Roth401K }),
          ],
          fundOverrides: { '97184X887': { proxy: 'SMPLX' } },
        }),
      ),
    text: vestwell(
      'Employee Contribution,,,$200.00,0,,12/04/2026,12/04/2026,2026,Salary Deferral',
      'Employee Contribution,,,$100.00,0,,12/04/2026,12/04/2026,2026,Employee Roth',
      'Investing Saver Contribution,97184W251,Sample Equity Fund,-$150.00,3.000,$50.00,12/04/2026,12/04/2026,2026,Salary Deferral',
      'Investing Saver Contribution,97184X887,Sample Market Fund,-$50.00,2.000,$25.00,12/04/2026,12/04/2026,2026,Salary Deferral',
      'Investing Saver Contribution,97184W251,Sample Equity Fund,-$100.00,2.000,$50.00,12/04/2026,12/04/2026,2026,Employee Roth',
      'Asset Fee,,,-$1.02,0,,12/07/2026,12/07/2026,2026,Salary Deferral',
      'Sell for Fees,97184W251,Sample Equity Fund,$1.02,-0.020,$51.00,12/07/2026,12/07/2026,2026,Salary Deferral',
    ),
  },
}

/** The records and results of a payload, with random IDs and the time of the run taken out, and days in local time. */
function comparable(p: VaultPayload) {
  const names = new Map<string, string>()
  p.transactions.forEach((tx, i) => names.set(tx.id, `tx-${i}`))
  p.taxLots.forEach((lot) => names.set(lot.id, `lot of ${names.get(lot.openingTransactionId)}`))
  const text = JSON.stringify({
    transactions: p.transactions,
    positions: p.positions,
    taxLots: p.taxLots,
    closedLots: p.closedLots.map((lot) => ({ ...lot, id: '' })),
    income: p.dividends.map((record) => ({ ...record, id: '' })),
    accounts: accountsOf(p).map(({ id, cashBalance, currentBalance, balanceHistory }) => ({
      id,
      cashBalance,
      currentBalance,
      balanceHistory: (balanceHistory ?? []).filter((point, i, all) => point.balance !== all[i - 1]?.balance),
    })),
    priceHistory: p.priceHistory,
    fundOverrides: p.fundOverrides,
  })
  const days = new Set(['date', 'acquiredDate', 'soldDate'])
  const times = new Set(['importedAt', 'snapshotAt'])
  return JSON.parse(text, (key, value: unknown) => {
    if (times.has(key)) return undefined
    if (typeof value !== 'string') return value
    if (days.has(key)) return localDate(value, value)
    return names.get(value) ?? value
  }) as Record<string, unknown>
}

/** What the import in Settings gave for each file, before the Update page took it over. */
const fixture: Record<string, unknown> = parity

describe.each(Object.entries(SCENARIOS))('one import of a %s file', (name, { text, payload, accountId }) => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('through Settings', async () => {
    const vault = useVaultStore()
    vault.payload = payload()
    await useImportStore().importCsv(csvFile('sample.csv', text), accountId)
    expect(comparable(vault.payload)).toEqual(fixture[name])
  })

  it('gives the records, lots, Positions and balances that the import in Settings gave', async () => {
    const current = payload()
    const before = JSON.stringify(current)
    const { next } = applyImport(current, [await staged('f1', text, accountId)], { [FUND]: null, [SECOND_FUND]: null }, new Date().toISOString(), todayISO())
    expect(comparable({ ...current, ...next })).toEqual(fixture[name])
    expect(JSON.stringify(current)).toBe(before)
  })
})
