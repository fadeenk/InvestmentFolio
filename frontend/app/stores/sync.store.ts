// ─────────────────────────────────────────────────────────────────────────────
// stores/sync.store.ts
//
// One Sync reads exchange records, prices and fund data at the same time, then
// changes the open data once and saves once. It also holds the status that the
// top strip shows. Rules: docs/superpowers/specs/2026-12-01-net-worth-design.md,
// section 21.
// ─────────────────────────────────────────────────────────────────────────────

import { defineStore } from 'pinia'
import { computed, ref, toRaw, watch } from 'vue'
import { useVaultStore } from './vault.store'
import { ImportSource } from '@/types/enums'
import type { ExchangeConnection, FundProfile, PricePoint, VaultPayload } from '@/types/vault'
import { wantedSymbols } from '@/utils/allocation'
import { coinsNeeded, emptyConnectionResult, knownExternalIds, readConnection, savedCashOf } from '@/utils/exchangeRecords'
import type { ConnectionRead, ConnectionResult } from '@/utils/exchangeRecords'
import { fundSymbolsToRead, readFundData } from '@/utils/fundReader'
import { letPageAnswer } from '@/utils/letPageAnswer'
import { addDays, todayISO } from '@/utils/netWorth'
import { planPrices } from '@/utils/pricePlan'
import type { FilePrice, PriceNeed } from '@/utils/pricePlan'
import { createPriceReader } from '@/utils/priceReader'
import type { PriceAnswer } from '@/utils/priceReader'
import { applySync } from '@/utils/syncApply'
import { createSyncFetch } from '@/utils/syncFetch'
import { getWorkerBaseUrl } from '@/utils/worker'

/** A Sync starts on open when the last full one is older than this. */
const DUE_AFTER_MS = 15 * 60_000
const REQUEST_TIMEOUT_MS = 15_000

export interface SyncSource {
  id: string
  label: string
  /** The name in the list of what is being updated. */
  shortLabel: string
  state: 'reading' | 'done' | 'failed'
  /** Symbols that were read. */
  read: number
  /** Symbols with no answer. They keep their saved values. */
  failed: string[]
  /** Symbols that Yahoo does not list. */
  unlisted: string[]
  /** New records of an exchange, once they are in the file. */
  newRecords: number | null
  error: string | null
}

export type SyncView = 'updating' | 'offline' | 'failed' | 'fresh' | 'saved' | 'empty' | 'never'

/** What the last Sync did with the exchange records, for the Crypto page. */
export interface ExchangeResult {
  connections: ConnectionResult[]
  transfersLinked: number
  /** Coins that Yahoo does not list. They use the prices of the own trades. */
  unlistedCoins: string[]
  priceFailedCoins: string[]
}

export interface SyncOptions {
  fetchImpl?: typeof fetch
  /** Milliseconds between two requests to one exchange. */
  delayMs?: number
  retryDelayMs?: number
  timeoutMs?: number
}

/** The parts of a Sync to read: all of it, or only the named connections and symbols. */
interface Scope {
  records: 'all' | ReadonlySet<string>
  prices: 'all' | ReadonlySet<string>
  funds: 'due' | 'all' | ReadonlySet<string>
}

const EVERYTHING: Scope = { records: 'all', prices: 'all', funds: 'due' }
const NONE: ReadonlySet<string> = new Set()

const PRICE_SOURCES: Record<PriceNeed['kind'], Pick<SyncSource, 'id' | 'label' | 'shortLabel'>> = {
  stock: { id: 'stocks', label: 'Stocks and funds', shortLabel: 'stocks' },
  coin: { id: 'coins', label: 'Coins', shortLabel: 'coins' },
  metal: { id: 'metals', label: 'Gold and silver', shortLabel: 'metals' },
}
const FUND_SOURCE = { id: 'funds', label: 'Fund data', shortLabel: 'fund data' }
const PROVIDER_NAMES: Record<ExchangeConnection['provider'], string> = { coinbase: 'Coinbase', etherscan: 'Etherscan' }

