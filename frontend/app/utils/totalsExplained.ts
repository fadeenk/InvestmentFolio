import { ASSET_KIND_GROUP_LABELS, KIND_ORDER } from '@/utils/assetKinds'
import type { AssetLine, NetWorthSnapshot } from '@/utils/netWorth'

export interface TotalExplained {
  includes: string[]
  excludes: string[]
}

/** "Cash accounts (2)" for each kind among the lines, in the order of the kinds. */
function kindCounts(lines: readonly AssetLine[]): string[] {
  const counts = new Map<string, number>()
  for (const line of lines) counts.set(line.asset.kind, (counts.get(line.asset.kind) ?? 0) + 1)
  return KIND_ORDER.filter((k) => counts.has(k)).map((k) => `${ASSET_KIND_GROUP_LABELS[k]} (${counts.get(k)})`)
}

/** What Net worth and Investable assets count, from the open items of the snapshot. */
export function explainTotals(snapshot: Pick<NetWorthSnapshot, 'assets' | 'debts'>): { netWorth: TotalExplained; investable: TotalExplained } {
  const open = snapshot.assets.filter((l) => !l.isClosed)
  const counted = open.filter((l) => !l.belowTotal)
  const below = open.filter((l) => l.belowTotal)
  const openDebts = snapshot.debts.filter((l) => !l.isClosed).length
  const closed = snapshot.assets.length - open.length + (snapshot.debts.length - openDebts)

  const shared: string[] = []
  if (below.length > 0) shared.push(`Items under the total: ${below.map((l) => l.asset.displayName).join(', ')}`)
  if (closed > 0) shared.push(`Closed items (${closed})`)

  const netWorthIncludes = kindCounts(counted)
  if (openDebts > 0) netWorthIncludes.push(`Minus Debts (${openDebts})`)

  const notInvestable = counted.filter((l) => !l.asset.investable).map((l) => l.asset.displayName)
  const investableExcludes = notInvestable.length > 0 ? [`Not investable: ${notInvestable.join(', ')}`] : []
  if (openDebts > 0) investableExcludes.push('Debts (not subtracted)')

  return {
    netWorth: { includes: netWorthIncludes, excludes: shared },
    investable: { includes: kindCounts(counted.filter((l) => l.asset.investable)), excludes: [...investableExcludes, ...shared] },
  }
}
