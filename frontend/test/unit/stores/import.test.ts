import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useDataStore } from '~/stores/data.store'
import { useImportStore } from '~/stores/import.store'
import { useSyncStore } from '~/stores/sync.store'
import { useVaultStore } from '~/stores/vault.store'
import { AccountType, AssetType, Bank, ImportSource, TransactionType } from '~/types/enums'
import { VaultStatus } from '~/types/vault'
import type { VaultPayload } from '~/types/vault'
import { accountsOf } from '~/utils/accounts'
import { FUND, csvFile, general, optum, optumBuy, schwab, vestwell } from '../../helpers/bankFiles'
import { buy, deposit, stockAccount, stockPayload } from '../../helpers/stock'

function open(bank: Bank = Bank.SCHWAB, overrides: Partial<VaultPayload> = {}) {
  setActivePinia(createPinia())
  const vault = useVaultStore()
  vault.payload = stockPayload([], { assets: [stockAccount('acc-1', { bank })], ...overrides })
  vault.status = VaultStatus.UNLOCKED
  return { vault, imports: useImportStore() }
}

/** Drop files, and save them as the Save button does. */
async function save(imports: ReturnType<typeof useImportStore>, ...texts: string[]) {
  await imports.addFiles(texts.map((text, i) => csvFile(`file-${i + 1}.csv`, text)))
  const outcome = imports.calculate()!
  imports.commit(outcome)
  return outcome
}

const ROW = '03/02/2026,Buy,ABCD,SAMPLE COMPANY,5,$10.00,,-$50.00'
const ROW_2 = '03/03/2026,Buy,WXYZ,SAMPLE HOLDINGS,2,$20.00,,-$40.00'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('the list of files', () => {
  it('reads the files in the order of the drop, and changes nothing in the open data', async () => {
    const { vault, imports } = open()
    const before = JSON.stringify(vault.payload)
    const reading = imports.addFiles([csvFile('one.csv', schwab(ROW)), csvFile('photo.jpg', 'sample'), csvFile('two.csv', schwab(ROW, ROW_2))])
    expect(imports.reading).toBe(3)
    await reading
    expect(imports.reading).toBe(0)
    expect(imports.plan!.files.map((file) => [file.name, file.state, file.added.length, file.inOtherFile])).toEqual([
      ['one.csv', 'ready', 1, 0],
      ['photo.jpg', 'rejected', 0, 0],
      ['two.csv', 'ready', 1, 1],
    ])
    expect(JSON.stringify(vault.payload)).toBe(before)
    expect(vault.isDirty).toBe(false)
  })

  it('counts again when a file is taken off or gets an account', async () => {
    const { imports } = open(Bank.SCHWAB, { assets: [stockAccount('a'), stockAccount('b')] })
    await imports.addFiles([csvFile('one.csv', schwab(ROW)), csvFile('two.csv', schwab(ROW, ROW_2))])
    expect(imports.waiting).toBe(2)
    const [one, two] = imports.files.map((file) => file.id)
    imports.pickAccount(one!, 'a')
    imports.pickAccount(two!, 'a')
    expect(imports.waiting).toBe(0)
    expect(imports.plan!.files.map((file) => file.added.length)).toEqual([1, 1])
    imports.removeFile(one!)
    expect(imports.plan!.files.map((file) => file.added.length)).toEqual([2])
    imports.pickAccount(two!, null)
    expect(imports.waiting).toBe(1)
  })

  it('says that a file could not be read', async () => {
    const { imports } = open()
    const broken = csvFile('folder', '')
    vi.spyOn(broken, 'slice').mockImplementation(() => {
      throw new DOMException('gone', 'NotFoundError')
    })
    await imports.addFiles([broken, csvFile('one.csv', schwab(ROW))])
    expect(imports.plan!.files.map((file) => file.state)).toEqual(['rejected', 'ready'])
    expect(imports.plan!.files[0]!.reasons.join(' ')).toContain('could not read')
  })

  it('is empty after a lock, also when a file was still being read', async () => {
    const { vault, imports } = open()
    await imports.addFiles([csvFile('one.csv', schwab(ROW))])
    const late = imports.addFiles([csvFile('two.csv', schwab(ROW_2))])
    vault.lockVault()
    await late
    vault.payload = stockPayload([], { assets: [stockAccount('acc-1')] })
    expect(imports.files).toEqual([])
    expect(imports.reading).toBe(0)
  })

  it('stays when the same file is read again from the disk, and counts with the new data', async () => {
    const { vault, imports } = open()
    await imports.addFiles([csvFile('one.csv', schwab(ROW))])
    const record = buy(5, 10, new Date('03/02/2026').toISOString(), { accountId: 'acc-1' })
    vault.payload = stockPayload([record], { assets: [stockAccount('acc-1')] })
    expect(imports.plan!.files[0]).toMatchObject({ added: [], inApp: 1 })
  })
})

