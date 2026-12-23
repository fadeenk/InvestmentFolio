import { describe, expect, it, vi } from 'vitest'
import { AccountType, Bank, ImportSource, TransactionType } from '~/types/enums'
import type { Account, Transaction, VaultPayload } from '~/types/vault'
import { accountsOf } from '~/utils/accounts'
import { applyImport } from '~/utils/importApply'
import type { FundTickers, StagedFile } from '~/utils/importPlan'
import * as ledger from '~/utils/ledger'
import { generateBalanceHistories } from '~/utils/stockBalances'
import { FUND, optum, optumBuy, schwab, staged, vestwell } from '../../helpers/bankFiles'
import { buy, deposit, stockAccount, stockPayload } from '../../helpers/stock'

const NOW = '2026-03-20T15:00:00.000Z'
const TODAY = '2026-03-20'
const at = (day: string): string => new Date(day).toISOString()

/** The open data after the save. */
function save(p: VaultPayload, files: readonly StagedFile[], answers: FundTickers = {}) {
  const outcome = applyImport(p, files, answers, NOW, TODAY)
  return { ...outcome, p: { ...p, ...outcome.next } }
}

const shares = (p: VaultPayload) => Object.fromEntries(p.positions.map((position) => [position.symbol, position.quantity]))
const account = (p: VaultPayload, id: string): Account => accountsOf(p).find((a) => a.id === id)!

function calculated(p: VaultPayload): VaultPayload {
  ledger.recalculateDerivedDataFromTransactions(p)
  generateBalanceHistories(p, TODAY)
  return p
}

describe('applyImport', () => {
  it('puts 2 files in with one calculation, and leaves the open data as it is', async () => {
    const current = calculated(stockPayload([deposit(500, at('1/5/2026'))]))
    const before = JSON.stringify(current)
    const calculate = vi.spyOn(ledger, 'recalculateDerivedDataFromTransactions')
    const files = [
      await staged('f1', schwab('03/02/2026,Buy,ABCD,SAMPLE COMPANY,5,$10.00,,-$50.00')),
      await staged('f2', schwab('03/02/2026,Buy,ABCD,SAMPLE COMPANY,5,$10.00,,-$50.00', '03/03/2026,Buy,WXYZ,SAMPLE HOLDINGS,2,$20.00,,-$40.00')),
    ]
    const { p, plan } = save(current, files)
    expect(calculate).toHaveBeenCalledTimes(1)
    calculate.mockRestore()
    expect(shares(p)).toEqual({ ABCD: 5, WXYZ: 2 })
    expect(account(p, 'acc1')).toMatchObject({ cashBalance: 410, currentBalance: 500 })
    expect(plan.files.map((file) => file.added.length)).toEqual([1, 1])
    expect(p.transactions.slice(1).map((tx) => [tx.importedAt, tx.importSource])).toEqual([
      [NOW, ImportSource.CSV_IMPORT],
      [NOW, ImportSource.CSV_IMPORT],
    ])
    expect(p.lastSyncSummary).toMatchObject({ transactionsAdded: 2, deduplicatedCount: 1, errors: [] })
    expect(JSON.stringify(current)).toBe(before)
  })

  it('sums the row errors of the files in the import summary', async () => {
    const files = [await staged('f1', schwab('03/02/2026,Gift,ABCD,SAMPLE COMPANY,5,$10.00,,-$50.00', '03/02/2026,Buy,ABCD,SAMPLE COMPANY,5,$10.00,,-$50.00'))]
    expect(save(stockPayload([]), files).p.lastSyncSummary?.errors).toEqual(['f1.csv, Row 1: Unsupported transaction type: Gift'])
  })

  it('does not calculate again when the files add nothing', async () => {
    const current = calculated(stockPayload([buy(5, 10, at('3/2/2026'))]))
    const { p } = save(current, [await staged('f1', schwab('03/02/2026,Buy,ABCD,SAMPLE COMPANY,5,$10.00,,-$50.00'))])
    expect(p.positions).toEqual(current.positions)
    expect(p.transactions).toHaveLength(1)
    expect(account(p, 'acc1').lastUpdatedAt).toBe(account(current, 'acc1').lastUpdatedAt)
  })

  it('leaves out a file that cannot go in, and names no symbol of it', async () => {
    const { p, symbols } = save(stockPayload([]), [await staged('f1', 'Name,Phone\nSample,1'), await staged('f2', optum(optumBuy(FUND, '3/2/2026', 1, 5)))])
    expect(p.transactions).toEqual([])
    expect(symbols).toEqual([])
    expect(p.fundTickers).toBeUndefined()
  })

  it('refuses while a file waits for an answer', async () => {
    const current = stockPayload([], { assets: [stockAccount('a'), stockAccount('b')] })
    const file = await staged('f1', schwab('03/02/2026,Buy,ABCD,SAMPLE COMPANY,5,$10.00,,-$50.00'))
    expect(() => applyImport(current, [file], {}, NOW, TODAY)).toThrow('f1.csv')
  })

  it('names the new symbols that have no price', async () => {
    const current = stockPayload([], { priceHistory: { ABCD: [{ date: '2026-03-19', close: 11 }] } })
    const rows = [
      '03/02/2026,Buy,ABCD,SAMPLE COMPANY,5,$10.00,,-$50.00',
      '03/02/2026,Buy,WXYZ,SAMPLE HOLDINGS,2,$20.00,,-$40.00',
      '03/02/2026,Qualified Dividend,EFGH,SAMPLE PAYER,,,,$4.20',
      '03/02/2026,Buy,912797ZZ9,US TREASURY BILL26 U S T BILL DUE 07/01/26,"2,000",98.00,,"-$1,960.00"',
    ]
    expect(save(current, [await staged('f1', schwab(...rows))]).symbols).toEqual(['WXYZ'])
  })
})

