import { describe, expect, it } from 'vitest'
import { AccountType, AssetKind, Bank, TransactionType, ValuationMode } from '~/types/enums'
import type { Account, VaultPayload } from '~/types/vault'
import { importAccounts, planImport } from '~/utils/importPlan'
import type { FilePlan } from '~/utils/importPlan'
import { general, schwab, staged, vestwell } from '../../helpers/bankFiles'
import { buy, stockAccount, stockPayload } from '../../helpers/stock'

const TODAY = '2026-03-20'
const ROW = '03/02/2026,Buy,ABCD,SAMPLE COMPANY,5,$10.00,,-$50.00'
const ROW_2 = '03/03/2026,Buy,ABCD,SAMPLE COMPANY,1,$11.00,,-$11.00'
const ROW_3 = '03/04/2026,Buy,WXYZ,SAMPLE HOLDINGS,2,$20.00,,-$40.00'

const payload = (accounts: Account[], partial: Partial<VaultPayload> = {}) => stockPayload([], { assets: accounts, ...partial })

const counts = ({ added, inApp, inOtherFile }: FilePlan) => [added.length, inApp, inOtherFile]

async function planOne(p: VaultPayload, text: string, accountId: string | null = null): Promise<FilePlan> {
  return planImport(p, [await staged('f1', text, accountId)], {}, TODAY).files[0]!
}

describe('the account of a file', () => {
  it('picks the one open account of the bank', async () => {
    const p = payload([stockAccount('a'), stockAccount('b', { bank: Bank.OPTUM })])
    const file = await planOne(p, schwab(ROW))
    expect(file).toMatchObject({ state: 'ready', bank: Bank.SCHWAB })
    expect(file.accounts.map((a) => a.id)).toEqual(['a'])
    expect(file.added[0]).toMatchObject({ accountId: 'a', symbol: 'ABCD' })
  })

  it('asks when more accounts fit, and takes the pick', async () => {
    const p = payload([stockAccount('a'), stockAccount('b')])
    const open = await planOne(p, schwab(ROW))
    expect(open).toMatchObject({ state: 'needs-account', accounts: [], added: [], rows: 1 })
    expect(open.choices.map((a) => a.id)).toEqual(['a', 'b'])

    const picked = await planOne(p, schwab(ROW), 'b')
    expect(picked.state).toBe('ready')
    expect(picked.added[0]!.accountId).toBe('b')
  })

  it('asks again when the picked account is gone', async () => {
    const p = payload([stockAccount('a'), stockAccount('b')])
    expect((await planOne(p, schwab(ROW), 'deleted')).state).toBe('needs-account')
  })

  it('does not offer a closed account, or a cash account with a typed balance', async () => {
    const cash = stockAccount('cash', { kind: AssetKind.Cash, type: AccountType.CASH, valuationMode: ValuationMode.Typed })
    const p = payload([stockAccount('old', { closedOn: '2026-01-31' }), cash, stockAccount('a')])
    const file = await planOne(p, schwab(ROW))
    expect(file.choices.map((a) => a.id)).toEqual(['a'])
    expect(file.state).toBe('ready')
  })

  it('asks before a general file goes into a crypto account, because its rows become coins there', async () => {
    const p = payload([stockAccount('coins', { kind: AssetKind.Crypto, bank: Bank.OTHER })])
    const text = general('2026-03-02,BUY,BUY,ABCD,2,10,0,20')
    const open = await planOne(p, text)
    expect(open).toMatchObject({ state: 'needs-account', accounts: [], added: [] })
    expect(open.choices.map((a) => a.id)).toEqual(['coins'])
    expect((await planOne(p, text, 'coins')).added[0]).toMatchObject({ accountId: 'coins' })
  })

  it('says that no open account fits', async () => {
    const file = await planOne(payload([stockAccount('b', { bank: Bank.OPTUM })]), schwab(ROW))
    expect(file).toMatchObject({ state: 'no-account', added: [] })
    expect(file.reasons.join(' ')).toContain('Schwab')
  })

  it('fills the 2 accounts of a Vestwell file, and names the one that is missing', async () => {
    const text = vestwell(
      'Employee Contribution,,,$100.00,0,,12/05/2026,12/05/2026,2026,Salary Deferral',
      'Employee Contribution,,,$50.00,0,,12/05/2026,12/05/2026,2026,Employee Roth',
    )
    const trad = stockAccount('trad', { bank: Bank.VESTWELL, type: AccountType.TRADITIONAL401K })
    const roth = stockAccount('roth', { bank: Bank.VESTWELL, type: AccountType.Roth401K })
    const both = await planOne(payload([trad, roth]), text)
    expect(both.state).toBe('ready')
    expect(both.accounts.map((a) => a.id)).toEqual(['trad', 'roth'])
    expect(both.added.map((t) => t.accountId)).toEqual(['trad', 'roth'])

    const one = await planOne(payload([trad]), text)
    expect(one.state).toBe('no-account')
    expect(one.reasons.join(' ')).toContain('Roth 401(k)')
  })

  it('lists the Vestwell funds that need a stand-in, until the user set one', async () => {
    const text = vestwell('Investing Saver Contribution,12345A678,Sample Trust Fund,-$40.00,4.000,$10.00,12/05/2026,12/05/2026,2026,Salary Deferral')
    const trad = stockAccount('trad', { bank: Bank.VESTWELL, type: AccountType.TRADITIONAL401K })
    expect((await planOne(payload([trad]), text)).needStandIn).toEqual(['12345A678'])
    expect((await planOne(payload([trad], { fundOverrides: { '12345A678': { proxy: 'VTI' } } }), text)).needStandIn).toEqual([])
  })
})

