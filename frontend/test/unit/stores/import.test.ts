import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { useDataStore } from '~/stores/data.store'
import { useImportStore } from '~/stores/import.store'
import { useUiStore } from '~/stores/ui'
import { useVaultStore } from '~/stores/vault.store'
import { AccountType, AssetKind, AssetType, Bank, CostBasisMethod, DateFormat, ImportSource, Theme, TransactionType, ValuationMode } from '~/types/enums'
import { SyncStatus } from '~/types/vault'

function initVault(bank: Bank): void {
  const vaultStore = useVaultStore()
  const now = new Date().toISOString()

  vaultStore.payload = {
    schemaVersion: 5,
    createdAt: now,
    lastSyncedAt: null,
    owners: [{ id: 'owner-me', name: 'Me' }],
    debts: [],
    valuations: [],
    assets: [
      {
        id: 'acc-1',
        kind: AssetKind.Investment,
        ownerId: 'owner-me',
        sharePct: 100,
        investable: true,
        valuationMode: ValuationMode.Calculated,
        currency: 'USD',
        closedOn: null,
        notes: '',
        bank,
        type: AccountType.BROKERAGE,
        displayName: `${bank} Account`,
        accountNumber: '1234',
        currentBalance: 0,
        cashBalance: 0,
        lastUpdatedAt: now,
        isActive: true,
      },
    ],
    transactions: [],
    positions: [],
    taxLots: [],
    closedLots: [],
    dividends: [],
    priceHistory: {},
    lastSyncSummary: null,
    afterTaxSettings: { longTermRatePct: 15, shortTermRatePct: 24, incomeRatePct: 22, propertySaleCostPct: 8 },
    reminderDays: { property: 90, vehicle: 180, 'private-investment': 180, 'lent-out': 90 },
    exchangeConnections: [],
    worthlessCoins: [],
    fundData: {},
    fundOverrides: {},
    metadata: {
      displayPreferences: {
        theme: Theme.SYSTEM,
        currencyFormat: 'USD',
        dateFormat: DateFormat.MM_DD_YYYY,
        defaultAccountFilter: null,
        defaultCostBasisMethod: CostBasisMethod.FIFO,
        defaultTimeRange: 'YTD',
      },
      costBasisMethodByAccount: {},
      lastSavedAt: null,
    },
  }
}

