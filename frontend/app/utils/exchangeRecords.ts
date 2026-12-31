// ─────────────────────────────────────────────────────────────────────────────
// utils/exchangeRecords.ts
//
// One read of a Coinbase or Etherscan connection, in two steps: `readConnection`
// asks the exchange and changes nothing, and `applyConnection` adds the records
// that are new to the payload.
// ─────────────────────────────────────────────────────────────────────────────

import type { CoinbaseConnection, EtherscanConnection, ExchangeConnection, VaultPayload } from '@/types/vault'
import { accountsOf, cryptoAccountIds } from '@/utils/accounts'
import { createCashReader, hasCashReadings, withCashReading } from '@/utils/cashReadings'
import { fetchCoinbaseRecords } from '@/utils/coinbase'
import { randomUUID } from '@/utils/crypto'
import { buildPriceLookup } from '@/utils/cryptoPrices'
import {
  COINBASE_MIGRATION_LINK_PREFIX,
  COINBASE_RULES_VERSION,
  applyMarketPrices,
  autoLinkTransfers,
  buildCoinbaseTransactions,
  buildEtherscanTransactions,
  needsMarketPrice,
} from '@/utils/cryptoTransactions'
import type { NewCryptoTransaction } from '@/utils/cryptoTransactions'
import { fetchEtherscanRecords } from '@/utils/etherscan'
import type { EtherscanFetchResult } from '@/utils/etherscan'
import type { ProxyContext } from '@/utils/exchangeProxy'
import { recalculateCryptoRecords } from '@/utils/ledger'
import { todayISO } from '@/utils/netWorth'
import { unpricedSynced } from '@/utils/pricePlan'

export interface ConnectionResult {
  connectionId: string
  provider: ExchangeConnection['provider']
  accountName: string
  added: number
  /** Records that were already in the file. */
  duplicates: number
  /** Saved records that took a new fee from the source. */
  updated: number
  /** Records that were not turned into transactions, by reason. */
  skipped: Record<string, number>
  /** Transactions saved with no USD price. */
  withoutPrice: number
  /** New records the source did not categorize (Coinbase `tx`), saved as transfers for the user to check. */
  uncategorized: number
  requests: number
  error: string | null
}

interface CoinbaseRead {
  provider: 'coinbase'
  connection: CoinbaseConnection
  transactions: NewCryptoTransaction[]
  skipped: Record<string, number>
  requests: number
  usdWallets: ReadonlyMap<string, number> | null
}

interface EtherscanRead {
  provider: 'etherscan'
  connection: EtherscanConnection
  records: EtherscanFetchResult
  requests: number
}

export type ConnectionRead = CoinbaseRead | EtherscanRead

export function emptyConnectionResult(connection: Pick<ExchangeConnection, 'id' | 'provider'>, accountName: string): ConnectionResult {
  return {
    connectionId: connection.id,
    provider: connection.provider,
    accountName,
    added: 0,
    duplicates: 0,
    updated: 0,
    skipped: {},
    withoutPrice: 0,
    uncategorized: 0,
    requests: 0,
    error: null,
  }
}

export function knownExternalIds(p: Pick<VaultPayload, 'transactions'>): Set<string> {
  const ids = new Set<string>()
  for (const tx of p.transactions) if (tx.externalId) ids.add(tx.externalId)
  return ids
}

export async function readConnection(connection: ExchangeConnection, ctx: ProxyContext, known: ReadonlySet<string>): Promise<ConnectionRead> {
  if (connection.provider === 'etherscan') {
    const records = await fetchEtherscanRecords(connection, ctx)
    return { provider: 'etherscan', connection, records, requests: records.requests }
  }
  const fullRead = (connection.rulesVersion ?? 0) < COINBASE_RULES_VERSION
  const fetched = await fetchCoinbaseRecords(connection, ctx, known, { fullRead })
  const { transactions, skipped } = buildCoinbaseTransactions(fetched.records, connection.accountId, { coinbaseAccountIds: new Set(fetched.accountIds) })
  return { provider: 'coinbase', connection, transactions, skipped, requests: fetched.requests, usdWallets: fetched.usdWallets }
}

function buildFromEtherscan({ connection, records }: EtherscanRead, priceOn: (coin: string, date: string) => number) {
  const { address, accountId, chainId } = connection
  return buildEtherscanTransactions({ address, accountId, chainId, priceOn, normal: records.normal, internal: records.internal, tokens: records.tokens })
}

/** Keep only transactions whose external ID is new, once each. */
function onlyNew(incoming: readonly NewCryptoTransaction[], known: ReadonlySet<string>): NewCryptoTransaction[] {
  const seen = new Set(known)
  return incoming.filter((tx) => {
    if (!tx.externalId) return true
    if (seen.has(tx.externalId)) return false
    seen.add(tx.externalId)
    return true
  })
}

function isFrom(startDate: string | null): (tx: NewCryptoTransaction) => boolean {
  return (tx) => startDate === null || tx.date.slice(0, 10) >= startDate
}

/** The coins of the new records, each with the day of its earliest one. The prices must reach back that far. */
export function coinsNeeded(read: ConnectionRead, known: ReadonlySet<string>): Map<string, string> {
  const all = read.provider === 'coinbase' ? read.transactions : buildFromEtherscan(read, () => 0).transactions
  const earliest = new Map<string, string>()
  for (const tx of onlyNew(all, known).filter(isFrom(read.connection.startDate))) {
    const coin = tx.symbol.toUpperCase()
    const day = tx.date.slice(0, 10)
    if (day < (earliest.get(coin) ?? '9999')) earliest.set(coin, day)
  }
  return earliest
}

