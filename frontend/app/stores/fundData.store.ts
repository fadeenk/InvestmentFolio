import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { useVaultStore } from './vault.store'
import { SyncStatus } from '@/types/vault'
import type { FundOverride, FundProfile } from '@/types/vault'
import { isFundDataStale, wantedSymbols } from '@/utils/allocation'
import { normalizeSymbol } from '@/utils/fundComposition'
import { getWorkerBaseUrl } from '@/utils/worker'

/** The Worker takes at most this many symbols per request. */
const BATCH_SIZE = 10
/** Funds of funds are read level by level: holdings, then what they hold, and so on. */
const MAX_ROUNDS = 4

type WorkerProfile = Omit<FundProfile, 'fetchedAt'>

interface FundResponse {
  profiles: Record<string, WorkerProfile>
  notFound: string[]
  failed: Record<string, string>
}

function isFundResponse(value: unknown): value is FundResponse {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  return typeof v.profiles === 'object' && v.profiles !== null && Array.isArray(v.notFound) && typeof v.failed === 'object' && v.failed !== null
}

export interface RefreshSummary {
  /** Symbols read and saved. */
  updated: number
  /** Symbols that Yahoo does not list. */
  notFound: string[]
  /** Symbols that failed and kept their saved profile (or have none). */
  failed: string[]
}

export const useFundDataStore = defineStore('fundData', () => {
  const vault = useVaultStore()

  const status = ref<SyncStatus>(SyncStatus.IDLE)
  const lastError = ref<string | null>(null)
  const lastSummary = ref<RefreshSummary | null>(null)
  const progress = ref<{ current: number; total: number } | null>(null)
  /** Symbols Yahoo did not list in this session. A refresh does not ask again. */
  const unlisted = new Set<string>()

  const isRefreshing = computed(() => status.value === SyncStatus.IN_PROGRESS)

  /**
   * Read the fund data that is missing or older than 30 days. With `all`, read every wanted symbol again.
   * A symbol that fails keeps its saved profile.
   */
  async function refreshFundData(all = false, fetchImpl: typeof fetch = fetch): Promise<RefreshSummary | null> {
    if (!vault.payload || isRefreshing.value) return null
    const base = getWorkerBaseUrl()
    if (!base) {
      lastError.value = 'Worker URL not configured'
      status.value = SyncStatus.ERROR
      return null
    }

    status.value = SyncStatus.IN_PROGRESS
    lastError.value = null
    const summary: RefreshSummary = { updated: 0, notFound: [], failed: [] }
    const attempted = new Set<string>()

    try {
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const payload = vault.payload
        if (!payload) break
        const need = wantedSymbols(payload).filter((symbol) => {
          // "Read all again" asks again for a symbol that Yahoo did not list before.
          if (attempted.has(symbol) || (!all && unlisted.has(symbol))) return false
          const saved = payload.fundData[symbol]
          return all || !saved || isFundDataStale(saved)
        })
        if (need.length === 0) break

        for (let i = 0; i < need.length; i += BATCH_SIZE) {
          const batch = need.slice(i, i + BATCH_SIZE)
          for (const s of batch) attempted.add(s)
          progress.value = { current: Math.min(i + BATCH_SIZE, need.length), total: need.length }
          await readBatch(fetchImpl, base, batch, summary)
        }
      }

      if (vault.fileHandle && summary.updated > 0) {
        // No click is near after the reads, so a file the browser will not write stays marked as changed: no download, and the handle stays.
        await vault.saveVault({ downloadFallback: false }).catch(() => {})
      }
      lastSummary.value = summary
      if (summary.failed.length > 0) lastError.value = `Could not read ${summary.failed.join(', ')}. The saved data stays in use.`
      status.value = summary.failed.length > 0 && summary.updated === 0 ? SyncStatus.ERROR : SyncStatus.SUCCESS
      return summary
    } catch (err) {
      lastError.value = err instanceof Error ? err.message : 'Fund data refresh failed'
      status.value = SyncStatus.ERROR
      return null
    } finally {
      progress.value = null
    }
  }

  async function readBatch(fetchImpl: typeof fetch, base: string, batch: string[], summary: RefreshSummary): Promise<void> {
    let body: unknown
    try {
      const res = await fetchImpl(`${base}/api/market/fund?symbols=${batch.map(encodeURIComponent).join(',')}`)
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as Record<string, unknown>
        throw new Error(typeof err.error === 'string' ? err.error : `Fund data request failed: ${res.status}`)
      }
      body = await res.json()
    } catch {
      summary.failed.push(...batch)
      return
    }
    if (!isFundResponse(body)) {
      summary.failed.push(...batch)
      return
    }

    const data: FundResponse = body
    const fetchedAt = new Date().toISOString()
    // Change the payload only when there is something to save, so a failed read does not mark the file as changed.
    if (Object.keys(data.profiles).length > 0) {
      vault.mutatePayload((p) => {
        for (const [symbol, profile] of Object.entries(data.profiles)) {
          const key = normalizeSymbol(symbol)
          p.fundData[key] = { ...profile, symbol: key, fetchedAt }
          unlisted.delete(key)
          summary.updated++
        }
      })
    }
    for (const symbol of data.notFound) {
      unlisted.add(normalizeSymbol(symbol))
      summary.notFound.push(symbol)
    }
    summary.failed.push(...Object.keys(data.failed))
  }

  // ── Overrides ────────────────────────────────────────────────────────────────

  /** Save the user's data for one holding. An empty override removes it. */
  function setOverride(symbol: string, override: FundOverride): void {
    const key = normalizeSymbol(symbol)
    if (!key) throw new Error('Symbol is required.')
    const mix = override.mix
    if (mix && ![mix.stock, mix.bond, mix.cash].every((n) => Number.isFinite(n) && n >= 0)) throw new Error('Each part of a mix must be a number of 0 or more.')
    if (mix && !(mix.stock + mix.bond + mix.cash > 0)) throw new Error('A mix needs at least one part above 0.')
    if (override.proxy !== undefined) {
      const proxy = normalizeSymbol(override.proxy)
      if (proxy === key) throw new Error('A holding cannot use its own data as a stand-in.')
    }
    const clean: FundOverride = {}
    if (override.assetClass) clean.assetClass = override.assetClass
    // A whole class wins over a mix, so a mix beside it would never count.
    if (mix && !override.assetClass) clean.mix = { stock: mix.stock, bond: mix.bond, cash: mix.cash }
    if (override.region) clean.region = override.region
    if (override.size) clean.size = override.size
    if (override.proxy && override.proxy.trim() !== '') clean.proxy = normalizeSymbol(override.proxy)
    if (override.lookThrough !== undefined) clean.lookThrough = override.lookThrough

    vault.mutatePayload((p) => {
      if (Object.keys(clean).length === 0) Reflect.deleteProperty(p.fundOverrides, key)
      else p.fundOverrides[key] = clean
    })
  }

  function clearOverride(symbol: string): void {
    const key = normalizeSymbol(symbol)
    vault.mutatePayload((p) => {
      Reflect.deleteProperty(p.fundOverrides, key)
    })
  }

  return { status, lastError, lastSummary, progress, isRefreshing, refreshFundData, setOverride, clearOverride }
})
