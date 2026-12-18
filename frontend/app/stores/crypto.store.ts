import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { useVaultStore } from './vault.store'
import { AccountType, AssetKind, Bank, CRYPTO_INCOME_TYPES, ImportSource, TransactionType, ValuationMode } from '@/types/enums'
import type { CryptoIncomeType } from '@/types/enums'
import type { Account, CoinbaseConnection, EtherscanConnection, ExchangeConnection, PricePoint, Transaction, VaultPayload } from '@/types/vault'
import { accountsOf, cryptoAccountIds } from '@/utils/accounts'
import { fetchCoinbaseRecords } from '@/utils/coinbase'
import { computeCryptoLedger } from '@/utils/cryptoLedger'
import type { LedgerWarning } from '@/utils/cryptoLedger'
import { buildPriceLookup, yahooSymbolFor } from '@/utils/cryptoPrices'
import type { PriceInfo } from '@/utils/cryptoPrices'
import { buildCryptoReport, cryptoTaxYears } from '@/utils/cryptoReport'
import type { CryptoTaxReport } from '@/utils/cryptoReport'
import {
  COINBASE_MIGRATION_LINK_PREFIX,
  COINBASE_RULES_VERSION,
  applyMarketPrices,
  autoLinkTransfers,
  buildCoinbaseTransactions,
  buildEtherscanTransactions,
  needsMarketPrice,
  toLocalDateTime,
} from '@/utils/cryptoTransactions'
import type { EtherscanInternalTx, EtherscanNormalTx, EtherscanTokenTx, NewCryptoTransaction } from '@/utils/cryptoTransactions'
import { randomUUID } from '@/utils/crypto'
import { fetchEtherscanRecords } from '@/utils/etherscan'
import type { ProxyContext } from '@/utils/exchangeProxy'
import { recalculateDerivedDataFromTransactions } from '@/utils/ledger'
import { addDays, daysBetween, todayISO } from '@/utils/netWorth'
import { getWorkerBaseUrl } from '@/utils/worker'

export type CryptoSyncState = 'idle' | 'syncing' | 'done' | 'error'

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

export interface CryptoSyncResult {
  startedAt: string
  completedAt: string
  connections: ConnectionResult[]
  transfersLinked: number
  /** Coins that Yahoo does not list. They use the prices of the own trades. */
  unlistedCoins: string[]
  /** Coins whose price could not be read this time (a rate limit or a network error). A new Sync tries again. */
  priceFailedCoins: string[]
}

/** Two linked transfer legs, as the Crypto page lists them. */
export interface TransferPair {
  linkId: string
  date: string
  symbol: string
  /** The coin that arrived. It differs from `symbol` for a coin migration (MATIC to POL). */
  toSymbol: string
  quantity: number
  /** The quantity that arrived. A migration can change it by a ratio (1 MKR is 24,000 SKY). */
  toQuantity: number
  fromName: string
  toName: string
}

/** A synced record that the source did not categorize, as the Crypto page lists it. */
export interface UncategorizedRecord {
  id: string
  externalId: string | null
  date: string
  symbol: string
  quantity: number
  type: TransactionType
  accountName: string
  description: string
}

/** What the user can make an uncategorized record: income of one kind, or a transfer as Sync saved it. */
export type RecordCategory = CryptoIncomeType | 'transfer'

/** An uncategorized record that the user already checked. It can be changed again. */
export interface CheckedRecord extends UncategorizedRecord {
  category: RecordCategory
}

function isIncomeType(type: string): type is CryptoIncomeType {
  return (CRYPTO_INCOME_TYPES as readonly string[]).includes(type)
}

export interface CoinRow {
  symbol: string
  quantity: number
  marketValue: number
  costBasis: number
  price: PriceInfo
}

export interface NewCoinbaseConnection {
  accountId: string
  keyName: string
  privateKey: string
  startDate?: string | null
}

