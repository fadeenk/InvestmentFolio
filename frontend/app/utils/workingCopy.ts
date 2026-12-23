import type { VaultPayload } from '@/types/vault'

/**
 * Copies every list and record that a calculation changes in place, so the open data stays as it is until the caller
 * takes the results over.
 */
export function workingCopy(p: VaultPayload): VaultPayload {
  const copyAll = <T extends object>(list: readonly T[]): T[] => list.map((item) => ({ ...item }))
  return {
    ...p,
    assets: copyAll(p.assets),
    transactions: copyAll(p.transactions),
    positions: copyAll(p.positions),
    taxLots: copyAll(p.taxLots),
    exchangeConnections: copyAll(p.exchangeConnections),
    priceHistory: { ...p.priceHistory },
    fundData: { ...p.fundData },
    fundOverrides: { ...p.fundOverrides },
  }
}