describe('the save', () => {
  it('adds the records and empties the list', async () => {
    const { vault, imports } = open()
    const { plan } = await save(imports, schwab(ROW, ROW_2), 'Name,Phone\nSample,1')
    expect(plan.files.map((file) => file.state)).toEqual(['ready', 'rejected'])
    expect(vault.payload!.positions.map((p) => [p.symbol, p.quantity])).toEqual([
      ['ABCD', 5],
      ['WXYZ', 2],
    ])
    expect(vault.isDirty).toBe(true)
    expect(imports.files).toEqual([])
  })

  it('keeps a file that has no account yet, and one that came during the save', async () => {
    const { imports } = open()
    await imports.addFiles([csvFile('one.csv', schwab(ROW)), csvFile('hsa.csv', optum(optumBuy(FUND, '3/2/2026', 1, 50)))])
    const outcome = imports.calculate()!
    await imports.addFiles([csvFile('late.csv', schwab(ROW_2))])
    imports.commit(outcome)
    expect(imports.files.map((file) => file.name)).toEqual(['hsa.csv', 'late.csv'])
  })

  it('counts with the data of that moment and keeps the edits after the drop', async () => {
    const { vault, imports } = open()
    await imports.addFiles([csvFile('one.csv', schwab(ROW, ROW_2))])
    expect(imports.plan!.files[0]!.added).toHaveLength(2)

    vault.mutatePayload((p) => {
      p.transactions.push(buy(5, 10, new Date('03/02/2026').toISOString(), { accountId: 'acc-1' }), deposit(500, '2026-03-01', { accountId: 'acc-1' }))
    })
    expect(imports.plan!.files[0]).toMatchObject({ inApp: 1 })
    useDataStore().deleteTransaction(vault.payload!.transactions[0]!.id)
    expect(imports.plan!.files[0]).toMatchObject({ inApp: 0 })

    imports.commit(imports.calculate()!)
    expect(vault.payload!.transactions.map((t) => t.type)).toEqual([TransactionType.DEPOSIT, TransactionType.Buy, TransactionType.Buy])
    expect(accountsOf(vault.payload)[0]).toMatchObject({ cashBalance: 410, currentBalance: 500 })
  })

  it('refuses while a file waits', async () => {
    const { imports } = open(Bank.SCHWAB, { assets: [stockAccount('a'), stockAccount('b')] })
    await imports.addFiles([csvFile('one.csv', schwab(ROW))])
    expect(() => imports.calculate()).toThrow('one.csv')
  })
})

