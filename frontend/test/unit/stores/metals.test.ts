import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { useMetalsStore } from '~/stores/metals.store'
import { useNetWorthStore } from '~/stores/netWorth.store'
import { useVaultStore } from '~/stores/vault.store'
import { AssetKind, Metal, WeightUnit } from '~/types/enums'
import { VaultStatus } from '~/types/vault'
import { addDays, todayISO } from '~/utils/netWorth'
import { cryptoPayload } from '../../helpers/crypto'

type WorkerGlobal = typeof globalThis & { __FOLIO_WORKER_URL__?: string }

interface Call {
  symbol: string
  range: string
}

/** A fake Worker `/api/market/history`. `closes` gives the candles of each Yahoo symbol; a symbol with a status answers with it. */
function fakeFetch(closes: Record<string, Array<{ date: string; close: number }>>, log: Call[] = [], status: Record<string, number> = {}): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = new URL(String(input))
    const symbol = url.searchParams.get('symbol') ?? ''
    log.push({ symbol, range: url.searchParams.get('range') ?? '' })
    if (status[symbol]) return new Response(JSON.stringify({ error: 'busy' }), { status: status[symbol] })
    return new Response(JSON.stringify({ symbol, candles: closes[symbol] ?? [] }), { status: 200 })
  }) as typeof fetch
}

function setup(...metals: Metal[]) {
  setActivePinia(createPinia())
  const vault = useVaultStore()
  vault.payload = cryptoPayload({ assets: [] })
  vault.status = VaultStatus.UNLOCKED
  const netWorth = useNetWorthStore()
  for (const metal of metals) {
    netWorth.addAsset({
      kind: AssetKind.PreciousMetals,
      displayName: `Sample ${metal}`,
      metal: { metal, weight: 1, unit: WeightUnit.TroyOunce, purityPct: 100 },
    })
  }
  return { vault, metals: useMetalsStore() }
}

beforeEach(() => {
  ;(globalThis as WorkerGlobal).__FOLIO_WORKER_URL__ = 'https://worker.example'
})

afterEach(() => {
  delete (globalThis as WorkerGlobal).__FOLIO_WORKER_URL__
})

const TODAY = todayISO()
const YESTERDAY = addDays(TODAY, -1)

