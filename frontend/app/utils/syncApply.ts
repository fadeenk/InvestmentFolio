// ─────────────────────────────────────────────────────────────────────────────
// utils/syncApply.ts
//
// Puts the answers of one Sync into a copy of the open data, with one calculation.
// The open data stays as it is until the caller takes the copy over, so a Sync
// changes all of it or nothing.
// ─────────────────────────────────────────────────────────────────────────────

import type { FundProfile, PricePoint, VaultPayload } from '@/types/vault'
import { accountsOf } from '@/utils/accounts'
import { applyConnection, finishCryptoRecords } from '@/utils/exchangeRecords'
import type { ConnectionRead, ConnectionResult } from '@/utils/exchangeRecords'
import { planPrices, unpricedSynced } from '@/utils/pricePlan'
import type { LivePrice, PriceAnswer } from '@/utils/priceReader'
import { applyLivePrices, generateBalanceHistories } from '@/utils/stockBalances'

export interface SyncAnswers {
  /** By Yahoo symbol. */
  prices: ReadonlyMap<string, PriceAnswer>
  /** The first day of each price read that Yahoo answered, by its symbol. Each read goes to today. */
  answeredFrom: ReadonlyMap<string, string>
  connections: readonly ConnectionRead[]
  profiles: Readonly<Record<string, FundProfile>>
}

export interface SyncOutcome {
  /** The parts of the payload that a Sync can change. */
  next: Pick<
    VaultPayload,
    | 'assets'
    | 'transactions'
    | 'positions'
    | 'taxLots'
    | 'closedLots'
    | 'dividends'
    | 'priceHistory'
    | 'priceGaps'
    | 'fundData'
    | 'exchangeConnections'
    | 'lastSyncedAt'
  >
  /** False when only times differ, so nothing has to be saved. */
  isChanged: boolean
  /** By connection ID. Null when the user removed the connection during the Sync. */
  results: Map<string, ConnectionResult | null>
  transfersLinked: number
}

/** The saved closes with the fresh ones in them, both sorted by date. It is the same list when nothing differs. */
export function mergeCloses(saved: PricePoint[], fresh: readonly PricePoint[], whole: boolean): PricePoint[] {
  const first = fresh[0]?.date
  if (first === undefined) return saved
  // Most of a long history is older than what was read, and stays as it is.
  const start = whole ? 0 : saved.findLastIndex((point) => point.date < first) + 1
  const merged = new Map(whole ? [] : saved.slice(start).map((point) => [point.date, point.close]))
  for (const point of fresh) merged.set(point.date, point.close)
  const isSame = start + merged.size === saved.length && saved.slice(start).every((point) => merged.get(point.date) === point.close)
  if (isSame) return saved
  const tail = [...merged].map(([date, close]) => ({ date, close })).sort((a, b) => (a.date < b.date ? -1 : 1))
  return [...saved.slice(0, start), ...tail]
}

/** Copies every list and record that a Sync changes in place. */
function workingCopy(p: VaultPayload): VaultPayload {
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
  }
}

/** What the user can see of a calculation, without the times of the calculation itself. */
function visibleValues(p: VaultPayload): string {
  return JSON.stringify([
    p.positions.map((position) => ({ ...position, snapshotAt: '' })),
    accountsOf(p).map((a) => [a.id, a.currentBalance, a.cashBalance, a.balanceHistory?.at(-1)?.date]),
  ])
}

/** Keep the holes that are still there after Yahoo answered for their days, so the next Sync does not ask again. True when there is a new one. */
function noteGaps(p: VaultPayload, answeredFrom: ReadonlyMap<string, string>, today: string): boolean {
  const gaps = { ...p.priceGaps }
  let isNew = false
  for (const { symbol, hole, held } of planPrices(p, { today }).needs) {
    const from = answeredFrom.get(symbol)
    if (hole === null || from === undefined || from > hole) continue
    // A held symbol with no close at all stays in the plan, so each Sync names it.
    if (held && !p.priceHistory[symbol]?.length) continue
    const known = gaps[symbol]
    if (known?.from === hole && known.askedOn === today) continue
    gaps[symbol] = { from: hole, askedOn: today }
    isNew = true
  }
  if (isNew) p.priceGaps = gaps
  return isNew
}

export function applySync(current: VaultPayload, answers: SyncAnswers, now: string, today: string): SyncOutcome {
  const p = workingCopy(current)
  const live = new Map<string, LivePrice>()
  let isChanged = Object.keys(answers.profiles).length > 0
  Object.assign(p.fundData, answers.profiles)

  for (const [symbol, answer] of answers.prices) {
    if (answer.state !== 'read') continue
    if (answer.live) live.set(symbol, answer.live)
    const saved = p.priceHistory[symbol] ?? []
    const merged = mergeCloses(saved, answer.points, answer.whole)
    if (merged === saved) continue
    p.priceHistory[symbol] = merged
    isChanged = true
  }

  const results = new Map<string, ConnectionResult | null>()
  for (const read of answers.connections) {
    const result = applyConnection(p, read, now)
    results.set(read.connection.id, result)
    if (!result) continue
    p.lastSyncedAt = now
    if (result.added > 0 || result.updated > 0) isChanged = true
  }

  const unpriced = unpricedSynced(p).length
  const transfersLinked = finishCryptoRecords(p)
  applyLivePrices(p, live, today)
  generateBalanceHistories(p, today)
  if (transfersLinked > 0 || unpricedSynced(p).length < unpriced || visibleValues(p) !== visibleValues(current)) isChanged = true
  if (noteGaps(p, answers.answeredFrom, today)) isChanged = true

  const { assets, transactions, positions, taxLots, closedLots, dividends, priceHistory, priceGaps, fundData, exchangeConnections, lastSyncedAt } = p
  return {
    next: {
      assets,
      transactions,
      positions,
      taxLots,
      closedLots,
      dividends,
      priceHistory,
      ...(priceGaps ? { priceGaps } : {}),
      fundData,
      exchangeConnections,
      lastSyncedAt,
    },
    isChanged,
    results,
    transfersLinked,
  }
}
