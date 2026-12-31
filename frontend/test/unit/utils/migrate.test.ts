import { describe, expect, it } from 'vitest'
import { AccountType, AssetKind, AssetType, Bank, ImportSource, Metal, TransactionType, ValuationMode, WeightUnit } from '~/types/enums'
import { SCHEMA_VERSION, normalizePayload } from '~/utils/migrate'

function v1Payload(): Record<string, unknown> {
  return {
    schemaVersion: 1,
    createdAt: '2025-01-01T00:00:00.000Z',
    accounts: [
      {
        id: 'acc-broker',
        bank: Bank.OTHER,
        type: AccountType.BROKERAGE,
        displayName: 'Sample brokerage',
        accountNumber: '0000',
        currentBalance: 1500,
        cashBalance: 100,
        lastUpdatedAt: '2025-03-04T12:00:00.000Z',
        balanceHistory: [{ date: '2025-03-03', balance: 1400 }],
      },
      {
        id: 'acc-cash',
        bank: Bank.OTHER,
        type: AccountType.CASH,
        displayName: 'Sample savings',
        accountNumber: '1111',
        currentBalance: 250,
        cashBalance: 250,
        lastUpdatedAt: '2025-03-05T12:00:00.000Z',
      },
    ],
    transactions: [{ id: 'tx-1', accountId: 'acc-broker' }],
    futureField: 'keep-me',
    googleSheetsClientId: 'sample-client-id.apps.example',
  }
}

describe('normalizePayload: v1 to v2', () => {
  it('moves accounts into assets with the same ids and fields', () => {
    const { payload, migrated } = normalizePayload(v1Payload())

    expect(migrated).toBe(true)
    expect(payload.schemaVersion).toBe(SCHEMA_VERSION)
    expect((payload as unknown as Record<string, unknown>).accounts).toBeUndefined()
    expect(payload.assets.map((a) => a.id)).toEqual(['acc-broker', 'acc-cash'])

    const broker = payload.assets[0]!
    expect(broker).toMatchObject({
      kind: AssetKind.Investment,
      displayName: 'Sample brokerage',
      accountNumber: '0000',
      currentBalance: 1500,
      sharePct: 100,
      investable: true,
      valuationMode: ValuationMode.Calculated,
      currency: 'USD',
      closedOn: null,
    })
    expect(broker).toHaveProperty('balanceHistory')
  })

  it('creates one owner named Me and gives every asset that owner', () => {
    const { payload } = normalizePayload(v1Payload())

    expect(payload.owners).toHaveLength(1)
    expect(payload.owners[0]!.name).toBe('Me')
    for (const asset of payload.assets) expect(asset.ownerId).toBe(payload.owners[0]!.id)
  })

  it('makes a cash account typed and keeps its balance as one Valuation on its last update date', () => {
    const { payload } = normalizePayload(v1Payload())

    const cash = payload.assets.find((a) => a.id === 'acc-cash')!
    expect(cash.kind).toBe(AssetKind.Cash)
    expect(cash.valuationMode).toBe(ValuationMode.Typed)
    expect(payload.valuations).toHaveLength(1)
    expect(payload.valuations[0]).toMatchObject({ itemId: 'acc-cash', date: '2025-03-05', value: 250 })
  })

  it('keeps fields it does not know, starts debts empty and drops the Google Sheets client ID', () => {
    const { payload } = normalizePayload(v1Payload())

    expect(payload.debts).toEqual([])
    expect(payload.transactions).toHaveLength(1)
    expect((payload as unknown as Record<string, unknown>).futureField).toBe('keep-me')
    expect(payload).not.toHaveProperty('googleSheetsClientId')
  })

  it('treats a payload with no schemaVersion as version 1', () => {
    const { payload, migrated } = normalizePayload({})

    expect(migrated).toBe(true)
    expect(payload.assets).toEqual([])
    expect(payload.owners).toHaveLength(1)
  })

  it('refuses a payload from a newer version', () => {
    expect(() => normalizePayload({ schemaVersion: SCHEMA_VERSION + 1 })).toThrow('newer version')
  })
})