describe('metals store: refresh prices', () => {
  it('reads one year of gold history the first time and saves the closes under GC=F', async () => {
    const { vault, metals } = setup(Metal.Gold)
    const log: Call[] = []

    const ok = await metals.refreshPrices(
      fakeFetch(
        {
          'GC=F': [
            { date: YESTERDAY, close: 2050 },
            { date: TODAY, close: 2060 },
          ],
        },
        log,
      ),
    )

    expect(ok).toBe(true)
    expect(log).toEqual([{ symbol: 'GC=F', range: '1y' }])
    expect(vault.payload!.priceHistory['GC=F']).toEqual([
      { date: YESTERDAY, close: 2050 },
      { date: TODAY, close: 2060 },
    ])
    expect(metals.state).toBe('done')
  })

  it('reads gold and silver when the file holds both, and each metal once', async () => {
    const { metals } = setup(Metal.Gold, Metal.Silver, Metal.Silver)
    const log: Call[] = []

    await metals.refreshPrices(fakeFetch({ 'GC=F': [{ date: TODAY, close: 2060 }], 'SI=F': [{ date: TODAY, close: 25 }] }, log))

    expect(log.map((r) => r.symbol).sort()).toEqual(['GC=F', 'SI=F'])
  })

  it('reads one month when recent prices are saved, and merges them with the saved ones', async () => {
    const { vault, metals } = setup(Metal.Gold)
    vault.payload!.priceHistory['GC=F'] = [
      { date: addDays(TODAY, -10), close: 2000 },
      { date: addDays(TODAY, -5), close: 2010 },
    ]
    const log: Call[] = []

    await metals.refreshPrices(
      fakeFetch(
        {
          'GC=F': [
            { date: addDays(TODAY, -5), close: 2015 },
            { date: TODAY, close: 2060 },
          ],
        },
        log,
      ),
    )

    expect(log).toEqual([{ symbol: 'GC=F', range: '1mo' }])
    expect(vault.payload!.priceHistory['GC=F']).toEqual([
      { date: addDays(TODAY, -10), close: 2000 },
      { date: addDays(TODAY, -5), close: 2015 },
      { date: TODAY, close: 2060 },
    ])
  })

  it('reads one year again when the saved prices are more than 25 days old', async () => {
    const { vault, metals } = setup(Metal.Gold)
    vault.payload!.priceHistory['GC=F'] = [{ date: addDays(TODAY, -40), close: 1900 }]
    const log: Call[] = []

    await metals.refreshPrices(fakeFetch({ 'GC=F': [{ date: TODAY, close: 2060 }] }, log))

    expect(log[0]!.range).toBe('1y')
  })

  it('leaves out a close that is not above 0', async () => {
    const { vault, metals } = setup(Metal.Gold)

    await metals.refreshPrices(
      fakeFetch({
        'GC=F': [
          { date: YESTERDAY, close: 0 },
          { date: TODAY, close: 2060 },
        ],
      }),
    )

    expect(vault.payload!.priceHistory['GC=F']).toEqual([{ date: TODAY, close: 2060 }])
  })

  it('keeps the saved prices and reports a metal that fails, and still saves the other', async () => {
    const { vault, metals } = setup(Metal.Gold, Metal.Silver)
    vault.payload!.priceHistory['GC=F'] = [{ date: YESTERDAY, close: 2050 }]

    const ok = await metals.refreshPrices(fakeFetch({ 'SI=F': [{ date: TODAY, close: 25 }] }, [], { 'GC=F': 429 }))

    expect(ok).toBe(false)
    expect(metals.state).toBe('error')
    expect(metals.lastError).toContain('Gold')
    expect(vault.payload!.priceHistory['GC=F']).toEqual([{ date: YESTERDAY, close: 2050 }])
    expect(vault.payload!.priceHistory['SI=F']).toEqual([{ date: TODAY, close: 25 }])
  })

  it('reports an answer with no candles as a failure and does not change the file', async () => {
    const { vault, metals } = setup(Metal.Gold)
    vault.isDirty = false

    const ok = await metals.refreshPrices(fakeFetch({}))

    expect(ok).toBe(false)
    expect(metals.lastError).toContain('Gold')
    expect(vault.payload!.priceHistory['GC=F']).toBeUndefined()
    expect(vault.isDirty).toBe(false)
  })

  it('asks for nothing when the file holds no metal', async () => {
    const { metals } = setup()
    const log: Call[] = []

    expect(await metals.refreshPrices(fakeFetch({}, log))).toBe(true)
    expect(log).toEqual([])
  })

  it('does not ask for a metal in a closed Asset', async () => {
    const { vault, metals } = setup(Metal.Gold)
    useNetWorthStore().setAssetClosed(vault.payload!.assets[0]!.id, '2025-01-01')
    const log: Call[] = []

    await metals.refreshPrices(fakeFetch({}, log))

    expect(log).toEqual([])
  })

  it('reports a missing Worker URL', async () => {
    const { metals } = setup(Metal.Gold)
    delete (globalThis as WorkerGlobal).__FOLIO_WORKER_URL__

    expect(await metals.refreshPrices(fakeFetch({}))).toBe(false)
    expect(metals.lastError).toContain('Worker URL')
  })

  it('prices the Asset after a refresh', async () => {
    const { metals } = setup(Metal.Gold)

    await metals.refreshPrices(fakeFetch({ 'GC=F': [{ date: TODAY, close: 2060 }] }))

    expect(useNetWorthStore().netWorth).toBe(2060)
  })
})