describe('sync store csv import schemas', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('imports OTHER account csv format', async () => {
    initVault(Bank.OTHER)
    const store = useImportStore()

    const csv = ['Date,type,action,symbol,amount,price,fees,total', '2026-06-01,BUY,BUY,AAPL,2,190.50,1.25,382.25'].join('\n')

    const result = await store.importCsv(new File([csv], 'other.csv', { type: 'text/csv' }), 'acc-1')

    expect(result.errors).toEqual([])
    expect(result.added).toBe(1)

    const tx = useVaultStore().payload?.transactions[0]
    expect(tx?.type).toBe(TransactionType.Buy)
    expect(tx?.symbol).toBe('AAPL')
    expect(tx?.quantity).toBe(2)
    expect(tx?.price).toBe(190.5)
    expect(tx?.fees).toBe(1.25)
  })

  it('imports OPTUM account csv format', async () => {
    initVault(Bank.OPTUM)
    const store = useImportStore()

    const csv = ['Date,Transaction type,Requested action,Amount,Fund name,Shares,Share price', '2026-06-01,Contribution,BUY,200.00,VTSAX,1.5,133.33'].join('\n')

    const result = await store.importCsv(new File([csv], 'optum.csv', { type: 'text/csv' }), 'acc-1')

    expect(result.errors).toEqual([])
    expect(result.added).toBe(1)

    const tx = useVaultStore().payload?.transactions[0]
    expect(tx?.type).toBe(TransactionType.Buy)
    expect(tx?.symbol).toBe('VTSAX')
    expect(tx?.quantity).toBe(1.5)
    expect(tx?.price).toBe(133.33)
    expect(tx?.fees).toBe(0)
  })

  it('imports an Optum dividend-reinvestment pair as Buy + Dividend', async () => {
    initVault(Bank.OPTUM)
    const store = useImportStore()

    const csv = [
      'Date,Transaction type,Requested action,Amount,Fund name,Shares,Share price',
      '9/28/2026,PURCHASE OF SHARES,DIVIDEND RECEIVED,$28.89,Vanguard 500 Index - A,0.041,$708.94',
      '9/28/2026,CASH RECEIPT,DIVIDEND RECEIVED,$28.89,Vanguard 500 Index - A,0.000,$708.94',
    ].join('\n')

    const result = await store.importCsv(new File([csv], 'optum-div.csv', { type: 'text/csv' }), 'acc-1')

    expect(result.errors).toEqual([])
    expect(result.added).toBe(2)

    const txs = useVaultStore().payload?.transactions ?? []
    expect(txs.map((t) => t.type).sort()).toEqual([TransactionType.Buy, TransactionType.Dividend].sort())

    const dividend = txs.find((t) => t.type === TransactionType.Dividend)
    expect(dividend?.price).toBe(28.89)
  })

  it('imports SCHWAB account csv format', async () => {
    initVault(Bank.SCHWAB)
    const store = useImportStore()

    const csv = [
      '"Date","Action","Symbol","Description","Quantity","Price","Fees & Comm","Amount"',
      '"2026-06-01","SELL","MSFT","SELL TRADE","3","420.00","0.65","1260.00"',
    ].join('\n')

    const result = await store.importCsv(new File([csv], 'schwab.csv', { type: 'text/csv' }), 'acc-1')

    expect(result.errors).toEqual([])
    expect(result.added).toBe(1)

    const tx = useVaultStore().payload?.transactions[0]
    expect(tx?.type).toBe(TransactionType.Sell)
    expect(tx?.symbol).toBe('MSFT')
    expect(tx?.quantity).toBe(3)
    expect(tx?.price).toBe(420)
    expect(tx?.fees).toBe(0.65)
  })

  it('parses formatted numeric values with commas, currency symbols, and negatives', async () => {
    initVault(Bank.SCHWAB)
    const store = useImportStore()

    const csv = [
      '"Date","Action","Symbol","Description","Quantity","Price","Fees & Comm","Amount"',
      '"2026-06-01","SELL","MSFT","SELL TRADE","30,000","$30000.00","$0.22","-30,000"',
    ].join('\n')

    const result = await store.importCsv(new File([csv], 'schwab-formatted.csv', { type: 'text/csv' }), 'acc-1')

    expect(result.errors).toEqual([])
    expect(result.added).toBe(1)

    const tx = useVaultStore().payload?.transactions[0]
    expect(tx?.quantity).toBe(30000)
    expect(tx?.price).toBe(30000)
    expect(tx?.fees).toBe(0.22)
  })

  describe('Vestwell file', () => {
    const HEADER = 'Transaction Type,Security Ticker,Security Name,Dollars,Units,Unit Price,Trade Date,Settlement Date,Contribution Year,Funding Source'
    const FILE = [
      HEADER,
      'Employee Contribution,,,$200.00,0,,12/05/2026,12/05/2026,2026,Salary Deferral',
      'Employee Contribution,,,$100.00,0,,12/05/2026,12/05/2026,2026,Employee Roth',
      'Investing Saver Contribution,97184W251,BlackRock Equity Index Fund CL AG,-$200.00,4.000,$50.00,12/05/2026,12/05/2026,2026,Salary Deferral',
      'Investing Saver Contribution,97184W251,BlackRock Equity Index Fund CL AG,-$100.00,2.000,$50.00,12/05/2026,12/05/2026,2026,Employee Roth',
      'Asset Fee,,,-$1.00,0,,12/06/2026,12/06/2026,2026,Salary Deferral',
      'Sell for Fees,97184W251,BlackRock Equity Index Fund CL AG,$1.00,-0.020,$50.00,12/06/2026,12/06/2026,2026,Salary Deferral',
    ].join('\n')

    function initVestwellVault(): void {
      initVault(Bank.VESTWELL)
      const payload = useVaultStore().payload!
      const first = payload.assets[0]!
      if (first.kind !== AssetKind.Investment) throw new Error('expected an investment account')
      first.type = AccountType.TRADITIONAL401K
      payload.assets.push({ ...first, id: 'acc-2', displayName: 'Vestwell Roth', type: AccountType.Roth401K })
    }

    const importFile = (text: string, accountId = 'acc-1') => useImportStore().importCsv(new File([text], 'vestwell.csv', { type: 'text/csv' }), accountId)

    beforeEach(() => {
      setActivePinia(createPinia())
      initVestwellVault()
    })

    it('fills both accounts from one file whichever Vestwell account was picked', async () => {
      const result = await importFile(FILE, 'acc-2')

      expect(result.errors).toEqual([])
      expect(result.added).toBe(6)
      const payload = useVaultStore().payload!
      const byAccount = (id: string) => payload.transactions.filter((t) => t.accountId === id).length
      expect(byAccount('acc-1')).toBe(4)
      expect(byAccount('acc-2')).toBe(2)
    })

    it('builds each account from its own rows, with the cash all invested or paid out', async () => {
      await importFile(FILE)

      const payload = useVaultStore().payload!
      const trad = payload.positions.find((p) => p.accountId === 'acc-1')
      const roth = payload.positions.find((p) => p.accountId === 'acc-2')
      expect(trad).toMatchObject({ symbol: '97184W251', quantity: 3.98, currentPrice: 50 })
      expect(roth).toMatchObject({ symbol: '97184W251', quantity: 2, currentPrice: 50 })
      const accounts = payload.assets.filter((a) => a.kind === AssetKind.Investment)
      expect(accounts.map((a) => (a.kind === AssetKind.Investment ? a.cashBalance : null))).toEqual([0, 0])
    })

    it('saves the file price of a fund with no public ticker and a stand-in for its data', async () => {
      await importFile(FILE)

      const payload = useVaultStore().payload!
      expect(payload.priceHistory['97184W251']).toEqual([
        { date: '2026-12-05', close: 50 },
        { date: '2026-12-06', close: 50 },
      ])
      expect(payload.fundOverrides['97184W251']).toEqual({ proxy: 'VOO' })
    })

    it('keeps a stand-in that the user already chose', async () => {
      useVaultStore().payload!.fundOverrides['97184W251'] = { proxy: 'SPY' }
      await importFile(FILE)
      expect(useVaultStore().payload!.fundOverrides['97184W251']).toEqual({ proxy: 'SPY' })
    })

    it('adds nothing when the same file is imported again', async () => {
      await importFile(FILE)
      const again = await importFile(FILE)

      expect(again.errors).toEqual([])
      expect(again.added).toBe(0)
      expect(again.duplicates).toBe(6)
      expect(useVaultStore().payload!.transactions).toHaveLength(6)
    })

    it('adds nothing when a spreadsheet re-wrote the amounts of the same file', async () => {
      await importFile(FILE)
      const rewritten = FILE.replace(/\$/g, '')
        .replace(/\.000/g, '')
        .replace(/\.00(?=,)/g, '')
      const again = await importFile(rewritten)

      expect(again.errors).toEqual([])
      expect(again.added).toBe(0)
      expect(useVaultStore().payload!.transactions).toHaveLength(6)
    })

    it('keeps 3-decimal units exact when a fee sale of the same day is listed before its buy', async () => {
      const result = await importFile(
        [
          HEADER,
          'Sell for Fees,97184W251,BlackRock Equity Index Fund CL AG,$0.37,-0.037,$10.00,12/05/2026,12/05/2026,2026,Salary Deferral',
          'Asset Fee,,,-$0.37,0,,12/05/2026,12/05/2026,2026,Salary Deferral',
          'Investing Saver Contribution,97184W251,BlackRock Equity Index Fund CL AG,-$101.23,10.123,$10.00,12/05/2026,12/05/2026,2026,Salary Deferral',
          'Employee Contribution,,,$101.23,0,,12/05/2026,12/05/2026,2026,Salary Deferral',
        ].join('\n'),
      )

      expect(result.errors).toEqual([])
      const payload = useVaultStore().payload!
      expect(payload.positions.find((p) => p.accountId === 'acc-1')).toMatchObject({ quantity: 10.086 })
      const trad = payload.assets.find((a) => a.id === 'acc-1')
      expect(trad && trad.kind === AssetKind.Investment ? trad.cashBalance : null).toBe(0)
    })

    it('lets the user delete an imported row, and an import brings it back', async () => {
      await importFile(FILE)
      const data = useDataStore()
      const row = useVaultStore().payload!.transactions[0]!

      data.deleteTransaction(row.id)
      expect(useVaultStore().payload!.transactions).toHaveLength(5)

      const again = await importFile(FILE)
      expect(again.added).toBe(1)
    })

    it('keeps rows that an exchange Sync wrote locked', () => {
      const data = useDataStore()
      const payload = useVaultStore().payload!
      payload.transactions.push({
        id: 'tx-sync',
        externalId: 'cb-1',
        accountId: 'acc-1',
        type: TransactionType.Buy,
        assetType: AssetType.Crypto,
        symbol: 'BTC',
        description: '',
        quantity: 1,
        price: 1,
        date: '2026-12-05T00:00:00.000Z',
        fees: 0,
        importSource: ImportSource.COINBASE_SYNC,
        importedAt: '2026-12-05T00:00:00.000Z',
        notes: null,
        matchedLotIds: [],
      })

      expect(() => data.deleteTransaction('tx-sync')).toThrow('API-synced')
      expect(() => data.updateTransaction('tx-sync', { quantity: 2 })).toThrow('API-synced')
    })

    it('lets the user edit an imported row', async () => {
      await importFile(FILE)
      const buy = useVaultStore().payload!.transactions.find((t) => t.type === TransactionType.Buy)!

      useDataStore().updateTransaction(buy.id, { notes: 'checked' })

      expect(useVaultStore().payload!.transactions.find((t) => t.id === buy.id)?.notes).toBe('checked')
    })

    it('keeps the fee shares out of the position when a deleted same-day buy comes back with the next import', async () => {
      const file = [
        HEADER,
        'Sell for Fees,97184W251,BlackRock Equity Index Fund CL AG,$0.37,-0.037,$10.00,12/05/2026,12/05/2026,2026,Salary Deferral',
        'Investing Saver Contribution,97184W251,BlackRock Equity Index Fund CL AG,-$101.23,10.123,$10.00,12/05/2026,12/05/2026,2026,Salary Deferral',
      ].join('\n')
      await importFile(file)
      const payload = useVaultStore().payload!
      useDataStore().deleteTransaction(payload.transactions.find((t) => t.type === TransactionType.Buy)!.id)

      await importFile(file)

      expect(useVaultStore().payload!.positions.find((p) => p.accountId === 'acc-1')).toMatchObject({ quantity: 10.086 })
    })

    it('warns about a fund with no stand-in, and not once the user has set one', async () => {
      const row = 'Investing Saver Contribution,12345A678,Sample Trust Fund,-$40.00,4.000,$10.00,12/05/2026,12/05/2026,2026,Salary Deferral'
      await importFile([HEADER, row].join('\n'))
      expect(useUiStore().banner).toMatchObject({ type: 'warning' })
      expect(useUiStore().banner?.message).toContain('12345A678')

      useUiStore().clearBanner()
      useVaultStore().payload!.fundOverrides['12345A678'] = { proxy: 'VTI' }
      await importFile([HEADER, row.replace('12/05/2026,12/05/2026', '12/06/2026,12/06/2026')].join('\n'))
      expect(useUiStore().banner).toMatchObject({ type: 'success' })
    })

    it('keeps two identical rows of one file', async () => {
      const row = 'Employee Contribution,,,$100.00,0,,12/05/2026,12/05/2026,2026,Salary Deferral'
      const result = await importFile([HEADER, row, row].join('\n'))
      expect(result.added).toBe(2)
    })

    it('rejects a file with a missing column and changes nothing', async () => {
      const before = JSON.stringify(useVaultStore().payload)
      const result = await importFile(FILE.replace('Funding Source', 'Source'))

      expect(result.added).toBe(0)
      expect(result.errors[0]).toContain('Funding Source')
      expect(JSON.stringify(useVaultStore().payload)).toBe(before)
    })

    it('rejects the whole file for one bad row and changes nothing', async () => {
      const before = JSON.stringify(useVaultStore().payload)
      const result = await importFile(`${FILE}\nEmployer Match,,,$5.00,0,,12/07/2026,12/07/2026,2026,Salary Deferral`)

      expect(result.added).toBe(0)
      expect(result.errors).toHaveLength(1)
      expect(result.errors[0]).toContain('Row 7')
      expect(JSON.stringify(useVaultStore().payload)).toBe(before)
    })

    it('leaves the import status as an error after a rejected file, not as importing', async () => {
      const store = useImportStore()
      await importFile('Dollars\n1')
      expect(store.isSyncing).toBe(false)
      expect(store.lastError).toContain('Missing required column')
    })
  })

  it('validates required columns for account bank format', async () => {
    initVault(Bank.OPTUM)
    const store = useImportStore()

    const csv = ['Date,Action,Symbol,Description,Quantity,Price,Fees & Comm,Amount', '2026-06-01,BUY,AAPL,BUY,1,100,0,100'].join('\n')

    const result = await store.importCsv(new File([csv], 'wrong.csv', { type: 'text/csv' }), 'acc-1')

    expect(result.added).toBe(0)
    expect(result.errors[0]).toContain('Missing required CSV columns')
    expect(result.errors[0]).toContain('transaction type')
    expect(result.errors[0]).toContain('requested action')
    expect(result.errors[0]).toContain('fund name')
    expect(result.errors[0]).toContain('shares')
    expect(result.errors[0]).toContain('share price')
  })

  it('imports a Schwab file with shares that moved, cash and a T-bill, and adds nothing the second time', async () => {
    initVault(Bank.SCHWAB)
    const store = useImportStore()
    const csv = [
      'Date,Action,Symbol,Description,Quantity,Price,Fees & Comm,Amount',
      '02/10/2026,Security Transfer,ABCD,SAMPLE COMPANY,"1,250",,,',
      '02/11/2026,Security Transfer,ABCD,SAMPLE COMPANY,-250,,,',
      '02/12/2026,Security Transfer,,SAMPLE CASH,,,,$500.00',
      '02/13/2026,Security Transfer,,SAMPLE NOTE,,,,',
      '02/16/2026,Buy,912797ZZ9,US TREASURY BILL26 U S T BILL DUE 07/01/26,"10,000",98.00,,"-$9,800.00"',
      '02/17/2026,Sell,912797ZZ9,US TREASURY BILL26 U S T BILL DUE 07/01/26,"5,000",0.985,,"$4,925.00"',
      '02/18/2026,Security Transfer,,NO SYMBOL,12,,,',
    ].join('\n')
    const file = () => new File([csv], 'schwab.csv', { type: 'text/csv' })

    const result = await store.importCsv(file(), 'acc-1')

    expect(result).toMatchObject({ added: 5, duplicates: 0 })
    expect(result.errors).toHaveLength(1)
    const payload = useVaultStore().payload!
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
    expect(await store.importCsv(file(), 'acc-1')).toMatchObject({ added: 0, duplicates: 5 })
  })

  it.each([
    ['a file with no data rows', 'Date,Action,Symbol', 'data rows'],
    ['a file with a missing column', 'Date,Action\n2026-06-01,BUY', 'Missing required CSV columns'],
  ])('ends the import as an error after %s, so the next import can start', async (_name, csv, message) => {
    initVault(Bank.SCHWAB)
    const store = useImportStore()

    const result = await store.importCsv(new File([csv], 'bad.csv', { type: 'text/csv' }), 'acc-1')

    expect(result.errors[0]).toContain(message)
    expect(store.isSyncing).toBe(false)
    expect(store.syncStatus).toBe(SyncStatus.ERROR)
    expect(store.lastError).toContain(message)
    expect(useVaultStore().payload!.lastSyncSummary).toBeNull()
  })
})