describe('the ticker of a fund', () => {
  const FILE = optum(optumBuy(FUND, '3/2/2026', 2, 50))

  it('is asked, and each answer counts', async () => {
    const { vault, imports } = open(Bank.OPTUM)
    await imports.addFiles([csvFile('hsa.csv', FILE)])
    expect(imports.waiting).toBe(1)
    imports.setTicker(FUND, 'sample fund')
    expect(imports.waiting).toBe(1)
    imports.setTicker(FUND, 'smplx')
    expect(imports.waiting).toBe(0)
    expect(imports.plan!.files[0]!.added[0]!.symbol).toBe('SMPLX')
    imports.setTicker(FUND, null)
    expect(imports.waiting).toBe(0)
    expect(imports.plan!.files[0]!.added[0]!.symbol).toBe(FUND)

    imports.commit(imports.calculate()!)
    expect(vault.payload!.fundTickers).toEqual({ [FUND]: null })
    await imports.addFiles([csvFile('next.csv', optum(optumBuy(FUND, '3/9/2026', 1, 51)))])
    expect(imports.waiting).toBe(0)
  })

  it('changes later without a file, and an open change with no valid ticker waits', async () => {
    const { vault, imports } = open(Bank.OPTUM)
    await imports.addFiles([csvFile('hsa.csv', FILE)])
    imports.setTicker(FUND, 'WRNG')
    imports.commit(imports.calculate()!)
    expect(imports.entries).toEqual({})

    imports.changeTicker(FUND)
    expect(imports.entries[FUND]).toEqual({ text: 'WRNG', hasNone: false })
    expect(imports.waiting).toBe(0)
    expect(imports.hasWork).toBe(false)
    imports.setTicker(FUND, '')
    expect(imports.waiting).toBe(1)
    imports.setTicker(FUND, 'SMPLX')
    expect(imports.waiting).toBe(0)
    expect(imports.hasWork).toBe(true)
    imports.commit(imports.calculate()!)
    expect(vault.payload!.transactions.map((t) => t.symbol)).toEqual(['SMPLX'])
    expect(vault.payload!.fundTickers).toEqual({ [FUND]: 'SMPLX' })

    imports.changeTicker(FUND)
    imports.cancelTicker(FUND)
    expect(imports.entries).toEqual({})
  })

  it.each([
    [{ date: '2026-03-02', close: 50.4 }, 'match'],
    [{ date: '2026-03-02', close: 80 }, 'far'],
    ['unlisted' as const, 'unlisted'],
    [null, 'unknown'],
  ])('is compared with the share price in the file: %o gives %s', async (answer, state) => {
    const { imports } = open(Bank.OPTUM)
    const readClose = vi.spyOn(useSyncStore(), 'readClose').mockResolvedValue(answer)
    await imports.addFiles([csvFile('hsa.csv', FILE)])
    imports.setTicker(FUND, 'SMPLX')
    await imports.checkTicker(FUND)
    expect(readClose).toHaveBeenCalledWith('SMPLX', '2026-03-02')
    expect(imports.checks[FUND]).toMatchObject({ ticker: 'SMPLX', state })
  })

  it('drops the comparison of an earlier ticker, and asks once for the same one', async () => {
    const { imports } = open(Bank.OPTUM)
    let answer: (value: 'unlisted') => void = () => {}
    const readClose = vi.spyOn(useSyncStore(), 'readClose').mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    readClose.mockResolvedValue({ date: '2026-03-02', close: 50 })
    await imports.addFiles([csvFile('hsa.csv', FILE)])
    imports.setTicker(FUND, 'WRNG')
    const first = imports.checkTicker(FUND)
    imports.setTicker(FUND, 'SMPLX')
    await imports.checkTicker(FUND)
    answer('unlisted')
    await first
    await imports.checkTicker(FUND)
    expect(imports.checks[FUND]).toMatchObject({ ticker: 'SMPLX', state: 'match' })
    expect(readClose).toHaveBeenCalledTimes(2)
  })
})

