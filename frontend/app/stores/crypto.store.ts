import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { useVaultStore } from './vault.store'
import { AccountType, AssetKind, Bank, ValuationMode } from '@/types/enums'
import type { Account, CoinbaseConnection, EtherscanConnection, ExchangeConnection, PricePoint, VaultPayload } from '@/types/vault'
import { accountsOf, cryptoAccountIds } from '@/utils/accounts'
import { fetchCoinbaseRecords } from '@/utils/coinbase'
import { computeCryptoLedger } from '@/utils/cryptoLedger'
import type { LedgerWarning } from '@/utils/cryptoLedger'
import { buildPriceLookup, yahooSymbolFor } from '@/utils/cryptoPrices'
import type { PriceInfo } from '@/utils/cryptoPrices'
import { buildCryptoReport, cryptoTaxYears } from '@/utils/cryptoReport'
import type { CryptoTaxReport } from '@/utils/cryptoReport'
import { applyMarketPrices, autoLinkTransfers, buildCoinbaseTransactions, buildEtherscanTransactions, needsMarketPrice } from '@/utils/cryptoTransactions'
import type { NewCryptoTransaction } from '@/utils/cryptoTransactions'
import { randomUUID } from '@/utils/crypto'
import { fetchEtherscanRecords } from '@/utils/etherscan'
import type { ProxyContext } from '@/utils/exchangeProxy'
import { recalculateDerivedDataFromTransactions } from '@/utils/ledger'
import { daysBetween, todayISO } from '@/utils/netWorth'
import { getWorkerBaseUrl } from '@/utils/worker'

export type CryptoSyncState = 'idle' | 'syncing' | 'done' | 'error'

export interface ConnectionResult {
  connectionId: string
  provider: ExchangeConnection['provider']
  accountName: string
  added: number
  /** Records that were already in the file. */
  duplicates: number
  /** Records that were not turned into transactions, by reason. */
  skipped: Record<string, number>
  /** Transactions saved with no USD price. */
  withoutPrice: number
  requests: number
  error: string | null
}

export interface CryptoSyncResult {
  startedAt: string
  completedAt: string
  connections: ConnectionResult[]
  transfersLinked: number
  /** Coins whose price Yahoo could not give. They use the prices of the own trades. */
  unlistedCoins: string[]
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
}

export interface NewEtherscanConnection {
  accountId: string
  apiKey: string
  address: string
  chainId?: number
}

