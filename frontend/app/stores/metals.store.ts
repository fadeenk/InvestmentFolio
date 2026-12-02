import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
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

export const useMetalsStore = defineStore('metals', () => {
  const vault = useVaultStore()

  const state = ref<RefreshState>('idle')
  const lastError = ref<string | null>(null)
  /** The day the page last asked for prices on its own, so a weekend (no new close) does not ask again on every visit. */
  let lastAutoAttempt: string | null = null

  const isRefreshing = computed(() => state.value === 'syncing')
  const held = computed<Metal[]>(() => heldMetals(vault.payload?.assets ?? []))

  /** Date of the newest saved close of a metal, or null. Yahoo dates a futures session in UTC, so the date is never later than today. */
  function newestClose(metal: Metal): string | null {
    const points = vault.payload?.priceHistory[METAL_SYMBOLS[metal]] ?? []
    let newest: string | null = null
    for (const p of points) if (typeof p.close === 'number' && p.close > 0 && (newest === null || p.date > newest)) newest = p.date
    const today = todayISO()
    return newest !== null && newest > today ? today : newest
  }

  /** Read the prices of the held metals through the Worker. A metal that fails keeps its saved prices. Returns true when all were read. */
  async function refreshPrices(fetchImpl: typeof fetch = fetch): Promise<boolean> {
    if (!vault.payload || isRefreshing.value) return false
    const metals = held.value
    if (metals.length === 0) return true
    const base = getWorkerBaseUrl()
    if (!base) {
      lastError.value = 'Worker URL not configured'
      state.value = 'error'
      return false
    }

    state.value = 'syncing'
    lastError.value = null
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
        const points = (body.candles ?? []).filter((c) => typeof c.close === 'number' && c.close > 0).map((c) => ({ date: c.date, close: c.close }))
        if (points.length === 0) throw new Error('No prices')
        fetched.set(symbol, points)
      } catch {
        failed.push(METAL_LABELS[metal])
      }
    }

    if (fetched.size > 0) {
      vault.mutatePayload((p) => {
        for (const [symbol, points] of fetched) p.priceHistory[symbol] = mergePoints(p.priceHistory[symbol] ?? [], points)
      })
      if (vault.fileHandle) {
        await vault.saveVault().catch(() => {
          // _writeBuffer already set lastError and cleared a stale handle
        })
      }
    }

    if (failed.length > 0) {
      lastError.value = `Could not read the ${failed.join(' and ')} price. The saved prices stay in use.`
      state.value = 'error'
      return false
    }
    state.value = 'done'
    return true
  }

  /** Read prices when a held metal has none or an old one. Asks at most once a day. */
  async function refreshIfDue(fetchImpl: typeof fetch = fetch): Promise<void> {
    if (!vault.payload || held.value.length === 0) return
    const today = todayISO()
    if (lastAutoAttempt === today) return
    const due = held.value.some((metal) => {
      const latest = newestClose(metal)
      return latest === null || daysBetween(latest, today) > STALE_DAYS
    })
    if (!due) return
    lastAutoAttempt = today
    await refreshPrices(fetchImpl)
  }

  return { state, lastError, isRefreshing, held, newestClose, refreshPrices, refreshIfDue }
})