describe('the price check of a ticker', () => {
  const FILE = optum(optumBuy(FUND, '3/2/2026', 2, 50))
  const NEWER = optum(optumBuy(FUND, '3/9/2026', 1, 80))

  it('is asked again when there was no answer', async () => {
    const { imports } = open(Bank.OPTUM)
    const readClose = vi.spyOn(useSyncStore(), 'readClose').mockResolvedValueOnce(null)
    readClose.mockResolvedValue({ date: '2026-03-02', close: 90 })
    await imports.addFiles([csvFile('hsa.csv', FILE)])
    imports.setTicker(FUND, 'SMPLX')
    await imports.checkTicker(FUND)
    expect(imports.checks[FUND]!.state).toBe('unknown')
    await imports.checkTicker(FUND)
    expect(imports.checks[FUND]!.state).toBe('far')
  })

  it('is asked again for another share price, and an older answer does not count', async () => {
    const { imports } = open(Bank.OPTUM)
    let answerFirst: (value: { date: string; close: number }) => void = () => {}
    const readClose = vi.spyOn(useSyncStore(), 'readClose').mockImplementationOnce(() => new Promise((resolve) => (answerFirst = resolve)))
    readClose.mockResolvedValue({ date: '2026-03-09', close: 80 })
    await imports.addFiles([csvFile('hsa.csv', FILE)])
    imports.setTicker(FUND, 'SMPLX')
    const first = imports.checkTicker(FUND)
    imports.removeFile(imports.files[0]!.id)
    await imports.addFiles([csvFile('hsa-2.csv', NEWER)])
    await imports.checkTicker(FUND)
    expect(readClose).toHaveBeenLastCalledWith('SMPLX', '2026-03-09')
    answerFirst({ date: '2026-03-02', close: 50 })
    await first
    expect(imports.checks[FUND]).toMatchObject({ state: 'match', close: { close: 80 }, filePrice: { price: 80 } })
  })
})