describe('metals store: refresh when due', () => {
  it('reads prices when none are saved', async () => {
    const { metals } = setup(Metal.Gold)
    const log: Call[] = []

    await metals.refreshIfDue(fakeFetch({ 'GC=F': [{ date: TODAY, close: 2060 }] }, log))

    expect(log).toHaveLength(1)
  })

  it('reads prices when the newest close is more than a day old', async () => {
    const { vault, metals } = setup(Metal.Gold)
    vault.payload!.priceHistory['GC=F'] = [{ date: addDays(TODAY, -2), close: 2000 }]
    const log: Call[] = []

    await metals.refreshIfDue(fakeFetch({ 'GC=F': [{ date: TODAY, close: 2060 }] }, log))

    expect(log).toHaveLength(1)
  })

  it('does nothing when the newest close is from today or yesterday', async () => {
    const { vault, metals } = setup(Metal.Gold)
    vault.payload!.priceHistory['GC=F'] = [{ date: YESTERDAY, close: 2000 }]
    const log: Call[] = []

    await metals.refreshIfDue(fakeFetch({}, log))

    expect(log).toEqual([])
  })

  it('asks at most once a day, also when the answer brought no newer close', async () => {
    const { vault, metals } = setup(Metal.Gold)
    vault.payload!.priceHistory['GC=F'] = [{ date: addDays(TODAY, -3), close: 2000 }]
    const log: Call[] = []
    const fetchImpl = fakeFetch({ 'GC=F': [{ date: addDays(TODAY, -3), close: 2000 }] }, log)

    await metals.refreshIfDue(fetchImpl)
    await metals.refreshIfDue(fetchImpl)

    expect(log).toHaveLength(1)
  })

  it('does nothing when the file holds no metal', async () => {
    const { metals } = setup()
    const log: Call[] = []

    await metals.refreshIfDue(fakeFetch({}, log))

    expect(log).toEqual([])
  })

  it('reads a metal that was added after the first read of the day', async () => {
    const { metals } = setup(Metal.Gold)
    const log: Call[] = []
    const fetchImpl = fakeFetch({ 'GC=F': [{ date: TODAY, close: 2060 }], 'SI=F': [{ date: TODAY, close: 25 }] }, log)

    await metals.refreshIfDue(fetchImpl)
    useNetWorthStore().addAsset({
      kind: AssetKind.PreciousMetals,
      displayName: 'Sample silver',
      metal: { metal: Metal.Silver, weight: 5, unit: WeightUnit.TroyOunce, purityPct: 99.9 },
    })
    await metals.refreshIfDue(fetchImpl)

    expect(log.map((r) => r.symbol)).toEqual(['GC=F', 'SI=F'])
  })

  it('asks again for a file that is opened later the same day', async () => {
    const { metals } = setup(Metal.Gold)
    const log: Call[] = []
    const fetchImpl = fakeFetch({ 'GC=F': [{ date: addDays(TODAY, -5), close: 2000 }] }, log)

    await metals.refreshIfDue(fetchImpl)
    const vault = useVaultStore()
    vault.payload = cryptoPayload({ assets: [] })
    useNetWorthStore().addAsset({
      kind: AssetKind.PreciousMetals,
      displayName: 'Sample gold',
      metal: { metal: Metal.Gold, weight: 1, unit: WeightUnit.TroyOunce, purityPct: 100 },
    })
    await nextTick()
    await metals.refreshIfDue(fetchImpl)

    expect(log).toHaveLength(2)
  })
})

describe('metals store: saving', () => {
  it('never downloads a copy of the file, and reports a save that fails', async () => {
    const { vault, metals } = setup(Metal.Gold)
    const saveVault = vi.spyOn(vault, 'saveVault').mockRejectedValue(new Error('No writable vault file handle.'))
    vault.fileHandle = {} as FileSystemFileHandle

    const ok = await metals.refreshPrices(fakeFetch({ 'GC=F': [{ date: TODAY, close: 2060 }] }))

    expect(ok).toBe(false)
    expect(saveVault).toHaveBeenCalledWith({ downloadFallback: false })
    expect(metals.lastError).toContain('Could not save the file')
    expect(metals.state).toBe('error')
    // The prices stay in the file in memory.
    expect(vault.payload!.priceHistory['GC=F']).toEqual([{ date: TODAY, close: 2060 }])
  })

  it('does not stay in the syncing state when the vault is locked during the read', async () => {
    const { vault, metals } = setup(Metal.Gold)
    const slow = (async () => {
      vault.payload = null
      return new Response(JSON.stringify({ candles: [{ date: TODAY, close: 2060 }] }), { status: 200 })
    }) as typeof fetch

    const ok = await metals.refreshPrices(slow)

    expect(ok).toBe(true)
    expect(metals.isRefreshing).toBe(false)
    expect(vault.payload).toBeNull()
  })
})