export interface NewEtherscanConnection {
  accountId: string
  apiKey: string
  address: string
  chainId?: number
  startDate?: string | null
}

const ETHEREUM_ADDRESS = /^0x[0-9a-fA-F]{40}$/
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

const SYNC_SOURCES = new Set<ImportSource>([ImportSource.COINBASE_SYNC, ImportSource.ETHERSCAN_SYNC])

/** An empty text means "no start date". */
function parseStartDate(value: string | null | undefined): string | null {
  const text = (value ?? '').trim()
  if (!text) return null
  if (!ISO_DATE.test(text)) throw new Error('The start date must look like YYYY-MM-DD.')
  return text
}

/** Earliest date (YYYY-MM-DD) of each coin among the records. */
function earliestByCoin(entries: Iterable<{ coin: string; date: string }>): Map<string, string> {
  const earliest = new Map<string, string>()
  for (const { coin, date } of entries) {
    const day = date.slice(0, 10)
    const key = coin.toUpperCase()
    if (!earliest.has(key) || day < earliest.get(key)!) earliest.set(key, day)
  }
  return earliest
}

function secondsToDate(timeStamp: string): string {
  return toLocalDateTime(new Date(Number(timeStamp) * 1000)).slice(0, 10)
}

function etherscanEarliest(records: { normal: EtherscanNormalTx[]; internal: EtherscanInternalTx[]; tokens: EtherscanTokenTx[] }): Map<string, string> {
  const entries: Array<{ coin: string; date: string }> = []
  for (const tx of [...records.normal, ...records.internal]) entries.push({ coin: 'ETH', date: secondsToDate(tx.timeStamp) })
  for (const tx of records.tokens) if (tx.tokenSymbol) entries.push({ coin: tx.tokenSymbol, date: secondsToDate(tx.timeStamp) })
  return earliestByCoin(entries)
}

function requireText(value: string, message: string): string {
  const trimmed = value.trim()
  if (!trimmed) throw new Error(message)
  return trimmed
}

/** The Yahoo history range that covers `days` days back. */
export function historyRangeFor(days: number): string {
  if (days <= 7) return '5d'
  if (days <= 31) return '1mo'
  if (days <= 93) return '3mo'
  if (days <= 183) return '6mo'
  if (days <= 365) return '1y'
  if (days <= 730) return '2y'
  if (days <= 1825) return '5y'
  return '10y'
}

function mergePoints(cached: readonly PricePoint[], fresh: readonly PricePoint[]): PricePoint[] {
  const byDate = new Map<string, PricePoint>()
  for (const point of [...cached, ...fresh]) byDate.set(point.date, point)
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date))
}

function errorText(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback
}