describe('the formats', () => {
  it('reads a general file', async () => {
    const { vault, imports } = open(Bank.OTHER)
    await save(imports, general('2026-06-01,BUY,BUY,AAPL,2,190.50,1.25,382.25'))
    expect(vault.payload!.transactions[0]).toMatchObject({ type: TransactionType.Buy, symbol: 'AAPL', quantity: 2, price: 190.5, fees: 1.25 })
  })

  it('reads an Optum contribution, and a reinvested dividend as Buy and Dividend', async () => {
    const { vault, imports } = open(Bank.OPTUM, { fundTickers: { VTSAX: 'VTSAX', [FUND]: null } })
    await save(
      imports,
      optum(
        '2026-06-01,Contribution,BUY,200.00,VTSAX,1.5,133.33',
        `9/28/2026,PURCHASE OF SHARES,DIVIDEND RECEIVED,$28.89,${FUND},0.041,$708.94`,
        `9/28/2026,CASH RECEIPT,DIVIDEND RECEIVED,$28.89,${FUND},0.000,$708.94`,
      ),
    )
    expect(vault.payload!.transactions.map((t) => [t.type, t.symbol, t.quantity, t.price, t.fees])).toEqual([
      [TransactionType.Buy, 'VTSAX', 1.5, 133.33, 0],
      [TransactionType.Buy, FUND, 0.041, 708.94, 0],
      [TransactionType.Dividend, FUND, 0, 28.89, 0],
    ])
  })

  it('reads a Schwab file with quotes, commas and currency signs', async () => {
    const { vault, imports } = open()
    await save(imports, schwab('"2026-06-01","SELL","MSFT","SELL TRADE","30,000","$30000.00","$0.22","-30,000"'))
    expect(vault.payload!.transactions[0]).toMatchObject({ type: TransactionType.Sell, symbol: 'MSFT', quantity: 30000, price: 30000, fees: 0.22 })
  })

  it('reads a Schwab file with shares that moved, cash and a T-bill, and adds nothing the second time', async () => {
    const { vault, imports } = open()
    const file = schwab(
      '02/10/2026,Security Transfer,ABCD,SAMPLE COMPANY,"1,250",,,',
      '02/11/2026,Security Transfer,ABCD,SAMPLE COMPANY,-250,,,',
      '02/12/2026,Security Transfer,,SAMPLE CASH,,,,$500.00',
      '02/13/2026,Security Transfer,,SAMPLE NOTE,,,,',
      '02/16/2026,Buy,912797ZZ9,US TREASURY BILL26 U S T BILL DUE 07/01/26,"10,000",98.00,,"-$9,800.00"',
      '02/17/2026,Sell,912797ZZ9,US TREASURY BILL26 U S T BILL DUE 07/01/26,"5,000",0.985,,"$4,925.00"',
      '02/18/2026,Security Transfer,,NO SYMBOL,12,,,',
    )
    const first = await save(imports, file)
    expect(first.plan.files[0]).toMatchObject({ inApp: 0, leftOut: 1 })
    expect(first.plan.files[0]!.added).toHaveLength(5)
    expect(first.plan.files[0]!.rowErrors).toHaveLength(1)
    const payload = vault.payload!
    expect(payload.transactions.map((t) => [t.type, t.quantity, t.price, Boolean(t.securityTransfer)])).toEqual([
      [TransactionType.TRANSFER_IN, 1250, 0, true],
      [TransactionType.TRANSFER_OUT, -250, 0, true],
      [TransactionType.TRANSFER_IN, null, 500, false],
      [TransactionType.Buy, 10000, 0.98, false],
      [TransactionType.Sell, 5000, 0.985, false],
    ])
    expect(payload.positions.map((p) => [p.symbol, p.quantity])).toEqual([
      ['ABCD', 1000],
      ['912797ZZ9', 5000],
    ])

    payload.transactions[0]!.securityTransfer = { sameShares: false, costBasis: 20000, acquiredOn: '2021-05-04' }
    expect((await save(imports, file)).plan.files[0]).toMatchObject({ added: [], inApp: 5 })
  })

  it('adds the income and the shares of reinvested distributions, leaves the cash as it was, and adds nothing the second time', async () => {
    const { vault, imports } = open()
    const file = schwab(
      '03/16/2026,Short Term Cap Gain Reinvest,SMPLX,SAMPLE TARGET FUND,,,,$20.00',
      '03/16/2026,Reinvest Dividend,SMPLX,SAMPLE TARGET FUND,,,,$50.00',
      '03/16/2026,Long Term Cap Gain Reinvest,SMPLX,SAMPLE TARGET FUND,,,,$10.00',
      '03/16/2026,Reinvest Shares,SMPLX,SAMPLE TARGET FUND,0.625,$16.00,,-$10.00',
      '03/16/2026,Reinvest Shares,SMPLX,SAMPLE TARGET FUND,3.125,$16.00,,-$50.00',
      '03/16/2026,Reinvest Shares,SMPLX,SAMPLE TARGET FUND,1.25,$16.00,,-$20.00',
      '03/02/2026,Funds Received,,SAMPLE BANK,,,,$100.00',
    )
    expect((await save(imports, file)).plan.files[0]).toMatchObject({ added: { length: 7 }, rowErrors: [] })
    const payload = vault.payload!
    expect(accountsOf(payload).map((a) => a.cashBalance)).toEqual([100])
    expect(payload.positions.map((p) => [p.symbol, p.quantity])).toEqual([['SMPLX', 5]])
    expect(payload.dividends.map((d) => [d.incomeType, d.amount])).toEqual([
      [TransactionType.Dividend, 20],
      [TransactionType.Dividend, 50],
      [TransactionType.Dividend, 10],
    ])

    expect((await save(imports, file)).plan.files[0]).toMatchObject({ added: [], inApp: 7 })
  })
})

