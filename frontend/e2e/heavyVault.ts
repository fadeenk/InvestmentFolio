import type { VaultPayload } from '../app/types/vault'

const SECTORS = [
  'technology',
  'healthcare',
  'financial_services',
  'consumer_cyclical',
  'consumer_defensive',
  'industrials',
  'energy',
  'utilities',
  'real_estate',
  'basic_materials',
  'communication_services',
]
const BANKS = ['SCHWAB', 'FIDELITY', 'VANGUARD', 'OTHER']
const ACCOUNT_TYPES = ['BROKERAGE', 'ROTH', 'TRADITIONAL', 'HSA']

function daysAgo(days: number): string {
  const d = new Date()
  d.setDate(d.getDate() - days)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

const SYMBOL_COUNT = 30
const symbols = Array.from({ length: SYMBOL_COUNT }, (_, i) => `SYM${String(i).padStart(2, '0')}`)

/**
 * A made-up vault that is tall and wide on Net worth and Allocation: many Owners, open and closed accounts of every kind,
 * many holdings with long names, debts, jewelry and the other Asset kinds. Every number and name is invented.
 */
export function heavyVault(): Partial<VaultPayload> {
  const owners = Array.from({ length: 4 }, (_, i) => ({ id: `o${i}`, name: `Sample owner with a long name ${i}` }))
  const owner = (i: number) => `o${i % owners.length}`

  const calculated = Array.from({ length: 8 }, (_, i) => ({
    id: `inv-${i}`,
    kind: 'investment',
    displayName: `Sample brokerage account with a very long display name number ${i}`,
    valuationMode: 'calculated',
    ownerId: owner(i),
    bank: BANKS[i % BANKS.length],
    type: ACCOUNT_TYPES[i % ACCOUNT_TYPES.length],
    accountNumber: `10000${i}`,
    currentBalance: 0,
    cashBalance: 0,
    lastUpdatedAt: new Date().toISOString(),
    closedOn: null,
  }))
  const closedAccounts = Array.from({ length: 6 }, (_, i) => ({
    id: `closed-${i}`,
    kind: 'investment',
    displayName: `Closed sample account with a long name ${i}`,
    valuationMode: 'typed',
    ownerId: owner(i),
    bank: 'OTHER',
    type: 'BROKERAGE',
    accountNumber: `20000${i}`,
    closedOn: '2025-01-31',
  }))
  const cashAccounts = Array.from({ length: 4 }, (_, i) => ({
    id: `cash-${i}`,
    kind: 'cash',
    displayName: `Sample savings account ${i}`,
    valuationMode: 'typed',
    ownerId: owner(i),
    bank: 'OTHER',
    type: 'CASH',
    accountNumber: `30000${i}`,
  }))
  const cryptoAccounts = Array.from({ length: 2 }, (_, i) => ({
    id: `crypto-${i}`,
    kind: 'crypto',
    displayName: `Sample crypto wallet ${i}`,
    valuationMode: 'typed',
    ownerId: owner(i),
    bank: 'OTHER',
    type: 'BROKERAGE',
    accountNumber: `40000${i}`,
  }))
  const others = [
    ...Array.from({ length: 4 }, (_, i) => ({
      id: `prop-${i}`,
      kind: 'property',
      displayName: `Sample property number ${i}`,
      ownerId: owner(i),
      sharePct: 50,
    })),
    ...Array.from({ length: 4 }, (_, i) => ({ id: `veh-${i}`, kind: 'vehicle', displayName: `Sample vehicle number ${i}`, ownerId: owner(i) })),
    ...Array.from({ length: 3 }, (_, i) => ({
      id: `priv-${i}`,
      kind: 'private-investment',
      displayName: `Sample startup share number ${i}`,
      ownerId: owner(i),
    })),
    ...Array.from({ length: 3 }, (_, i) => ({ id: `lent-${i}`, kind: 'lent-out', displayName: `Sample loan to a friend ${i}`, ownerId: owner(i) })),
    ...Array.from({ length: 2 }, (_, i) => ({ id: `unv-${i}`, kind: 'unvested-stock', displayName: `Sample unvested stock grant ${i}`, ownerId: owner(i) })),
    ...Array.from({ length: 5 }, (_, i) => ({
      id: `jewel-${i}`,
      kind: 'precious-metals',
      displayName: `Sample jewelry piece number ${i}`,
      investable: false,
      ownerId: owner(i),
      metal: { metal: i % 2 ? 'silver' : 'gold', weight: 5 + i, unit: 'gram', purityPct: 75 },
      purchasedOn: '2020-01-01',
      purchaseCost: 300 + i * 50,
    })),
  ]
  const debts = Array.from({ length: 6 }, (_, i) => ({
    id: `debt-${i}`,
    displayName: `Sample loan with a long descriptive name number ${i}`,
    ownerId: owner(i),
    sharePct: 100,
    linkedAssetId: i < 4 ? `prop-${i}` : null,
    interestRatePct: 3 + i / 4,
    closedOn: i === 5 ? '2025-06-30' : null,
    notes: '',
  }))

  const typedIds = [...closedAccounts, ...cashAccounts, ...cryptoAccounts, ...others].map((a) => a.id)
  const valuations = [
    ...typedIds.flatMap((id, i) => [
      { id: `v1-${id}`, itemId: id, date: daysAgo(400), value: 1000 * (i + 1) },
      { id: `v2-${id}`, itemId: id, date: daysAgo(200), value: 1100 * (i + 1) },
      { id: `v3-${id}`, itemId: id, date: daysAgo(10), value: 1200 * (i + 1) },
    ]),
    ...debts.flatMap((d, i) => [
      { id: `dv1-${d.id}`, itemId: d.id, date: daysAgo(400), value: 20000 * (i + 1) },
      { id: `dv2-${d.id}`, itemId: d.id, date: daysAgo(10), value: 19000 * (i + 1) },
    ]),
  ]

  const positions = symbols.map((symbol, i) => {
    const marketValue = 1000 + i * 137
    return {
      id: `pos-${i}`,
      accountId: calculated[i % calculated.length]!.id,
      symbol,
      assetType: i % 5 === 0 ? 'Stock' : i % 5 === 1 ? 'Mutual Fund' : 'ETF',
      quantity: 10,
      avgCost: marketValue / 12,
      currentPrice: marketValue / 10,
      marketValue,
      unrealizedGainLoss: marketValue / 6,
      unrealizedGainLossPct: 20,
      dayGainLoss: 0,
      dayGainLossPct: 0,
      costBasisMethod: 'FIFO',
      snapshotAt: new Date().toISOString(),
    }
  })
  for (const account of calculated) {
    account.currentBalance = positions.filter((p) => p.accountId === account.id).reduce((sum, p) => sum + p.marketValue, 0)
  }

  const fundData = Object.fromEntries(
    symbols.map((symbol, i) => [
      symbol,
      {
        symbol,
        name: `Sample fund with a very long descriptive name number ${i}`,
        quoteType: i % 5 === 0 ? 'EQUITY' : 'ETF',
        category: i % 3 === 0 ? 'Large Blend' : i % 3 === 1 ? 'Small Value' : 'Foreign Large Blend',
        mix: { stock: 0.8, bond: 0.15, cash: 0.03, other: 0.02 },
        sectors: Object.fromEntries(SECTORS.map((s, k) => [s, k === i % SECTORS.length ? 0.4 : 0.06])),
        holdings: [],
        sector: i % 5 === 0 ? SECTORS[i % SECTORS.length] : null,
        country: 'United States',
        marketCap: 2e11,
        fetchedAt: new Date().toISOString(),
      },
    ]),
  )

  return {
    schemaVersion: 6,
    owners,
    assets: [...calculated, ...closedAccounts, ...cashAccounts, ...cryptoAccounts, ...others],
    debts,
    valuations,
    positions,
    fundData,
  } as unknown as Partial<VaultPayload>
}