function connectionSource(connection: ExchangeConnection, p: VaultPayload): Pick<SyncSource, 'id' | 'label' | 'shortLabel'> {
  const name = PROVIDER_NAMES[connection.provider]
  const hasTwin = p.exchangeConnections.some((other) => other.id !== connection.id && other.provider === connection.provider)
  const account = p.assets.find((a) => a.id === connection.accountId)?.displayName
  const label = hasTwin && account ? `${name} (${account})` : name
  return { id: `connection:${connection.id}`, label, shortLabel: label }
}

/** One of each kind in turn, so stocks, coins and metals all start at once. */
function inTurn(needs: readonly PriceNeed[]): PriceNeed[] {
  const place = new Map<string, number>()
  const placed = needs.map((need) => {
    const index = place.get(need.kind) ?? 0
    place.set(need.kind, index + 1)
    return { need, index }
  })
  return placed.sort((a, b) => a.index - b.index).map(({ need }) => need)
}

function isDue(lastFullSyncAt: string | undefined, now: number): boolean {
  const last = Date.parse(lastFullSyncAt ?? '')
  // A time in the future comes from a wrong clock.
  return !Number.isFinite(last) || last > now || now - last > DUE_AFTER_MS
}

function isEmpty(part: Scope[keyof Scope]): boolean {
  return typeof part !== 'string' && part.size === 0
}

function settle(source: SyncSource): void {
  source.state = source.error !== null || source.failed.length > 0 ? 'failed' : 'done'
}

function isBrowserOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false
}