describe('normalizePayload: current version written by a script', () => {
  it('does not report a migration and fills defaults', () => {
    const { payload, migrated } = normalizePayload({
      schemaVersion: SCHEMA_VERSION,
      owners: [{ id: 'o1', name: 'Me' }],
      assets: [{ id: 'a1', kind: AssetKind.Property, displayName: 'Sample house' }],
      debts: [{ id: 'd1', displayName: 'Sample mortgage', linkedAssetId: 'a1' }],
      valuations: [],
    })

    expect(migrated).toBe(false)
    expect(payload.assets[0]).toMatchObject({
      ownerId: 'o1',
      sharePct: 100,
      investable: false,
      valuationMode: ValuationMode.Typed,
      currency: 'USD',
      closedOn: null,
      notes: '',
    })
    expect(payload.debts[0]).toMatchObject({ ownerId: 'o1', sharePct: 100, linkedAssetId: 'a1', closedOn: null })
  })

  it('fills the account fields an account-kind asset needs', () => {
    const { payload } = normalizePayload({
      schemaVersion: SCHEMA_VERSION,
      owners: [{ id: 'o1', name: 'Me' }],
      assets: [{ id: 'a1', kind: AssetKind.Investment, displayName: 'Sample fund' }],
    })

    expect(payload.assets[0]).toMatchObject({
      kind: AssetKind.Investment,
      bank: Bank.OTHER,
      type: AccountType.BROKERAGE,
      accountNumber: '',
      currentBalance: 0,
      cashBalance: 0,
      valuationMode: ValuationMode.Calculated,
    })
  })

  it('keeps history items that end on a date', () => {
    const { payload } = normalizePayload({
      schemaVersion: SCHEMA_VERSION,
      owners: [{ id: 'o1', name: 'Me' }],
      assets: [{ id: 'a1', kind: AssetKind.Property, displayName: 'Sold house', closedOn: '2024-06-30' }],
      valuations: [{ id: 'v1', itemId: 'a1', date: '2024-01-01', value: 300000 }],
    })

    expect(payload.assets[0]!.closedOn).toBe('2024-06-30')
    expect(payload.valuations).toHaveLength(1)
  })

  it('drops Valuations that point at nothing or have bad dates or values', () => {
    const { payload } = normalizePayload({
      schemaVersion: SCHEMA_VERSION,
      owners: [{ id: 'o1', name: 'Me' }],
      assets: [{ id: 'a1', kind: AssetKind.Vehicle, displayName: 'Sample car' }],
      valuations: [
        { id: 'v1', itemId: 'a1', date: '2025-01-01', value: 10000 },
        { id: 'v2', itemId: 'missing', date: '2025-01-01', value: 5 },
        { id: 'v3', itemId: 'a1', date: 'not-a-date', value: 5 },
        { id: 'v4', itemId: 'a1', date: '2025-02-01', value: 'abc' },
      ],
    })

    expect(payload.valuations.map((v) => v.id)).toEqual(['v1'])
  })

  it('keeps the last Valuation when an item has two on one date', () => {
    const { payload } = normalizePayload({
      schemaVersion: SCHEMA_VERSION,
      owners: [{ id: 'o1', name: 'Me' }],
      assets: [{ id: 'a1', kind: AssetKind.Vehicle, displayName: 'Sample car' }],
      valuations: [
        { id: 'v1', itemId: 'a1', date: '2025-01-01', value: 10000 },
        { id: 'v2', itemId: 'a1', date: '2025-01-01', value: 9000 },
      ],
    })

    expect(payload.valuations).toHaveLength(1)
    expect(payload.valuations[0]!.value).toBe(9000)
  })

  it('moves an item with an unknown owner to the first owner and clamps the share', () => {
    const { payload } = normalizePayload({
      schemaVersion: SCHEMA_VERSION,
      owners: [{ id: 'o1', name: 'Me' }],
      assets: [{ id: 'a1', kind: AssetKind.Property, displayName: 'Sample house', ownerId: 'gone', sharePct: 150 }],
    })

    expect(payload.assets[0]).toMatchObject({ ownerId: 'o1', sharePct: 100 })
  })

  it('removes a link to an asset that does not exist', () => {
    const { payload } = normalizePayload({
      schemaVersion: SCHEMA_VERSION,
      owners: [{ id: 'o1', name: 'Me' }],
      assets: [],
      debts: [{ id: 'd1', displayName: 'Sample loan', linkedAssetId: 'missing' }],
    })

    expect(payload.debts[0]!.linkedAssetId).toBeNull()
  })

  it('adds the owner Me when the list is empty', () => {
    const { payload } = normalizePayload({ schemaVersion: SCHEMA_VERSION, owners: [] })

    expect(payload.owners).toHaveLength(1)
    expect(payload.owners[0]!.name).toBe('Me')
  })
})

describe('normalizePayload: values it does not know', () => {
  it('maps the old account type name CASH to CASH ONLY and makes the account a cash account', () => {
    const { payload } = normalizePayload({
      schemaVersion: 1,
      accounts: [
        {
          id: 'acc-old',
          bank: Bank.OTHER,
          type: 'CASH',
          displayName: 'Old savings',
          accountNumber: '1',
          currentBalance: 10,
          cashBalance: 10,
          lastUpdatedAt: '2025-03-05T12:00:00.000Z',
        },
      ],
    })

    expect(payload.assets[0]).toMatchObject({ kind: AssetKind.Cash, type: AccountType.CASH, valuationMode: ValuationMode.Typed })
    expect(payload.valuations).toHaveLength(1)
  })

  it('keeps an unknown bank and an unknown account type as written', () => {
    const { payload } = normalizePayload({
      schemaVersion: 1,
      accounts: [
        { id: 'acc-x', bank: 'SomeOldBank', type: 'SOME_OLD_TYPE', displayName: 'Odd account', accountNumber: '1', currentBalance: 10, cashBalance: 0 },
      ],
    })

    expect(payload.assets[0]).toMatchObject({ kind: AssetKind.Investment, bank: 'SomeOldBank', type: 'SOME_OLD_TYPE' })
  })

  it('refuses a file with an asset kind or a value mode it does not know', () => {
    const withKind = { schemaVersion: SCHEMA_VERSION, owners: [{ id: 'o1', name: 'Me' }], assets: [{ id: 'a1', kind: 'timeshare', displayName: 'Sample' }] }
    const withMode = {
      schemaVersion: SCHEMA_VERSION,
      owners: [{ id: 'o1', name: 'Me' }],
      assets: [{ id: 'a1', kind: AssetKind.Vehicle, valuationMode: 'estimated', displayName: 'Sample' }],
    }

    expect(() => normalizePayload(withKind)).toThrow('does not know')
    expect(() => normalizePayload(withMode)).toThrow('does not know')
  })

  it('adds no Valuation for a cash account whose balance is missing', () => {
    const { payload } = normalizePayload({
      schemaVersion: 1,
      accounts: [{ id: 'acc-c', bank: Bank.OTHER, type: AccountType.CASH, displayName: 'No balance', accountNumber: '1' }],
    })

    expect(payload.assets).toHaveLength(1)
    expect(payload.valuations).toEqual([])
  })
})