describe('foreign tax and ADR fees in a Schwab file', () => {
  const PURCHASE = '03/02/2026,Buy,SMPL,SAMPLE HLDGS CORP F,10,$10.00,,-$100.00'
  const DIVIDEND = '03/05/2026,Qualified Dividend,SMPL,SAMPLE HLDGS CORP F,,,,$4.20'
  const TAX = '03/05/2026,Foreign Tax Paid,SMPL,SAMPLE HLDGS CORP F,,,,-$0.31'
  const FEE = '03/05/2026,ADR Mgmt Fee,SMPL,SAMPLE HLDGS CORP F,,,,-$0.20'
  const start = () => calculated(stockPayload([deposit(500, at('1/5/2026'))]))
  const income = (p: VaultPayload) => p.dividends.reduce((sum, record) => sum + record.amount, 0)

  it('adds only the charges when the rest of the file is in the account, and nothing after that', async () => {
    const before = save(start(), [await staged('f1', schwab(PURCHASE, DIVIDEND))]).p
    const file = await staged('f1', schwab(PURCHASE, DIVIDEND, TAX, FEE))
    const { p, plan } = save(before, [file])

    expect(plan.files[0]!.added.map((tx) => [tx.type, tx.symbol, tx.description, tx.price])).toEqual([
      [TransactionType.WITHDRAWAL, 'SMPL', 'Foreign Tax Paid: SAMPLE HLDGS CORP F', 0.31],
      [TransactionType.WITHDRAWAL, 'SMPL', 'ADR Mgmt Fee: SAMPLE HLDGS CORP F', 0.2],
    ])
    expect(account(before, 'acc1').cashBalance).toBe(404.2)
    expect(account(p, 'acc1').cashBalance).toBe(403.69)
    expect(shares(p)).toEqual({ SMPL: 10 })
    expect([income(before), income(p)]).toEqual([4.2, 4.2])
    expect(save(p, [file]).plan.files[0]!.added).toEqual([])
  })

  it('counts 2 charges of the same amount on one day as 2', async () => {
    const file = await staged('f1', schwab(TAX, TAX, FEE.replace('0.20', '0.31')))
    const { p } = save(start(), [file])
    expect(account(p, 'acc1').cashBalance).toBe(499.07)
    expect(save(p, [file]).plan.files[0]!.added).toEqual([])
  })

  it('puts a refund back into the cash', async () => {
    const { p } = save(start(), [await staged('f1', schwab(TAX, TAX.replace('-$0.31', '$0.31')))])
    expect(p.transactions.slice(1).map((tx) => tx.type)).toEqual([TransactionType.WITHDRAWAL, TransactionType.DEPOSIT])
    expect(account(p, 'acc1').cashBalance).toBe(500)
  })

  it('asks for no price of a symbol that has only charges', async () => {
    expect(save(start(), [await staged('f1', schwab(TAX, FEE))]).symbols).toEqual([])
  })

  it('still names an action that it does not know', async () => {
    const file = await staged('f1', schwab(TAX, TAX.replace('Foreign Tax Paid', 'Foreign Tax Reclaim Fee')))
    expect(save(start(), [file]).p.lastSyncSummary?.errors).toEqual(['f1.csv, Row 2: Unsupported transaction type: Foreign Tax Reclaim Fee'])
  })
})

