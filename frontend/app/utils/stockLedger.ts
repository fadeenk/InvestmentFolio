// ─────────────────────────────────────────────────────────────────────────────
// utils/stockLedger.ts
//
// Tax lots, sales, income, Positions and cash of the stock accounts. Pure: it
// reads the payload and returns new records. utils/ledger.ts writes them.
//
// Rules (docs/superpowers/specs/2026-12-01-net-worth-design.md, section 20):
//   • A sale uses the oldest lot first (FIFO) and records each lot it took from.
//   • The discount of a T-bill is interest, not gain (utils/treasuryBills.ts).
//   • A security transfer moves shares with no cost and no gain. Its lot has
//     `costMissing` until the user types the cost.
//   • A Position keeps its last price and day change until a newer price is read.
// ─────────────────────────────────────────────────────────────────────────────

import { AssetType, CostBasisMethod, TransactionType } from '@/types/enums'
import { TermType } from '@/types/vault'
import type { ClosedLot, IncomeRecord, Position, TaxLot, Transaction, VaultPayload } from '@/types/vault'
import { cryptoAccountIds } from '@/utils/accounts'
import { daysBetween, localDate, todayISO } from '@/utils/netWorth'
import { positionCost, positionGain } from '@/utils/positionCost'
import { billDueDate, billInterest, isMaturedBill, isTreasuryBill } from '@/utils/treasuryBills'

/** Quantities below this are treated as zero (floating-point dust). */
const EPS = 5e-7

const LONG_TERM_DAYS = 366

/** A question about shares that a broker moved. Positions asks it. */
export interface TransferCheck {
  transactionId: string
  /** `same-shares`: the account already held as many from purchases. `left-account`: an older build counted shares that left as shares that arrived. */
  kind: 'same-shares' | 'left-account'
  accountId: string
  symbol: string
  date: string // YYYY-MM-DD
  quantity: number
  /** Shares the account held from purchases on that date. */
  heldQuantity: number
}

export interface StockLedgerResult {
  positions: Position[]
  taxLots: TaxLot[]
  closedLots: ClosedLot[]
  income: IncomeRecord[]
  /** Cash by account id. Its keys are the accounts that have records. */
  cashByAccount: Map<string, number>
  checks: TransferCheck[]
}

/** A lot while the records are read. Costs are not rounded until the end, so partial sales lose no cents. */
interface Lot {
  openingTransactionId: string
  fromPurchase: boolean
  acquired: string // YYYY-MM-DD
  acquiredDate: string
  acquiredPrice: number
  originalQuantity: number
  quantity: number
  cost: number
  costMissing: boolean
}

interface Holding {
  accountId: string
  symbol: string
  assetType: AssetType
  lots: Lot[]
}

/** A part of a lot that a sale or a transfer took. */
type Piece = Pick<Lot, 'openingTransactionId' | 'acquired' | 'acquiredDate' | 'quantity' | 'cost' | 'costMissing'>

function roundCurrency(value: number): number {
  // Adding 0 turns a rounded -0 into 0, so a balance that nets to nothing does not show as "-$0.00".
  return Math.round(value * 100) / 100 + 0
}

/** Fund shares have up to 3 decimals (a fee sale of 0.037), so a quantity keeps 6, not the 2 of a dollar amount. */
function roundQuantity(value: number): number {
  return Math.round(value * 1e6) / 1e6
}

function percent(part: number, whole: number): number {
  return whole > 0 ? roundCurrency((part / whole) * 100) : 0
}

function dayOf(tx: Transaction): string {
  return localDate(tx.date, '1970-01-01')
}

/** True for a record that moves shares between brokers. A transfer with no marker or no quantity moves cash. */
export function isSecurityTransfer(tx: Transaction): boolean {
  return Boolean(tx.securityTransfer && tx.quantity) && (tx.type === TransactionType.TRANSFER_IN || tx.type === TransactionType.TRANSFER_OUT)
}

export function transactionCashDelta(tx: Transaction): number {
  if (tx.type === TransactionType.Split) return 0

  const fees = tx.fees || 0
  if (isSecurityTransfer(tx)) return 0 - fees

  const quantity = tx.quantity ?? 0
  const gross = quantity === 0 ? tx.price : quantity * tx.price

  switch (tx.type) {
    case TransactionType.Sell:
      return gross - fees
    case TransactionType.Dividend:
    case TransactionType.Interest:
    case TransactionType.DEPOSIT:
    case TransactionType.TRANSFER_IN:
      return gross
    case TransactionType.Buy:
    case TransactionType.WITHDRAWAL:
    case TransactionType.TRANSFER_OUT:
      return -(gross + fees)
    default:
      return 0
  }
}

