import { describe, expect, it } from 'vitest'
import { AccountType, AssetKind, Bank, ValuationMode } from '~/types/enums'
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
        lastUpdatedAt: '2025-03-04T10:00:00.000Z',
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
        lastUpdatedAt: '2025-03-05T10:00:00.000Z',
      },
    ],
    transactions: [{ id: 'tx-1', accountId: 'acc-broker' }],
    googleSheetsClientId: 'keep-me',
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

  it('keeps fields it does not know and starts debts empty', () => {
    const { payload } = normalizePayload(v1Payload())

    expect(payload.debts).toEqual([])
    expect(payload.transactions).toHaveLength(1)
    expect(payload.googleSheetsClientId).toBe('keep-me')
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

describe('normalizePayload: v2 written by a script', () => {
  it('does not report a migration and fills defaults', () => {
    const { payload, migrated } = normalizePayload({
      schemaVersion: 2,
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
      schemaVersion: 2,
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
      schemaVersion: 2,
      owners: [{ id: 'o1', name: 'Me' }],
      assets: [{ id: 'a1', kind: AssetKind.Property, displayName: 'Sold house', closedOn: '2024-06-30' }],
      valuations: [{ id: 'v1', itemId: 'a1', date: '2024-01-01', value: 300000 }],
    })

    expect(payload.assets[0]!.closedOn).toBe('2024-06-30')
    expect(payload.valuations).toHaveLength(1)
  })

  it('drops Valuations that point at nothing or have bad dates or values', () => {
    const { payload } = normalizePayload({
      schemaVersion: 2,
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
      schemaVersion: 2,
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
      schemaVersion: 2,
      owners: [{ id: 'o1', name: 'Me' }],
      assets: [{ id: 'a1', kind: AssetKind.Property, displayName: 'Sample house', ownerId: 'gone', sharePct: 150 }],
    })

    expect(payload.assets[0]).toMatchObject({ ownerId: 'o1', sharePct: 100 })
  })

  it('removes a link to an asset that does not exist', () => {
    const { payload } = normalizePayload({
      schemaVersion: 2,
      owners: [{ id: 'o1', name: 'Me' }],
      assets: [],
      debts: [{ id: 'd1', displayName: 'Sample loan', linkedAssetId: 'missing' }],
    })

    expect(payload.debts[0]!.linkedAssetId).toBeNull()
  })

  it('adds the owner Me when the list is empty', () => {
    const { payload } = normalizePayload({ schemaVersion: 2, owners: [] })

    expect(payload.owners).toHaveLength(1)
    expect(payload.owners[0]!.name).toBe('Me')
  })
})
