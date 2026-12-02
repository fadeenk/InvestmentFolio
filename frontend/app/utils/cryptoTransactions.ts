// ─────────────────────────────────────────────────────────────────────────────
// utils/cryptoTransactions.ts
//
// Turns Coinbase and Etherscan records into iFolio transactions, and pairs the
// two legs of a transfer between the user's own wallets.
//
// Crypto transaction convention (crypto accounts only):
//   symbol    the coin ticker, upper case
//   quantity  coins, always positive; the type gives the direction
//   price     USD per coin at that moment
//   fees      USD
// ─────────────────────────────────────────────────────────────────────────────

import { AssetType, CRYPTO_INCOME_TYPES, ImportSource, TransactionType } from '@/types/enums'
import type { Transaction } from '@/types/vault'

export type NewCryptoTransaction = Omit<Transaction, 'id' | 'importedAt'>

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
/** A transfer arrives within this long after it left. */
const TRANSFER_WINDOW_MS = 3 * DAY_MS
/** The in leg may be clock-skewed this much ahead of the out leg. */
const TRANSFER_SKEW_MS = HOUR_MS
/** The arriving amount is at least this share of the amount that left (the network fee takes the rest). */
const MIN_ARRIVING_SHARE = 0.9

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

/** The local date and time as `YYYY-MM-DDTHH:mm:ss`, which the ledger reads as the taxpayer's own time. */
export function toLocalDateTime(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

function timeOf(tx: Pick<Transaction, 'date'>): number {
  const ts = new Date(tx.date).getTime()
  return Number.isFinite(ts) ? ts : 0
}

// ── Prices ────────────────────────────────────────────────────────────────────

const INCOME_TYPES: readonly TransactionType[] = CRYPTO_INCOME_TYPES

/**
 * Fill in USD prices from market prices. An exchange rounds the USD value of a record to cents, which
 * leaves a small reward at 0 or far off, so an income record takes the market price when there is one.
 * Any other record takes it only when its own price is 0. Returns how many records still have no price.
 */
export function applyMarketPrices(transactions: NewCryptoTransaction[], priceOn: (coin: string, date: string) => number): number {
  let missing = 0
  for (const tx of transactions) {
    const market = priceOn(tx.symbol, tx.date.slice(0, 10))
    if (market > 0 && (INCOME_TYPES.includes(tx.type) || !(tx.price > 0))) tx.price = market
    if (!(tx.price > 0)) missing++
  }
  return missing
}

/** Whether a record needs a market price: income, or a price of 0. */
export function needsMarketPrice(tx: Pick<NewCryptoTransaction, 'type' | 'price'>): boolean {
  return INCOME_TYPES.includes(tx.type) || !(tx.price > 0)
}

// ── Pairing transfers ─────────────────────────────────────────────────────────

/**
 * Give a transfer out and a transfer in the same linkId when they are the two legs of one move:
 * same coin, different wallets, the in leg arrives soon after and is not larger.
 * Changes the transactions in place and returns how many pairs it made.
 */
export function autoLinkTransfers(transactions: Transaction[], cryptoIds: ReadonlySet<string>): number {
  const isFree = (tx: Transaction): boolean => cryptoIds.has(tx.accountId) && !tx.linkId && Math.abs(tx.quantity ?? 0) > 0
  const outs = transactions.filter((tx) => tx.type === TransactionType.TRANSFER_OUT && isFree(tx)).sort((a, b) => timeOf(a) - timeOf(b))
  const ins = transactions.filter((tx) => tx.type === TransactionType.TRANSFER_IN && isFree(tx))

  let pairs = 0
  for (const out of outs) {
    const outQuantity = Math.abs(out.quantity ?? 0)
    let best: Transaction | null = null
    let bestGap = Number.POSITIVE_INFINITY

    for (const candidate of ins) {
      if (candidate.linkId || candidate.accountId === out.accountId || candidate.symbol.toUpperCase() !== out.symbol.toUpperCase()) continue
      const gap = timeOf(candidate) - timeOf(out)
      if (gap < -TRANSFER_SKEW_MS || gap > TRANSFER_WINDOW_MS) continue
      const share = Math.abs(candidate.quantity ?? 0) / outQuantity
      if (share > 1 + 1e-9 || share < MIN_ARRIVING_SHARE) continue
      if (Math.abs(gap) < bestGap) {
        best = candidate
        bestGap = Math.abs(gap)
      }
    }

    if (best) {
      const linkId = `transfer-${out.id}`
      out.linkId = linkId
      best.linkId = linkId
      pairs++
    }
  }
  return pairs
}

// ── Coinbase ──────────────────────────────────────────────────────────────────

interface CoinbaseMoney {
  amount: string
  currency: string
}

/** One entry of Coinbase's `/v2/accounts/{id}/transactions`. Only the fields iFolio reads. */
export interface CoinbaseTransactionRecord {
  id: string
  type: string
  status: string
  amount: CoinbaseMoney
  native_amount: CoinbaseMoney
  created_at: string
  description?: string | null
  trade?: { id: string } | null
  details?: { title?: string | null } | null
}

export interface CoinbaseBuildResult {
  transactions: NewCryptoTransaction[]
  /** Records that were not turned into transactions, counted by the reason (a Coinbase type, `pending`, `non-usd`). */
  skipped: Record<string, number>
}

/** Coinbase lists staked ETH as ETH2, which is redeemable one for one. Both count as ETH, so a move between them is not a record. */
const COIN_ALIASES: Record<string, string> = { ETH2: 'ETH' }

const COINBASE_TRADE_TYPES = new Set(['buy', 'sell', 'trade', 'advanced_trade_fill'])
const COINBASE_MOVE_TYPES = new Set(['send', 'exchange_deposit', 'exchange_withdrawal', 'pro_deposit', 'pro_withdrawal', 'vault_withdrawal'])
const COINBASE_STAKING_TYPES = new Set(['staking_reward', 'inflation_reward'])
const COINBASE_EARN_TYPES = new Set(['earn_payout', 'interest'])

function canonicalCoin(code: string): string {
  const symbol = code.toUpperCase()
  return COIN_ALIASES[symbol] ?? symbol
}

function coinbaseType(type: string, signedAmount: number): TransactionType | null {
  if (COINBASE_TRADE_TYPES.has(type)) return signedAmount > 0 ? TransactionType.Buy : TransactionType.Sell
  if (COINBASE_MOVE_TYPES.has(type)) return signedAmount > 0 ? TransactionType.TRANSFER_IN : TransactionType.TRANSFER_OUT
  if (COINBASE_STAKING_TYPES.has(type)) return TransactionType.Staking
  if (COINBASE_EARN_TYPES.has(type)) return TransactionType.Earn
  return null
}

export function buildCoinbaseTransactions(records: readonly CoinbaseTransactionRecord[], accountId: string): CoinbaseBuildResult {
  const transactions: NewCryptoTransaction[] = []
  const skipped: Record<string, number> = {}
  const skip = (reason: string): void => {
    skipped[reason] = (skipped[reason] ?? 0) + 1
  }

  for (const record of records) {
    if (record.status !== 'completed') {
      skip('pending')
      continue
    }
    const signed = Number(record.amount.amount)
    const quantity = Math.abs(signed)
    const type = coinbaseType(record.type, signed)
    if (!type) {
      skip(record.type)
      continue
    }
    if (!Number.isFinite(signed) || quantity === 0) {
      skip('empty')
      continue
    }
    if (record.native_amount.currency !== 'USD') {
      skip('non-usd')
      continue
    }

    const usd = Math.abs(Number(record.native_amount.amount))
    transactions.push({
      externalId: `coinbase:${record.id}`,
      accountId,
      type,
      assetType: AssetType.Crypto,
      symbol: canonicalCoin(record.amount.currency),
      description: record.details?.title ?? record.description ?? record.type,
      quantity,
      price: Number.isFinite(usd) ? usd / quantity : 0,
      date: toLocalDateTime(new Date(record.created_at)),
      fees: 0,
      importSource: ImportSource.COINBASE_SYNC,
      notes: null,
      matchedLotIds: [],
      linkId: record.type === 'trade' && record.trade?.id ? `coinbase-trade:${record.trade.id}` : null,
    })
  }
  return { transactions, skipped }
}

// ── Etherscan ─────────────────────────────────────────────────────────────────

export interface EtherscanNormalTx {
  hash: string
  from: string
  to: string
  value: string
  isError: string
  gasUsed: string
  gasPrice: string
  timeStamp: string
  blockNumber: string
}

export interface EtherscanInternalTx {
  hash: string
  from: string
  to: string
  value: string
  isError: string
  traceId: string
  timeStamp: string
  blockNumber: string
}

export interface EtherscanTokenTx {
  hash: string
  from: string
  to: string
  value: string
  tokenSymbol: string
  tokenDecimal: string
  contractAddress: string
  timeStamp: string
  blockNumber: string
}

/** A whole-number string divided by 10^decimals, as a number. */
export function scaleDecimals(value: string, decimals: number): number {
  const digits = value.replace(/^0+(?=\d)/, '')
  if (!/^\d+$/.test(digits) || decimals < 0) return 0
  if (decimals === 0) return Number(digits)
  const padded = digits.padStart(decimals + 1, '0')
  return Number(`${padded.slice(0, -decimals)}.${padded.slice(-decimals)}`)
}

export interface EtherscanBuildInput {
  address: string
  accountId: string
  normal: readonly EtherscanNormalTx[]
  internal: readonly EtherscanInternalTx[]
  tokens: readonly EtherscanTokenTx[]
  /** USD price of a coin on a date (YYYY-MM-DD); 0 when unknown. */
  priceOn: (coin: string, date: string) => number
}

export interface EtherscanBuildResult {
  transactions: NewCryptoTransaction[]
  /** Transactions that have no USD price (their price is 0). */
  withoutPrice: number
}

export function buildEtherscanTransactions(input: EtherscanBuildInput): EtherscanBuildResult {
  const own = input.address.toLowerCase()
  const transactions: NewCryptoTransaction[] = []
  let withoutPrice = 0

  function add(externalId: string, type: TransactionType, coin: string, quantity: number, timeStamp: string, description: string): void {
    if (!(quantity > 0)) return
    const when = new Date(Number(timeStamp) * 1000)
    const date = toLocalDateTime(when)
    const price = input.priceOn(coin, date.slice(0, 10))
    if (!(price > 0)) withoutPrice++
    transactions.push({
      externalId,
      accountId: input.accountId,
      type,
      assetType: AssetType.Crypto,
      symbol: coin.toUpperCase(),
      description,
      quantity,
      price,
      date,
      fees: 0,
      importSource: ImportSource.ETHERSCAN_SYNC,
      notes: null,
      matchedLotIds: [],
      linkId: null,
    })
  }

  for (const tx of input.normal) {
    const from = tx.from.toLowerCase()
    const to = tx.to.toLowerCase()
    const value = scaleDecimals(tx.value, 18)
    const fee = from === own ? scaleDecimals((BigInt(tx.gasUsed || '0') * BigInt(tx.gasPrice || '0')).toString(), 18) : 0
    const moved = tx.isError === '0' ? value : 0

    if (from === own && to !== own && moved > 0) {
      // The network fee leaves with the coins. The ledger sells the part that does not arrive.
      add(`etherscan:tx:${tx.hash}`, TransactionType.TRANSFER_OUT, 'ETH', moved + fee, tx.timeStamp, 'Send ETH')
    } else if (from === own && fee > 0) {
      add(`etherscan:tx:${tx.hash}`, TransactionType.Sell, 'ETH', fee, tx.timeStamp, 'Network fee')
    } else if (to === own && from !== own && moved > 0) {
      add(`etherscan:tx:${tx.hash}`, TransactionType.TRANSFER_IN, 'ETH', moved, tx.timeStamp, 'Receive ETH')
    }
  }

  for (const tx of input.internal) {
    if (tx.isError !== '0' || tx.to.toLowerCase() !== own || tx.from.toLowerCase() === own) continue
    add(`etherscan:internal:${tx.hash}:${tx.traceId}`, TransactionType.TRANSFER_IN, 'ETH', scaleDecimals(tx.value, 18), tx.timeStamp, 'Receive ETH (contract)')
  }

  for (const tx of input.tokens) {
    const from = tx.from.toLowerCase()
    const to = tx.to.toLowerCase()
    if (from === to || (from !== own && to !== own) || !tx.tokenSymbol) continue
    const quantity = scaleDecimals(tx.value, Number(tx.tokenDecimal) || 0)
    const type = to === own ? TransactionType.TRANSFER_IN : TransactionType.TRANSFER_OUT
    add(
      `etherscan:token:${tx.hash}:${tx.contractAddress.toLowerCase()}:${from}:${to}:${tx.value}`,
      type,
      tx.tokenSymbol,
      quantity,
      tx.timeStamp,
      `${type === TransactionType.TRANSFER_IN ? 'Receive' : 'Send'} ${tx.tokenSymbol.toUpperCase()}`,
    )
  }

  return { transactions, withoutPrice }
}
