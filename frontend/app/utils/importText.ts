// The words of the bank files on the Update page.

import type { PriceCheck } from '@/stores/import.store'
import { formatCurrency } from '@/utils/format'
import type { FilePlan, FundMove } from '@/utils/importPlan'

export function plural(n: number, one: string, more = `${one}s`): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : more}`
}

/** What a file brings, one part for each fact. */
export function fileCounts(file: Pick<FilePlan, 'added' | 'inApp' | 'inOtherFile' | 'rowErrors' | 'leftOut'>): string[] {
  const parts = [file.added.length === 0 ? 'No new records' : plural(file.added.length, 'new record')]
  if (file.inApp > 0) parts.push(`${file.inApp.toLocaleString('en-US')} already in the app`)
  if (file.inOtherFile > 0) parts.push(`${file.inOtherFile.toLocaleString('en-US')} in another file here`)
  if (file.rowErrors.length > 0) parts.push(`${plural(file.rowErrors.length, 'row')} with an error`)
  if (file.leftOut > 0) parts.push(`${plural(file.leftOut, 'row')} left out`)
  return parts
}

/** What stops the save for a file, or null. */
export function waitText(file: Pick<FilePlan, 'name' | 'state' | 'unanswered'>): string | null {
  if (file.state === 'needs-account') return `${file.name} needs an account.`
  if (file.state !== 'needs-ticker') return null
  const [first, ...rest] = file.unanswered
  return rest.length === 0 ? `${file.name} needs the ticker of ${first}.` : `${file.name} needs the tickers of ${rest.length + 1} funds.`
}

/** Before the save, or after it. */
export function moveText(move: FundMove, isDone: boolean): string {
  const target = move.ticker ?? 'the fund name'
  const records = plural(move.count, 'saved record')
  if (isDone) return `${records} of ${move.name} moved to ${target}.`
  return `${records} of ${move.name} ${move.count === 1 ? 'moves' : 'move'} to ${target}. The share count stays the same.`
}

/** How the price of a typed ticker fits the share price in the file. */
export function checkText(check: PriceCheck, formatDate: (day: string) => string): { text: string; isWarning: boolean } {
  const { ticker, close, filePrice } = check
  if (check.state === 'reading') return { text: `Checking the price of ${ticker}…`, isWarning: false }
  if (check.state === 'unlisted') return { text: `Yahoo does not list ${ticker}, so the fund would get no price. Check the ticker.`, isWarning: true }
  if (check.state === 'unknown' || !close) return { text: `The price of ${ticker} could not be checked now.`, isWarning: false }
  const prices = `${ticker} closed at ${formatCurrency(close.close)} on ${formatDate(close.date)}, and the file says ${formatCurrency(filePrice.price)}.`
  return check.state === 'far' ? { text: `Check the ticker. ${prices}`, isWarning: true } : { text: prices, isWarning: false }
}
