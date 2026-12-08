import { describe, expect, it } from 'vitest'
import { AccountType, AssetKind, Bank, ValuationMode } from '~/types/enums'
import type { Asset, Debt, Valuation } from '~/types/vault'
import { buildNetWorth, buildNetWorthSeries, buildUpdateRows, countedValue, daysBetween, addDays, localDate } from '~/utils/netWorth'
import type { NetWorthInput } from '~/utils/netWorth'

const TODAY = '2025-07-01'

function other(
  id: string,
  kind: Exclude<AssetKind, AssetKind.Investment | AssetKind.Cash | AssetKind.Crypto>,
  displayName: string,
  extra: Partial<Asset> = {},
): Asset {
  return {
    id,
    kind,
    displayName,
    ownerId: 'o1',
    sharePct: 100,
    investable: false,
    valuationMode: ValuationMode.Typed,
    currency: 'USD',
    closedOn: null,
    notes: '',
    ...extra,
  } as Asset
}

function account(id: string, kind: AssetKind.Investment | AssetKind.Cash, displayName: string, extra: Record<string, unknown> = {}): Asset {
  return {
    id,
    kind,
    displayName,
    ownerId: 'o1',
    sharePct: 100,
    investable: true,
    valuationMode: kind === AssetKind.Investment ? ValuationMode.Calculated : ValuationMode.Typed,
    currency: 'USD',
    closedOn: null,
    notes: '',
    bank: Bank.OTHER,
    type: kind === AssetKind.Cash ? AccountType.CASH : AccountType.BROKERAGE,
    accountNumber: '0000',
    currentBalance: 0,
    cashBalance: 0,
    lastUpdatedAt: `${TODAY}T10:00:00.000Z`,
    ...extra,
  } as Asset
}

function debt(id: string, displayName: string, extra: Partial<Debt> = {}): Debt {
  return { id, displayName, ownerId: 'o1', sharePct: 100, linkedAssetId: null, interestRatePct: null, closedOn: null, notes: '', ...extra }
}

function val(itemId: string, date: string, value: number): Valuation {
  return { id: `${itemId}-${date}`, itemId, date, value }
}

/** Made-up sample file. */
function sample(): NetWorthInput {
  return {
    owners: [
      { id: 'o1', name: 'Me' },
      { id: 'o2', name: 'Joint' },
    ],
    assets: [
      other('house', AssetKind.Property, 'Main house', { sharePct: 75 }),
      other('rental', AssetKind.Property, 'Rental flat', { investable: true, ownerId: 'o2' }),
      account('broker', AssetKind.Investment, 'Brokerage', {
        currentBalance: 100000,
        balanceHistory: [
          { date: '2025-02-01', balance: 80000 },
          { date: '2025-03-01', balance: 90000 },
        ],
      }),
      account('checking', AssetKind.Cash, 'Checking'),
      other('lent', AssetKind.LentOut, 'Loan to a friend'),
      other('unvested', AssetKind.UnvestedStock, 'Unvested shares'),
      other('sold', AssetKind.PrivateInvestment, 'Closed startup', { investable: true, closedOn: '2025-04-01' }),
    ],
    debts: [debt('mortgage', 'Mortgage', { linkedAssetId: 'house' })],
    valuations: [
      val('house', '2025-01-01', 400000),
      val('house', '2025-06-01', 500000),
      val('rental', '2025-01-01', 200000),
      val('checking', '2025-01-01', 5000),
      val('lent', '2025-01-01', 1000),
      val('unvested', '2025-01-01', 20000),
      val('sold', '2025-01-01', 10000),
      val('mortgage', '2025-01-01', 320000),
      val('mortgage', '2025-06-01', 300000),
    ],
  }
}

describe('countedValue', () => {
  it('multiplies value by share and rounds to cents', () => {
    expect(countedValue(500000, 75)).toBe(375000)
    expect(countedValue(1234.56, 33)).toBe(407.4)
    expect(countedValue(100, 0)).toBe(0)
  })
})