const ETHEREUM_ADDRESS = /^0x[0-9a-fA-F]{40}$/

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
    const id = randomUUID()
    vault.mutatePayload((p) => {
      assertCryptoAccount(p, input.accountId)
      const connection: CoinbaseConnection = { id, provider: 'coinbase', accountId: input.accountId, lastSyncedAt: null, keyName, privateKey }
      p.exchangeConnections.push(connection)
    })
    return id
  }

  function addEtherscanConnection(input: NewEtherscanConnection): string {
    const apiKey = requireText(input.apiKey, 'The Etherscan API key is required.')
    const address = requireText(input.address, 'The address is required.')
    if (!ETHEREUM_ADDRESS.test(address)) throw new Error('The address must look like 0x followed by 40 hex characters.')
    const id = randomUUID()
    vault.mutatePayload((p) => {
      assertCryptoAccount(p, input.accountId)
      const connection: EtherscanConnection = {
        id,
        provider: 'etherscan',
        accountId: input.accountId,
        lastSyncedAt: null,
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

  /** Coins held, or ever bought, sold, moved or earned in a crypto account. */
  function knownCoins(p: VaultPayload): string[] {
    const ids = cryptoAccountIds(p)
    const symbols = new Set<string>()
    for (const tx of p.transactions) if (ids.has(tx.accountId) && tx.symbol) symbols.add(tx.symbol.toUpperCase())
    return [...symbols].sort()
  }

  /**
   * Fetch Yahoo daily prices for the coins and save them in priceHistory. A coin that Yahoo
   * does not list is skipped: it keeps using the prices of the own trades. Returns the skipped coins.
   */
  async function fetchPrices(symbols: readonly string[], fetchImpl: typeof fetch = fetch): Promise<string[]> {
    const p0 = vault.payload
    if (!p0 || symbols.length === 0) return []
    const base = getWorkerBaseUrl()
    if (!base) throw new Error('Worker URL not configured')

    const today = todayISO()
    const ids = cryptoAccountIds(p0)
    const earliest = new Map<string, string>()
    for (const tx of p0.transactions) {
      if (!ids.has(tx.accountId) || !tx.symbol) continue
      const coin = tx.symbol.toUpperCase()
      const date = tx.date.slice(0, 10)
      if (!earliest.has(coin) || date < earliest.get(coin)!) earliest.set(coin, date)
    }

    const fetched = new Map<string, PricePoint[]>()
    const unlisted: string[] = []
    for (const coin of symbols) {
      const symbol = yahooSymbolFor(coin)
      const cached = p0.priceHistory[symbol] ?? []
      const latest = cached[cached.length - 1]?.date
      if (latest && daysBetween(latest, today) <= 1) continue

      const since = earliest.get(coin) ?? today
      const range = latest && daysBetween(latest, today) <= 25 ? '1mo' : historyRangeFor(daysBetween(since, today) + 7)
      try {
        const res = await fetchImpl(`${base}/api/market/history?symbol=${encodeURIComponent(symbol)}&range=${range}`)
        if (!res.ok) throw new Error(`History fetch failed: ${res.status}`)
        const body = (await res.json()) as { candles?: Array<{ date: string; close: number }> }
        const points = (body.candles ?? []).filter((c) => typeof c.close === 'number' && c.close > 0).map((c) => ({ date: c.date, close: c.close }))
        if (points.length === 0) throw new Error('No prices')
        fetched.set(symbol, points)
      } catch {
        unlisted.push(coin)
      }
    }

    if (fetched.size > 0) {
      vault.mutatePayload((p) => {
        for (const [symbol, points] of fetched) p.priceHistory[symbol] = mergePoints(p.priceHistory[symbol] ?? [], points)
      })
    }
    return unlisted
  }

  async function refreshPrices(fetchImpl: typeof fetch = fetch): Promise<string[]> {
    const p = vault.payload
    if (!p) return []
    priceState.value = 'syncing'
    lastError.value = null
    try {
      const unlisted = await fetchPrices(knownCoins(p), fetchImpl)
      vault.mutatePayload((payload) => recalculateDerivedDataFromTransactions(payload))
      await saveIfPossible()
      priceState.value = 'done'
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
      await vault.saveVault().catch(() => {
        // _writeBuffer already set lastError and cleared a stale handle
      })
    }
  }

  function knownExternalIds(p: VaultPayload): Set<string> {
    const ids = new Set<string>()
    for (const tx of p.transactions) if (tx.externalId) ids.add(tx.externalId)
    return ids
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

  async function syncConnection(connection: ExchangeConnection, ctx: ProxyContext, unlisted: Set<string>): Promise<ConnectionResult> {
    const p = vault.payload!
    const accountName = p.assets.find((a) => a.id === connection.accountId)?.displayName ?? 'Unknown'
    const result: ConnectionResult = {
      connectionId: connection.id,
      provider: connection.provider,
      accountName,
      added: 0,
      duplicates: 0,
      skipped: {},
      withoutPrice: 0,
      requests: 0,
      error: null,
    }

    try {
      const known = knownExternalIds(p)
      let incoming: NewCryptoTransaction[]
      let lastBlock = 0

      if (connection.provider === 'coinbase') {
        progress.value = `Reading ${accountName} from Coinbase…`
        const fetched = await fetchCoinbaseRecords(connection, ctx, known)
        const built = buildCoinbaseTransactions(fetched.records, connection.accountId)
        incoming = built.transactions
        result.skipped = built.skipped
        result.requests = fetched.requests

        // Coinbase rounds USD values to cents, so rewards and zero-value records take a Yahoo price.
        const fresh = onlyNew(incoming, known).fresh
        const needPrice = [...new Set(fresh.filter(needsMarketPrice).map((t) => t.symbol))]
        if (needPrice.length > 0) {
          progress.value = 'Reading coin prices…'
          for (const coin of await fetchPrices(needPrice, ctx.fetchImpl)) unlisted.add(coin)
          result.withoutPrice = applyMarketPrices(fresh, buildPriceLookup(vault.payload!).priceOn)
        }
      } else {
        progress.value = `Reading ${accountName} from Etherscan…`
        const fetched = await fetchEtherscanRecords(connection, ctx)
        const coinsSeen = new Set<string>(['ETH', ...fetched.tokens.map((t) => t.tokenSymbol.toUpperCase()).filter(Boolean)])
        progress.value = 'Reading coin prices…'
        for (const coin of await fetchPrices([...coinsSeen], ctx.fetchImpl)) unlisted.add(coin)
        const lookup = buildPriceLookup(vault.payload!)
        const built = buildEtherscanTransactions({
          address: connection.address,
          accountId: connection.accountId,
          normal: fetched.normal,
          internal: fetched.internal,
          tokens: fetched.tokens,
          priceOn: lookup.priceOn,
        })
        incoming = built.transactions
        result.withoutPrice = built.withoutPrice
        result.requests = fetched.requests
        lastBlock = fetched.lastBlock
      }

      const { fresh, duplicates } = onlyNew(incoming, known)
      result.added = fresh.length
      result.duplicates = duplicates
      const now = new Date().toISOString()

      vault.mutatePayload((payload) => {
        payload.transactions.push(...fresh.map((tx) => ({ ...tx, id: randomUUID(), importedAt: now })))
        const stored = payload.exchangeConnections.find((c) => c.id === connection.id)
        if (stored) {
          stored.lastSyncedAt = now
          if (stored.provider === 'etherscan') stored.lastBlock = Math.max(stored.lastBlock, lastBlock)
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
    const results: ConnectionResult[] = []

    try {
      for (const connection of [...connections.value]) {
        results.push(await syncConnection(connection, ctx, unlisted))
      }

      progress.value = 'Reading coin prices…'
      for (const coin of await fetchPrices(knownCoins(vault.payload!), fetchImpl)) unlisted.add(coin)

      progress.value = 'Rebuilding tax lots…'
      let transfersLinked = 0
      const completedAt = new Date().toISOString()
      vault.mutatePayload((payload) => {
        transfersLinked = autoLinkTransfers(payload.transactions, cryptoAccountIds(payload))
        recalculateDerivedDataFromTransactions(payload)
        payload.lastSyncSummary = {
          startedAt,
          completedAt,
          accountsSynced: results.filter((r) => !r.error).length,
          transactionsAdded: results.reduce((sum, r) => sum + r.added, 0),
          positionsUpdated: payload.positions.length,
          deduplicatedCount: results.reduce((sum, r) => sum + r.duplicates, 0),
          errors: results.filter((r) => r.error).map((r) => `${r.accountName}: ${r.error}`),
        }
      })

      await saveIfPossible()
      lastResult.value = { startedAt, completedAt, connections: results, transfersLinked, unlistedCoins: [...unlisted].sort() }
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

  /** Pair transfers between wallets again, for example after the user added a second wallet. */
  function relinkTransfers(): number {
    let linked = 0
    vault.mutatePayload((p) => {
      linked = autoLinkTransfers(p.transactions, cryptoAccountIds(p))
      if (linked > 0) recalculateDerivedDataFromTransactions(p)
    })
    return linked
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
    taxYears,
    reportFor,
    addAccount,
    addCoinbaseConnection,
    addEtherscanConnection,
    removeConnection,
    setWorthless,
    refreshPrices,
    syncAll,
    relinkTransfers,
  }
})