/**
 * Put a source fee on a saved record with the same external ID. The record keeps its id and every other field,
 * so its lots and links stay valid. Returns how many records changed.
 */
function backfillSavedFees(p: VaultPayload, incoming: readonly NewCryptoTransaction[]): number {
  const saved = new Map(p.transactions.filter((t) => t.externalId).map((t) => [t.externalId, t]))
  let updated = 0
  for (const tx of incoming) {
    if (!tx.externalId || !(tx.fees > 0)) continue
    const stored = saved.get(tx.externalId)
    if (!stored || stored.fees === tx.fees) continue
    stored.fees = tx.fees
    updated++
  }
  return updated
}

/**
 * A migration leg saved at an earlier Sync (its partner was pending then) has no link. When the batch pairs it
 * with its partner, give the saved leg the same link, unless it already has one (a pair, or the user unlinked it).
 */
function linkSavedMigrationLegs(p: VaultPayload, incoming: readonly NewCryptoTransaction[]): void {
  const saved = new Map(p.transactions.filter((t) => t.externalId).map((t) => [t.externalId, t]))
  for (const tx of incoming) {
    if (!tx.externalId || !tx.linkId?.startsWith(COINBASE_MIGRATION_LINK_PREFIX)) continue
    const leg = saved.get(tx.externalId)
    if (leg && !leg.linkId) leg.linkId = tx.linkId
  }
}

/**
 * Add the new records of a read to the payload, with the prices that the payload has now.
 * Null when the user removed the connection or its account in the meantime: nothing is added then.
 */
export function applyConnection(p: VaultPayload, read: ConnectionRead, now: string): ConnectionResult | null {
  const stored = p.exchangeConnections.find((c) => c.id === read.connection.id)
  const account = p.assets.find((a) => a.id === read.connection.accountId)
  if (!stored || !account || !cryptoAccountIds(p).has(account.id)) return null

  const prices = buildPriceLookup(p)
  const built = read.provider === 'coinbase' ? read : buildFromEtherscan(read, prices.priceOn)
  const incoming = built.transactions.filter(isFrom(stored.startDate))
  const fresh = onlyNew(incoming, knownExternalIds(p))

  const result = emptyConnectionResult(stored, account.displayName)
  result.requests = read.requests
  result.skipped = { ...built.skipped }
  if (incoming.length < built.transactions.length) result.skipped['before start date'] = built.transactions.length - incoming.length
  result.added = fresh.length
  result.duplicates = incoming.length - fresh.length
  result.uncategorized = fresh.filter((tx) => tx.uncategorized).length
  // Coinbase rounds USD values to cents, so rewards and zero-value records take a Yahoo price.
  if (read.provider === 'coinbase') applyMarketPrices(fresh.filter(needsMarketPrice), prices)
  result.withoutPrice = fresh.filter((tx) => !(tx.price > 0)).length

  linkSavedMigrationLegs(p, incoming)
  result.updated = backfillSavedFees(p, incoming)
  for (const tx of fresh) p.transactions.push({ ...tx, id: randomUUID(), importedAt: now })

  stored.lastSyncedAt = now
  if (stored.provider === 'coinbase') stored.rulesVersion = COINBASE_RULES_VERSION
  else if (read.provider === 'etherscan') stored.lastBlock = Math.max(stored.lastBlock, read.records.lastBlock)
  return result
}

export type SavedCash = ReadonlyMap<string, string>

export function savedCashOf(p: Pick<VaultPayload, 'assets'>): SavedCash {
  return new Map(accountsOf(p).map(({ id, cashReadings }) => [id, JSON.stringify(cashReadings ?? [])]))
}

export function applyCoinbaseCash(p: VaultPayload, reads: readonly ConnectionRead[], cashAtStart: SavedCash, today: string): boolean {
  const walletsOf = new Map(reads.flatMap((read) => (read.provider === 'coinbase' ? [[read.connection.id, read.usdWallets] as const] : [])))
  const cashNow = savedCashOf(p)
  const cryptoIds = cryptoAccountIds(p)
  let isChanged = false
  for (const account of accountsOf(p)) {
    if (!cryptoIds.has(account.id) || !hasCashReadings(account) || cashNow.get(account.id) !== cashAtStart.get(account.id)) continue
    const connections = p.exchangeConnections.filter(({ provider, accountId }) => provider === 'coinbase' && accountId === account.id)
    const wallets = connections.map(({ id }) => walletsOf.get(id) ?? null)
    if (wallets.length === 0 || wallets.includes(null)) continue
    const balances = new Map(wallets.flatMap((wallet) => [...(wallet ?? [])]))
    const amount = Math.round([...balances.values()].reduce((sum, balance) => sum + balance, 0) * 100) / 100
    if (amount === createCashReader(account.cashReadings, [])(today)) continue
    account.cashReadings = withCashReading(account.cashReadings, { date: today, amount })
    isChanged = true
  }
  return isChanged
}

export function finishCryptoRecords(p: VaultPayload, today: string = todayISO()): number {
  const unpriced = unpricedSynced(p)
  if (unpriced.length > 0) applyMarketPrices(unpriced, buildPriceLookup(p))
  const linked = autoLinkTransfers(p.transactions, cryptoAccountIds(p))
  recalculateCryptoRecords(p, today)
  return linked
}
