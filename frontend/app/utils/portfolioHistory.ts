import type { BalancePoint } from '~/types/vault'

interface HistoryAccount {
  closedOn: string | null
  balanceHistory?: BalancePoint[]
}

/**
 * Total of the accounts' balance histories, one point per date any account has a point on, from `cutoff` on.
 * Accounts keep points on different dates (stock accounts skip weekends, crypto accounts have daily and weekly points),
 * so each account counts with its newest point on or before the date. An account counts from its first point
 * until the date it closed.
 */
export function sumBalanceHistories(accounts: readonly HistoryAccount[], cutoff: string): { date: string; value: number }[] {
  const histories = accounts
    .map((account) => ({
      closedOn: account.closedOn,
      points: [...(account.balanceHistory ?? [])].sort((a, b) => a.date.localeCompare(b.date)),
      next: 0,
      balance: 0,
    }))
    .filter((h) => h.points.length > 0)

  const dates = new Set<string>()
  for (const h of histories) for (const point of h.points) if (point.date >= cutoff) dates.add(point.date)

  return [...dates]
    .sort((a, b) => a.localeCompare(b))
    .map((date) => {
      let value = 0
      for (const h of histories) {
        while (h.next < h.points.length && h.points[h.next]!.date <= date) h.balance = h.points[h.next++]!.balance
        if (h.next === 0) continue
        if (h.closedOn !== null && date >= h.closedOn) continue
        value += h.balance
      }
      return { date, value: Math.round(value * 100) / 100 }
    })
}
