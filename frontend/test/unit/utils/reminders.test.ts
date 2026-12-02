import { describe, expect, it } from 'vitest'
import { AssetKind, ValuationMode } from '~/types/enums'
import type { Asset, ReminderDays, Valuation } from '~/types/vault'
import { DEFAULT_REMINDER_DAYS, buildReminders, isReminderKind } from '~/utils/reminders'

const TODAY = '2025-07-01'

function asset(id: string, kind: AssetKind, extra: Partial<Asset> = {}): Asset {
  return {
    id,
    kind,
    displayName: `Sample ${id}`,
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

function val(itemId: string, date: string): Valuation {
  return { id: `${itemId}-${date}`, itemId, date, value: 1 }
}

describe('DEFAULT_REMINDER_DAYS', () => {
  it('reminds property after 90 days and a vehicle after 180', () => {
    expect(DEFAULT_REMINDER_DAYS).toEqual({ property: 90, vehicle: 180, 'private-investment': 180, 'lent-out': 90 })
  })

  it('knows which kinds have a reminder', () => {
    expect(isReminderKind(AssetKind.Property)).toBe(true)
    expect(isReminderKind(AssetKind.Cash)).toBe(false)
    expect(isReminderKind(AssetKind.PreciousMetals)).toBe(false)
  })
})

describe('buildReminders', () => {
  it('lists a property whose value is older than 90 days, and not one that is 90 days old', () => {
    const assets = [asset('old', AssetKind.Property), asset('edge', AssetKind.Property)]
    // 2025-04-02 is 90 days before 2025-07-01; 2025-04-01 is 91 days.
    const valuations = [val('old', '2025-04-01'), val('edge', '2025-04-02')]

    const reminders = buildReminders({ assets, valuations }, DEFAULT_REMINDER_DAYS, TODAY)

    expect(reminders.map((r) => r.assetId)).toEqual(['old'])
    expect(reminders[0]).toMatchObject({ name: 'Sample old', kindLabel: 'Property', limitDays: 90, lastDate: '2025-04-01', ageDays: 91 })
  })

  it('uses 180 days for a vehicle', () => {
    const assets = [asset('car1', AssetKind.Vehicle), asset('car2', AssetKind.Vehicle)]
    // 2025-01-02 is 180 days before 2025-07-01.
    const valuations = [val('car1', '2025-01-02'), val('car2', '2025-01-01')]

    expect(buildReminders({ assets, valuations }, DEFAULT_REMINDER_DAYS, TODAY).map((r) => r.assetId)).toEqual(['car2'])
  })

  it('uses the newest value of an item', () => {
    const assets = [asset('house', AssetKind.Property)]
    const valuations = [val('house', '2024-01-01'), val('house', '2025-06-15')]

    expect(buildReminders({ assets, valuations }, DEFAULT_REMINDER_DAYS, TODAY)).toEqual([])
  })

  it('reminds for an item that has no value yet', () => {
    const reminders = buildReminders({ assets: [asset('startup', AssetKind.PrivateInvestment)], valuations: [] }, DEFAULT_REMINDER_DAYS, TODAY)

    expect(reminders).toEqual([expect.objectContaining({ assetId: 'startup', lastDate: null, ageDays: null, limitDays: 180 })])
  })

  it('covers money lent out but not other kinds', () => {
    const assets = [
      asset('loan', AssetKind.LentOut),
      asset('stock', AssetKind.UnvestedStock),
      asset('gold', AssetKind.PreciousMetals),
      asset('cash', AssetKind.Cash),
    ]
    const valuations = assets.map((a) => val(a.id, '2020-01-01'))

    expect(buildReminders({ assets, valuations }, DEFAULT_REMINDER_DAYS, TODAY).map((r) => r.assetId)).toEqual(['loan'])
  })

  it('skips a closed Asset and an Asset that is calculated', () => {
    const assets = [
      asset('sold', AssetKind.Property, { closedOn: '2024-12-31' }),
      asset('priced', AssetKind.Property, { valuationMode: ValuationMode.Calculated }),
    ]
    const valuations = [val('sold', '2020-01-01'), val('priced', '2020-01-01')]

    expect(buildReminders({ assets, valuations }, DEFAULT_REMINDER_DAYS, TODAY)).toEqual([])
  })

  it('turns a reminder off with 0 days', () => {
    const days: ReminderDays = { ...DEFAULT_REMINDER_DAYS, property: 0 }
    const reminders = buildReminders({ assets: [asset('house', AssetKind.Property)], valuations: [val('house', '2020-01-01')] }, days, TODAY)

    expect(reminders).toEqual([])
  })

  it('lists an item with no value first, then the oldest', () => {
    const assets = [asset('b', AssetKind.Property), asset('a', AssetKind.Property), asset('none', AssetKind.Property)]
    const valuations = [val('a', '2024-01-01'), val('b', '2025-01-01')]

    expect(buildReminders({ assets, valuations }, DEFAULT_REMINDER_DAYS, TODAY).map((r) => r.assetId)).toEqual(['none', 'a', 'b'])
  })
})