describe('normalizePayload: a minimal file from a load script', () => {
  it('fills every top-level field so the app can open it', () => {
    const { payload } = normalizePayload({
      schemaVersion: SCHEMA_VERSION,
      owners: [{ id: 'o1', name: 'Me' }],
      assets: [{ id: 'a1', kind: AssetKind.Property, displayName: 'Sample house' }],
    })

    expect(payload.transactions).toEqual([])
    expect(payload.positions).toEqual([])
    expect(payload.taxLots).toEqual([])
    expect(payload.closedLots).toEqual([])
    expect(payload.dividends).toEqual([])
    expect(payload.priceHistory).toEqual({})
    expect(payload.lastSyncSummary).toBeNull()
    expect(payload).not.toHaveProperty('googleSheetsClientId')
    expect(payload.afterTaxSettings).toEqual({ longTermRatePct: 15, shortTermRatePct: 24, incomeRatePct: 22, propertySaleCostPct: 8 })
    expect(payload.reminderDays).toEqual({ property: 90, vehicle: 180, 'private-investment': 180, 'lent-out': 90 })
    expect(payload.metadata.displayPreferences.defaultTimeRange).toBeDefined()
    expect(payload.metadata.costBasisMethodByAccount).toEqual({})
    expect(typeof payload.createdAt).toBe('string')
  })

  it('keeps the metadata fields it finds', () => {
    const { payload } = normalizePayload({
      schemaVersion: SCHEMA_VERSION,
      metadata: { displayPreferences: { theme: 'dark' }, costBasisMethodByAccount: { a1: 'LIFO' }, lastSavedAt: '2025-01-01T00:00:00.000Z', extra: 1 },
    })

    expect(payload.metadata.displayPreferences.theme).toBe('dark')
    expect(payload.metadata.displayPreferences.currencyFormat).toBe('USD')
    expect(payload.metadata.costBasisMethodByAccount).toEqual({ a1: 'LIFO' })
    expect(payload.metadata.lastSavedAt).toBe('2025-01-01T00:00:00.000Z')
    expect((payload.metadata as unknown as Record<string, unknown>).extra).toBe(1)
  })
})

describe('normalizePayload: price history and Sync fields', () => {
  it('keeps the date and the close of each day, and drops a day with no close', () => {
    const candle = (date: string, close: number) => ({ date, open: 9, high: 11, low: 8, close, volume: 1000 })
    const { payload, migrated } = normalizePayload({
      schemaVersion: SCHEMA_VERSION,
      priceHistory: { ABCD: [candle('2026-06-02', 11), candle('2026-06-01', 10), candle('2026-06-03', 0)], WXYZ: {}, EFGH: [null, { date: '2026-06-01' }] },
    })

    expect(payload.priceHistory).toEqual({
      ABCD: [
        { date: '2026-06-01', close: 10 },
        { date: '2026-06-02', close: 11 },
      ],
      EFGH: [],
    })
    expect(migrated).toBe(false)
  })

  it('keeps the Sync switch and the time of the last full Sync, and leaves both out when the file has none', () => {
    const file = { schemaVersion: SCHEMA_VERSION, syncOnOpen: false, lastFullSyncAt: '2026-06-01T10:00:00.000Z' }
    expect(normalizePayload({ ...file }).payload).toMatchObject({ syncOnOpen: false, lastFullSyncAt: '2026-06-01T10:00:00.000Z' })

    const older = normalizePayload({ schemaVersion: SCHEMA_VERSION, syncOnOpen: 'yes', lastFullSyncAt: 5 }).payload
    expect(older).not.toHaveProperty('syncOnOpen')
    expect(older).not.toHaveProperty('lastFullSyncAt')
  })

  it('keeps only the price gaps that have two days', () => {
    const gap = { from: '2016-03-01', askedOn: '2026-11-20' }
    const gaps = (priceGaps: unknown) => normalizePayload({ schemaVersion: SCHEMA_VERSION, priceGaps }).payload.priceGaps
    expect(gaps({ 'ETH-USD': gap, BAD: { from: 5 }, WORSE: null })).toEqual({ 'ETH-USD': gap })
    expect(gaps(undefined)).toBeUndefined()
    expect(gaps('none')).toBeUndefined()
  })

  it('keeps the ticker of each fund name, and null for a fund that has none', () => {
    const tickers = (fundTickers: unknown) => normalizePayload({ schemaVersion: SCHEMA_VERSION, fundTickers }).payload.fundTickers
    expect(tickers({ 'Sample Fund - A': ' smplx ', 'SAMPLE FUND - B': null, BAD: 5, WORSE: ' ', ' ': 'X' })).toEqual({
      'SAMPLE FUND - A': 'SMPLX',
      'SAMPLE FUND - B': null,
    })
    expect(tickers(undefined)).toBeUndefined()
    expect(tickers('none')).toBeUndefined()
  })
})

describe('normalizePayload: v2 to v3', () => {
  it('reports a migration and adds the crypto fields', () => {
    const { payload, migrated } = normalizePayload({
      schemaVersion: 2,
      owners: [{ id: 'o1', name: 'Me' }],
      assets: [{ id: 'a1', kind: AssetKind.Property, displayName: 'Sample house' }],
    })

    expect(migrated).toBe(true)
    expect(payload.schemaVersion).toBe(SCHEMA_VERSION)
    expect(payload.exchangeConnections).toEqual([])
    expect(payload.worthlessCoins).toEqual([])
    expect(payload.assets).toHaveLength(1)
  })

  it('does not treat a v2 file as a v1 file (no accounts are read, no Owner is added)', () => {
    const { payload } = normalizePayload({
      schemaVersion: 2,
      owners: [{ id: 'o9', name: 'Joint' }],
      accounts: [{ id: 'ignored', displayName: 'Not an asset' }],
    })

    expect(payload.owners.map((o) => o.id)).toEqual(['o9'])
    expect(payload.assets).toEqual([])
  })
})