/** The shares that a record of a stock account adds (above 0) or takes away (below 0). */
export function sharesDelta(tx: Transaction): number {
  const quantity = Math.abs(tx.quantity ?? 0)
  if (tx.type === TransactionType.Buy) return quantity
  if (tx.type === TransactionType.Sell) return -quantity
  if (!isSecurityTransfer(tx)) return 0
  if (tx.type === TransactionType.TRANSFER_OUT) return -quantity
  return tx.securityTransfer!.sameShares === true ? 0 : quantity
}

/** Records of one date: what adds cash or shares goes first, so a sale never runs before its buy, whatever the import order. */
function sameDayRank(tx: Transaction): number {
  if (isSecurityTransfer(tx)) return tx.type === TransactionType.TRANSFER_IN ? 1 : 2
  switch (tx.type) {
    case TransactionType.DEPOSIT:
    case TransactionType.TRANSFER_IN:
    case TransactionType.Buy:
      return 0
    case TransactionType.Sell:
    case TransactionType.WITHDRAWAL:
    case TransactionType.TRANSFER_OUT:
      return 2
    default:
      return 1
  }
}

/** Records that are equal in all 3 keep the order of the file they came from. */
function transactionOrder(a: Transaction, b: Transaction): number {
  return dayOf(a).localeCompare(dayOf(b)) || sameDayRank(a) - sameDayRank(b) || (a.importedAt ?? '').localeCompare(b.importedAt ?? '')
}

function openLot(tx: Transaction, quantity: number): Lot {
  const transfer = isSecurityTransfer(tx) ? tx.securityTransfer! : null
  const cost = transfer ? (transfer.costBasis ?? 0) : quantity * tx.price + (tx.fees || 0)
  const day = dayOf(tx)
  const typedDay = transfer?.acquiredOn && transfer.acquiredOn <= day ? transfer.acquiredOn : null
  return {
    openingTransactionId: tx.id,
    fromPurchase: !transfer,
    acquired: typedDay ?? day,
    acquiredDate: typedDay ?? tx.date,
    acquiredPrice: transfer ? cost / quantity : tx.price,
    originalQuantity: quantity,
    quantity,
    cost,
    costMissing: transfer !== null && transfer.costBasis === null,
  }
}

/** Take shares from the oldest lots. Shares that no lot holds are left out. */
function takeShares(lots: Lot[], quantity: number): Piece[] {
  const pieces: Piece[] = []
  let left = quantity
  // The sort keeps the order of lots with the same date, so the lot that was read first goes first.
  for (const lot of [...lots].sort((a, b) => a.acquired.localeCompare(b.acquired))) {
    if (left <= EPS) break
    if (lot.quantity <= EPS) continue
    const taken = Math.min(lot.quantity, left)
    const cost = taken === lot.quantity ? lot.cost : (lot.cost * taken) / lot.quantity
    pieces.push({ ...lot, quantity: taken, cost })
    lot.quantity = roundQuantity(lot.quantity - taken)
    lot.cost = lot.quantity <= EPS ? 0 : lot.cost - cost
    left -= taken
  }
  return pieces
}

/** The symbols that are bills, each with its due date: from a purchase description, or else the day it matured. */
function indexBills(transactions: readonly Transaction[]): Map<string, string | null> {
  const bills = new Map<string, string | null>()
  const matured = new Map<string, string>()
  for (const tx of transactions) {
    if (!isTreasuryBill(tx.description)) continue
    const symbol = (tx.symbol ?? '').toUpperCase()
    bills.set(symbol, billDueDate(tx.description) ?? bills.get(symbol) ?? null)
    if (isMaturedBill(tx.description)) matured.set(symbol, dayOf(tx))
  }
  for (const [symbol, date] of matured) bills.set(symbol, bills.get(symbol) ?? date)
  return bills
}

type ClosedDraft = Omit<ClosedLot, 'id'>

