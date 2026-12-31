// ─────────────────────────────────────────────────────────────────────────────
// utils/cryptoLedger.ts
//
// Tax lots, sales, income, Positions and balance history for the crypto
// accounts. Pure: it reads the payload and returns new records.
//
// Rules (docs/superpowers/specs/2026-12-01-net-worth-design.md, section 11):
//   • Tax lots are kept per wallet (one crypto account is one wallet) and per coin.
//     A sale uses the newest lot first (LIFO).
//   • A Buy opens a lot. A coin-for-coin trade is a linked Sell and Buy at USD value.
//   • Staking, Earn, Airdrop and Mining are income at their USD value and open a lot.
//   • A TRANSFER_OUT and a TRANSFER_IN with the same linkId move the lots and their
//     cost to the other wallet, with no gain. The coins that the network fee took
//     (out quantity minus in quantity) are sold at the out price.
//   • A linked pair of two different coins is a coin migration (MATIC to POL): every lot
//     moves to the new coin with its date and cost, its quantity scaled by in ÷ out.
//   • A TRANSFER_OUT with no partner leaves the user's wallets: its lots go, with no gain.
//     A TRANSFER_IN with no partner is a purchase at its price.
//   • Crypto is left out of the wash-sale check, so every lot has isWashSale false.
// ─────────────────────────────────────────────────────────────────────────────

import { AssetType, CRYPTO_INCOME_TYPES, CostBasisMethod, TransactionType } from '@/types/enums'
import type { CryptoIncomeType } from '@/types/enums'
import { TermType } from '@/types/vault'
import type { BalancePoint, CashReading, ClosedLot, IncomeRecord, Position, TaxLot, Transaction, VaultPayload } from '@/types/vault'
import { accountsOf, cryptoAccountIds } from '@/utils/accounts'
import { createCashReader, readingsOf } from '@/utils/cashReadings'
import { buildPriceLookup } from '@/utils/cryptoPrices'
import type { PriceLookup } from '@/utils/cryptoPrices'
import { addDays, daysBetween, todayISO } from '@/utils/netWorth'

/** Quantities below this are treated as zero (floating-point dust). */
const EPS = 1e-10

export interface LedgerWarning {
  transactionId: string
  kind: 'missing-lots' | 'extra-coins'
  message: string
}

export interface CryptoLedgerResult {
  positions: Position[]
  taxLots: TaxLot[]
  closedLots: ClosedLot[]
  income: IncomeRecord[]
  cashByAccount: Map<string, number>
  balanceByAccount: Map<string, number>
  balanceHistoryByAccount: Map<string, BalancePoint[]>
  warnings: LedgerWarning[]
}

interface Lot {
  id: string
  accountId: string
  symbol: string
  openingTransactionId: string
  acquiredDate: string
  acquiredMs: number
  seq: number
  originalQuantity: number
  originalCost: number
  remainingQuantity: number
  remainingCost: number
}

/** A part of a lot that a sale or a transfer took. */
interface Piece {
  openingLotId: string
  openingTransactionId: string
  acquiredDate: string
  acquiredMs: number
  quantity: number
  cost: number
}

const CRYPTO_INCOME = new Set<string>(CRYPTO_INCOME_TYPES)

function toTimestamp(value: string): number {
  const ts = new Date(value).getTime()
  return Number.isFinite(ts) ? ts : 0
}