describe('normalizePayload: crypto fields', () => {
  const base = {
    schemaVersion: SCHEMA_VERSION,
    owners: [{ id: 'o1', name: 'Me' }],
    assets: [{ id: 'c1', kind: AssetKind.Crypto, displayName: 'Sample exchange' }],
  }

  it('makes a crypto account calculated by default', () => {
    const { payload } = normalizePayload(base)

    expect(payload.assets[0]).toMatchObject({ kind: AssetKind.Crypto, valuationMode: ValuationMode.Calculated })
  })

  it('keeps a connection and fills its missing fields', () => {
    const { payload } = normalizePayload({
      ...base,
      exchangeConnections: [
        { id: 'x1', provider: 'coinbase', accountId: 'c1', keyName: 'organizations/o/apiKeys/k', privateKey: 'PEM' },
        { id: 'x2', provider: 'etherscan', accountId: 'c1', apiKey: 'key', address: '0x0' },
      ],
    })

    expect(payload.exchangeConnections[0]).toMatchObject({ provider: 'coinbase', keyName: 'organizations/o/apiKeys/k', lastSyncedAt: null, startDate: null })
    expect(payload.exchangeConnections[1]).toMatchObject({ provider: 'etherscan', chainId: 1, lastBlock: 0, lastSyncedAt: null, startDate: null })
  })

  it('keeps a start date and drops one that is not a date', () => {
    const { payload } = normalizePayload({
      ...base,
      exchangeConnections: [
        { id: 'x1', provider: 'coinbase', accountId: 'c1', keyName: 'k', privateKey: 'p', startDate: '2026-11-26' },
        { id: 'x2', provider: 'coinbase', accountId: 'c1', keyName: 'k', privateKey: 'p', startDate: 'yesterday' },
      ],
    })

    expect(payload.exchangeConnections.map((c) => c.startDate)).toEqual(['2026-11-26', null])
  })

  it('keeps a Coinbase rules version that is a number and drops one that is not', () => {
    const { payload } = normalizePayload({
      ...base,
      exchangeConnections: [
        { id: 'x1', provider: 'coinbase', accountId: 'c1', keyName: 'k', privateKey: 'p', rulesVersion: 1 },
        { id: 'x2', provider: 'coinbase', accountId: 'c1', keyName: 'k', privateKey: 'p', rulesVersion: '1' },
        { id: 'x3', provider: 'coinbase', accountId: 'c1', keyName: 'k', privateKey: 'p' },
      ],
    })

    const versions = payload.exchangeConnections.map((c) => (c.provider === 'coinbase' ? c.rulesVersion : 'not coinbase'))
    expect(versions).toEqual([1, undefined, undefined])
    expect(payload.exchangeConnections.map((c) => 'rulesVersion' in c)).toEqual([true, false, false])
  })

  it('drops a connection that points at an account that is not a crypto account', () => {
    const { payload } = normalizePayload({
      schemaVersion: SCHEMA_VERSION,
      owners: [{ id: 'o1', name: 'Me' }],
      assets: [{ id: 'p1', kind: AssetKind.Property, displayName: 'Sample house' }],
      exchangeConnections: [{ id: 'x1', provider: 'coinbase', accountId: 'p1', keyName: 'k', privateKey: 'p' }],
    })

    expect(payload.exchangeConnections).toEqual([])
  })

  it('drops a connection whose crypto account is gone', () => {
    const { payload } = normalizePayload({
      ...base,
      exchangeConnections: [{ id: 'x1', provider: 'coinbase', accountId: 'missing', keyName: 'k', privateKey: 'p' }],
    })

    expect(payload.exchangeConnections).toEqual([])
  })

  it('refuses a connection with a provider it does not know', () => {
    expect(() => normalizePayload({ ...base, exchangeConnections: [{ id: 'x1', provider: 'kraken', accountId: 'c1' }] })).toThrow('does not know')
  })

  it('upper-cases and de-duplicates the worthless coins', () => {
    const { payload } = normalizePayload({ ...base, worthlessCoins: ['abc', 'ABC', 7, 'xyz'] })

    expect(payload.worthlessCoins).toEqual(['ABC', 'XYZ'])
  })
})

describe('normalizePayload: v3 to v4 (fund data)', () => {
  const v3 = { schemaVersion: 3, owners: [{ id: 'o1', name: 'Me' }], assets: [] }

  it('reports a migration and adds empty fund fields', () => {
    const { payload, migrated } = normalizePayload(v3)

    expect(migrated).toBe(true)
    expect(payload.schemaVersion).toBe(SCHEMA_VERSION)
    expect(payload.fundData).toEqual({})
    expect(payload.fundOverrides).toEqual({})
  })

  it('keeps a valid saved profile and upper-cases its key', () => {
    const profile = {
      symbol: 'vtest',
      name: 'Sample Index Fund',
      quoteType: 'ETF',
      category: 'Large Blend',
      mix: { stock: 0.99, bond: 0, cash: 0.01, other: 0 },
      sectors: { technology: 0.3, healthcare: 0.2, not_a_sector: 0.5 },
      holdings: [{ symbol: 'aaa', name: 'Sample Inc', weight: 0.1 }, { symbol: 'bad' }],
      sector: null,
      country: null,
      marketCap: null,
      fetchedAt: '2026-11-01T10:00:00.000Z',
    }
    const { payload } = normalizePayload({ ...v3, fundData: { vtest: profile } })

    expect(Object.keys(payload.fundData)).toEqual(['VTEST'])
    expect(payload.fundData.VTEST).toMatchObject({ symbol: 'VTEST', category: 'Large Blend', fetchedAt: '2026-11-01T10:00:00.000Z' })
    expect(payload.fundData.VTEST!.sectors).toEqual({ technology: 0.3, healthcare: 0.2 })
    expect(payload.fundData.VTEST!.holdings).toEqual([{ symbol: 'AAA', name: 'Sample Inc', weight: 0.1 }])
  })

  it('drops a profile with no read time or an unknown quote type', () => {
    const { payload } = normalizePayload({
      ...v3,
      fundData: {
        A: { quoteType: 'ETF' },
        B: { quoteType: 'FUTURE', fetchedAt: '2026-11-01T10:00:00.000Z' },
        C: 'text',
        D: { quoteType: 'ETF', fetchedAt: 'not a date' },
      },
    })

    expect(payload.fundData).toEqual({})
  })

  it('keeps the override fields it knows and drops the rest', () => {
    const { payload } = normalizePayload({
      ...v3,
      fundOverrides: {
        'sample fund': { assetClass: 'bonds', region: 'mars', size: 'mid', proxy: ' vtsax ', lookThrough: false, extra: 1 },
        'mix fund': { mix: { stock: 0.6, bond: 0.4, cash: 0 }, assetClass: 'us-stocks' },
        'both fund': { assetClass: 'cash', mix: { stock: 0.5, bond: 0.5, cash: 0 } },
        empty: { region: 'nowhere' },
        broken: 'text',
      },
    })

    expect(payload.fundOverrides).toEqual({
      'SAMPLE FUND': { assetClass: 'bonds', size: 'mid', proxy: 'VTSAX', lookThrough: false },
      'MIX FUND': { mix: { stock: 0.6, bond: 0.4, cash: 0 } },
      // A whole class wins over a mix, so only the class stays.
      'BOTH FUND': { assetClass: 'cash' },
    })
  })

  it('does not report a migration for a current file and fills the fund fields', () => {
    const { payload, migrated } = normalizePayload({ ...v3, schemaVersion: SCHEMA_VERSION })

    expect(migrated).toBe(false)
    expect(payload.fundData).toEqual({})
    expect(payload.fundOverrides).toEqual({})
  })
})