export const useCryptoStore = defineStore('crypto', () => {
  const vault = useVaultStore()

  const state = ref<CryptoSyncState>('idle')
  const progress = ref<string | null>(null)
  const lastResult = ref<CryptoSyncResult | null>(null)
  const lastError = ref<string | null>(null)
  const priceState = ref<CryptoSyncState>('idle')

  const isSyncing = computed(() => state.value === 'syncing')
  const isRefreshingPrices = computed(() => priceState.value === 'syncing')

  const accounts = computed<Account[]>(() => accountsOf(vault.payload).filter((a) => a.kind === AssetKind.Crypto))
  const connections = computed<ExchangeConnection[]>(() => vault.payload?.exchangeConnections ?? [])

  const coins = computed<CoinRow[]>(() => {
    const p = vault.payload
    if (!p) return []
    const ids = cryptoAccountIds(p)
    const lookup = buildPriceLookup(p)
    const bySymbol = new Map<string, CoinRow>()
    for (const position of p.positions) {
      if (!ids.has(position.accountId)) continue
      const row = bySymbol.get(position.symbol) ?? { symbol: position.symbol, quantity: 0, marketValue: 0, costBasis: 0, price: lookup.info(position.symbol) }
      row.quantity += position.quantity
      row.marketValue += position.marketValue
      row.costBasis += position.avgCost * position.quantity
      bySymbol.set(position.symbol, row)
    }
    return [...bySymbol.values()].sort((a, b) => b.marketValue - a.marketValue)
  })

  const transferPairs = computed<TransferPair[]>(() => {
    const p = vault.payload
    if (!p) return []
    const ids = cryptoAccountIds(p)
    const names = new Map(p.assets.map((a) => [a.id, a.displayName]))
    const legs = new Map<string, { out?: Transaction; in?: Transaction }>()
    for (const tx of p.transactions) {
      if (!tx.linkId || !ids.has(tx.accountId)) continue
      if (tx.type !== TransactionType.TRANSFER_OUT && tx.type !== TransactionType.TRANSFER_IN) continue
      const pair = legs.get(tx.linkId) ?? {}
      if (tx.type === TransactionType.TRANSFER_OUT) pair.out ??= tx
      else pair.in ??= tx
      legs.set(tx.linkId, pair)
    }
    const pairs: TransferPair[] = []
    for (const [linkId, pair] of legs) {
      if (!pair.out || !pair.in) continue
      pairs.push({
        linkId,
        date: pair.out.date.slice(0, 10),
        symbol: pair.out.symbol.toUpperCase(),
        toSymbol: pair.in.symbol.toUpperCase(),
        quantity: Math.abs(pair.out.quantity ?? 0),
        toQuantity: Math.abs(pair.in.quantity ?? 0),
        fromName: names.get(pair.out.accountId) ?? 'Unknown',
        toName: names.get(pair.in.accountId) ?? 'Unknown',
      })
    }
    return pairs.sort((a, b) => b.date.localeCompare(a.date))
  })

  /** Records with `uncategorized` set to `pending`, newest first. */
  function recordsMarked(pending: boolean): UncategorizedRecord[] {
    const p = vault.payload
    if (!p) return []
    const ids = cryptoAccountIds(p)
    const names = new Map(p.assets.map((a) => [a.id, a.displayName]))
    return p.transactions
      .filter((tx) => tx.uncategorized === pending && ids.has(tx.accountId))
      .map((tx) => ({
        id: tx.id,
        externalId: tx.externalId,
        date: tx.date,
        symbol: tx.symbol.toUpperCase(),
        quantity: Math.abs(tx.quantity ?? 0),
        type: tx.type,
        accountName: names.get(tx.accountId) ?? 'Unknown',
        description: tx.description,
      }))
      .sort((a, b) => b.date.localeCompare(a.date))
  }

  const uncategorizedRecords = computed<UncategorizedRecord[]>(() => recordsMarked(true))
  const checkedRecords = computed<CheckedRecord[]>(() =>
    recordsMarked(false).map((record) => ({ ...record, category: isIncomeType(record.type) ? record.type : 'transfer' })),
  )

  const warnings = computed<LedgerWarning[]>(() => (vault.payload ? computeCryptoLedger(vault.payload).warnings : []))
  const taxYears = computed<number[]>(() => (vault.payload ? cryptoTaxYears(vault.payload) : []))

  function reportFor(year: number): CryptoTaxReport | null {
    return vault.payload ? buildCryptoReport(vault.payload, year) : null
  }

  // ── Accounts and connections ───────────────────────────────────────────────

  function addAccount(displayName: string, ownerId?: string): string {
    const name = requireText(displayName, 'Name is required.')
    const id = randomUUID()
    vault.mutatePayload((p) => {
      const owner = ownerId ?? p.owners[0]?.id ?? ''
      if (!p.owners.some((o) => o.id === owner)) throw new Error('Owner not found.')
      const account: Account = {
        id,
        kind: AssetKind.Crypto,
        displayName: name,
        ownerId: owner,
        sharePct: 100,
        investable: true,
        valuationMode: ValuationMode.Calculated,
        currency: 'USD',
        closedOn: null,
        notes: '',
        bank: Bank.OTHER,
        type: AccountType.BROKERAGE,
        accountNumber: '',
        currentBalance: 0,
        cashBalance: 0,
        lastUpdatedAt: new Date().toISOString(),
      }
      p.assets.push(account)
    })
    return id
  }

  function assertCryptoAccount(p: VaultPayload, accountId: string): void {
    if (!cryptoAccountIds(p).has(accountId)) throw new Error('Choose a crypto account.')
  }

  function addCoinbaseConnection(input: NewCoinbaseConnection): string {
    const keyName = requireText(input.keyName, 'The key name is required.')
    const privateKey = requireText(input.privateKey, 'The private key is required.')
    const startDate = parseStartDate(input.startDate)
    const id = randomUUID()
    vault.mutatePayload((p) => {
      assertCryptoAccount(p, input.accountId)
      const connection: CoinbaseConnection = { id, provider: 'coinbase', accountId: input.accountId, lastSyncedAt: null, startDate, keyName, privateKey }
      p.exchangeConnections.push(connection)
    })
    return id
  }

  function addEtherscanConnection(input: NewEtherscanConnection): string {
    const apiKey = requireText(input.apiKey, 'The Etherscan API key is required.')
    const address = requireText(input.address, 'The address is required.')
    if (!ETHEREUM_ADDRESS.test(address)) throw new Error('The address must look like 0x followed by 40 hex characters.')
    const startDate = parseStartDate(input.startDate)
    const id = randomUUID()
    vault.mutatePayload((p) => {
      assertCryptoAccount(p, input.accountId)
      const connection: EtherscanConnection = {
        id,
        provider: 'etherscan',
        accountId: input.accountId,
        lastSyncedAt: null,
        startDate,
        apiKey,
        address,
        chainId: input.chainId ?? 1,
        lastBlock: 0,
      }
      p.exchangeConnections.push(connection)
    })
    return id
  }

  function removeConnection(id: string): void {
    vault.mutatePayload((p) => {
      p.exchangeConnections = p.exchangeConnections.filter((c) => c.id !== id)
    })
  }

  function setWorthless(symbol: string, worthless: boolean): void {
    const coin = symbol.trim().toUpperCase()
    vault.mutatePayload((p) => {
      const rest = p.worthlessCoins.filter((c) => c !== coin)
      p.worthlessCoins = worthless ? [...rest, coin] : rest
      recalculateDerivedDataFromTransactions(p)
    })
  }

  // ── Prices ─────────────────────────────────────────────────────────────────

  /** Synced crypto records that have no USD price (a price fetch failed, or Yahoo had none then). */
  function unpricedSynced(p: VaultPayload): Transaction[] {
    const ids = cryptoAccountIds(p)
    return p.transactions.filter((tx) => ids.has(tx.accountId) && SYNC_SOURCES.has(tx.importSource) && tx.symbol && !(tx.price > 0))
  }

  /** Give the synced records that have no price a Yahoo price, or the newest known price. Runs on every Sync and price refresh. */
  function repriceUnpriced(p: VaultPayload): void {
    const list = unpricedSynced(p)
    if (list.length > 0) applyMarketPrices(list, buildPriceLookup(p))
  }

  /** Earliest record date of each coin that has an unpriced synced record: the prices must reach back that far. */
  function unpricedSince(p: VaultPayload): Map<string, string> | undefined {
    const since = earliestByCoin(unpricedSynced(p).map((tx) => ({ coin: tx.symbol, date: tx.date })))
    return since.size > 0 ? since : undefined
  }

  /** Coins held, or ever bought, sold, moved or earned in a crypto account. */
  function knownCoins(p: VaultPayload): string[] {
    const ids = cryptoAccountIds(p)
    const symbols = new Set<string>()
    for (const tx of p.transactions) if (ids.has(tx.accountId) && tx.symbol) symbols.add(tx.symbol.toUpperCase())
    return [...symbols].sort()
  }

  /**
   * Fetch Yahoo daily prices for the coins and save them in priceHistory.
   * `since` gives the earliest date that records of a coin need (records not yet in the file); a coin whose
   * saved prices start later than that is fetched again with a range that reaches back far enough.
   * `unlisted` holds the coins that Yahoo does not list: they keep using the prices of the own trades.
   * `failed` holds the coins that could not be read this time (a rate limit, a network error).
   */
  async function fetchPrices(
    symbols: readonly string[],
    fetchImpl: typeof fetch = fetch,
    since?: ReadonlyMap<string, string>,
  ): Promise<{ unlisted: string[]; failed: string[] }> {
    const p0 = vault.payload
    if (!p0 || symbols.length === 0) return { unlisted: [], failed: [] }
    const base = getWorkerBaseUrl()
    if (!base) throw new Error('Worker URL not configured')

    const today = todayISO()
    const ids = cryptoAccountIds(p0)
    const earliest = earliestByCoin(p0.transactions.filter((tx) => ids.has(tx.accountId) && tx.symbol).map((tx) => ({ coin: tx.symbol, date: tx.date })))

    const fetched = new Map<string, PricePoint[]>()
    const unlisted: string[] = []
    const failed: string[] = []
    for (const coin of symbols) {
      const symbol = yahooSymbolFor(coin)
      const cached = p0.priceHistory[symbol] ?? []
      const latest = cached[cached.length - 1]?.date
      const needFrom = [since?.get(coin), earliest.get(coin)].filter((d): d is string => d !== undefined).sort()[0] ?? today
      // Saved prices cover the records when they start within a week of the earliest record (a coin may be listed later).
      const hinted = since?.has(coin) ?? false
      const covers = cached.length > 0 && cached[0]!.date <= addDays(needFrom, 7)
      const isFresh = latest !== undefined && daysBetween(latest, today) <= 1
      if (isFresh && (!hinted || covers)) continue

      const needsHistory = latest === undefined || daysBetween(latest, today) > 25 || (hinted && !covers)
      const range = needsHistory ? historyRangeFor(daysBetween(needFrom, today) + 7) : '1mo'
      try {
        const res = await fetchImpl(`${base}/api/market/history?symbol=${encodeURIComponent(symbol)}&range=${range}`)
        if (res.status === 404) {
          unlisted.push(coin)
          continue
        }
        if (!res.ok) throw new Error(`History fetch failed: ${res.status}`)
        const body = (await res.json()) as { candles?: Array<{ date: string; close: number }> }
        const points = (body.candles ?? []).filter((c) => typeof c.close === 'number' && c.close > 0).map((c) => ({ date: c.date, close: c.close }))
        if (points.length === 0) unlisted.push(coin)
        else fetched.set(symbol, points)
      } catch {
        failed.push(coin)
      }
    }

    if (fetched.size > 0) {
      vault.mutatePayload((p) => {
        for (const [symbol, points] of fetched) p.priceHistory[symbol] = mergePoints(p.priceHistory[symbol] ?? [], points)
      })
    }
    return { unlisted, failed }
  }

  function failedPricesText(failed: readonly string[]): string {
    return `Could not read the price of ${failed.join(', ')} (a rate limit or a network error). Try again.`
  }

  async function refreshPrices(fetchImpl: typeof fetch = fetch): Promise<string[]> {
    const p = vault.payload
    if (!p) return []
    priceState.value = 'syncing'
    lastError.value = null
    try {
      const { unlisted, failed } = await fetchPrices(knownCoins(p), fetchImpl, unpricedSince(p))
      vault.mutatePayload((payload) => {
        repriceUnpriced(payload)
        recalculateDerivedDataFromTransactions(payload)
      })
      await saveIfPossible()
      if (failed.length > 0) lastError.value = failedPricesText(failed)
      priceState.value = failed.length > 0 ? 'error' : 'done'
      return unlisted
    } catch (err) {
      lastError.value = errorText(err, 'Price refresh failed')
      priceState.value = 'error'
      return []
    }
  }

  // ── Sync ───────────────────────────────────────────────────────────────────

  async function saveIfPossible(): Promise<void> {
    if (vault.fileHandle) {
      // No click is near after the reads, so a file the browser will not write stays marked as changed: no download, and the handle stays.
      await vault.saveVault({ downloadFallback: false }).catch(() => {})
    }
  }

  function knownExternalIds(p: VaultPayload): Set<string> {
    const ids = new Set<string>()
    for (const tx of p.transactions) if (tx.externalId) ids.add(tx.externalId)
    return ids
  }

  /** Drop the records before the connection's start date and count them under `before start date`. */
  function keepFromStartDate(incoming: NewCryptoTransaction[], startDate: string | null, skipped: Record<string, number>): NewCryptoTransaction[] {
    if (!startDate) return incoming
    const kept = incoming.filter((t) => t.date.slice(0, 10) >= startDate)
    if (kept.length < incoming.length) skipped['before start date'] = incoming.length - kept.length
    return kept
  }

  /** Keep only transactions whose external ID is new, once each. */
  function onlyNew(incoming: NewCryptoTransaction[], known: ReadonlySet<string>): { fresh: NewCryptoTransaction[]; duplicates: number } {
    const seen = new Set(known)
    const fresh: NewCryptoTransaction[] = []
    for (const tx of incoming) {
      if (tx.externalId && seen.has(tx.externalId)) continue
      if (tx.externalId) seen.add(tx.externalId)
      fresh.push(tx)
    }
    return { fresh, duplicates: incoming.length - fresh.length }
  }

  /**
   * Put a source fee on a saved record with the same external ID. The record keeps its id and every other field,
   * so its lots and links stay valid. Returns how many records changed.
   */
  function backfillSavedFees(payload: VaultPayload, incoming: readonly NewCryptoTransaction[]): number {
    const saved = new Map(payload.transactions.filter((t) => t.externalId).map((t) => [t.externalId, t]))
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
  function linkSavedMigrationLegs(payload: VaultPayload, incoming: readonly NewCryptoTransaction[]): void {
    const saved = new Map(payload.transactions.filter((t) => t.externalId).map((t) => [t.externalId, t]))
    for (const tx of incoming) {
      if (!tx.externalId || !tx.linkId?.startsWith(COINBASE_MIGRATION_LINK_PREFIX)) continue
      const leg = saved.get(tx.externalId)
      if (leg && !leg.linkId) leg.linkId = tx.linkId
    }
  }

  async function syncConnection(connection: ExchangeConnection, ctx: ProxyContext, unlisted: Set<string>, priceFailed: Set<string>): Promise<ConnectionResult> {
    const p = vault.payload!
    const accountName = p.assets.find((a) => a.id === connection.accountId)?.displayName ?? 'Unknown'
    const result: ConnectionResult = {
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

    try {
      const known = knownExternalIds(p)
      let incoming: NewCryptoTransaction[]
      let lastBlock = 0

      if (connection.provider === 'coinbase') {
        progress.value = `Reading ${accountName} from Coinbase…`
        const fullRead = (connection.rulesVersion ?? 0) < COINBASE_RULES_VERSION
        const fetched = await fetchCoinbaseRecords(connection, ctx, known, { fullRead })
        const built = buildCoinbaseTransactions(fetched.records, connection.accountId, { coinbaseAccountIds: new Set(fetched.accountIds) })
        incoming = keepFromStartDate(built.transactions, connection.startDate, built.skipped)
        result.skipped = built.skipped
        result.requests = fetched.requests

        // Coinbase rounds USD values to cents, so rewards and zero-value records take a Yahoo price.
        const fresh = onlyNew(incoming, known).fresh.filter(needsMarketPrice)
        const needPrice = [...new Set(fresh.map((t) => t.symbol))]
        if (needPrice.length > 0) {
          progress.value = 'Reading coin prices…'
          const since = earliestByCoin(fresh.map((t) => ({ coin: t.symbol, date: t.date })))
          const prices = await fetchPrices(needPrice, ctx.fetchImpl, since)
          for (const coin of prices.unlisted) unlisted.add(coin)
          for (const coin of prices.failed) priceFailed.add(coin)
          result.withoutPrice = applyMarketPrices(fresh, buildPriceLookup(vault.payload!))
        }
      } else {
        progress.value = `Reading ${accountName} from Etherscan…`
        const fetched = await fetchEtherscanRecords(connection, ctx)
        const coinsSeen = new Set<string>(['ETH', ...fetched.tokens.map((t) => t.tokenSymbol.toUpperCase()).filter(Boolean)])
        progress.value = 'Reading coin prices…'
        const prices = await fetchPrices([...coinsSeen], ctx.fetchImpl, etherscanEarliest(fetched))
        for (const coin of prices.unlisted) unlisted.add(coin)
        for (const coin of prices.failed) priceFailed.add(coin)
        const lookup = buildPriceLookup(vault.payload!)
        const built = buildEtherscanTransactions({
          address: connection.address,
          accountId: connection.accountId,
          normal: fetched.normal,
          internal: fetched.internal,
          tokens: fetched.tokens,
          priceOn: lookup.priceOn,
          chainId: connection.chainId,
        })
        result.skipped = built.skipped
        incoming = keepFromStartDate(built.transactions, connection.startDate, result.skipped)
        result.withoutPrice = incoming.filter((t) => !(t.price > 0)).length
        result.requests = fetched.requests
        lastBlock = fetched.lastBlock
      }

      const { fresh, duplicates } = onlyNew(incoming, known)
      result.added = fresh.length
      result.duplicates = duplicates
      result.uncategorized = fresh.filter((tx) => tx.uncategorized).length
      const now = new Date().toISOString()

      vault.mutatePayload((payload) => {
        linkSavedMigrationLegs(payload, incoming)
        result.updated = backfillSavedFees(payload, incoming)
        payload.transactions.push(...fresh.map((tx) => ({ ...tx, id: randomUUID(), importedAt: now })))
        const stored = payload.exchangeConnections.find((c) => c.id === connection.id)
        if (stored) {
          stored.lastSyncedAt = now
          if (stored.provider === 'etherscan') stored.lastBlock = Math.max(stored.lastBlock, lastBlock)
          if (stored.provider === 'coinbase') stored.rulesVersion = COINBASE_RULES_VERSION
        }
      })
    } catch (err) {
      result.error = errorText(err, 'Sync failed')
    }
    return result
  }

  /** Read every connection, add the records that are new, pair transfers between the user's own wallets, and rebuild the lots. */
  async function syncAll(fetchImpl?: typeof fetch): Promise<CryptoSyncResult | null> {
    const p = vault.payload
    if (!p) return null
    if (connections.value.length === 0) {
      lastError.value = 'Add a Coinbase or Etherscan connection first.'
      state.value = 'error'
      return null
    }
    const base = getWorkerBaseUrl()
    if (!base) {
      lastError.value = 'Worker URL not configured'
      state.value = 'error'
      return null
    }

    state.value = 'syncing'
    lastError.value = null
    const startedAt = new Date().toISOString()
    const ctx: ProxyContext = { workerBase: base, fetchImpl }
    const unlisted = new Set<string>()
    const priceFailed = new Set<string>()
    const results: ConnectionResult[] = []

    try {
      for (const connection of [...connections.value]) {
        results.push(await syncConnection(connection, ctx, unlisted, priceFailed))
      }

      progress.value = 'Reading coin prices…'
      const prices = await fetchPrices(knownCoins(vault.payload!), fetchImpl, unpricedSince(vault.payload!))
      for (const coin of prices.unlisted) unlisted.add(coin)
      for (const coin of prices.failed) priceFailed.add(coin)

      progress.value = 'Rebuilding tax lots…'
      let transfersLinked = 0
      const completedAt = new Date().toISOString()
      vault.mutatePayload((payload) => {
        repriceUnpriced(payload)
        transfersLinked = autoLinkTransfers(payload.transactions, cryptoAccountIds(payload))
        recalculateDerivedDataFromTransactions(payload)
        payload.lastSyncSummary = {
          startedAt,
          completedAt,
          accountsSynced: results.filter((r) => !r.error).length,
          transactionsAdded: results.reduce((sum, r) => sum + r.added, 0),
          transactionsUpdated: results.reduce((sum, r) => sum + r.updated, 0),
          positionsUpdated: payload.positions.length,
          deduplicatedCount: results.reduce((sum, r) => sum + r.duplicates, 0),
          errors: results.filter((r) => r.error).map((r) => `${r.accountName}: ${r.error}`),
        }
      })

      await saveIfPossible()
      lastResult.value = {
        startedAt,
        completedAt,
        connections: results,
        transfersLinked,
        unlistedCoins: [...unlisted].sort(),
        priceFailedCoins: [...priceFailed].sort(),
      }
      state.value = results.some((r) => r.error) ? 'error' : 'done'
      if (state.value === 'error') lastError.value = results.find((r) => r.error)?.error ?? 'Sync failed'
      return lastResult.value
    } catch (err) {
      lastError.value = errorText(err, 'Sync failed')
      state.value = 'error'
      return null
    } finally {
      progress.value = null
    }
  }

  /**
   * Undo a pair of transfer legs (for example a wrong match made by Sync). Each leg then stands alone: a
   * transfer out removes its lots with no gain, and a transfer in is a purchase. Sync does not pair them again.
   */
  function unlinkTransfer(linkId: string): void {
    vault.mutatePayload((p) => {
      for (const tx of p.transactions) {
        if (tx.linkId === linkId) tx.linkId = `unlinked:${tx.id}`
      }
      recalculateDerivedDataFromTransactions(p)
    })
  }

  /**
   * Settle an uncategorized record, or change a checked one again. `transfer` makes it a transfer as Sync saved it
   * (income goes back to coins that arrived; a link undone for income stays undone). An income type makes coins
   * that arrived income at the Yahoo price of the day (else the record's own price); a link to another leg is undone first.
   */
  function categorizeRecord(transactionId: string, category: RecordCategory): void {
    vault.mutatePayload((p) => {
      const tx = p.transactions.find((t) => t.id === transactionId && typeof t.uncategorized === 'boolean')
      if (!tx) throw new Error('Record not found.')
      if (category === 'transfer') {
        if (isIncomeType(tx.type)) tx.type = TransactionType.TRANSFER_IN
      } else {
        if (!isIncomeType(category)) throw new Error('Choose Staking, Earn, Mining or Airdrop.')
        if (tx.type !== TransactionType.TRANSFER_IN && !isIncomeType(tx.type)) throw new Error('Only coins that arrived can be income.')
        if (tx.linkId) {
          for (const other of p.transactions) {
            if (other.id !== tx.id && other.linkId === tx.linkId) other.linkId = `unlinked:${other.id}`
          }
          tx.linkId = `unlinked:${tx.id}`
        }
        tx.type = category
        applyMarketPrices([tx], buildPriceLookup(p))
      }
      tx.uncategorized = false
      recalculateDerivedDataFromTransactions(p)
    })
  }

  return {
    state,
    progress,
    lastResult,
    lastError,
    priceState,
    isSyncing,
    isRefreshingPrices,
    accounts,
    connections,
    coins,
    warnings,
    transferPairs,
    taxYears,
    reportFor,
    addAccount,
    addCoinbaseConnection,
    addEtherscanConnection,
    removeConnection,
    setWorthless,
    refreshPrices,
    syncAll,
    unlinkTransfer,
    uncategorizedRecords,
    checkedRecords,
    categorizeRecord,
  }
})