describe('a Vestwell file', () => {
  const trad = stockAccount('trad', { bank: Bank.VESTWELL, type: AccountType.TRADITIONAL401K })
  const FILE = vestwell('Investing Saver Contribution,97184W251,Sample Fund,-$40.00,4.000,$10.00,03/02/2026,03/02/2026,2026,Salary Deferral')

  it('brings the prices of its funds and a stand-in, and needs no Sync', async () => {
    const current = stockPayload([], { assets: [trad], priceHistory: { '97184W251': [{ date: '2026-02-02', close: 9 }] } })
    const { p, symbols } = save(current, [await staged('f1', FILE)])
    expect(p.priceHistory['97184W251']).toEqual([
      { date: '2026-02-02', close: 9 },
      { date: '2026-03-02', close: 10 },
    ])
    expect(p.fundOverrides['97184W251']).toEqual({ proxy: 'VOO' })
    expect(p.positions[0]).toMatchObject({ quantity: 4, currentPrice: 10 })
    expect(symbols).toEqual([])
    expect(current.priceHistory['97184W251']).toHaveLength(1)
  })

  it('keeps the stand-in of the user', async () => {
    const current = stockPayload([], { assets: [trad], fundOverrides: { '97184W251': { proxy: 'SMPLX' } } })
    expect(save(current, [await staged('f1', FILE)]).p.fundOverrides['97184W251']).toEqual({ proxy: 'SMPLX' })
  })
})