describe('normalizePayload: v4 to v5 (after-tax rates, reminders, metals)', () => {
  const v4 = { schemaVersion: 4, owners: [{ id: 'o1', name: 'Me' }], assets: [] }

  it('reports a migration and adds the default rates and reminder ages', () => {
    const { payload, migrated } = normalizePayload(v4)

    expect(migrated).toBe(true)
    expect(payload.schemaVersion).toBe(SCHEMA_VERSION)
    expect(payload.afterTaxSettings).toEqual({ longTermRatePct: 15, shortTermRatePct: 24, incomeRatePct: 22, propertySaleCostPct: 8 })
    expect(payload.reminderDays).toEqual({ property: 90, vehicle: 180, 'private-investment': 180, 'lent-out': 90 })
  })

  it('opens a file that still holds the Google Sheets client ID, and drops the field', () => {
    const { payload } = normalizePayload({ ...v4, googleSheetsClientId: 'sample-client-id.apps.example' })

    expect(payload).not.toHaveProperty('googleSheetsClientId')
  })

  it('drops the Google Sheets client ID from a current file too', () => {
    const { payload, migrated } = normalizePayload({ ...v4, schemaVersion: SCHEMA_VERSION, googleSheetsClientId: 'sample-client-id.apps.example' })

    expect(migrated).toBe(false)
    expect(payload).not.toHaveProperty('googleSheetsClientId')
  })

  it('keeps rates and reminder ages in range and replaces the others with the defaults', () => {
    const { payload } = normalizePayload({
      ...v4,
      schemaVersion: SCHEMA_VERSION,
      afterTaxSettings: { longTermRatePct: 20, shortTermRatePct: 120, incomeRatePct: 'x', propertySaleCostPct: 0 },
      reminderDays: { property: 30, vehicle: -1, 'private-investment': 1.5, 'lent-out': 0, other: 9 },
    })

    expect(payload.afterTaxSettings).toEqual({ longTermRatePct: 20, shortTermRatePct: 24, incomeRatePct: 22, propertySaleCostPct: 0 })
    expect(payload.reminderDays).toEqual({ property: 30, vehicle: 180, 'private-investment': 180, 'lent-out': 0 })
  })

  it('keeps a metal holding on a precious-metals Asset and makes it calculated', () => {
    const holding = { metal: Metal.Gold, weight: 10, unit: WeightUnit.Gram, purityPct: 99.99 }
    const { payload } = normalizePayload({ ...v4, assets: [{ id: 'm1', kind: AssetKind.PreciousMetals, displayName: 'Sample bar', metal: holding }] })

    expect(payload.assets[0]).toMatchObject({ valuationMode: ValuationMode.Calculated, metal: holding })
  })

  it('keeps a precious-metals Asset with no weight typed', () => {
    const { payload } = normalizePayload({ ...v4, assets: [{ id: 'm1', kind: AssetKind.PreciousMetals, displayName: 'Sample jewelry' }] })

    expect(payload.assets[0]!.valuationMode).toBe(ValuationMode.Typed)
    expect(payload.assets[0]).not.toHaveProperty('metal')
  })

  it.each([
    ['an unknown metal', { metal: 'platinum', weight: 1, unit: 'troy-oz', purityPct: 99 }],
    ['an unknown unit', { metal: 'gold', weight: 1, unit: 'stone', purityPct: 99 }],
    ['a weight of 0', { metal: 'gold', weight: 0, unit: 'troy-oz', purityPct: 99 }],
    ['a purity above 100', { metal: 'silver', weight: 1, unit: 'troy-oz', purityPct: 101 }],
    ['a purity of 0', { metal: 'silver', weight: 1, unit: 'troy-oz', purityPct: 0 }],
  ])('drops a metal holding with %s and keeps the Asset typed', (_label, holding) => {
    const { payload } = normalizePayload({
      ...v4,
      assets: [{ id: 'm1', kind: AssetKind.PreciousMetals, displayName: 'Sample bar', valuationMode: 'calculated', metal: holding }],
    })

    expect(payload.assets[0]!.valuationMode).toBe(ValuationMode.Typed)
    expect(payload.assets[0]).not.toHaveProperty('metal')
  })

  it('ignores a metal holding on an Asset that is not precious metals', () => {
    const holding = { metal: 'gold', weight: 1, unit: 'troy-oz', purityPct: 99 }
    const { payload } = normalizePayload({ ...v4, assets: [{ id: 'p1', kind: AssetKind.Property, displayName: 'Sample house', metal: holding }] })

    expect(payload.assets[0]).not.toHaveProperty('metal')
    expect(payload.assets[0]!.valuationMode).toBe(ValuationMode.Typed)
  })

  it('keeps a private-investment discount in range and ignores it on other kinds', () => {
    const { payload } = normalizePayload({
      ...v4,
      assets: [
        { id: 's1', kind: AssetKind.PrivateInvestment, displayName: 'Sample startup', discountPct: 20 },
        { id: 's2', kind: AssetKind.PrivateInvestment, displayName: 'Other startup', discountPct: 400 },
        { id: 'p1', kind: AssetKind.Property, displayName: 'Sample house', discountPct: 20 },
      ],
    })

    expect(payload.assets[0]).toMatchObject({ discountPct: 20 })
    // A discount out of range is dropped, not clamped: the default is 0.
    expect(payload.assets[1]).not.toHaveProperty('discountPct')
    expect(payload.assets[2]).not.toHaveProperty('discountPct')
  })

  it('removes a metal holding and a discount from an account', () => {
    const holding = { metal: 'gold', weight: 1, unit: 'troy-oz', purityPct: 99 }
    const { payload } = normalizePayload({
      ...v4,
      assets: [{ id: 'b1', kind: AssetKind.Investment, displayName: 'Sample brokerage', metal: holding, discountPct: 10 }],
    })

    expect(payload.assets[0]).not.toHaveProperty('metal')
    expect(payload.assets[0]).not.toHaveProperty('discountPct')
  })
})