describe('a Vestwell file', () => {
  const FILE = vestwell(
    'Employee Contribution,,,$200.00,0,,12/05/2026,12/05/2026,2026,Salary Deferral',
    'Employee Contribution,,,$100.00,0,,12/05/2026,12/05/2026,2026,Employee Roth',
    'Investing Saver Contribution,97184W251,BlackRock Equity Index Fund CL AG,-$200.00,4.000,$50.00,12/05/2026,12/05/2026,2026,Salary Deferral',
    'Investing Saver Contribution,97184W251,BlackRock Equity Index Fund CL AG,-$100.00,2.000,$50.00,12/05/2026,12/05/2026,2026,Employee Roth',
    'Asset Fee,,,-$1.00,0,,12/06/2026,12/06/2026,2026,Salary Deferral',
    'Sell for Fees,97184W251,BlackRock Equity Index Fund CL AG,$1.00,-0.020,$50.00,12/06/2026,12/06/2026,2026,Salary Deferral',
  )
  /** A kind of row that the importer does not know. */
  const MATCH = 'Employer Match,,,$5.00,0,,12/05/2026,12/05/2026,2026,Salary Deferral'
  const accounts = () => [
    stockAccount('acc-1', { bank: Bank.VESTWELL, type: AccountType.TRADITIONAL401K }),
    stockAccount('acc-2', { bank: Bank.VESTWELL, type: AccountType.Roth401K }),
  ]

  let vault: ReturnType<typeof useVaultStore>
  let imports: ReturnType<typeof useImportStore>
  beforeEach(() => {
    ;({ vault, imports } = open(Bank.VESTWELL, { assets: accounts() }))
  })

  const saveFile = async (text = FILE) => (await save(imports, text)).plan.files[0]!
  const positionOf = (accountId: string) => vault.payload!.positions.find((p) => p.accountId === accountId)

  it('builds each account from its own rows, with the cash all invested or paid out', async () => {
    expect((await saveFile()).added.map((row) => row.accountId)).toEqual(['acc-1', 'acc-2', 'acc-1', 'acc-2', 'acc-1', 'acc-1'])
    expect(positionOf('acc-1')).toMatchObject({ symbol: '97184W251', quantity: 3.98, currentPrice: 50 })
    expect(positionOf('acc-2')).toMatchObject({ symbol: '97184W251', quantity: 2, currentPrice: 50 })
    expect(accountsOf(vault.payload).map((a) => a.cashBalance)).toEqual([0, 0])
  })

  it('adds nothing when the same file comes again, also when a spreadsheet re-wrote its amounts', async () => {
    await saveFile()
    expect(await saveFile()).toMatchObject({ added: [], inApp: 6 })
    const rewritten = FILE.replace(/\$/g, '')
      .replace(/\.000/g, '')
      .replace(/\.00(?=,)/g, '')
    expect(await saveFile(rewritten)).toMatchObject({ added: [], inApp: 6 })
    expect(vault.payload!.transactions).toHaveLength(6)
  })

  it('keeps 3-decimal units exact when a fee sale of the same day is listed before its buy', async () => {
    await saveFile(
      vestwell(
        'Sell for Fees,97184W251,BlackRock Equity Index Fund CL AG,$0.37,-0.037,$10.00,12/05/2026,12/05/2026,2026,Salary Deferral',
        'Asset Fee,,,-$0.37,0,,12/05/2026,12/05/2026,2026,Salary Deferral',
        'Investing Saver Contribution,97184W251,BlackRock Equity Index Fund CL AG,-$101.23,10.123,$10.00,12/05/2026,12/05/2026,2026,Salary Deferral',
        'Employee Contribution,,,$101.23,0,,12/05/2026,12/05/2026,2026,Salary Deferral',
      ),
    )
    expect(positionOf('acc-1')).toMatchObject({ quantity: 10.086 })
    expect(accountsOf(vault.payload)[0]!.cashBalance).toBe(0)
  })

  it('lets the user edit or delete an imported row, and the next import brings a deleted row back', async () => {
    await saveFile()
    const data = useDataStore()
    const [deposited, , bought] = vault.payload!.transactions
    data.updateTransaction(bought!.id, { notes: 'checked' })
    expect(vault.payload!.transactions[2]!.notes).toBe('checked')
    data.deleteTransaction(deposited!.id)
    expect((await saveFile()).added).toHaveLength(1)
  })

  it('keeps the fee shares out of the position when a deleted same-day buy comes back with the next import', async () => {
    const file = vestwell(
      'Sell for Fees,97184W251,BlackRock Equity Index Fund CL AG,$0.37,-0.037,$10.00,12/05/2026,12/05/2026,2026,Salary Deferral',
      'Investing Saver Contribution,97184W251,BlackRock Equity Index Fund CL AG,-$101.23,10.123,$10.00,12/05/2026,12/05/2026,2026,Salary Deferral',
    )
    await saveFile(file)
    useDataStore().deleteTransaction(vault.payload!.transactions.find((t) => t.type === TransactionType.Buy)!.id)
    await saveFile(file)
    expect(positionOf('acc-1')).toMatchObject({ quantity: 10.086 })
  })

  it('names a fund with no stand-in, and not once the user has set one', async () => {
    const row = 'Investing Saver Contribution,12345A678,Sample Trust Fund,-$40.00,4.000,$10.00,12/05/2026,12/05/2026,2026,Salary Deferral'
    expect((await saveFile(vestwell(row))).needStandIn).toEqual(['12345A678'])
    vault.payload!.fundOverrides['12345A678'] = { proxy: 'VTI' }
    expect((await saveFile(vestwell(row.replaceAll('12/05/2026', '12/06/2026')))).needStandIn).toEqual([])
  })

  it('adds the income and the shares of a reinvested dividend, and leaves the cash as it was', async () => {
    const dividends = [
      'Dividend,SMPLX,Sample Emerging Markets Idx,$1.12,0,,12/11/2026,12/11/2026,2026,Salary Deferral',
      'Dividend,SMPLX,Sample Emerging Markets Idx,$0.48,0,,12/11/2026,12/11/2026,2026,Employee Roth',
      'Dividend Reinvestment,SMPLX,Sample Emerging Markets Idx,-$0.48,0.032,$15.00,12/11/2026,12/14/2026,2026,Employee Roth',
      'Dividend Reinvestment,SMPLX,Sample Emerging Markets Idx,-$1.12,0.075,$15.00,12/11/2026,12/14/2026,2026,Salary Deferral',
    ]
    const purchase = 'Investing Saver Contribution,SMPLX,Sample Emerging Markets Idx,-$150.00,10.000,$15.00,12/05/2026,12/05/2026,2026,Salary Deferral'
    const contribution = 'Employee Contribution,,,$170.00,0,,12/05/2026,12/05/2026,2026,Salary Deferral'
    await saveFile(vestwell(contribution, purchase))
    expect(accountsOf(vault.payload).map((a) => a.cashBalance)).toEqual([20, 0])

    // The new report repeats the rows of the earlier one.
    const report = vestwell(contribution, purchase, ...dividends)
    expect(await saveFile(report)).toMatchObject({ added: { length: 4 }, inApp: 2 })
    expect(accountsOf(vault.payload).map((a) => a.cashBalance)).toEqual([20, 0])
    expect(positionOf('acc-1')).toMatchObject({ symbol: 'SMPLX', quantity: 10.075 })
    expect(positionOf('acc-2')).toMatchObject({ symbol: 'SMPLX', quantity: 0.032 })
    expect(vault.payload!.dividends.map(({ accountId, symbol, incomeType, amount, taxYear }) => [accountId, symbol, incomeType, amount, taxYear])).toEqual([
      ['acc-1', 'SMPLX', TransactionType.Dividend, 1.12, 2026],
      ['acc-2', 'SMPLX', TransactionType.Dividend, 0.48, 2026],
    ])

    expect(await saveFile(report)).toMatchObject({ added: [], inApp: 6 })
  })

  it('leaves out a row of an unknown kind, and adds only that row once the importer knows its kind', async () => {
    const [header, first, ...rest] = FILE.split('\n')
    const withMatch = (kind: string) => [header, first, MATCH.replace('Employer Match', kind), ...rest].join('\n')

    const file = await saveFile(withMatch('Employer Match'))
    expect(file).toMatchObject({ state: 'ready', added: { length: 6 } })
    expect(file.rowErrors).toEqual(['Row 2: Transaction Type "Employer Match" is not one this importer knows.'])
    expect(vault.payload!.transactions).toHaveLength(6)
    expect(vault.payload!.lastSyncSummary?.errors).toEqual([expect.stringContaining('Row 2: Transaction Type "Employer Match"')])
    expect(accountsOf(vault.payload).map((a) => a.cashBalance)).toEqual([0, 0])

    const later = await saveFile(withMatch('Employee Contribution'))
    expect(later).toMatchObject({ added: { length: 1 }, inApp: 6, rowErrors: [] })
    expect(later.added[0]).toMatchObject({ accountId: 'acc-1', type: TransactionType.DEPOSIT, price: 5 })
    expect(accountsOf(vault.payload).map((a) => a.cashBalance)).toEqual([5, 0])
  })

  it('adds the shares and the cash of 2 buys of one fund at 2 prices on one day, and nothing the second time', async () => {
    const buyAt = (dollars: string, price: string) =>
      `Investing Saver Contribution,97184W251,BlackRock Equity Index Fund CL AG,-$${dollars},2.000,$${price},12/05/2026,12/05/2026,2026,Salary Deferral`
    const contribution = 'Employee Contribution,,,$210.00,0,,12/05/2026,12/05/2026,2026,Salary Deferral'
    const file = vestwell(contribution, buyAt('100.00', '50.00'), buyAt('110.00', '55.00'))

    expect(await saveFile(file)).toMatchObject({ state: 'ready', added: { length: 3 }, rowErrors: [] })
    expect(positionOf('acc-1')).toMatchObject({ symbol: '97184W251', quantity: 4 })
    expect(accountsOf(vault.payload)[0]!.cashBalance).toBe(0)
    const points = [{ date: '2026-12-05', close: 50 }]
    expect(vault.payload!.priceHistory['97184W251']).toEqual(points)

    expect(await saveFile(file)).toMatchObject({ added: [], inApp: 3, rowErrors: [] })
    expect(positionOf('acc-1')).toMatchObject({ quantity: 4 })
    expect(vault.payload!.priceHistory['97184W251']).toEqual(points)
  })

  it('counts rows that differ only in the unit price, so a later file adds only the row that is new', async () => {
    const buyAt = (price: string) =>
      `Investing Saver Contribution,97184W251,BlackRock Equity Index Fund CL AG,-$100.00,2.000,$${price},12/05/2026,12/05/2026,2026,Salary Deferral`
    const contribution = 'Employee Contribution,,,$200.00,0,,12/05/2026,12/05/2026,2026,Salary Deferral'
    await saveFile(vestwell(contribution, buyAt('50.00')))

    expect(await saveFile(vestwell(contribution, buyAt('50.00'), buyAt('50.40')))).toMatchObject({ added: { length: 1 }, inApp: 2, rowErrors: [] })
    expect(await saveFile(vestwell(contribution, buyAt('50.40'), buyAt('50.00')))).toMatchObject({ added: [], inApp: 3, rowErrors: [] })
    expect(positionOf('acc-1')).toMatchObject({ quantity: 4 })
    expect(accountsOf(vault.payload)[0]!.cashBalance).toBe(0)
  })

  it('keeps two identical rows of one file', async () => {
    const row = 'Employee Contribution,,,$100.00,0,,12/05/2026,12/05/2026,2026,Salary Deferral'
    expect((await saveFile(vestwell(row, row))).added).toHaveLength(2)
  })

  it.each([
    ['a missing column', FILE.replace('Funding Source', 'Source'), 'Funding source'],
    ['no row that it can read', vestwell(MATCH), 'Row 1'],
  ])('adds nothing with %s, and says why', async (_name, text, reason) => {
    const before = JSON.stringify(vault.payload!.transactions)
    const file = await saveFile(text)
    expect(file).toMatchObject({ state: 'rejected', added: [] })
    expect(file.reasons.join(' ')).toContain(reason)
    expect(JSON.stringify(vault.payload!.transactions)).toBe(before)
  })
})

it('keeps rows that an exchange Sync wrote locked', () => {
  const synced = buy(1, 1, '2026-12-05T00:00:00.000Z', {
    id: 'tx-sync',
    externalId: 'cb-1',
    accountId: 'acc-1',
    assetType: AssetType.Crypto,
    importSource: ImportSource.COINBASE_SYNC,
  })
  open(Bank.OTHER, { transactions: [synced] })
  expect(() => useDataStore().deleteTransaction('tx-sync')).toThrow('API-synced')
  expect(() => useDataStore().updateTransaction('tx-sync', { quantity: 2 })).toThrow('API-synced')
})