export const useSyncStore = defineStore('sync', () => {
  const vault = useVaultStore()

  const phase = ref<'idle' | 'reading' | 'saving'>('idle')
  const sources = ref<SyncSource[]>([])
  /** Held funds that have their price from a bank file. */
  const fromFile = ref<FilePrice[]>([])
  const lastExchangeResult = ref<ExchangeResult | null>(null)
  /** Why a Sync could not change the data, although its sources answered. */
  const lastError = ref<string | null>(null)
  const isOnline = ref(isBrowserOnline())
  /** True when a Sync of the open file ended. */
  const hasRun = ref(false)
  /** True when the last full Sync ran while this file was open, or just before. */
  const isFresh = ref(false)

  let running: AbortController | null = null
  let failures = { records: NONE, prices: NONE, funds: NONE }
  /** When the Sync ended that the failures come from. It counts as full from then on when "Try again" reads them all. */
  let fullAt: string | null = null
  /** Fund symbols that Yahoo did not list since the file was opened. */
  const unlistedFunds = new Set<string>()
  /** Symbols of a saved import that wait for the running Sync to end, or for the device to be online. */
  const newSymbols = new Set<string>()

  /** Stop a running Sync and forget what it found. The open data stays as it is. */
  function reset(): void {
    running?.abort()
    running = null
    phase.value = 'idle'
    sources.value = []
    fromFile.value = []
    lastExchangeResult.value = null
    lastError.value = null
    hasRun.value = false
    isFresh.value = false
    failures = { records: NONE, prices: NONE, funds: NONE }
    fullAt = null
    unlistedFunds.clear()
    newSymbols.clear()
  }

  // A Sync belongs to one open file. When the file is locked or replaced, it stops and changes nothing.
  watch(() => vault.payload, reset, { flush: 'sync' })

  const isRunning = computed(() => phase.value !== 'idle')
  /** Every source that the open file needs, also before the first Sync. */
  const neededSources = computed<Array<Pick<SyncSource, 'id' | 'label'>>>(() => {
    void vault.revision
    if (!vault.payload) return []
    const p = toRaw(vault.payload)
    const kinds = new Set(planPrices(p).needs.map((need) => need.kind))
    const prices = (['stock', 'coin', 'metal'] as const).filter((kind) => kinds.has(kind)).map((kind) => PRICE_SOURCES[kind])
    const funds = wantedSymbols(p).length > 0 ? [FUND_SOURCE] : []
    return [...p.exchangeConnections.map((connection) => connectionSource(connection, p)), ...prices, ...funds]
  })
  const failedSources = computed(() => sources.value.filter((source) => source.state === 'failed'))
  const lastFullSyncAt = computed(() => vault.payload?.lastFullSyncAt ?? null)

  const view = computed<SyncView>(() => {
    if (isRunning.value) return 'updating'
    if (!isOnline.value) return 'offline'
    if (failedSources.value.length > 0 || lastError.value) return 'failed'
    if (isFresh.value) return 'fresh'
    if (hasRun.value && sources.value.length === 0) return 'empty'
    return lastFullSyncAt.value ? 'saved' : 'never'
  })

  if (typeof window !== 'undefined') {
    window.addEventListener('offline', () => (isOnline.value = false))
    window.addEventListener('online', () => {
      isOnline.value = true
      void wakeUp()
    })
  }

  async function run(scope: Scope, options: SyncOptions): Promise<void> {
    if (!vault.payload || isRunning.value) return
    const open = vault.payload
    const file = toRaw(open)
    const cashAtStart = savedCashOf(file)
    const stop = new AbortController()
    running = stop
    phase.value = 'reading'
    lastError.value = null

    const base = getWorkerBaseUrl()
    const today = todayISO()
    const send = base ? (options.fetchImpl ?? fetch) : () => Promise.reject(new Error('Worker URL not configured'))
    const fetchImpl = createSyncFetch(send as typeof fetch, stop.signal, options.timeoutMs ?? REQUEST_TIMEOUT_MS)
    const reader = createPriceReader({ base, fetchImpl, today, retryDelayMs: options.retryDelayMs })

    const isStopped = (): boolean => running !== stop
    if (scope === EVERYTHING) sources.value = []
    const begin = (source: Pick<SyncSource, 'id' | 'label' | 'shortLabel'>): SyncSource => {
      const fresh: SyncSource = { ...source, state: 'reading', read: 0, failed: [], unlisted: [], newRecords: null, error: null }
      if (isStopped()) return fresh
      const shown = sources.value.find((s) => s.id === source.id)
      // "Try again" adds to what the source gave before.
      if (shown) return Object.assign(shown, { state: 'reading', failed: [], newRecords: null, error: null })
      sources.value.push(fresh)
      return sources.value.at(-1)!
    }

    // ── Prices ───────────────────────────────────────────────────────────────

    const prices = new Map<string, PriceAnswer>()
    const answeredFrom = new Map<string, string>()
    const askedFrom = new Map<string, string>()
    const askedNames = new Set<string>()
    const lastRead = new Map<string, Promise<void>>()
    const failedPrices = new Set<string>()
    const priceSources = new Map<PriceNeed['kind'], { source: SyncSource; open: number }>()

    async function readPrice(need: PriceNeed, before: Promise<void> | undefined): Promise<void> {
      const kind = priceSources.get(need.kind) ?? { source: begin(PRICE_SOURCES[need.kind]), open: 0 }
      priceSources.set(need.kind, kind)
      const { source } = kind
      source.state = 'reading'
      kind.open++
      // A new record can need an older price of a coin that is being read.
      await before
      const answer = await reader.read(need, file.priceHistory[need.symbol] ?? [])
      // Yahoo lists each metal, so a metal with no price is an answer that is missing.
      const isFailed = answer.state === 'failed' || (answer.state === 'unlisted' && need.kind === 'metal')

      if (answer.state === 'read') prices.set(need.symbol, answer)
      source.failed = source.failed.filter((name) => name !== need.name)
      failedPrices.delete(need.symbol)
      if (isFailed) {
        source.failed.push(need.name)
        failedPrices.add(need.symbol)
      } else {
        answeredFrom.set(need.symbol, need.from)
        if (answer.state === 'read') source.read += before ? 0 : 1
        else if (!source.unlisted.includes(need.name)) source.unlisted.push(need.name)
      }
      if (--kind.open === 0) settle(source)
    }

    async function readPrices(incoming: ReadonlyMap<string, string>): Promise<void> {
      const plan = planPrices(file, { today, incoming })
      if (!isStopped() && scope.prices === 'all') fromFile.value = plan.fromFile
      const needs = plan.needs.filter((need) => {
        if (scope.prices !== 'all' && !scope.prices.has(need.symbol) && !incoming.has(need.name)) return false
        return need.from < (askedFrom.get(need.symbol) ?? '9999')
      })
      await Promise.all(
        inTurn(needs).map((need) => {
          askedFrom.set(need.symbol, need.from)
          askedNames.add(need.name)
          const read = readPrice(need, lastRead.get(need.symbol))
          lastRead.set(need.symbol, read)
          return read
        }),
      )
    }

    // ── Exchange records ─────────────────────────────────────────────────────

    const reads: ConnectionRead[] = []
    const errors = new Map<string, string>()
    const connections = file.exchangeConnections.filter((c) => scope.records === 'all' || scope.records.has(c.id))
    const connectionSources = new Map(connections.map((c) => [c.id, begin(connectionSource(c, file))]))

    async function readConnections(provider: ExchangeConnection['provider']): Promise<void> {
      // One after another: the limit on requests belongs to the service.
      for (const connection of connections.filter((c) => c.provider === provider)) {
        const source = connectionSources.get(connection.id)!
        try {
          const ctx = { workerBase: base, fetchImpl, delayMs: options.delayMs }
          reads.push(await readConnection({ ...connection }, ctx, knownExternalIds(file)))
        } catch (err) {
          const message = err instanceof Error && err.message ? err.message : 'No answer'
          errors.set(connection.id, message)
          source.error = message
        }
        settle(source)
      }
    }

    // ── Fund data ────────────────────────────────────────────────────────────

    let profiles: Record<string, FundProfile> = {}
    let failedFunds: string[] = []

    async function readFunds(): Promise<void> {
      if (isEmpty(scope.funds)) return
      const wanted = wantedSymbols(file)
      if (wanted.length === 0) return
      const { funds } = scope
      const again = funds === 'due' ? undefined : funds
      const skip = funds === 'due' ? new Set(unlistedFunds) : funds === 'all' ? undefined : new Set(wanted.filter((symbol) => !funds.has(symbol)))
      const source = begin(FUND_SOURCE)
      if (fundSymbolsToRead(file, { again, skip }).length > 0) {
        const answer = await readFundData(file, { base, fetchImpl, again, skip })
        profiles = answer.profiles
        failedFunds = answer.failed
        source.read = Object.keys(profiles).length
        source.failed = answer.failed
        if (isStopped()) return
        for (const symbol of Object.keys(profiles)) unlistedFunds.delete(symbol)
        for (const symbol of answer.notFound) unlistedFunds.add(symbol)
      }
      source.unlisted = [...unlistedFunds]
      settle(source)
    }

    // ── All of it ────────────────────────────────────────────────────────────

    try {
      const rest = Promise.all([readPrices(new Map()), readFunds()])
      // Its failure is handled below, after the exchanges answered.
      rest.catch(() => {})
      await Promise.all([readConnections('coinbase'), readConnections('etherscan')])

      // The user can remove a connection during the reads. Its coins need no price then.
      const kept = reads.filter((read) => file.exchangeConnections.some((c) => c.id === read.connection.id))
      const incoming = new Map<string, string>()
      for (const read of kept) {
        for (const [coin, day] of coinsNeeded(read, knownExternalIds(file))) if (day < (incoming.get(coin) ?? '9999')) incoming.set(coin, day)
      }
      await Promise.all([rest, readPrices(incoming)])
      // The user can add a holding during the reads.
      const revisionAtLastRead = vault.revision
      await readPrices(incoming)
      await letPageAnswer()
      if (isStopped()) return

      phase.value = 'saving'
      const now = new Date().toISOString()
      dropRemovedConnections(file)

      // What this Sync did not ask for keeps its earlier failure.
      failures = {
        records: new Set([...(isEmpty(scope.records) ? failures.records : errors.keys())].filter((id) => file.exchangeConnections.some((c) => c.id === id))),
        prices: isEmpty(scope.prices) && failedPrices.size === 0 ? failures.prices : failedPrices,
        funds: isEmpty(scope.funds) ? failures.funds : new Set(failedFunds),
      }
      // A symbol that came in after the last read needs another Sync, so this one is not full.
      const isMissed =
        vault.revision !== revisionAtLastRead &&
        planPrices(file, { today }).needs.some((need) => !askedNames.has(need.name) && !file.priceHistory[need.symbol]?.length)
      if (scope === EVERYTHING) fullAt = sources.value.length > 0 && !isMissed ? now : null
      const hasFailure = failures.records.size + failures.prices.size + failures.funds.size > 0
      const isFull = fullAt !== null && !hasFailure

      // With no answer from any source, the open data stays exactly as it is.
      const isAnswered = !hasFailure || prices.size + kept.length + Object.keys(profiles).length > 0
      const outcome = isAnswered ? applySync(file, { prices, answeredFrom, connections: kept, profiles, cashAtStart }, now, todayISO()) : null
      if (outcome) {
        const write = (p: VaultPayload): void => {
          Object.assign(p, outcome.next)
          if (isFull && fullAt) p.lastFullSyncAt = fullAt
        }
        if (outcome.isChanged) vault.mutatePayload(write)
        else vault.mutatePayloadSilent(write)
      }

      // A failed source that is not needed any more has nothing left to read.
      for (const source of sources.value) if (source.state === 'reading') settle(source)
      for (const [id, source] of connectionSources) source.newRecords = outcome?.results.get(id)?.added ?? null
      keepExchangeResult(outcome?.results ?? new Map(), errors, outcome?.transfersLinked ?? 0, file)

      await letPageAnswer()
      if (isStopped()) return
      if (outcome?.isChanged && vault.fileHandle) {
        // No click is near, so a file that the browser will not write stays marked as changed: no download, and the handle stays.
        await vault.saveVault({ background: true }).catch(() => {})
      }
      if (isStopped()) return
      isFresh.value = isFull
    } catch (err) {
      if (isStopped()) return
      stop.abort()
      lastError.value = err instanceof Error && err.message ? err.message : 'Unknown error'
      sources.value = sources.value.filter((source) => source.state !== 'reading')
      newSymbols.clear()
    }
    running = null
    hasRun.value = true
    phase.value = 'idle'
    // This Sync names a symbol that it could not read, so asking again at once gives nothing new.
    for (const name of askedNames) newSymbols.delete(name)
    if (newSymbols.size > 0) void readNewSymbols([], options)
  }

  /** A connection that the user removed is not a source any more. */
  function dropRemovedConnections(p: VaultPayload): void {
    const open = new Set(p.exchangeConnections.map((c) => `connection:${c.id}`))
    sources.value = sources.value.filter((source) => !source.id.startsWith('connection:') || open.has(source.id))
  }

  function keepExchangeResult(
    results: ReadonlyMap<string, ConnectionResult | null>,
    errors: ReadonlyMap<string, string>,
    transfersLinked: number,
    p: VaultPayload,
  ): void {
    if (p.exchangeConnections.length === 0) {
      lastExchangeResult.value = null
      return
    }
    const earlier = new Map((lastExchangeResult.value?.connections ?? []).map((result) => [result.connectionId, result]))
    const list = p.exchangeConnections.flatMap((connection) => {
      const error = errors.get(connection.id)
      const accountName = p.assets.find((a) => a.id === connection.accountId)?.displayName ?? 'Unknown'
      if (error !== undefined) return [{ ...emptyConnectionResult(connection, accountName), error }]
      return results.get(connection.id) ?? earlier.get(connection.id) ?? []
    })
    const coins = sources.value.find((source) => source.id === PRICE_SOURCES.coin.id)
    lastExchangeResult.value = {
      connections: list,
      transfersLinked,
      unlistedCoins: [...(coins?.unlisted ?? [])].sort(),
      priceFailedCoins: [...(coins?.failed ?? [])].sort(),
    }
  }

  /** Read everything. The Sync button does this at any time. */
  function start(options: SyncOptions = {}): Promise<void> {
    return run(EVERYTHING, options)
  }

  /** An import after the last full Sync brought a symbol that still has no price: the device was offline, or the page was closed. */
  function hasUnreadImport(p: VaultPayload): boolean {
    const last = p.lastFullSyncAt ?? ''
    // The records of a fund can be older than the ticker that the user gave it.
    const names = new Set(Object.values(p.fundTickers ?? {}))
    for (const tx of p.transactions) if (tx.importSource === ImportSource.CSV_IMPORT && tx.importedAt > last) names.add((tx.symbol ?? '').toUpperCase())
    return planPrices(p).needs.some(({ name, symbol }) => names.has(name) && p.fundTickers?.[name] !== null && !p.priceHistory[symbol]?.length)
  }

  /**
   * Start a Sync when the file is opened: the switch is on, the device is online, and the last full Sync is old or did not
   * read an import.
   */
  async function startIfDue(options: SyncOptions = {}): Promise<void> {
    if (!vault.payload) return
    const p = toRaw(vault.payload)
    if (!isDue(p.lastFullSyncAt, Date.now()) && !hasUnreadImport(p)) {
      isFresh.value = true
      return
    }
    if (p.syncOnOpen !== false && isOnline.value) await start(options)
  }

  /**
   * Start a Sync when an import brought symbols with no price. During a Sync it waits for the end, and offline for the
   * connection.
   */
  async function readNewSymbols(symbols: readonly string[], options: SyncOptions = {}): Promise<void> {
    for (const symbol of symbols) newSymbols.add(symbol)
    if (newSymbols.size === 0 || !vault.payload || isRunning.value || !isOnline.value) return
    const file = toRaw(vault.payload)
    const isNeeded = planPrices(file).needs.some((need) => newSymbols.has(need.name) && !file.priceHistory[need.symbol]?.length)
    newSymbols.clear()
    if (isNeeded) await start(options)
  }

  /** The device is online again. */
  async function wakeUp(): Promise<void> {
    await readNewSymbols([])
    if (!hasRun.value) await startIfDue()
  }

  /**
   * The close of a symbol on `day`, or on the last trading day in the week before it. Null with no answer. It changes
   * nothing: the Update page compares it with the share price in a file.
   */
  async function readClose(symbol: string, day: string, options: SyncOptions = {}): Promise<PricePoint | 'unlisted' | null> {
    const from = addDays(day, -7)
    const closeOf = (points: readonly PricePoint[]): PricePoint | undefined => points.findLast((point) => point.date >= from && point.date <= day)
    const saved = closeOf(vault.payload?.priceHistory[symbol] ?? [])
    if (saved) return { ...saved }
    const base = getWorkerBaseUrl()
    if (!base || !isOnline.value) return null
    const fetchImpl = createSyncFetch(options.fetchImpl ?? fetch, new AbortController().signal, options.timeoutMs ?? REQUEST_TIMEOUT_MS)
    const reader = createPriceReader({ base, fetchImpl, today: todayISO(), retryDelayMs: options.retryDelayMs })
    const answer = await reader.read({ kind: 'stock', symbol, name: symbol, from, hole: null, held: false, live: false }, [])
    if (answer.state === 'unlisted') return 'unlisted'
    return (answer.state === 'read' && closeOf(answer.points)) || null
  }

  /** Read only what failed. When all of it answers now, the Sync is full. */
  async function retryFailed(options: SyncOptions = {}): Promise<void> {
    if (isRunning.value || !vault.payload) return
    if (failures.records.size + failures.prices.size + failures.funds.size === 0) return start(options)
    dropRemovedConnections(vault.payload)
    for (const source of failedSources.value) Object.assign(source, { state: 'reading', failed: [], error: null })
    return run({ ...failures }, options)
  }

  /** Read the fund data of every holding again, also data that is not old yet. */
  function readAllFundData(options: SyncOptions = {}): Promise<void> {
    return run({ records: NONE, prices: NONE, funds: 'all' }, options)
  }

  return {
    phase,
    sources,
    fromFile,
    lastExchangeResult,
    lastError,
    isOnline,
    hasRun,
    isFresh,
    isRunning,
    neededSources,
    failedSources,
    lastFullSyncAt,
    view,
    start,
    startIfDue,
    readNewSymbols,
    readClose,
    retryFailed,
    readAllFundData,
    reset,
  }
})