describe('normalizePayload: v6 to v7 (Vestwell bank)', () => {
  const v6 = {
    schemaVersion: 6,
    owners: [{ id: 'o1', name: 'Me' }],
    assets: [{ id: 'a1', kind: AssetKind.Investment, displayName: 'Sample 401(k)', bank: Bank.VESTWELL, type: AccountType.TRADITIONAL401K }],
  }

  it('reports a migration and keeps a Vestwell account as it is', () => {
    const { payload, migrated } = normalizePayload(v6)

    expect(migrated).toBe(true)
    expect(payload.schemaVersion).toBe(SCHEMA_VERSION)
    expect(payload.assets[0]).toMatchObject({ bank: Bank.VESTWELL, type: AccountType.TRADITIONAL401K })
  })
})

describe('normalizePayload: v7 to v8 (institution, coverage, insurance limits)', () => {
  const v7 = {
    schemaVersion: 7,
    owners: [{ id: 'o1', name: 'Me' }],
    assets: [{ id: 'a1', kind: AssetKind.Cash, displayName: 'Sample savings', bank: Bank.OTHER, type: AccountType.CASH }],
  }

  it('reports a migration and gives the payload empty insurance limits', () => {
    const { payload, migrated } = normalizePayload(v7)

    expect(migrated).toBe(true)
    expect(payload.schemaVersion).toBe(SCHEMA_VERSION)
    expect(payload.insuranceLimits).toEqual({})
    expect(payload.assets[0]).not.toHaveProperty('institution')
    expect(payload.assets[0]).not.toHaveProperty('coverage')
  })

  it('keeps a trimmed institution, a known coverage and positive limits, and drops the rest', () => {
    const { payload } = normalizePayload({
      ...v7,
      schemaVersion: 8,
      assets: [
        { ...v7.assets[0], institution: '  Sample Bank ', coverage: 'fdic' },
        { ...v7.assets[0], id: 'a2', institution: '   ' },
      ],
      insuranceLimits: { 'fdic:sample bank': 1_000_000, 'sipc:x': -5, 'sipc:y': 'many' },
    })

    expect(payload.assets[0]).toMatchObject({ institution: 'Sample Bank', coverage: 'fdic' })
    expect(payload.assets[1]).not.toHaveProperty('institution')
    expect(payload.insuranceLimits).toEqual({ 'fdic:sample bank': 1_000_000 })
  })

  it('refuses a coverage it does not know', () => {
    expect(() => normalizePayload({ ...v7, assets: [{ ...v7.assets[0], coverage: 'ncua' }] })).toThrow('does not know')
  })
})

