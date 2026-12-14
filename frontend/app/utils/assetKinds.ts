import { AssetKind, ValuationMode } from '@/types/enums'
import type { Account, AccountKind, Asset } from '@/types/vault'

export const ACCOUNT_KINDS: readonly AccountKind[] = [AssetKind.Investment, AssetKind.Cash, AssetKind.Crypto]

/** Kinds the user adds on the Net worth page. Account kinds are added in Settings. */
export const OTHER_KINDS: readonly Exclude<AssetKind, AccountKind>[] = [
  AssetKind.Property,
  AssetKind.Vehicle,
  AssetKind.PreciousMetals,
  AssetKind.PrivateInvestment,
  AssetKind.LentOut,
  AssetKind.UnvestedStock,
]

/** Display order of kinds in lists. */
export const KIND_ORDER: readonly AssetKind[] = [...ACCOUNT_KINDS, ...OTHER_KINDS]

export const ASSET_KIND_LABELS: Record<AssetKind, string> = {
  [AssetKind.Investment]: 'Investment account',
  [AssetKind.Cash]: 'Cash account',
  [AssetKind.Crypto]: 'Crypto account',
  [AssetKind.Property]: 'Property',
  [AssetKind.Vehicle]: 'Vehicle',
  [AssetKind.PreciousMetals]: 'Precious metals',
  [AssetKind.PrivateInvestment]: 'Private investment',
  [AssetKind.LentOut]: 'Money lent out',
  [AssetKind.UnvestedStock]: 'Unvested stock',
}

/** Titles of the kind sections on the Net worth page. */
export const ASSET_KIND_GROUP_LABELS: Record<AssetKind, string> = {
  [AssetKind.Investment]: 'Investment accounts',
  [AssetKind.Cash]: 'Cash accounts',
  [AssetKind.Crypto]: 'Crypto accounts',
  [AssetKind.Property]: 'Property',
  [AssetKind.Vehicle]: 'Vehicles',
  [AssetKind.PreciousMetals]: 'Precious metals',
  [AssetKind.PrivateInvestment]: 'Private investments',
  [AssetKind.LentOut]: 'Money lent out',
  [AssetKind.UnvestedStock]: 'Unvested stock',
}

export function isAccountKind(kind: AssetKind): kind is AccountKind {
  return (ACCOUNT_KINDS as readonly AssetKind[]).includes(kind)
}

export function isAccountAsset(asset: Asset): asset is Account {
  return isAccountKind(asset.kind)
}

/** Kinds that are listed under the totals and count in neither total. */
export function isBelowTotalKind(kind: AssetKind): boolean {
  return kind === AssetKind.LentOut || kind === AssetKind.UnvestedStock
}

export function defaultInvestable(kind: AssetKind): boolean {
  switch (kind) {
    case AssetKind.Property:
    case AssetKind.Vehicle:
    case AssetKind.LentOut:
    case AssetKind.UnvestedStock:
      return false
    default:
      return true
  }
}

/** Investment and crypto accounts are calculated from Positions and prices. Every other kind is typed. */
export function defaultValuationMode(kind: AssetKind): ValuationMode {
  return kind === AssetKind.Investment || kind === AssetKind.Crypto ? ValuationMode.Calculated : ValuationMode.Typed
}

/** Kind for an account that has only a tax/functional type (today's Account). */
export function kindForAccountType(isCash: boolean): AccountKind {
  return isCash ? AssetKind.Cash : AssetKind.Investment
}
