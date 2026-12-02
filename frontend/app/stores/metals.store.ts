import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { useVaultStore } from './vault.store'
import type { Metal } from '@/types/enums'
import type { PricePoint } from '@/types/vault'
import { METAL_LABELS, METAL_SYMBOLS, heldMetals } from '@/utils/metals'
import { daysBetween, todayISO } from '@/utils/netWorth'
import { getWorkerBaseUrl } from '@/utils/worker'

/** A saved price older than this many days is read again when the page opens. */
const STALE_DAYS = 1
/** Saved prices that are older than this many days are replaced by a fresh year of history. */
const HISTORY_GAP_DAYS = 25

type RefreshState = 'idle' | 'syncing' | 'done' | 'error'

function mergePoints(cached: readonly PricePoint[], fresh: readonly PricePoint[]): PricePoint[] {
  const byDate = new Map<string, PricePoint>()
  for (const point of [...cached, ...fresh]) byDate.set(point.date, point)
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date))
}

function isClose(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

export const useMetalsStore = defineStore('metals', () => {
  const vault = useVaultStore()

  const state = ref<RefreshState>('idle')
  const lastError = ref<string | null>(null)
  /** The day the page last asked for the price of each metal on its own, so a weekend (no new close) does not ask again on every visit. */
  const lastAutoAttempt = new Map<Metal, string>()

  // A new or locked file starts with no attempts and no old notice.
  watch(
    () => vault.payload,
    (payload, previous) => {
      if (payload !== previous) {
        lastAutoAttempt.clear()
        lastError.value = null
        state.value = 'idle'
      }
    },
    { flush: 'sync' },
  )

  const isRefreshing = computed(() => state.value === 'syncing')
  const held = computed<Metal[]>(() => heldMetals(vault.payload?.assets ?? []))

  /** Date of the newest saved close of a metal, or null. Yahoo dates a futures session in UTC, so the date is never later than today. */
  function newestClose(metal: Metal): string | null {
    const points = vault.payload?.priceHistory[METAL_SYMBOLS[metal]] ?? []
    let newest: string | null = null
    for (const p of points) if (isClose(p.close) && (newest === null || p.date > newest)) newest = p.date
    const today = todayISO()
    return newest !== null && newest > today ? today : newest
  }

  /**
   * Read the prices of `metals` (default: the held ones) through the Worker. A metal that fails keeps its saved prices.
   * Returns true when all were read. A save that fails leaves the file marked as changed; it never downloads a copy.
   */
  async function refreshPrices(fetchImpl: typeof fetch = fetch, metals: readonly Metal[] = held.value): Promise<boolean> {
    const payload = vault.payload
    if (!payload || isRefreshing.value) return false
    if (metals.length === 0) return true
    const base = getWorkerBaseUrl()
    if (!base) {
      lastError.value = 'Worker URL not configured'
      state.value = 'error'
      return false
    }

    state.value = 'syncing'
    lastError.value = null
    try {
      const today = todayISO()
      const fetched = new Map<string, PricePoint[]>()
      const failed: string[] = []

      for (const metal of metals) {
        const symbol = METAL_SYMBOLS[metal]
        const latest = newestClose(metal)
        const range = latest === null || daysBetween(latest, today) > HISTORY_GAP_DAYS ? '1y' : '1mo'
        try {
          const res = await fetchImpl(`${base}/api/market/history?symbol=${encodeURIComponent(symbol)}&range=${range}`)
          if (!res.ok) throw new Error(`History fetch failed: ${res.status}`)
          const body = (await res.json()) as { candles?: Array<{ date: string; close: number }> }
          const points = (body.candles ?? []).filter((c) => isClose(c.close)).map((c) => ({ date: c.date, close: c.close }))
          if (points.length === 0) throw new Error('No prices')
          fetched.set(symbol, points)
        } catch {
          failed.push(METAL_LABELS[metal])
        }
      }

      // The file may have been locked or replaced during the reads: save nothing then.
      if (fetched.size > 0 && vault.payload === payload) {
        vault.mutatePayload((p) => {
          for (const [symbol, points] of fetched) p.priceHistory[symbol] = mergePoints(p.priceHistory[symbol] ?? [], points)
        })
        if (vault.fileHandle) {
          try {
            await vault.saveVault({ downloadFallback: false })
          } catch {
            failed.push('save')
          }
        }
      }

      // A read for a file that was locked or replaced says nothing about the file that is open now.
      if (vault.payload !== payload) return failed.length === 0

      if (failed.length > 0) {
        const saveFailed = failed.includes('save')
        const metalsFailed = failed.filter((f) => f !== 'save')
        const parts: string[] = []
        if (metalsFailed.length > 0) parts.push(`Could not read the ${metalsFailed.join(' and ')} price. The saved prices stay in use.`)
        if (saveFailed) parts.push('Could not save the file. Save it from the vault menu.')
        lastError.value = parts.join(' ')
        state.value = 'error'
        return false
      }
      state.value = 'done'
      return true
    } catch (err) {
      lastError.value = err instanceof Error && err.message ? err.message : 'Price refresh failed'
      state.value = 'error'
      return false
    }
  }

  /** Read the prices of held metals that have none or an old one. Asks at most once a day for each metal. */
  async function refreshIfDue(fetchImpl: typeof fetch = fetch): Promise<void> {
    if (!vault.payload || isRefreshing.value) return
    const today = todayISO()
    const due = held.value.filter((metal) => {
      if (lastAutoAttempt.get(metal) === today) return false
      const latest = newestClose(metal)
      return latest === null || daysBetween(latest, today) > STALE_DAYS
    })
    if (due.length === 0) return
    for (const metal of due) lastAutoAttempt.set(metal, today)
    await refreshPrices(fetchImpl, due)
  }

  return { state, lastError, isRefreshing, held, newestClose, refreshPrices, refreshIfDue }
})