describe('normalizePayload: v8 to v9 (security transfers, price dates, Sync time)', () => {
  const EMPTY = { sameShares: null, costBasis: null, acquiredOn: null }

  function record(id: string, partial: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      id,
      externalId: null,
      accountId: 'schwab',
      type: TransactionType.Buy,
      assetType: AssetType.Stock,
      symbol: 'ABCD',
      description: 'SAMPLE COMPANY',
      quantity: 5,
      price: 0,
      fees: 0,
      date: '2026-03-05',
      importSource: ImportSource.CSV_IMPORT,
      importedAt: '2026-06-01T10:00:00.000Z',
      notes: null,
      matchedLotIds: [],
      ...partial,
    }
  }

  function v8(partial: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      schemaVersion: 8,
      owners: [{ id: 'o1', name: 'Me' }],
      assets: [
        { id: 'schwab', kind: AssetKind.Investment, displayName: 'Sample brokerage', bank: Bank.SCHWAB, type: AccountType.BROKERAGE },
        { id: 'other', kind: AssetKind.Investment, displayName: 'Sample plan', bank: Bank.OTHER, type: AccountType.BROKERAGE },
        { id: 'w1', kind: AssetKind.Crypto, displayName: 'Sample wallet', bank: Bank.OTHER, type: AccountType.BROKERAGE },
      ],
      ...partial,
    }
  }

  function position(partial: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      id: 'p1',
      accountId: 'schwab',
      symbol: 'ABCD',
      assetType: AssetType.Stock,
      quantity: 5,
      avgCost: 10,
      currentPrice: 12,
      snapshotAt: '2026-06-10',
      ...partial,
    }
  }

  const summary = {
    startedAt: '2026-06-09T10:00:00.000Z',
    completedAt: '2026-06-09T10:01:00.000Z',
    accountsSynced: 2,
    transactionsAdded: 7,
    positionsUpdated: 0,
    deduplicatedCount: 3,
    errors: [],
  }

  it('turns an imported Schwab purchase at price 0 into a security transfer and keeps its quantity', () => {
    const { payload, migrated } = normalizePayload(v8({ transactions: [record('in'), record('out', { quantity: -3 })] }))

    expect(migrated).toBe(true)
    expect(payload.schemaVersion).toBe(SCHEMA_VERSION)
    expect(payload.transactions).toEqual([
      { ...record('in'), type: TransactionType.TRANSFER_IN, securityTransfer: EMPTY },
      { ...record('out', { quantity: -3 }), type: TransactionType.TRANSFER_IN, securityTransfer: EMPTY },
    ])
  })

  it.each([
    ['a price', { price: 12 }],
    ['no quantity', { quantity: null }],
    ['a quantity of 0', { quantity: 0 }],
    ['no symbol', { symbol: '' }],
    ['another type', { type: TransactionType.Sell }],
    ['been typed by hand', { importSource: ImportSource.MANUAL }],
    ['another broker', { accountId: 'other' }],
  ])('leaves a record alone when it has %s', (_name, partial) => {
    const { payload } = normalizePayload(v8({ transactions: [record('t1', partial)] }))

    expect(payload.transactions).toEqual([record('t1', partial)])
  })

  it('does not convert a purchase at price 0 of a version 9 file', () => {
    const { payload } = normalizePayload({ ...v8({ transactions: [record('t1')] }), schemaVersion: 9 })

    expect(payload.transactions).toEqual([record('t1')])
  })

  it('replaces the values of a security transfer that it cannot read, on every open', () => {
    const transfer = { type: TransactionType.TRANSFER_IN }
    const { payload, migrated } = normalizePayload({
      ...v8({
        transactions: [
          record('bad', { ...transfer, securityTransfer: { sameShares: 'yes', costBasis: -5, acquiredOn: '03/05/2026' } }),
          record('empty', { ...transfer, securityTransfer: {} }),
          record('good', { ...transfer, securityTransfer: { sameShares: false, costBasis: 500, acquiredOn: '2020-01-02' } }),
          record('edited', { price: 9, securityTransfer: {} }),
          record('none', { ...transfer, securityTransfer: null }),
        ],
      }),
      schemaVersion: 9,
    })

    expect(migrated).toBe(true)
    expect(payload.transactions.map((tx) => tx.securityTransfer)).toEqual([
      EMPTY,
      EMPTY,
      { sameShares: false, costBasis: 500, acquiredOn: '2020-01-02' },
      EMPTY,
      undefined,
    ])
  })

  it('gives a stock price its date: the last close when it is that close, else the day of the Position', () => {
    const { payload } = normalizePayload(
      v8({
        priceHistory: { ABCD: [{ date: '2026-06-08', close: 12.004 }], WXYZ: [{ date: '2026-06-08', close: 40 }] },
        positions: [
          position(),
          position({ id: 'quote', symbol: 'WXYZ', currentPrice: 41 }),
          position({ id: 'cost', symbol: 'EFGH', currentPrice: 10 }),
          position({ id: 'bill', symbol: '912797ZZ9', assetType: AssetType.CashEquivalent, currentPrice: 1 }),
          position({ id: 'coin', accountId: 'w1', symbol: 'ETH', assetType: AssetType.Crypto }),
        ],
      }),
    )

    expect(payload.positions.map((p) => [p.id, p.pricedOn])).toEqual([
      ['p1', '2026-06-08'],
      ['quote', '2026-06-10'],
      ['cost', undefined],
      ['bill', undefined],
      ['coin', undefined],
    ])
  })

  it('takes the Sync time from the connections', () => {
    const connection = (id: string, lastSyncedAt: string | null) => ({ id, provider: 'etherscan', accountId: 'w1', lastSyncedAt })
    const file = v8({ lastSyncedAt: '2026-06-20T10:00:00.000Z' })

    expect(normalizePayload({ ...file }).payload.lastSyncedAt).toBeNull()
    expect(
      normalizePayload({
        ...file,
        exchangeConnections: [connection('c1', '2026-06-02T10:00:00.000Z'), connection('c2', '2026-06-09T10:00:00.000Z'), connection('c3', null)],
      }).payload.lastSyncedAt,
    ).toBe('2026-06-09T10:00:00.000Z')
  })

  it('keeps the summary of an import', () => {
    const { payload } = normalizePayload(v8({ transactions: [record('t1')], lastSyncSummary: summary }))

    expect(payload.lastSyncSummary).toEqual(summary)
  })

  it('rebuilds a summary that a Sync wrote from the newest imported records', () => {
    const transactions = [
      record('t1', { price: 1, importedAt: '2026-05-01T10:00:00.000Z' }),
      record('t2', { price: 1 }),
      record('t3', { price: 1 }),
      record('t4', { price: 1, accountId: 'w1', importSource: ImportSource.ETHERSCAN_SYNC, importedAt: '2026-06-09T10:00:00.000Z' }),
    ]
    const synced = { ...summary, transactionsUpdated: 0, positionsUpdated: 4 }

    expect(normalizePayload(v8({ transactions, lastSyncSummary: synced })).payload.lastSyncSummary).toEqual({
      startedAt: '2026-06-01T10:00:00.000Z',
      completedAt: '2026-06-01T10:00:00.000Z',
      accountsSynced: 0,
      transactionsAdded: 2,
      positionsUpdated: 0,
      deduplicatedCount: 0,
      errors: [],
    })
    expect(normalizePayload(v8({ lastSyncSummary: synced })).payload.lastSyncSummary).toBeNull()
  })

  it('refuses a file of the next version', () => {
    expect(() => normalizePayload({ ...v8(), schemaVersion: SCHEMA_VERSION + 1 })).toThrow('newer version')
  })
})