function closeLot(holding: Holding, sale: Transaction, piece: Piece, bills: ReadonlyMap<string, string | null>): ClosedDraft {
  const sold = dayOf(sale)
  const soldQuantity = Math.abs(sale.quantity ?? 0)
  const proceeds = roundCurrency(sale.price * piece.quantity - ((sale.fees || 0) * piece.quantity) / soldQuantity)
  const costBasis = roundCurrency(piece.cost)
  const gain = piece.costMissing ? 0 : roundCurrency(proceeds - costBasis)
  const interest =
    bills.has(holding.symbol) && !piece.costMissing
      ? roundCurrency(
          billInterest({
            gain,
            discount: piece.quantity - piece.cost,
            acquired: piece.acquired,
            sold,
            due: bills.get(holding.symbol) ?? null,
            matured: isMaturedBill(sale.description),
          }),
        )
      : 0
  return {
    accountId: holding.accountId,
    symbol: holding.symbol,
    openingLotId: `lot-${piece.openingTransactionId}`,
    openingTransactionId: piece.openingTransactionId,
    closingTransactionId: sale.id,
    acquiredDate: piece.acquiredDate,
    soldDate: sale.date,
    quantity: roundQuantity(piece.quantity),
    costBasis,
    proceeds,
    realizedGainLoss: roundCurrency(gain - interest),
    termType: daysBetween(piece.acquired, sold) >= LONG_TERM_DAYS ? TermType.LONG_TERM : TermType.SHORT_TERM,
    taxYear: Number(sold.slice(0, 4)),
    isWashSale: false,
    washSaleDisallowedLoss: 0,
    ...(piece.costMissing ? { costMissing: true } : {}),
    ...(interest > 0 ? { interest } : {}),
  }
}

function incomeRecord(tx: Transaction, symbol: string | null, incomeType: IncomeRecord['incomeType'], amount: number): IncomeRecord {
  return {
    id: `income-${tx.id}`,
    accountId: tx.accountId,
    transactionId: tx.id,
    date: tx.date,
    symbol,
    incomeType,
    amount,
    taxYear: Number(dayOf(tx).slice(0, 4)),
  }
}

interface Price {
  price: number
  pricedOn?: string
  dayChangePerShare: number
  dayChangePct: number
}

/** The price a Position already has. Its market value holds more decimals than its price, which is rounded to cents. */
function positionPrice(position: Position): number {
  return position.quantity >= 1 ? position.marketValue / position.quantity : position.currentPrice
}

/** Finds the price of a holding: the one its last Position had, unless the price history has a newer close. */
function priceReader(payload: VaultPayload, isStock: (accountId: string) => boolean): (holding: Holding, avgCost: number) => Price {
  const saved = new Map<string, Position>()
  const savedBySymbol = new Map<string, Position>()
  for (const position of payload.positions) {
    if (!isStock(position.accountId) || !position.pricedOn || position.quantity <= 0) continue
    const symbol = position.symbol.toUpperCase()
    const key = `${position.accountId}::${symbol}`
    if (position.snapshotAt >= (saved.get(key)?.snapshotAt ?? '')) saved.set(key, position)
    if (position.pricedOn >= (savedBySymbol.get(symbol)?.pricedOn ?? '')) savedBySymbol.set(symbol, position)
  }

  return ({ accountId, symbol, assetType }, avgCost) => {
    if (assetType === AssetType.CashEquivalent) return { price: 1, dayChangePerShare: 0, dayChangePct: 0 }

    const close = payload.priceHistory[symbol]?.at(-1)
    const position = saved.get(`${accountId}::${symbol}`) ?? savedBySymbol.get(symbol)
    if (typeof close?.close === 'number' && close.date > (position?.pricedOn ?? '')) {
      return { price: close.close, pricedOn: close.date, dayChangePerShare: 0, dayChangePct: 0 }
    }
    if (!position) return { price: avgCost, dayChangePerShare: 0, dayChangePct: 0 }
    return {
      price: positionPrice(position),
      pricedOn: position.pricedOn,
      dayChangePerShare: position.dayGainLoss / position.quantity,
      dayChangePct: position.dayGainLossPct,
    }
  }
}