describe('localDate', () => {
  it('keeps a date-only string as it is', () => {
    expect(localDate('2025-03-05', '2000-01-01')).toBe('2025-03-05')
  })

  it('returns the fallback for text that is not a date', () => {
    expect(localDate('', '2000-01-01')).toBe('2000-01-01')
    expect(localDate('not a date', '2000-01-01')).toBe('2000-01-01')
  })
})

describe('dates', () => {
  it('adds days and counts days between ISO dates', () => {
    expect(addDays('2025-02-27', 3)).toBe('2025-03-02')
    expect(daysBetween('2025-06-01', '2025-07-01')).toBe(30)
  })
})

describe('buildNetWorth', () => {
  it('totals Net worth and Investable assets with Share applied', () => {
    const s = buildNetWorth(sample(), TODAY, TODAY)

    // 375,000 house + 200,000 rental + 100,000 brokerage + 5,000 checking
    expect(s.assetTotal).toBe(680000)
    expect(s.debtTotal).toBe(300000)
    expect(s.netWorth).toBe(380000)
    // rental + brokerage + checking: the house is not investable
    expect(s.investable).toBe(305000)
  })

  it('counts a Debt at its own Share, separate from the linked Asset Share', () => {
    const input = sample()
    input.debts[0]!.sharePct = 50

    const s = buildNetWorth(input, TODAY, TODAY)

    expect(s.debtTotal).toBe(150000)
    expect(s.netWorth).toBe(530000)
  })

  it('shows lent-out money and unvested stock under the total, in neither total', () => {
    const s = buildNetWorth(sample(), TODAY, TODAY)

    expect(s.belowTotal).toBe(21000)
    const lines = s.assets.filter((l) => l.belowTotal).map((l) => l.asset.id)
    expect(lines.sort()).toEqual(['lent', 'unvested'])
  })

  it('does not count an investable flag on an item under the total', () => {
    const input = sample()
    input.assets.find((a) => a.id === 'lent')!.investable = true

    expect(buildNetWorth(input, TODAY, TODAY).investable).toBe(305000)
  })

  it('shows equity for an Asset with a linked Debt', () => {
    const s = buildNetWorth(sample(), TODAY, TODAY)

    expect(s.assets.find((l) => l.asset.id === 'house')!.equity).toBe(75000)
    expect(s.assets.find((l) => l.asset.id === 'rental')!.equity).toBeNull()
  })

  it('uses the latest Valuation on or before the date', () => {
    expect(buildNetWorth(sample(), '2025-05-31', TODAY).assets.find((l) => l.asset.id === 'house')!.value).toBe(400000)
    expect(buildNetWorth(sample(), '2025-06-01', TODAY).assets.find((l) => l.asset.id === 'house')!.value).toBe(500000)
  })

  it('values a typed item at 0 before its first Valuation, with no date', () => {
    const line = buildNetWorth(sample(), '2024-12-31', TODAY).assets.find((l) => l.asset.id === 'house')!

    expect(line.value).toBe(0)
    expect(line.asOf).toBeNull()
  })

  it('values a closed Asset at 0 from its closing date and keeps its history before', () => {
    const before = buildNetWorth(sample(), '2025-03-31', TODAY).assets.find((l) => l.asset.id === 'sold')!
    const after = buildNetWorth(sample(), '2025-04-01', TODAY).assets.find((l) => l.asset.id === 'sold')!

    expect(before.value).toBe(10000)
    expect(before.isClosed).toBe(false)
    expect(after.value).toBe(0)
    expect(after.isClosed).toBe(true)
  })

  it('uses the account balance for a calculated Asset today and its balance history on past dates', () => {
    const today = buildNetWorth(sample(), TODAY, TODAY).assets.find((l) => l.asset.id === 'broker')!
    const past = buildNetWorth(sample(), '2025-03-15', TODAY).assets.find((l) => l.asset.id === 'broker')!

    expect(today.value).toBe(100000)
    expect(past.value).toBe(90000)
    expect(past.asOf).toBe('2025-03-01')
  })

  it('falls back to typed Valuations before a calculated Asset has any balance history', () => {
    const input = sample()
    input.valuations.push(val('broker', '2025-01-01', 70000))

    const line = buildNetWorth(input, '2025-01-15', TODAY).assets.find((l) => l.asset.id === 'broker')!

    expect(line.value).toBe(70000)
  })

  it('lets a typed Asset of an account kind ignore balance history', () => {
    const input = sample()
    const broker = input.assets.find((a) => a.id === 'broker')!
    broker.valuationMode = ValuationMode.Typed
    input.valuations.push(val('broker', '2025-06-15', 123))

    expect(buildNetWorth(input, TODAY, TODAY).assets.find((l) => l.asset.id === 'broker')!.value).toBe(123)
  })

  it('names the Owner of each line', () => {
    const s = buildNetWorth(sample(), TODAY, TODAY)

    expect(s.assets.find((l) => l.asset.id === 'rental')!.ownerName).toBe('Joint')
    expect(s.debts[0]!.ownerName).toBe('Me')
    expect(s.debts[0]!.linkedAssetName).toBe('Main house')
  })

  it('returns zero totals for an empty file', () => {
    const s = buildNetWorth({ owners: [], assets: [], debts: [], valuations: [] }, TODAY, TODAY)

    expect(s.netWorth).toBe(0)
    expect(s.investable).toBe(0)
  })
})

