import { AccountType, AssetKind, AssetType, Bank, CostBasisMethod, ValuationMode } from '~/types/enums'
import type { Account, FundProfile, OtherAsset, Position, Valuation } from '~/types/vault'

export const TODAY = '2026-12-01'

/** An Asset of an account kind. Made-up data only. */
export function account(partial: Partial<Account> & Pick<Account, 'id' | 'displayName'>): Account {
  return {
    kind: AssetKind.Investment,
    ownerId: 'o1',
    sharePct: 100,
    investable: true,
    valuationMode: ValuationMode.Calculated,
    currency: 'USD',
    closedOn: null,
    notes: '',
    bank: Bank.OTHER,
    type: AccountType.BROKERAGE,
    accountNumber: '',
    currentBalance: 0,
    cashBalance: 0,
    lastUpdatedAt: `${TODAY}T08:00:00.000Z`,
    ...partial,
  }
}

/** An Asset that is not an account. */
export function otherAsset(partial: Partial<OtherAsset> & Pick<OtherAsset, 'id' | 'displayName' | 'kind'>): OtherAsset {
  return {
    ownerId: 'o1',
    sharePct: 100,
    investable: false,
    valuationMode: ValuationMode.Typed,
    currency: 'USD',
    closedOn: null,
    notes: '',
    ...partial,
  }
}

export function position(accountId: string, symbol: string, marketValue: number, assetType: AssetType = AssetType.ETF): Position {
  return {
    id: `${accountId}-${symbol}`,
    accountId,
    symbol,
    assetType,
    quantity: 10,
    avgCost: 1,
    currentPrice: marketValue / 10,
    marketValue,
    unrealizedGainLoss: 0,
    unrealizedGainLossPct: 0,
    dayGainLoss: 0,
    dayGainLossPct: 0,
    costBasisMethod: CostBasisMethod.FIFO,
    snapshotAt: `${TODAY}T08:00:00.000Z`,
  }
}

export function valuation(itemId: string, value: number, date = '2026-11-01'): Valuation {
  return { id: `${itemId}-${date}`, itemId, date, value }
}

export function profile(partial: Partial<FundProfile> & Pick<FundProfile, 'symbol'>): FundProfile {
  return {
    name: null,
    quoteType: 'ETF',
    category: null,
    mix: null,
    sectors: {},
    holdings: [],
    sector: null,
    country: null,
    marketCap: null,
    fetchedAt: '2026-11-30T10:00:00.000Z',
    ...partial,
  }
}

export function profiles(list: FundProfile[]): Record<string, FundProfile> {
  return Object.fromEntries(list.map((p) => [p.symbol, p]))
}