function buildPosition(holding: Holding, priceOf: ReturnType<typeof priceReader>, now: string): Position | null {
  let quantity = 0
  let missing = 0
  let cost = 0
  for (const lot of holding.lots) {
    quantity += lot.quantity
    if (lot.costMissing) missing += lot.quantity
    else cost += lot.cost
  }
  quantity = roundQuantity(quantity)
  missing = roundQuantity(missing)
  if (quantity <= EPS) return null

  const known = quantity - missing
  const avgCost = known > EPS ? cost / known : 0
  const { price, pricedOn, dayChangePerShare, dayChangePct } = priceOf(holding, avgCost)
  const position: Position = {
    id: `pos-${holding.accountId}-${holding.symbol}`,
    accountId: holding.accountId,
    symbol: holding.symbol,
    assetType: holding.assetType,
    quantity,
    avgCost: roundCurrency(avgCost),
    costBasis: roundCurrency(cost),
    ...(missing > EPS ? { costMissingQuantity: missing } : {}),
    currentPrice: roundCurrency(price),
    ...(pricedOn ? { pricedOn } : {}),
    marketValue: roundCurrency(quantity * price),
    unrealizedGainLoss: 0,
    unrealizedGainLossPct: 0,
    dayGainLoss: roundCurrency(dayChangePerShare * quantity),
    dayGainLossPct: dayChangePct,
    costBasisMethod: CostBasisMethod.FIFO,
    snapshotAt: now,
  }
  position.unrealizedGainLoss = roundCurrency(positionGain(position, price))
  position.unrealizedGainLossPct = percent(position.unrealizedGainLoss, positionCost(position))
  return position
}

/** Give each open lot its value at the price of its Position, and its age. */
function valueLots(lots: readonly TaxLot[], positions: readonly Position[], today: string): void {
  const prices = new Map(positions.map((p) => [`${p.accountId}::${p.symbol.toUpperCase()}`, positionPrice(p)]))
  for (const lot of lots) {
    lot.daysHeld = Math.max(0, daysBetween(localDate(lot.acquiredDate, today), today))
    lot.isLongTerm = lot.daysHeld >= LONG_TERM_DAYS
    const price = prices.get(`${lot.accountId}::${lot.symbol.toUpperCase()}`)
    if (!lot.isOpen || price === undefined) continue
    lot.currentValue = roundCurrency(lot.remainingQuantity * price)
    lot.unrealizedGainLoss = lot.costMissing ? 0 : roundCurrency(lot.currentValue - lot.adjustedCostBasis)
    lot.unrealizedGainLossPct = percent(lot.unrealizedGainLoss, lot.adjustedCostBasis)
  }
}

function buildLot(holding: Holding, lot: Lot): TaxLot {
  const isOpen = lot.quantity > EPS
  const cost = isOpen ? roundCurrency(lot.cost) : 0
  return {
    id: `lot-${lot.openingTransactionId}`,
    accountId: holding.accountId,
    symbol: holding.symbol,
    openingTransactionId: lot.openingTransactionId,
    acquiredDate: lot.acquiredDate,
    acquiredPrice: lot.acquiredPrice,
    originalQuantity: lot.originalQuantity,
    remainingQuantity: isOpen ? lot.quantity : 0,
    costBasis: cost,
    currentValue: 0,
    unrealizedGainLoss: 0,
    unrealizedGainLossPct: 0,
    daysHeld: 0,
    isLongTerm: false,
    isOpen,
    isWashSale: false,
    washSaleDisallowedLoss: 0,
    adjustedCostBasis: cost,
    ...(lot.costMissing ? { costMissing: true } : {}),
  }
}

/** What to ask about a transfer in, given the lots the account holds before it. */
function checkTransfer(tx: Transaction, holding: Holding): TransferCheck | null {
  if (tx.type !== TransactionType.TRANSFER_IN || tx.securityTransfer!.sameShares !== null) return null
  const quantity = Math.abs(tx.quantity!)
  const heldQuantity = roundQuantity(holding.lots.reduce((sum, lot) => sum + (lot.fromPurchase ? lot.quantity : 0), 0))
  const kind = tx.quantity! < 0 ? 'left-account' : 'same-shares'
  if (kind === 'same-shares' && heldQuantity < quantity - EPS) return null
  return { transactionId: tx.id, kind, accountId: tx.accountId, symbol: holding.symbol, date: dayOf(tx), quantity, heldQuantity }
}

/**
 * The symbols that are worth $1 a share. The records of one bill can have different kinds, so its newest purchase or its newest
 * record decides, and a T-bill saved as a bond counts too. Rules: spec section 20.5.
 */