describe('the counts of a file', () => {
  it('counts new records, records in the app and row errors', async () => {
    const p = payload([stockAccount('a')], { transactions: [buy(5, 10, new Date('03/02/2026').toISOString(), { accountId: 'a' })] })
    const file = await planOne(p, schwab(ROW, ROW_2, '03/04/2026,Gift,ABCD,SAMPLE COMPANY,1,$1.00,,$1.00'))
    expect(counts(file)).toEqual([1, 1, 0])
    expect(file.rowErrors).toHaveLength(1)
  })

  it('counts a row that 2 files hold once', async () => {
    const p = payload([stockAccount('a')])
    const plan = planImport(p, [await staged('f1', schwab(ROW, ROW_2)), await staged('f2', schwab(ROW_2, ROW_3))], {}, TODAY)
    expect(plan.files.map(counts)).toEqual([
      [2, 0, 0],
      [1, 0, 1],
    ])
  })

  it('keeps a row that one file holds 2 times and an earlier file holds once', async () => {
    const p = payload([stockAccount('a')])
    const plan = planImport(p, [await staged('f1', schwab(ROW)), await staged('f2', schwab(ROW, ROW))], {}, TODAY)
    expect(plan.files.map(counts)).toEqual([
      [1, 0, 0],
      [1, 0, 1],
    ])
  })

  it('adds nothing for the same file a second time', async () => {
    const p = payload([stockAccount('a')])
    const plan = planImport(p, [await staged('f1', schwab(ROW, ROW_3)), await staged('f2', schwab(ROW, ROW_3))], {}, TODAY)
    expect(plan.files.map(counts)).toEqual([
      [2, 0, 0],
      [0, 0, 2],
    ])
  })

  it('counts the same rows for 2 accounts in both', async () => {
    const p = payload([stockAccount('a'), stockAccount('b')])
    const plan = planImport(p, [await staged('f1', schwab(ROW), 'a'), await staged('f2', schwab(ROW), 'b')], {}, TODAY)
    expect(plan.files.map(counts)).toEqual([
      [1, 0, 0],
      [1, 0, 0],
    ])
  })

  it('keeps a file that the app does not know apart from the good ones', async () => {
    const p = payload([stockAccount('a')])
    const plan = planImport(p, [await staged('f1', 'Name,Phone\nSample,1'), await staged('f2', schwab(ROW))], {}, TODAY)
    expect(plan.files.map((f) => f.state)).toEqual(['rejected', 'ready'])
    expect(plan.files[0]!.reasons).toHaveLength(1)
    expect(counts(plan.files[1]!)).toEqual([1, 0, 0])
  })

  it('leaves the open data as it is', async () => {
    const p = payload([stockAccount('a')], { transactions: [buy(1, 1, '2026-01-05')] })
    const before = JSON.stringify(p)
    await planOne(p, schwab(ROW))
    expect(JSON.stringify(p)).toBe(before)
  })
})

describe('importAccounts', () => {
  it('gives the age of the last record of each account that files fill', () => {
    const records = [
      buy(1, 1, '2026-03-10T15:00:00.000Z', { accountId: 'a' }),
      buy(1, 1, '2026-02-01T15:00:00.000Z', { accountId: 'a' }),
      buy(1, 1, '2026-03-19T12:00:00.000Z', { accountId: 'wallet' }),
      buy(1, 1, '2026-03-19T12:00:00.000Z', { accountId: 'synced' }),
    ]
    const wallet = stockAccount('wallet', { kind: AssetKind.Crypto, bank: Bank.OTHER })
    const assets = [
      stockAccount('a'),
      stockAccount('empty'),
      stockAccount('old', { closedOn: '2026-01-31' }),
      stockAccount('cash', { kind: AssetKind.Cash, type: AccountType.CASH, valuationMode: ValuationMode.Typed }),
      wallet,
      { ...wallet, id: 'synced' },
      { ...wallet, id: 'unused' },
    ]
    const connection = {
      id: 'c1',
      provider: 'coinbase' as const,
      accountId: 'synced',
      lastSyncedAt: null,
      startDate: null,
      keyName: 'sample',
      privateKey: 'sample',
    }
    const list = importAccounts(payload(assets, { transactions: records, exchangeConnections: [connection] }), TODAY)
    expect(list.map((row) => [row.account.id, row.lastDate, row.ageDays])).toEqual([
      ['a', '2026-03-10', 10],
      ['empty', null, null],
      ['wallet', '2026-03-19', 1],
    ])
  })

  it('keeps the type of a record out of the age', () => {
    const p = payload([stockAccount('a')], { transactions: [buy(1, 1, '2026-03-18', { accountId: 'a', type: TransactionType.Dividend })] })
    expect(importAccounts(p, TODAY)[0]!.ageDays).toBe(2)
  })
})
