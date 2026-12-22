// T-bills: the discount is interest, not gain (IRS Publication 550, chapters 1 and 4). Rules and quotes: spec section 20.5.

import { daysBetween } from '@/utils/netWorth'

export function isTreasuryBill(description: string | undefined): boolean {
  return (description ?? '').startsWith('US TREASURY BIL')
}

/** The broker's row for a bill that was paid at maturity. */
export function isMaturedBill(description: string | undefined): boolean {
  return isTreasuryBill(description) && description!.includes('MATURED')
}

/** The due date (YYYY-MM-DD) in a purchase description, for example "... DUE 05/26/26". */
export function billDueDate(description: string | undefined): string | null {
  const match = /\bDUE (\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\b/.exec(description ?? '')
  if (!match) return null
  const [, month, day, year] = match
  const iso = `${year!.length === 2 ? `20${year}` : year}-${month!.padStart(2, '0')}-${day!.padStart(2, '0')}`
  const parsed = new Date(`${iso}T00:00:00Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso ? iso : null
}

export interface BillSale {
  /** Proceeds minus cost. */
  gain: number
  /** Face value minus cost. */
  discount: number
  /** YYYY-MM-DD, like the 2 dates below. */
  acquired: string
  sold: string
  /** Null when no record names the due date. */
  due: string | null
  matured: boolean
}

/** The part of the gain that is interest: all of it at maturity, and up to the discount earned by the day of an earlier sale. */
export function billInterest({ gain, discount, acquired, sold, due, matured }: BillSale): number {
  if (gain <= 0) return 0
  if (matured || (due !== null && sold >= due)) return gain
  if (due === null) return 0
  const earned = (discount * daysBetween(acquired, sold)) / daysBetween(acquired, due)
  return Math.min(gain, Math.max(0, earned))
}