export function cashEquivalentSymbols(records: readonly Transaction[]): Set<string> {
  const symbols = new Set<string>()
  const newest = new Map<string, Transaction>()
  const newestIn = new Map<string, Transaction>()
  for (const tx of records) {
    const shares = tx.symbol ? sharesDelta(tx) : 0
    if (shares === 0) continue
    const symbol = tx.symbol.toUpperCase()
    if (tx.assetType === AssetType.Bond && isTreasuryBill(tx.description)) symbols.add(symbol)
    if (tx.date >= (newest.get(symbol)?.date ?? '')) newest.set(symbol, tx)
    if (shares > 0 && tx.date >= (newestIn.get(symbol)?.date ?? '')) newestIn.set(symbol, tx)
  }
  for (const [symbol, tx] of [...newest, ...newestIn]) if (tx.assetType === AssetType.CashEquivalent) symbols.add(symbol)
  return symbols
}

export function computeStockLedger(payload: VaultPayload, today: string = todayISO()): StockLedgerResult {
  // Crypto accounts follow the crypto rules (utils/cryptoLedger.ts), so the stock rules skip their records.
  const cryptoIds = cryptoAccountIds(payload)
  const transactions = payload.transactions.filter((tx) => !cryptoIds.has(tx.accountId)).sort(transactionOrder)
  const bills = indexBills(transactions)
  const cashEquivalents = cashEquivalentSymbols(transactions)

  const cashByAccount = new Map<string, number>()
  const holdings = new Map<string, Holding>()
  const closedDrafts: ClosedDraft[] = []
  const income: IncomeRecord[] = []
  const checks: TransferCheck[] = []

  for (const tx of transactions) {
    const cashDelta = transactionCashDelta(tx)
    cashByAccount.set(tx.accountId, roundCurrency((cashByAccount.get(tx.accountId) ?? 0) + cashDelta))

    if (tx.type === TransactionType.Dividend || tx.type === TransactionType.Interest) {
      if (cashDelta !== 0) income.push(incomeRecord(tx, tx.symbol || null, tx.type, Math.abs(cashDelta)))
      continue
    }

    const symbol = tx.symbol?.toUpperCase() ?? ''
    if (!symbol) continue
    const key = `${tx.accountId}::${symbol}`
    const holding = holdings.get(key) ?? { accountId: tx.accountId, symbol, assetType: tx.assetType, lots: [] }
    const shares = sharesDelta(tx)
    if (cashEquivalents.has(symbol)) holding.assetType = AssetType.CashEquivalent
    else if (shares !== 0) holding.assetType = tx.assetType
    holdings.set(key, holding)

    if (isSecurityTransfer(tx)) {
      const check = checkTransfer(tx, holding)
      if (check) checks.push(check)
    }

    if (shares > 0) holding.lots.push(openLot(tx, shares))
    if (shares >= 0) continue

    const pieces = takeShares(holding.lots, -shares)
    if (tx.type !== TransactionType.Sell) continue
    const closed = pieces.map((piece) => closeLot(holding, tx, piece, bills))
    closedDrafts.push(...closed)
    const interest = roundCurrency(closed.reduce((sum, lot) => sum + (lot.interest ?? 0), 0))
    if (interest > 0) income.push(incomeRecord(tx, symbol, TransactionType.Interest, interest))
  }

  const now = new Date().toISOString()
  const priceOf = priceReader(payload, (accountId) => !cryptoIds.has(accountId))
  const positions = [...holdings.values()].flatMap((holding) => buildPosition(holding, priceOf, now) ?? [])
  const taxLots = [...holdings.values()].flatMap((holding) => holding.lots.map((lot) => buildLot(holding, lot)))
  valueLots(taxLots, positions, today)

  return {
    positions,
    taxLots,
    closedLots: closedDrafts.map((draft, index) => ({ ...draft, id: `closed-${index}-${draft.closingTransactionId}` })),
    income,
    cashByAccount,
    checks,
  }
}

/** Value the open lots of the stock accounts again after new prices. */
export function refreshLotValues(payload: VaultPayload, today: string = todayISO()): void {
  const cryptoIds = cryptoAccountIds(payload)
  valueLots(
    payload.taxLots.filter((lot) => !cryptoIds.has(lot.accountId)),
    payload.positions.filter((position) => !cryptoIds.has(position.accountId)),
    today,
  )
}