function round6(value: number): number {
  return Math.round(value * 1e6) / 1e6
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

function roundQty(value: number): number {
  return Math.round(value * 1e10) / 1e10
}

function yearOf(date: string): number {
  return Number(date.slice(0, 4))
}

/** Long term means held more than one year: the sale date is after the first anniversary of the purchase date (29 February counts as 1 March). */
export function isLongTerm(acquiredDate: string, soldDate: string): boolean {
  const [year, month, day] = acquiredDate.slice(0, 10).split('-').map(Number)
  const anniversary = new Date(Date.UTC((year ?? 1970) + 1, (month ?? 1) - 1, day ?? 1)).toISOString().slice(0, 10)
  return soldDate.slice(0, 10) > anniversary
}

function termFor(acquiredDate: string, soldDate: string): TermType {
  return isLongTerm(acquiredDate, soldDate) ? TermType.LONG_TERM : TermType.SHORT_TERM
}

/** Order inside one moment: buys and income, then a transfer out, then its transfer in, then sales. */
function typeRank(type: TransactionType): number {
  if (type === TransactionType.TRANSFER_OUT) return 1
  if (type === TransactionType.TRANSFER_IN) return 2
  if (type === TransactionType.Sell) return 3
  return 0
}

function isHandled(tx: Transaction): boolean {
  return (
    tx.type === TransactionType.Buy ||
    tx.type === TransactionType.Sell ||
    tx.type === TransactionType.TRANSFER_IN ||
    tx.type === TransactionType.TRANSFER_OUT ||
    CRYPTO_INCOME.has(tx.type)
  )
}

interface Link {
  out?: Transaction
  in?: Transaction
}

function indexLinks(transactions: readonly Transaction[]): Map<string, Link> {
  const links = new Map<string, Link>()
  for (const tx of transactions) {
    if (!tx.linkId) continue
    const link = links.get(tx.linkId) ?? {}
    if (tx.type === TransactionType.TRANSFER_OUT) link.out ??= tx
    if (tx.type === TransactionType.TRANSFER_IN) link.in ??= tx
    links.set(tx.linkId, link)
  }
  return links
}

/** A transfer in never counts as earlier than its own transfer out. */
function effectiveTime(tx: Transaction, links: Map<string, Link>): number {
  const own = toTimestamp(tx.date)
  if (tx.type !== TransactionType.TRANSFER_IN || !tx.linkId) return own
  const out = links.get(tx.linkId)?.out
  return out ? Math.max(own, toTimestamp(out.date)) : own
}

export function computeCryptoLedger(payload: VaultPayload, today: string = todayISO()): CryptoLedgerResult {
  const cryptoIds = cryptoAccountIds(payload)
  const prices = buildPriceLookup(payload, today)
  const transactions = payload.transactions.filter((tx) => cryptoIds.has(tx.accountId) && isHandled(tx))
  const links = indexLinks(transactions)
  const times = new Map(transactions.map((tx) => [tx.id, effectiveTime(tx, links)]))

  transactions.sort((a, b) => {
    const byTime = times.get(a.id)! - times.get(b.id)!
    if (byTime !== 0) return byTime
    const byRank = typeRank(a.type) - typeRank(b.type)
    if (byRank !== 0) return byRank
    const byImport = toTimestamp(a.importedAt) - toTimestamp(b.importedAt)
    if (byImport !== 0) return byImport
    return a.id.localeCompare(b.id)
  })

  const allLots: Lot[] = []
  const openByKey = new Map<string, Lot[]>()
  const pendingMoves = new Map<string, Piece[]>()
  const closedDrafts: Omit<ClosedLot, 'id'>[] = []
  const income: IncomeRecord[] = []
  const warnings: LedgerWarning[] = []
  let seq = 0

  const keyOf = (accountId: string, symbol: string): string => `${accountId}::${symbol}`

  function openLot(init: Omit<Lot, 'seq' | 'remainingQuantity' | 'remainingCost'>): void {
    const lot: Lot = { ...init, seq: seq++, remainingQuantity: init.originalQuantity, remainingCost: init.originalCost }
    allLots.push(lot)
    const key = keyOf(lot.accountId, lot.symbol)
    const open = openByKey.get(key) ?? []
    open.push(lot)
    openByKey.set(key, open)
  }

  /** Take `quantity` from the newest lots first. `shortfall` is what the lots could not cover. */
  function takeLots(accountId: string, symbol: string, quantity: number): { pieces: Piece[]; shortfall: number } {
    const key = keyOf(accountId, symbol)
    const open = (openByKey.get(key) ?? []).filter((l) => l.remainingQuantity > EPS)
    open.sort((a, b) => b.acquiredMs - a.acquiredMs || b.seq - a.seq)
    openByKey.set(key, open)

    const pieces: Piece[] = []
    let remaining = quantity
    for (const lot of open) {
      if (remaining <= EPS) break
      const take = Math.min(lot.remainingQuantity, remaining)
      const cost = take >= lot.remainingQuantity - EPS ? lot.remainingCost : (lot.remainingCost * take) / lot.remainingQuantity
      lot.remainingQuantity = take >= lot.remainingQuantity - EPS ? 0 : lot.remainingQuantity - take
      lot.remainingCost = lot.remainingQuantity === 0 ? 0 : lot.remainingCost - cost
      pieces.push({
        openingLotId: lot.id,
        openingTransactionId: lot.openingTransactionId,
        acquiredDate: lot.acquiredDate,
        acquiredMs: lot.acquiredMs,
        quantity: take,
        cost,
      })
      remaining -= take
    }
    return { pieces, shortfall: remaining > EPS ? remaining : 0 }
  }

  function warnShortfall(tx: Transaction, shortfall: number): void {
    warnings.push({
      transactionId: tx.id,
      kind: 'missing-lots',
      message: `${tx.date.slice(0, 10)}: ${roundQty(shortfall)} ${tx.symbol.toUpperCase()} had no tax lot to take from. It counts with a cost of 0.`,
    })
  }

  function closePiece(tx: Transaction, piece: Piece, proceeds: number): void {
    closedDrafts.push({
      accountId: tx.accountId,
      symbol: tx.symbol.toUpperCase(),
      openingLotId: piece.openingLotId,
      openingTransactionId: piece.openingTransactionId,
      closingTransactionId: tx.id,
      acquiredDate: piece.acquiredDate,
      soldDate: tx.date,
      quantity: roundQty(piece.quantity),
      costBasis: round6(piece.cost),
      proceeds: round6(proceeds),
      realizedGainLoss: round6(proceeds - piece.cost),
      termType: termFor(piece.acquiredDate, tx.date),
      taxYear: yearOf(tx.date),
      isWashSale: false,
      washSaleDisallowedLoss: 0,
    })
  }

  /** A piece for coins that had no lot: cost 0, acquired the day it left. */
  function unmatchedPiece(tx: Transaction, quantity: number): Piece {
    return { openingLotId: `unmatched-${tx.id}`, openingTransactionId: tx.id, acquiredDate: tx.date, acquiredMs: toTimestamp(tx.date), quantity, cost: 0 }
  }

  function buyLot(tx: Transaction, symbol: string, cost: number): void {
    openLot({
      id: `lot-${tx.id}`,
      accountId: tx.accountId,
      symbol,
      openingTransactionId: tx.id,
      acquiredDate: tx.date,
      acquiredMs: toTimestamp(tx.date),
      originalQuantity: Math.abs(tx.quantity ?? 0),
      originalCost: cost,
    })
  }

  for (const tx of transactions) {
    const symbol = tx.symbol.toUpperCase()
    const quantity = Math.abs(tx.quantity ?? 0)
    if (!symbol || quantity <= EPS) continue
    const fees = tx.fees || 0

    if (tx.type === TransactionType.Buy) {
      buyLot(tx, symbol, quantity * tx.price + fees)
      continue
    }

    if (CRYPTO_INCOME.has(tx.type)) {
      const amount = quantity * tx.price
      income.push({
        id: `income-${tx.id}`,
        accountId: tx.accountId,
        transactionId: tx.id,
        date: tx.date,
        symbol,
        incomeType: tx.type as CryptoIncomeType,
        amount: round6(amount),
        taxYear: yearOf(tx.date),
      })
      buyLot(tx, symbol, amount)
      continue
    }

    if (tx.type === TransactionType.Sell) {
      const { pieces, shortfall } = takeLots(tx.accountId, symbol, quantity)
      if (shortfall > 0) {
        warnShortfall(tx, shortfall)
        pieces.push(unmatchedPiece(tx, shortfall))
      }
      for (const piece of pieces) {
        const share = piece.quantity / quantity
        closePiece(tx, piece, piece.quantity * tx.price - fees * share)
      }
      continue
    }

    if (tx.type === TransactionType.TRANSFER_OUT) {
      const { pieces, shortfall } = takeLots(tx.accountId, symbol, quantity)
      if (shortfall > 0) {
        warnShortfall(tx, shortfall)
        pieces.push(unmatchedPiece(tx, shortfall))
      }
      const partner = tx.linkId ? links.get(tx.linkId)?.in : undefined
      if (!partner || !tx.linkId) continue // the coins left the user's wallets: no gain

      const partnerQuantity = Math.abs(partner.quantity ?? 0)
      if (partner.symbol.toUpperCase() !== symbol) {
        // A coin migration: every lot moves to the new coin, its quantity scaled by the swap ratio.
        // The last lot takes the remainder, so float drift cannot look like extra coins.
        const ratio = partnerQuantity / quantity
        let left = partnerQuantity
        const scaled = pieces.map((piece, index) => {
          const share = index === pieces.length - 1 ? left : piece.quantity * ratio
          left -= share
          return { ...piece, quantity: share }
        })
        pendingMoves.set(tx.linkId, scaled)
        continue
      }

      const arriving = Math.min(quantity, partnerQuantity)
      const moving: Piece[] = []
      let room = arriving
      for (const piece of pieces) {
        if (room <= EPS) {
          // The network fee took these coins.
          closePiece(tx, piece, piece.quantity * tx.price)
          continue
        }
        if (piece.quantity <= room + EPS) {
          moving.push(piece)
          room -= piece.quantity
          continue
        }
        const keepShare = room / piece.quantity
        moving.push({ ...piece, quantity: room, cost: piece.cost * keepShare })
        const feePiece = { ...piece, quantity: piece.quantity - room, cost: piece.cost * (1 - keepShare) }
        closePiece(tx, feePiece, feePiece.quantity * tx.price)
        room = 0
      }
      pendingMoves.set(tx.linkId, moving)
      continue
    }

    if (tx.type === TransactionType.TRANSFER_IN) {
      const moving = tx.linkId ? pendingMoves.get(tx.linkId) : undefined
      if (!moving || !tx.linkId) {
        buyLot(tx, symbol, quantity * tx.price + fees) // from outside the user's wallets: a purchase
        continue
      }
      pendingMoves.delete(tx.linkId)
      const extra = quantity - moving.reduce((sum, piece) => sum + piece.quantity, 0)
      if (extra > EPS) {
        // More coins arrived than left: the extra coins are a purchase at the price of the record.
        warnings.push({
          transactionId: tx.id,
          kind: 'extra-coins',
          message: `${tx.date.slice(0, 10)}: ${roundQty(extra)} ${symbol} arrived that did not leave the other wallet. They count as a purchase at the price of the record.`,
        })
        openLot({
          id: `lot-${tx.id}-extra`,
          accountId: tx.accountId,
          symbol,
          openingTransactionId: tx.id,
          acquiredDate: tx.date,
          acquiredMs: toTimestamp(tx.date),
          originalQuantity: extra,
          originalCost: extra * tx.price,
        })
      }
      moving.forEach((piece, index) => {
        openLot({
          id: `lot-${tx.id}-${index}`,
          accountId: tx.accountId,
          symbol,
          openingTransactionId: piece.openingTransactionId,
          acquiredDate: piece.acquiredDate,
          acquiredMs: piece.acquiredMs,
          originalQuantity: piece.quantity,
          originalCost: piece.cost,
        })
      })
    }
  }

  const now = new Date().toISOString()
  const taxLots: TaxLot[] = []
  const positions: Position[] = []
  const readings = new Map(accountsOf(payload).flatMap((account) => (cryptoIds.has(account.id) ? [[account.id, readingsOf(account) ?? []] as const] : [])))
  const cashByAccount = new Map([...readings].map(([id, list]) => [id, createCashReader(list, [])(today)]))
  const balanceByAccount = new Map(cashByAccount)

  const lotsByKey = new Map<string, Lot[]>()
  for (const lot of allLots) {
    const key = keyOf(lot.accountId, lot.symbol)
    const list = lotsByKey.get(key) ?? []
    list.push(lot)
    lotsByKey.set(key, list)
  }

  for (const [, lots] of lotsByKey) {
    const first = lots[0]!
    const info = prices.info(first.symbol)
    let openQuantity = 0
    let openCost = 0

    for (const lot of lots) {
      const isOpen = lot.remainingQuantity > EPS
      const daysHeld = Math.max(0, daysBetween(lot.acquiredDate.slice(0, 10), today))
      const unitPrice = lot.originalQuantity > 0 ? lot.originalCost / lot.originalQuantity : 0
      const marketPrice = info.source === 'none' && !info.worthless ? unitPrice : info.price
      const currentValue = isOpen ? lot.remainingQuantity * marketPrice : 0
      const cost = isOpen ? lot.remainingCost : 0
      taxLots.push({
        id: lot.id,
        accountId: lot.accountId,
        symbol: lot.symbol,
        openingTransactionId: lot.openingTransactionId,
        acquiredDate: lot.acquiredDate,
        acquiredPrice: round6(unitPrice),
        originalQuantity: roundQty(lot.originalQuantity),
        remainingQuantity: isOpen ? roundQty(lot.remainingQuantity) : 0,
        costBasis: round2(cost),
        currentValue: round2(currentValue),
        unrealizedGainLoss: round2(currentValue - cost),
        unrealizedGainLossPct: cost > 0 ? round2(((currentValue - cost) / cost) * 100) : 0,
        daysHeld,
        isLongTerm: isLongTerm(lot.acquiredDate, today),
        isOpen,
        isWashSale: false,
        washSaleDisallowedLoss: 0,
        adjustedCostBasis: round2(cost),
      })
      if (isOpen) {
        openQuantity += lot.remainingQuantity
        openCost += lot.remainingCost
      }
    }

    if (openQuantity <= EPS) continue
    const avgCost = openCost / openQuantity
    const currentPrice = info.source === 'none' && !info.worthless ? avgCost : info.price
    const marketValue = openQuantity * currentPrice
    positions.push({
      id: `pos-${first.accountId}-${first.symbol}`,
      accountId: first.accountId,
      symbol: first.symbol,
      assetType: AssetType.Crypto,
      quantity: roundQty(openQuantity),
      avgCost: round6(avgCost),
      currentPrice: round6(currentPrice),
      marketValue: round2(marketValue),
      unrealizedGainLoss: round2(marketValue - openCost),
      unrealizedGainLossPct: openCost > 0 ? round2(((marketValue - openCost) / openCost) * 100) : 0,
      dayGainLoss: 0,
      dayGainLossPct: 0,
      costBasisMethod: CostBasisMethod.LIFO,
      snapshotAt: now,
    })
    balanceByAccount.set(first.accountId, round2((balanceByAccount.get(first.accountId) ?? 0) + round2(marketValue)))
  }

  const closedLots: ClosedLot[] = closedDrafts.map((draft, index) => ({ ...draft, id: `closed-c${index}-${draft.closingTransactionId}` }))

  return {
    positions,
    taxLots,
    closedLots,
    income,
    cashByAccount,
    balanceByAccount,
    balanceHistoryByAccount: buildBalanceHistories(transactions, readings, prices, balanceByAccount, today),
    warnings,
  }
}

/** The coins that a record of a crypto account adds (above 0) or takes away (below 0). */
export function coinsDelta(tx: Transaction): number {
  if (!isHandled(tx)) return 0
  const quantity = Math.abs(tx.quantity ?? 0)
  return tx.type === TransactionType.Sell || tx.type === TransactionType.TRANSFER_OUT ? -quantity : quantity
}

function nextHistoryDay(date: string, dailyFrom: string): string {
  const next = addDays(date, date < dailyFrom ? 7 : 1)
  const yearEnd = `${date.slice(0, 4)}-12-31`
  return date < yearEnd && yearEnd < next ? yearEnd : next
}

function buildBalanceHistories(
  transactions: readonly Transaction[],
  readingsByAccount: ReadonlyMap<string, readonly CashReading[]>,
  prices: PriceLookup,
  balanceByAccount: ReadonlyMap<string, number>,
  today: string,
): Map<string, BalancePoint[]> {
  const result = new Map<string, BalancePoint[]>()
  const dailyFrom = addDays(today, -30)

  for (const [accountId, allReadings] of readingsByAccount) {
    const readings = allReadings.filter(({ date }) => date <= today)
    const cashOn = createCashReader(readings, [])
    const events = transactions
      .filter((tx) => tx.accountId === accountId && tx.symbol)
      .map((tx) => ({ date: tx.date.slice(0, 10), coin: tx.symbol.toUpperCase(), delta: coinsDelta(tx) }))
      .sort((a, b) => a.date.localeCompare(b.date))

    const firstRecord = events[0] && events[0].date <= today ? events[0].date : undefined
    const firstReading = readings[0]?.date
    if (firstRecord === undefined && firstReading === undefined) {
      result.set(accountId, [])
      continue
    }
    const days = new Set(readings.map(({ date }) => date).filter((date) => date < today))
    const addDaysBetween = (from: string, until: string): void => {
      for (let date = from; date < until; date = nextHistoryDay(date, dailyFrom)) days.add(date)
    }
    if (firstReading !== undefined) addDaysBetween(firstReading, firstRecord ?? today)
    if (firstRecord !== undefined) addDaysBetween(firstRecord, today)

    const holdings = new Map<string, number>()
    const history: BalancePoint[] = []
    let next = 0
    for (const date of [...days].sort()) {
      while (next < events.length && events[next]!.date <= date) {
        const event = events[next++]!
        holdings.set(event.coin, (holdings.get(event.coin) ?? 0) + event.delta)
      }
      let value = 0
      for (const [coin, quantity] of holdings) {
        if (quantity > EPS) value += quantity * prices.priceOn(coin, date)
      }
      history.push({ date, balance: round2(value + cashOn(date)) })
    }
    history.push({ date: today, balance: balanceByAccount.get(accountId) ?? 0 })
    result.set(accountId, history)
  }
  return result
}
