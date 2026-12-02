import type { Account, VaultPayload } from '@/types/vault'
import { AccountType, AssetKind } from '@/types/enums'
import { isAccountAsset } from '@/utils/assetKinds'

export function maskAccountNumber(accountNumber: string): string {
  const trimmed = accountNumber.trim()
  if (trimmed.length <= 4) {
    return trimmed
  }

  const suffix = trimmed.slice(-4)
  return `****${suffix}`
}

export function isCashAccount(account: Account): boolean {
  return account.type === AccountType.CASH
}

/** The Assets of an account kind (investment, cash, crypto), in file order. */
export function accountsOf(payload: Pick<VaultPayload, 'assets'> | null | undefined): Account[] {
  return (payload?.assets ?? []).filter(isAccountAsset)
}

/** Ids of the crypto accounts. Their records follow the crypto rules (per-wallet LIFO lots, transfers, income). */
export function cryptoAccountIds(payload: Pick<VaultPayload, 'assets'> | null | undefined): Set<string> {
  return new Set(
    accountsOf(payload)
      .filter((a) => a.kind === AssetKind.Crypto)
      .map((a) => a.id),
  )
}