describe('buildNetWorthSeries', () => {
  it('starts on the first dated value and ends today', () => {
    const points = buildNetWorthSeries(sample(), TODAY, 120)

    expect(points[0]!.date).toBe('2025-01-01')
    expect(points[points.length - 1]!.date).toBe(TODAY)
    expect(points[points.length - 1]!.netWorth).toBe(380000)
    expect(points[points.length - 1]!.investable).toBe(305000)
  })

  it('samples at most the requested number of points', () => {
    expect(buildNetWorthSeries(sample(), TODAY, 10).length).toBeLessThanOrEqual(10)
  })

  it('reflects a past date with the values that applied then', () => {
    const points = buildNetWorthSeries(sample(), TODAY, 200)
    const march = points.find((p) => p.date === '2025-03-15')!

    expect(march.netWorth).toBe(285000)
    expect(march.investable).toBe(305000)
  })

  it('returns an empty list when there is no dated data', () => {
    expect(buildNetWorthSeries({ owners: [], assets: [], debts: [], valuations: [] }, TODAY)).toEqual([])
  })
})

describe('buildUpdateRows', () => {
  it('lists every typed, open Asset and Debt, Assets by kind first', () => {
    const rows = buildUpdateRows(sample(), TODAY)

    expect(rows.map((r) => r.id)).toEqual(['checking', 'house', 'rental', 'lent', 'unvested', 'mortgage'])
  })

  it('leaves out calculated and closed items', () => {
    const ids = buildUpdateRows(sample(), TODAY).map((r) => r.id)

    expect(ids).not.toContain('broker')
    expect(ids).not.toContain('sold')
  })

  it('shows the last value and its age in days', () => {
    const house = buildUpdateRows(sample(), TODAY).find((r) => r.id === 'house')!

    expect(house.lastValue).toBe(500000)
    expect(house.lastDate).toBe('2025-06-01')
    expect(house.ageDays).toBe(30)
  })

  it('marks an item with no Valuation', () => {
    const input = sample()
    input.assets.push(other('car', AssetKind.Vehicle, 'Sample car'))

    const car = buildUpdateRows(input, TODAY).find((r) => r.id === 'car')!

    expect(car.lastValue).toBeNull()
    expect(car.ageDays).toBeNull()
  })
})
