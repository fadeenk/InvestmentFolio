import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { useDataStore } from '~/stores/data.store'
import { useNetWorthStore } from '~/stores/netWorth.store'
import { useVaultStore } from '~/stores/vault.store'
import { AccountType, AssetKind, Bank, CostBasisMethod, DateFormat, Theme, TimeRange, ValuationMode } from '~/types/enums'
import { VaultStatus, type VaultPayload } from '~/types/vault'
import { generateBalanceHistories } from '~/utils/stockBalances'
import { todayISO } from '~/utils/netWorth'
import { deposit } from '../../helpers/stock'

function createPayload(): VaultPayload {
  return {
    schemaVersion: 5,
    createdAt: '2025-01-01T00:00:00.000Z',
    lastSyncedAt: null,
    owners: [
      { id: 'o1', name: 'Me' },
      { id: 'o2', name: 'Joint' },
    ],
    assets: [],
    debts: [],
    valuations: [],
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
        defaultTimeRange: TimeRange.YTD,
      },
      costBasisMethodByAccount: {},
      lastSavedAt: null,
    },
  }
}

describe('net worth store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    const vault = useVaultStore()
    vault.payload = createPayload()
    vault.status = VaultStatus.UNLOCKED
  })

  describe('assets', () => {
    it('adds a property with the first owner, 100% share and an opening Valuation', () => {
      const store = useNetWorthStore()
      const id = store.addAsset({ kind: AssetKind.Property, displayName: 'Sample house', initialValue: 400000, initialDate: '2020-01-01' })

      const asset = useVaultStore().payload!.assets.find((a) => a.id === id)!
      expect(asset).toMatchObject({
        kind: AssetKind.Property,
        ownerId: 'o1',
        sharePct: 100,
        investable: false,
        valuationMode: ValuationMode.Typed,
        closedOn: null,
      })
      expect(useVaultStore().payload!.valuations).toEqual([expect.objectContaining({ itemId: id, date: '2020-01-01', value: 400000 })])
      expect(useVaultStore().isDirty).toBe(true)
    })

    it('turns the investable flag off for money lent out and unvested stock', () => {
      const store = useNetWorthStore()
      const id = store.addAsset({ kind: AssetKind.LentOut, displayName: 'Loan to a friend', investable: true })

      expect(useVaultStore().payload!.assets.find((a) => a.id === id)!.investable).toBe(false)
    })

    it('rejects an empty name, a bad share and an unknown owner', () => {
      const store = useNetWorthStore()

      expect(() => store.addAsset({ kind: AssetKind.Vehicle, displayName: '  ' })).toThrow('Name is required')
      expect(() => store.addAsset({ kind: AssetKind.Vehicle, displayName: 'Car', sharePct: 120 })).toThrow('Share')
      expect(() => store.addAsset({ kind: AssetKind.Vehicle, displayName: 'Car', ownerId: 'nope' })).toThrow('Owner not found')
      expect(useVaultStore().payload!.assets).toHaveLength(0)
    })

    it('updates owner, share and the investable flag', () => {
      const store = useNetWorthStore()
      const id = store.addAsset({ kind: AssetKind.Property, displayName: 'Sample house' })

      store.updateAsset(id, { ownerId: 'o2', sharePct: 75, investable: true })

      expect(useVaultStore().payload!.assets.find((a) => a.id === id)).toMatchObject({ ownerId: 'o2', sharePct: 75, investable: true })
    })

    it('ignores a value-mode change on a kind that is not an account', () => {
      const store = useNetWorthStore()
      const id = store.addAsset({ kind: AssetKind.Property, displayName: 'Sample house' })

      store.updateAsset(id, { valuationMode: ValuationMode.Calculated })

      expect(useVaultStore().payload!.assets.find((a) => a.id === id)!.valuationMode).toBe(ValuationMode.Typed)
    })

    it('closes and reopens an asset', () => {
      const store = useNetWorthStore()
      const id = store.addAsset({ kind: AssetKind.Vehicle, displayName: 'Sample car', initialValue: 9000, initialDate: '2020-01-01' })

      store.setAssetClosed(id, '2021-01-01')
      expect(store.snapshot.assets.find((l) => l.asset.id === id)!.isClosed).toBe(true)
      expect(store.netWorth).toBe(0)

      store.setAssetClosed(id, null)
      expect(store.netWorth).toBe(9000)
    })

    it('removes an asset with its Valuations and unlinks its Debts', () => {
      const store = useNetWorthStore()
      const assetId = store.addAsset({ kind: AssetKind.Property, displayName: 'Sample house', initialValue: 1, initialDate: '2020-01-01' })
      const debtId = store.addDebt({ displayName: 'Mortgage', linkedAssetId: assetId })

      store.removeAsset(assetId)

      const p = useVaultStore().payload!
      expect(p.assets).toHaveLength(0)
      expect(p.valuations).toHaveLength(0)
      expect(p.debts.find((d) => d.id === debtId)!.linkedAssetId).toBeNull()
    })

    it('refuses to delete an account kind', () => {
      const data = useDataStore()
      const store = useNetWorthStore()
      const id = data.addAccount({ bank: Bank.OTHER, type: AccountType.BROKERAGE, displayName: 'Sample brokerage', accountNumber: '0000' })

      expect(() => store.removeAsset(id)).toThrow('Close the account instead')
    })
  })

  describe('debts', () => {
    it('adds a debt linked to an asset and shows equity', () => {
      const store = useNetWorthStore()
      const assetId = store.addAsset({ kind: AssetKind.Property, displayName: 'Sample house', sharePct: 75, initialValue: 500000, initialDate: '2020-01-01' })
      store.addDebt({ displayName: 'Mortgage', linkedAssetId: assetId, initialValue: 300000, initialDate: '2020-01-01' })

      const house = store.snapshot.assets.find((l) => l.asset.id === assetId)!
      expect(house.counted).toBe(375000)
      expect(house.equity).toBe(75000)
      expect(store.netWorth).toBe(75000)
    })

    it('rejects a link to an asset that does not exist', () => {
      const store = useNetWorthStore()

      expect(() => store.addDebt({ displayName: 'Loan', linkedAssetId: 'nope' })).toThrow('Linked asset not found')
      expect(useVaultStore().payload!.debts).toHaveLength(0)
    })

    it('removes a debt with its Valuations', () => {
      const store = useNetWorthStore()
      const id = store.addDebt({ displayName: 'Loan', initialValue: 5, initialDate: '2020-01-01' })

      store.removeDebt(id)

      expect(useVaultStore().payload!.debts).toHaveLength(0)
      expect(useVaultStore().payload!.valuations).toHaveLength(0)
    })
  })

  describe('interest rate', () => {
    function debtOf(id: string) {
      return useVaultStore().payload!.debts.find((d) => d.id === id)!
    }

    it('starts with no rate, and saves one given when the Debt is added', () => {
      const store = useNetWorthStore()

      expect(debtOf(store.addDebt({ displayName: 'Sample loan' })).interestRatePct).toBeNull()
      expect(debtOf(store.addDebt({ displayName: 'Sample mortgage', interestRatePct: 2.625 })).interestRatePct).toBe(2.625)
    })

    it('sets and clears the rate of a Debt', () => {
      const store = useNetWorthStore()
      const id = store.addDebt({ displayName: 'Sample mortgage' })

      store.updateDebt(id, { interestRatePct: 2.5 })
      expect(debtOf(id).interestRatePct).toBe(2.5)

      store.updateDebt(id, { interestRatePct: null })
      expect(debtOf(id).interestRatePct).toBeNull()
    })

    it.each([-0.1, 100.1, Number.NaN])('refuses a rate of %s and changes nothing', (rate) => {
      const store = useNetWorthStore()
      const id = store.addDebt({ displayName: 'Sample mortgage', interestRatePct: 3 })

      expect(() => store.updateDebt(id, { interestRatePct: rate })).toThrow('Interest rate must be between 0 and 100.')
      expect(() => store.addDebt({ displayName: 'Sample loan', interestRatePct: rate })).toThrow('Interest rate')
      expect(debtOf(id).interestRatePct).toBe(3)
      expect(useVaultStore().payload!.debts).toHaveLength(1)
    })
  })

  describe('updateDebt', () => {
    it('stores no link as null, not as an empty string', () => {
      const store = useNetWorthStore()
      const assetId = store.addAsset({ kind: AssetKind.Property, displayName: 'Sample house' })
      const debtId = store.addDebt({ displayName: 'Mortgage', linkedAssetId: assetId })

      store.updateDebt(debtId, { linkedAssetId: '' })

      expect(useVaultStore().payload!.debts.find((d) => d.id === debtId)!.linkedAssetId).toBeNull()
    })
  })

  describe('account notes', () => {
    const NOTE = 'Opened in 2019\n\nCall the bank about the fee'
    const input = { bank: Bank.OTHER, type: AccountType.CASH, displayName: 'Sample account', accountNumber: '1111' }

    it('saves the note of a new account, and an empty one when none is given', () => {
      const data = useDataStore()

      expect(data.getAccountById(data.addAccount({ ...input, notes: NOTE }))).toMatchObject({ notes: NOTE })
      expect(data.getAccountById(data.addAccount(input))).toMatchObject({ notes: '' })
    })

    it('changes the note of an account, and keeps it when another field changes', () => {
      const data = useDataStore()
      const id = data.addAccount(input)

      data.updateAccount(id, { notes: NOTE })
      data.updateAccount(id, { displayName: 'Sample savings' })

      expect(data.getAccountById(id)).toMatchObject({ displayName: 'Sample savings', notes: NOTE })
    })
  })

  describe('account type changes', () => {
    it('moves the account to the other kind and value source when the type crosses cash', () => {
      const data = useDataStore()
      const id = data.addAccount({ bank: Bank.OTHER, type: AccountType.CASH, displayName: 'Sample account', accountNumber: '1111' })
      expect(data.getAccountById(id)).toMatchObject({ kind: AssetKind.Cash, valuationMode: ValuationMode.Typed })

      data.updateAccount(id, { type: AccountType.BROKERAGE })
      expect(data.getAccountById(id)).toMatchObject({ kind: AssetKind.Investment, valuationMode: ValuationMode.Calculated })

      data.updateAccount(id, { type: AccountType.CASH })
      expect(data.getAccountById(id)).toMatchObject({ kind: AssetKind.Cash, valuationMode: ValuationMode.Typed })
    })

    it('keeps a value source the user chose', () => {
      const data = useDataStore()
      const store = useNetWorthStore()
      const id = data.addAccount({ bank: Bank.OTHER, type: AccountType.BROKERAGE, displayName: 'Sample account', accountNumber: '1111' })
      store.updateAsset(id, { valuationMode: ValuationMode.Typed })

      data.updateAccount(id, { type: AccountType.ROTH })

      expect(data.getAccountById(id)).toMatchObject({ kind: AssetKind.Investment, valuationMode: ValuationMode.Typed })
    })
  })

  describe('saveBalances', () => {
    it('saves every typed value in one pass with one date', () => {
      const store = useNetWorthStore()
      const a = store.addAsset({ kind: AssetKind.Property, displayName: 'Sample house' })
      const b = store.addAsset({ kind: AssetKind.Vehicle, displayName: 'Sample car' })
      const d = store.addDebt({ displayName: 'Loan' })

      const saved = store.saveBalances('2020-05-01', [
        { itemId: a, value: 400000 },
        { itemId: b, value: 12000 },
        { itemId: d, value: 8000 },
      ])

      expect(saved).toBe(3)
      expect(useVaultStore().payload!.valuations.map((v) => [v.itemId, v.date, v.value])).toEqual([
        [a, '2020-05-01', 400000],
        [b, '2020-05-01', 12000],
        [d, '2020-05-01', 8000],
      ])
      expect(store.netWorth).toBe(404000)
    })

    it('replaces the value when the item already has one on that date', () => {
      const store = useNetWorthStore()
      const id = store.addAsset({ kind: AssetKind.Vehicle, displayName: 'Sample car' })

      store.saveBalances('2020-05-01', [{ itemId: id, value: 12000 }])
      store.saveBalances('2020-05-01', [{ itemId: id, value: 11500 }])

      expect(useVaultStore().payload!.valuations).toHaveLength(1)
      expect(useVaultStore().payload!.valuations[0]!.value).toBe(11500)
    })

    it('saves nothing when one entry is bad', () => {
      const store = useNetWorthStore()
      const id = store.addAsset({ kind: AssetKind.Vehicle, displayName: 'Sample car' })

      expect(() =>
        store.saveBalances('2020-05-01', [
          { itemId: id, value: 12000 },
          { itemId: 'missing', value: 1 },
        ]),
      ).toThrow('does not exist')
      expect(() => store.saveBalances('2020-05-01', [{ itemId: id, value: Number.NaN }])).toThrow('number')
      expect(() => store.saveBalances('05/01/2020', [{ itemId: id, value: 1 }])).toThrow('YYYY-MM-DD')
      expect(useVaultStore().payload!.valuations).toHaveLength(0)
    })

    it('returns 0 and does not mark the file changed when there is nothing to save', () => {
      const store = useNetWorthStore()

      expect(store.saveBalances('2020-05-01', [])).toBe(0)
      expect(useVaultStore().isDirty).toBe(false)
    })

    it('keeps the Dashboard balance of a typed cash account in step with its newest value', () => {
      const data = useDataStore()
      const store = useNetWorthStore()
      const id = data.addAccount({ bank: Bank.OTHER, type: AccountType.CASH, displayName: 'Sample savings', accountNumber: '1111', initialBalance: 100 })

      store.saveBalances(todayISO(), [{ itemId: id, value: 250 }])
      store.saveBalances('2020-01-01', [{ itemId: id, value: 999 }])

      const account = data.getAccountById(id)!
      expect(account.currentBalance).toBe(250)
      expect(account.cashBalance).toBe(250)
    })

    it('keeps a typed cash balance when prices are refreshed', () => {
      const data = useDataStore()
      const store = useNetWorthStore()
      const id = data.addAccount({ bank: Bank.OTHER, type: AccountType.CASH, displayName: 'Sample savings', accountNumber: '1111' })
      store.saveBalances(todayISO(), [{ itemId: id, value: 250 }])

      generateBalanceHistories(useVaultStore().payload!)

      expect(data.getAccountById(id)!.currentBalance).toBe(250)
      expect(data.getAccountById(id)!.cashBalance).toBe(250)
    })

    it('still calculates the balance of a calculated account when prices are refreshed', () => {
      const data = useDataStore()
      const id = data.addAccount({ bank: Bank.OTHER, type: AccountType.BROKERAGE, displayName: 'Sample brokerage', accountNumber: '0000', initialBalance: 5 })
      useVaultStore().payload!.transactions.push(deposit(20, '2026-01-02', { accountId: id }))

      generateBalanceHistories(useVaultStore().payload!)

      expect(data.getAccountById(id)!.balanceHistory).toBeDefined()
      expect(data.getAccountById(id)!.currentBalance).toBe(20)
    })

    it('gives a calculated account points on weekdays only, by the date in the point', () => {
      const data = useDataStore()
      const id = data.addAccount({ bank: Bank.OTHER, type: AccountType.BROKERAGE, displayName: 'Sample brokerage', accountNumber: '0000' })
      useVaultStore().payload!.transactions.push(deposit(20, '2026-01-02', { accountId: id }))

      generateBalanceHistories(useVaultStore().payload!)

      const history = data.getAccountById(id)!.balanceHistory!
      expect(history.length).toBeGreaterThan(5)
      for (const point of history) expect([0, 6]).not.toContain(new Date(`${point.date}T00:00:00Z`).getUTCDay())
    })

    it('rejects a value dated in the future', () => {
      const store = useNetWorthStore()
      const id = store.addAsset({ kind: AssetKind.Vehicle, displayName: 'Sample car' })

      expect(() => store.saveBalances('2999-01-01', [{ itemId: id, value: 1 }])).toThrow('future')
      expect(() => store.addAsset({ kind: AssetKind.Vehicle, displayName: 'Other car', initialValue: 1, initialDate: '2999-01-01' })).toThrow('future')
      expect(useVaultStore().payload!.valuations).toHaveLength(0)
    })

    it('rejects a negative debt balance but accepts a negative asset value', () => {
      const store = useNetWorthStore()
      const car = store.addAsset({ kind: AssetKind.Vehicle, displayName: 'Sample car' })
      const loan = store.addDebt({ displayName: 'Loan' })

      expect(() => store.saveBalances('2020-05-01', [{ itemId: loan, value: -5 }])).toThrow('cannot be negative')
      expect(() => store.addDebt({ displayName: 'Other loan', initialValue: -1 })).toThrow('cannot be negative')
      expect(store.saveBalances('2020-05-01', [{ itemId: car, value: -5 }])).toBe(1)
    })
  })

  describe('owners', () => {
    it('adds, renames and removes an owner that nothing uses', () => {
      const store = useNetWorthStore()

      const id = store.addOwner('Family trust')
      store.renameOwner(id, 'Trust')
      expect(store.owners.map((o) => o.name)).toEqual(['Me', 'Joint', 'Trust'])

      store.removeOwner(id)
      expect(store.owners.map((o) => o.name)).toEqual(['Me', 'Joint'])
    })

    it('rejects a duplicate name, ignoring case', () => {
      const store = useNetWorthStore()

      expect(() => store.addOwner('joint')).toThrow('exists')
      expect(() => store.renameOwner('o1', 'JOINT')).toThrow('exists')
    })

    it('refuses to remove an owner that an asset or a debt uses', () => {
      const store = useNetWorthStore()
      store.addAsset({ kind: AssetKind.Vehicle, displayName: 'Sample car', ownerId: 'o2' })

      expect(() => store.removeOwner('o2')).toThrow('still uses')
      expect(store.ownerUsage('o2')).toBe(1)
    })

    it('keeps the last owner', () => {
      const store = useNetWorthStore()
      store.removeOwner('o2')

      expect(() => store.removeOwner('o1')).toThrow('at least one owner')
    })
  })

  describe('totals', () => {
    it('exposes Net worth, Investable assets and the update rows', () => {
      const store = useNetWorthStore()
      store.addAsset({ kind: AssetKind.PrivateInvestment, displayName: 'Sample startup', initialValue: 10000, initialDate: '2020-01-01' })
      store.addAsset({ kind: AssetKind.Vehicle, displayName: 'Sample car', initialValue: 5000, initialDate: '2020-01-01' })
      store.addAsset({ kind: AssetKind.LentOut, displayName: 'Loan to a friend', initialValue: 700, initialDate: '2020-01-01' })

      expect(store.netWorth).toBe(15000)
      expect(store.investable).toBe(10000)
      expect(store.snapshot.belowTotal).toBe(700)
      expect(store.updateRows.map((r) => r.name)).toEqual(['Sample car', 'Sample startup', 'Loan to a friend'])
      expect(store.series.length).toBeGreaterThan(0)
    })
  })
})