describe('the ticker of a fund', () => {
  const hsa = stockAccount('hsa', { bank: Bank.OPTUM })
  const FILE = optum(optumBuy(FUND, '3/2/2026', 2, 50), optumBuy(FUND, '3/9/2026', 1, 52), `3/9/2026,CASH RECEIPT,DIVIDEND RECEIVED,$3.00,${FUND},0.000,$52.00`)
  const older = (partial: Partial<Transaction> = {}) => buy(2, 50, at('3/2/2026'), { accountId: 'hsa', symbol: FUND, description: FUND, ...partial })
  const open = (partial: Partial<VaultPayload> = {}) =>
    calculated(stockPayload([deposit(500, at('1/5/2026'), { accountId: 'hsa' }), older()], { assets: [hsa], ...partial }))

  it('moves the saved records, and keeps the shares and the cash', async () => {
    const file = await staged('f1', FILE)
    const byName = save(open(), [file], { [FUND]: null }).p
    const { p, symbols } = save(open(), [file], { [FUND]: 'SMPLX' })
    expect(shares(byName)).toEqual({ [FUND]: 3 })
    expect(shares(p)).toEqual({ SMPLX: 3 })
    expect(account(p, 'hsa').cashBalance).toBe(account(byName, 'hsa').cashBalance)
    expect(p.transactions.filter((tx) => tx.symbol === 'SMPLX').map((tx) => tx.description)).toEqual([FUND, FUND, FUND])
    expect(p.fundTickers).toEqual({ [FUND]: 'SMPLX' })
    expect(symbols).toEqual(['SMPLX'])
  })

  it('adds nothing with a repeat import after the move', async () => {
    const file = await staged('f1', FILE)
    const first = save(open(), [file], { [FUND]: 'SMPLX' }).p
    const { p, plan } = save(first, [file])
    expect(plan.files[0]).toMatchObject({ state: 'ready', added: [], inApp: 3, moves: [] })
    expect(p.transactions).toHaveLength(first.transactions.length)
  })

  it('takes the price of the ticker', async () => {
    const current = open({ priceHistory: { SMPLX: [{ date: '2026-03-19', close: 60 }] } })
    const { p, symbols } = save(current, [await staged('f1', FILE)], { [FUND]: 'SMPLX' })
    expect(p.positions[0]).toMatchObject({ symbol: 'SMPLX', currentPrice: 60, marketValue: 180 })
    expect(symbols).toEqual([])
  })

  it('asks for no Sync for a fund with no ticker', async () => {
    expect(save(open(), [await staged('f1', FILE)], { [FUND]: null }).symbols).toEqual([])
  })

  it('takes the settings of the holding along, without a stand-in that is the ticker itself', async () => {
    const file = await staged('f1', FILE)
    const mix = { stock: 1, bond: 0, cash: 0 }
    const moved = save(open({ fundOverrides: { [FUND]: { mix, proxy: 'SMPLX' } } }), [file], { [FUND]: 'SMPLX' }).p
    expect(moved.fundOverrides).toEqual({ SMPLX: { mix } })
    const only = save(open({ fundOverrides: { [FUND]: { proxy: 'SMPLX' } } }), [file], { [FUND]: 'SMPLX' }).p
    expect(only.fundOverrides).toEqual({})
    const kept = save(open({ fundOverrides: { [FUND]: { proxy: 'VTI' }, SMPLX: { proxy: 'VOO' } } }), [file], { [FUND]: 'SMPLX' }).p
    expect(kept.fundOverrides).toEqual({ SMPLX: { proxy: 'VOO' } })
  })

  it('changes later, with no file, and goes back to the name', async () => {
    const file = await staged('f1', FILE)
    const wrong = save(open({ fundOverrides: { [FUND]: { proxy: 'VTI' } } }), [file], { [FUND]: 'WRNG' }).p
    const right = save(wrong, [], { [FUND]: 'SMPLX' })
    expect(shares(right.p)).toEqual({ SMPLX: 3 })
    expect(right.symbols).toEqual(['SMPLX'])
    expect(right.p.lastSyncSummary).toEqual(wrong.lastSyncSummary)
    const back = save(right.p, [], { [FUND]: null })
    expect(shares(back.p)).toEqual({ [FUND]: 3 })
    expect(back.p.fundTickers).toEqual({ [FUND]: null })
    expect(back.p.fundOverrides).toEqual({ [FUND]: { proxy: 'VTI' } })
  })

  it('keeps the settings of a holding that another account still has under the name', async () => {
    const second = { ...hsa, id: 'hsa2' }
    const current = open({ assets: [hsa, second], fundOverrides: { [FUND]: { proxy: 'VTI' } } })
    current.transactions.push(older({ accountId: 'hsa2', type: TransactionType.Buy }))
    const { p } = save(calculated(current), [await staged('f1', FILE, 'hsa')], { [FUND]: 'SMPLX' })
    expect(p.fundOverrides).toEqual({ [FUND]: { proxy: 'VTI' }, SMPLX: { proxy: 'VTI' } })
  })
})
