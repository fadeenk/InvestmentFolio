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

export interface MarketPrices {
  /** The Yahoo close of the day, or 0 (see `PriceLookup.yahooOn`). */
  yahooOn: (coin: string, date: string) => number
  /** The newest known price on or before the date, from Yahoo or from the user's own trades, or 0. */
  priceOn: (coin: string, date: string) => number
}

/**
 * Fill in USD prices. An exchange rounds the USD value of a record to cents, which leaves a small reward
 * at 0 or far off, so an income record takes the Yahoo price of the day when there is one and otherwise
 * keeps its own price. Any other record keeps its own price. A record whose price is 0 takes the Yahoo
 * price of the day, then the newest known price. Returns how many records still have no price.
 */
export function applyMarketPrices(transactions: NewCryptoTransaction[], prices: MarketPrices): number {
  let missing = 0
  for (const tx of transactions) {
    const day = tx.date.slice(0, 10)
    const yahoo = prices.yahooOn(tx.symbol, day)
    if (INCOME_TYPES.includes(tx.type) && yahoo > 0) tx.price = yahoo
    if (!(tx.price > 0)) tx.price = yahoo > 0 ? yahoo : prices.priceOn(tx.symbol, day)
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

/** The other side of a Coinbase record. A Coinbase account has `resource` `account`. */
export interface CoinbaseParty {
  id?: string | null
  resource?: string | null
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
  from?: CoinbaseParty | null
  to?: CoinbaseParty | null
  /** On an `advanced_trade_fill`: its commission (in the product's quote currency) and product, for example `BTC-USD`. */
  advanced_trade_fill?: { commission?: string | null; product_id?: string | null } | null
}

export interface CoinbaseBuildOptions {
  /** The ids of every account in `/v2/accounts` of the key. A `transfer` to or from one of them stays inside Coinbase. */
  coinbaseAccountIds?: ReadonlySet<string>
}

export interface CoinbaseBuildResult {
  transactions: NewCryptoTransaction[]
  /** Records that were not turned into transactions, counted by the reason (a Coinbase type, `pending`, `non-usd`). */
  skipped: Record<string, number>
  /** Transactions marked `uncategorized` (Coinbase `tx`): the user should check them. */
  uncategorized: number
}

/**
 * Raise this when a Coinbase rule starts to save records that it skipped before, or changes a saved field.
 * A connection with an older `rulesVersion` reads every page once at its next Sync, because paging stops early
 * at records already in the file.
 */
export const COINBASE_RULES_VERSION = 2

/** Coinbase lists staked ETH as ETH2, which is redeemable one for one. Both count as ETH, so a move between them is not a record. */
const COIN_ALIASES: Record<string, string> = { ETH2: 'ETH' }

/** Fiat money is not a coin: a crypto account holds no USD, so records in these currencies are not records. */
const FIAT_CURRENCIES = new Set(['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'CHF', 'JPY', 'SGD'])

// `vault_withdrawal` moves coins inside Coinbase (one crypto Asset), so it is not a record either.
const COINBASE_TRADE_TYPES = new Set(['buy', 'sell', 'trade', 'advanced_trade_fill'])
const COINBASE_MOVE_TYPES = new Set(['send', 'exchange_deposit', 'exchange_withdrawal', 'pro_deposit', 'pro_withdrawal'])
const COINBASE_STAKING_TYPES = new Set(['staking_reward', 'inflation_reward'])
const COINBASE_EARN_TYPES = new Set(['earn_payout', 'interest'])
/** Coinbase: "default transaction type, uncategorized". A transfer by its sign that the user should check. */
const COINBASE_UNCATEGORIZED_TYPE = 'tx'
/** Coinbase: a move between two of the user's own Coinbase accounts. */
const COINBASE_OWN_TRANSFER_TYPE = 'transfer'
/** Coinbase: a token migration (a coin rename), out of the old coin and into the new one. */
const COINBASE_MIGRATION_TYPE = 'asset_migration'

function canonicalCoin(code: string): string {
  const symbol = code.toUpperCase()
  return COIN_ALIASES[symbol] ?? symbol
}

/** Whether a Coinbase record type can become a transaction. A record of another type is never saved. */
export function isMappedCoinbaseType(type: string): boolean {
  return (
    COINBASE_TRADE_TYPES.has(type) ||
    COINBASE_MOVE_TYPES.has(type) ||
    COINBASE_STAKING_TYPES.has(type) ||
    COINBASE_EARN_TYPES.has(type) ||
    type === COINBASE_UNCATEGORIZED_TYPE ||
    type === COINBASE_OWN_TRANSFER_TYPE ||
    type === COINBASE_MIGRATION_TYPE
  )
}

/**
 * The USD commission of an `advanced_trade_fill` on the base coin of a USD-quoted product. The commission is in
 * the product's quote currency, so another quote coin (or the other leg of the fill) has no USD fee. 0 when the
 * record is not such a fill or has no valid commission.
 */
function coinbaseFee(record: CoinbaseTransactionRecord): number {
  if (record.type !== 'advanced_trade_fill') return 0
  const fill = record.advanced_trade_fill
  const commission = fill?.commission
  if (commission == null || commission === '') return 0
  if (fill?.product_id) {
    const [base, quote] = fill.product_id.toUpperCase().split('-')
    if (quote !== 'USD' || base !== canonicalCoin(record.amount.currency)) return 0
  }
  const fee = Number(commission)
  return Number.isFinite(fee) && fee > 0 ? fee : 0
}

function coinbaseType(type: string, signedAmount: number): TransactionType | null {
  if (COINBASE_TRADE_TYPES.has(type)) return signedAmount > 0 ? TransactionType.Buy : TransactionType.Sell
  if (COINBASE_MOVE_TYPES.has(type) || type === COINBASE_UNCATEGORIZED_TYPE || type === COINBASE_OWN_TRANSFER_TYPE || type === COINBASE_MIGRATION_TYPE) {
    return signedAmount > 0 ? TransactionType.TRANSFER_IN : TransactionType.TRANSFER_OUT
  }
  if (COINBASE_STAKING_TYPES.has(type)) return TransactionType.Staking
  if (COINBASE_EARN_TYPES.has(type)) return TransactionType.Earn
  return null
}

/** The two legs of one Coinbase move are dated within this long of each other. */
const COINBASE_PAIR_WINDOW_MS = 60_000

function signedAmountOf(record: CoinbaseTransactionRecord): number {
  return Number(record.amount.amount)
}

function createdMs(record: CoinbaseTransactionRecord): number {
  const ts = new Date(record.created_at).getTime()
  return Number.isFinite(ts) ? ts : 0
}

/** A completed record that moves a non-zero amount, so it can be one leg of a pair. */
function isLeg(record: CoinbaseTransactionRecord): boolean {
  const signed = signedAmountOf(record)
  return record.status === 'completed' && Number.isFinite(signed) && signed !== 0
}

/** The id of the account on the other side of a leg: the receiver of an out leg, the sender of an in leg. */
function otherAccountId(record: CoinbaseTransactionRecord): string | null {
  const party = signedAmountOf(record) < 0 ? record.to : record.from
  return party?.id || null
}

/** Two legs of one move: same coin, opposite amounts, dated within the pair window. */
function isMirror(a: CoinbaseTransactionRecord, b: CoinbaseTransactionRecord): boolean {
  const amountA = signedAmountOf(a)
  const amountB = signedAmountOf(b)
  return (
    Math.sign(amountA) === -Math.sign(amountB) &&
    canonicalCoin(a.amount.currency) === canonicalCoin(b.amount.currency) &&
    Math.abs(amountA + amountB) <= Math.abs(amountA) * 1e-9 &&
    Math.abs(createdMs(a) - createdMs(b)) <= COINBASE_PAIR_WINDOW_MS
  )
}

/**
 * The ids of the `transfer` records that move coins between two accounts of the key. Both legs stay inside the
 * one Coinbase Asset, so neither becomes a record. A leg whose other account is in the key is dropped, and so is
 * its mirror leg when that leg names no account. Two legs that name no account are dropped when they mirror
 * each other. A leg that names an account outside the key is never dropped.
 */
function ownTransferIds(records: readonly CoinbaseTransactionRecord[], coinbaseAccountIds: ReadonlySet<string>): Set<string> {
  const legs = records.filter((r) => r.type === COINBASE_OWN_TRANSFER_TYPE && isLeg(r))
  const own = new Set<string>()
  const candidates: CoinbaseTransactionRecord[] = []
  for (const leg of legs) {
    const other = otherAccountId(leg)
    if (other && coinbaseAccountIds.has(other)) {
      own.add(leg.id)
      candidates.push(leg)
    } else if (!other) {
      candidates.push(leg)
    }
  }

  const paired = new Set<string>()
  for (const leg of candidates) {
    if (paired.has(leg.id)) continue
    const mirror = candidates.find((other) => other.id !== leg.id && !paired.has(other.id) && isMirror(leg, other))
    if (!mirror) continue
    paired.add(leg.id)
    paired.add(mirror.id)
    own.add(leg.id)
    own.add(mirror.id)
  }
  return own
}

/** The link id of the two legs of a Coinbase migration starts with this, then the id of the out record. */
export const COINBASE_MIGRATION_LINK_PREFIX = 'coinbase-migration:'

/** Coinbase token migrations: the old coin and the coin that replaced it. */
const COINBASE_MIGRATIONS: Record<string, string> = { MATIC: 'POL', DAI: 'USDS', MKR: 'SKY' }

/**
 * The link id of each `asset_migration` leg that has its partner: an out leg of a known old coin and an in leg of
 * its new coin, dated within a minute. A leg with no partner gets none, so it counts as a transfer by its sign.
 */
function migrationLinks(records: readonly CoinbaseTransactionRecord[]): Map<string, string> {
  const legs = records.filter((r) => r.type === COINBASE_MIGRATION_TYPE && isLeg(r))
  const links = new Map<string, string>()
  for (const out of legs) {
    if (signedAmountOf(out) > 0) continue
    const newCoin = COINBASE_MIGRATIONS[canonicalCoin(out.amount.currency)]
    if (!newCoin) continue
    let best: CoinbaseTransactionRecord | null = null
    let bestGap = Number.POSITIVE_INFINITY
    for (const leg of legs) {
      if (links.has(leg.id) || signedAmountOf(leg) < 0 || canonicalCoin(leg.amount.currency) !== newCoin) continue
      const gap = Math.abs(createdMs(leg) - createdMs(out))
      if (gap <= COINBASE_PAIR_WINDOW_MS && gap < bestGap) {
        best = leg
        bestGap = gap
      }
    }
    if (best) {
      const linkId = `${COINBASE_MIGRATION_LINK_PREFIX}${out.id}`
      links.set(out.id, linkId)
      links.set(best.id, linkId)
    }
  }
  return links
}

function coinbaseLinkId(record: CoinbaseTransactionRecord, migrations: ReadonlyMap<string, string>): string | null {
  if (record.type === 'trade' && record.trade?.id) return `coinbase-trade:${record.trade.id}`
  return migrations.get(record.id) ?? null
}

export function buildCoinbaseTransactions(
  records: readonly CoinbaseTransactionRecord[],
  accountId: string,
  options: CoinbaseBuildOptions = {},
): CoinbaseBuildResult {
  const transactions: NewCryptoTransaction[] = []
  const skipped: Record<string, number> = {}
  let uncategorized = 0
  const skip = (reason: string): void => {
    skipped[reason] = (skipped[reason] ?? 0) + 1
  }
  const ownTransfers = ownTransferIds(records, options.coinbaseAccountIds ?? new Set())
  const migrations = migrationLinks(records)

  for (const record of records) {
    if (record.status !== 'completed') {
      skip('pending')
      continue
    }
    if (ownTransfers.has(record.id)) {
      skip('transfer between own Coinbase accounts')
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
    if (FIAT_CURRENCIES.has(record.amount.currency.toUpperCase())) {
      skip('fiat')
      continue
    }
    if (record.native_amount.currency !== 'USD') {
      skip('non-usd')
      continue
    }

    const usd = Math.abs(Number(record.native_amount.amount))
    const tx: NewCryptoTransaction = {
      externalId: `coinbase:${record.id}`,
      accountId,
      type,
      assetType: AssetType.Crypto,
      symbol: canonicalCoin(record.amount.currency),
      description: record.details?.title ?? record.description ?? record.type,
      quantity,
      price: Number.isFinite(usd) ? usd / quantity : 0,
      date: toLocalDateTime(new Date(record.created_at)),
      fees: coinbaseFee(record),
      importSource: ImportSource.COINBASE_SYNC,
      notes: null,
      matchedLotIds: [],
      linkId: coinbaseLinkId(record, migrations),
    }
    if (record.type === COINBASE_UNCATEGORIZED_TYPE) {
      tx.uncategorized = true
      uncategorized++
    }
    transactions.push(tx)
  }
  return { transactions, skipped, uncategorized }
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
  /** Chain id of the connection. Default 1 (Ethereum mainnet). */
  chainId?: number
}

export interface EtherscanBuildResult {
  transactions: NewCryptoTransaction[]
  /** Transactions that have no USD price (their price is 0). */
  withoutPrice: number
  /** Token transfers that were left out, by reason (`lookalike token`). */
  skipped: Record<string, number>
}

/**
 * Ethereum mainnet contracts of coins that spam tokens copy by name. A transfer whose symbol is one of
 * these but whose contract is another is a look-alike. `ETH` has no token contract, so any token named ETH is one.
 */
const TRUSTED_TOKEN_CONTRACTS: Record<string, string> = {
  ETH: '',
  WETH: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',
  USDC: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
  USDT: '0xdac17f958d2ee523a2206206994597c13d831ec7',
  DAI: '0x6b175474e89094c44da98b954eedeac495271d0f',
  WBTC: '0x2260fac5e5542a773aa44fbcfedf7c193bc2c599',
}

function isLookalikeToken(symbol: string, contract: string, chainId: number): boolean {
  const trusted = TRUSTED_TOKEN_CONTRACTS[symbol.toUpperCase()]
  if (trusted === undefined) return false
  if (trusted === '') return chainId === 1
  // The trusted addresses are Ethereum mainnet addresses: on another chain the same symbol is not checked by address.
  return chainId === 1 && contract.toLowerCase() !== trusted
}

export function buildEtherscanTransactions(input: EtherscanBuildInput): EtherscanBuildResult {
  const own = input.address.toLowerCase()
  const transactions: NewCryptoTransaction[] = []
  const skipped: Record<string, number> = {}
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

  // Two identical transfers in one transaction get the same base id, so a counter keeps their ids apart.
  const tokenIds = new Map<string, number>()
  for (const tx of input.tokens) {
    const from = tx.from.toLowerCase()
    const to = tx.to.toLowerCase()
    if (from === to || (from !== own && to !== own) || !tx.tokenSymbol) continue
    if (isLookalikeToken(tx.tokenSymbol, tx.contractAddress, input.chainId ?? 1)) {
      skipped['lookalike token'] = (skipped['lookalike token'] ?? 0) + 1
      continue
    }
    const quantity = scaleDecimals(tx.value, Number(tx.tokenDecimal) || 0)
    const type = to === own ? TransactionType.TRANSFER_IN : TransactionType.TRANSFER_OUT
    const baseId = `etherscan:token:${tx.hash}:${tx.contractAddress.toLowerCase()}:${from}:${to}:${tx.value}`
    const seen = tokenIds.get(baseId) ?? 0
    tokenIds.set(baseId, seen + 1)
    add(
      seen === 0 ? baseId : `${baseId}:${seen}`,
      type,
      tx.tokenSymbol,
      quantity,
      tx.timeStamp,
      `${type === TransactionType.TRANSFER_IN ? 'Receive' : 'Send'} ${tx.tokenSymbol.toUpperCase()}`,
    )
  }

  return { transactions, withoutPrice, skipped }
}