describe('normalizePayload: v9 to v10 (cash readings)', () => {
  const file = (kind: AssetKind, cashReadings?: unknown, schemaVersion = SCHEMA_VERSION) => ({
    schemaVersion,
    owners: [{ id: 'o1', name: 'Me' }],
    assets: [{ id: 'a1', kind, displayName: 'Sample account', cashBalance: 5, currentBalance: 70, ...(cashReadings === undefined ? {} : { cashReadings }) }],
  })

  it('reports a migration, and changes no balance', () => {
    const { payload, migrated, fromVersion } = normalizePayload(file(AssetKind.Investment, undefined, 9))

    expect({ migrated, fromVersion, version: payload.schemaVersion }).toEqual({ migrated: true, fromVersion: 9, version: SCHEMA_VERSION })
    expect(payload.assets[0]).toMatchObject({ cashBalance: 5, currentBalance: 70 })
    expect(payload.assets[0]).not.toHaveProperty('cashReadings')
  })

  it.each([AssetKind.Investment, AssetKind.Crypto])(
    'keeps the readings of an account of kind %s: one for each day, oldest first, and only those it can read',
    (kind) => {
      const { payload, migrated } = normalizePayload(
        file(kind, [
          { date: '2026-06-20', amount: 10 },
          { date: '2026-06-05', amount: 300 },
          { date: '2026-06-20', amount: 25 },
          { date: '06/21/2026', amount: 1 },
          { date: '2026-06-22', amount: '7' },
          { date: '2026-06-23', amount: Number.NaN },
          null,
        ]),
      )

      expect(migrated).toBe(false)
      expect(payload.assets[0]).toHaveProperty('cashReadings', [
        { date: '2026-06-05', amount: 300 },
        { date: '2026-06-20', amount: 25 },
      ])
    },
  )

  it.each([AssetKind.Cash, AssetKind.Property])('drops the readings of an Asset of kind %s', (kind) => {
    expect(normalizePayload(file(kind, [{ date: '2026-06-20', amount: 10 }])).payload.assets[0]).not.toHaveProperty('cashReadings')
  })

  it.each([[[]], ['none'], [[{ date: 'x', amount: 1 }]]])('leaves the field out when no reading is left (%j)', (cashReadings) => {
    expect(normalizePayload(file(AssetKind.Investment, cashReadings)).payload.assets[0]).not.toHaveProperty('cashReadings')
  })
})

describe('normalizePayload: v5 to v6 (debt interest rate)', () => {
  const v5 = { schemaVersion: 5, owners: [{ id: 'o1', name: 'Me' }], assets: [], debts: [{ id: 'd1', displayName: 'Sample mortgage' }] }

  it('reports a migration and gives each Debt no rate', () => {
    const { payload, migrated } = normalizePayload(v5)

    expect(migrated).toBe(true)
    expect(payload.schemaVersion).toBe(SCHEMA_VERSION)
    expect(payload.debts[0]!.interestRatePct).toBeNull()
  })

  it.each([
    [2.625, 2.625],
    [0, 0],
    [100, 100],
    [-1, null],
    [100.5, null],
    ['2.5', null],
  ])('keeps a rate of %s as %s', (rate, expected) => {
    const { payload } = normalizePayload({ ...v5, schemaVersion: SCHEMA_VERSION, debts: [{ id: 'd1', displayName: 'Sample loan', interestRatePct: rate }] })

    expect(payload.debts[0]!.interestRatePct).toBe(expected)
  })
})

describe('normalizePayload: purchase and sale of a precious-metals Asset', () => {
  const base = { schemaVersion: SCHEMA_VERSION, owners: [{ id: 'o1', name: 'Me' }] }

  it('keeps a purchase date, a cost and a sold price on a precious-metals Asset', () => {
    const { payload } = normalizePayload({
      ...base,
      assets: [{ id: 'j1', kind: AssetKind.PreciousMetals, displayName: 'Sample ring', purchasedOn: '2020-03-01', purchaseCost: 600, soldPrice: 0 }],
    })

    expect(payload.assets[0]).toMatchObject({ purchasedOn: '2020-03-01', purchaseCost: 600, soldPrice: 0 })
  })

  it('drops a purchase date that is not a date and amounts that are negative or not numbers', () => {
    const { payload } = normalizePayload({
      ...base,
      assets: [{ id: 'j1', kind: AssetKind.PreciousMetals, displayName: 'Sample ring', purchasedOn: 'March 2020', purchaseCost: -1, soldPrice: '900' }],
    })

    for (const key of ['purchasedOn', 'purchaseCost', 'soldPrice']) expect(payload.assets[0]).not.toHaveProperty(key)
  })

  it('drops the purchase fields from an Asset of another kind', () => {
    const { payload } = normalizePayload({
      ...base,
      assets: [
        { id: 'h1', kind: AssetKind.Property, displayName: 'Sample house', purchasedOn: '2020-03-01', purchaseCost: 1, soldPrice: 2 },
        { id: 'c1', kind: AssetKind.Cash, displayName: 'Sample cash', purchasedOn: '2020-03-01', purchaseCost: 1, soldPrice: 2 },
      ],
    })

    for (const asset of payload.assets) for (const key of ['purchasedOn', 'purchaseCost', 'soldPrice']) expect(asset).not.toHaveProperty(key)
  })
})
