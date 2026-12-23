import { describe, expect, it } from 'vitest'
import type { PriceNeed } from '~/utils/pricePlan'
import { createPool, createPriceReader } from '~/utils/priceReader'
import { createSyncFetch } from '~/utils/syncFetch'

const BASE = 'https://worker.example'
const TODAY = '2026-12-22'

type Reply = { status?: number; body?: unknown } | Error

/** Answers each request with the next reply of its route, then repeats the last one. */
function fakeFetch(routes: Record<string, Reply[]>) {
  const log: string[] = []
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const url = String(input).replace(BASE, '')
    log.push(url)
    const list = Object.entries(routes).find(([start]) => url.startsWith(start))?.[1]
    if (!list) throw new Error(`No route for ${url}`)
    const reply = list.length > 1 ? list.shift()! : list[0]!
    if (reply instanceof Error) throw reply
    return new Response(JSON.stringify(reply.body ?? {}), { status: reply.status ?? 200 })
  }) as typeof fetch
  return { fetchImpl, log }
}

function reader(fetchImpl: typeof fetch) {
  return createPriceReader({ base: BASE, fetchImpl, today: TODAY, retryDelayMs: 0 })
}

function need(over: Partial<PriceNeed> = {}): PriceNeed {
  return { kind: 'stock', symbol: 'AAA', name: 'AAA', from: '2026-12-11', hole: null, held: true, live: false, ...over }
}

const candles = (...closes: Array<[string, number]>) => closes.map(([date, close]) => ({ date, close, open: 1, high: 1, low: 1, volume: 1 }))

const HISTORY = '/api/market/history'
const QUOTES = '/api/market/quotes'

describe('createPriceReader', () => {
  it('reads the range that holds the first day, and keeps only valid closes', async () => {
    const { fetchImpl, log } = fakeFetch({ [HISTORY]: [{ body: { candles: candles(['2026-12-18', 10], ['2026-12-21', 11], ['2026-12-22', 0]) } }] })
    const answer = await reader(fetchImpl).read(need(), [])
    expect(log).toEqual(['/api/market/history?symbol=AAA&range=1mo'])
    expect(answer).toEqual({
      state: 'read',
      whole: false,
      points: [
        { date: '2026-12-18', close: 10 },
        { date: '2026-12-21', close: 11 },
      ],
    })
  })

  it('sends a symbol with special characters encoded', async () => {
    const { fetchImpl, log } = fakeFetch({ [HISTORY]: [{ body: { candles: candles(['2026-12-21', 11]) } }] })
    await reader(fetchImpl).read(need({ symbol: 'GC=F' }), [])
    expect(log[0]).toContain('symbol=GC%3DF')
  })

  describe('failures', () => {
    it('tries a failed read once more', async () => {
      const { fetchImpl, log } = fakeFetch({ [HISTORY]: [{ status: 502 }, { body: { candles: candles(['2026-12-21', 11]) } }] })
      expect((await reader(fetchImpl).read(need(), [])).state).toBe('read')
      expect(log).toHaveLength(2)
    })

    it('reports a read that fails twice', async () => {
      const { fetchImpl, log } = fakeFetch({ [HISTORY]: [new Error('offline')] })
      expect(await reader(fetchImpl).read(need(), [])).toEqual({ state: 'failed' })
      expect(log).toHaveLength(2)
    })

    it('takes 404 as "not listed" when no close was ever saved', async () => {
      const { fetchImpl, log } = fakeFetch({ [HISTORY]: [{ status: 404 }] })
      expect(await reader(fetchImpl).read(need(), [])).toEqual({ state: 'unlisted' })
      expect(log).toHaveLength(1)
    })

    it('takes an answer with no close as "not listed" when no close was ever saved', async () => {
      const { fetchImpl } = fakeFetch({ [HISTORY]: [{ body: { candles: [] } }] })
      expect(await reader(fetchImpl).read(need(), [])).toEqual({ state: 'unlisted' })
    })

    it('takes 404 as a failure when a held symbol had closes before', async () => {
      const { fetchImpl } = fakeFetch({ [HISTORY]: [{ status: 404 }] })
      expect(await reader(fetchImpl).read(need(), [{ date: '2026-12-18', close: 10 }])).toEqual({ state: 'failed' })
    })

    it.each([{ status: 404 }, { body: { candles: [] } }])('takes %j as "not listed" for a symbol that is no longer held', async (reply) => {
      const { fetchImpl } = fakeFetch({ [HISTORY]: [reply] })
      expect(await reader(fetchImpl).read(need({ held: false }), [{ date: '2026-12-18', close: 10 }])).toEqual({ state: 'unlisted' })
    })

    it('gives up on the rest after 4 symbols in a row had no answer', async () => {
      const { fetchImpl, log } = fakeFetch({ [HISTORY]: [new Error('offline')] })
      const prices = reader(fetchImpl)
      const answers = await Promise.all(Array.from({ length: 20 }, (_, i) => prices.read(need({ symbol: `S${i}` }), [])))
      expect(answers.every((a) => a.state === 'failed')).toBe(true)
      // At most 3 more symbols are open when the fourth fails, with 2 requests each.
      expect(log.length).toBeLessThanOrEqual(14)
    })

    it('goes on when the failures belong to single symbols', async () => {
      const { fetchImpl } = fakeFetch({
        [`${HISTORY}?symbol=BAD`]: [{ status: 500 }],
        [`${HISTORY}?symbol=GOOD`]: [{ body: { candles: candles(['2026-12-21', 11]) } }],
      })
      const prices = reader(fetchImpl)
      const bad = await Promise.all(Array.from({ length: 6 }, (_, i) => prices.read(need({ symbol: `BAD${i}` }), [])))
      expect(bad.every((a) => a.state === 'failed')).toBe(true)
      expect((await prices.read(need({ symbol: 'GOOD' }), [])).state).toBe('read')
    })
  })

  describe('the price of now', () => {
    const closes = candles(['2026-12-18', 10], ['2026-12-21', 11], ['2026-12-22', 12])

    it('comes with the history, with one request', async () => {
      const { fetchImpl, log } = fakeFetch({ [HISTORY]: [{ body: { price: 12.5, candles: closes } }] })
      const answer = await reader(fetchImpl).read(need({ live: true }), [])
      expect(answer).toMatchObject({ live: { price: 12.5, previousClose: 11, date: '2026-12-22' } })
      expect(log).toHaveLength(1)
    })

    it('comes from the quote of that one symbol when the Worker does not send it with the history', async () => {
      const { fetchImpl, log } = fakeFetch({
        [HISTORY]: [{ body: { candles: closes } }],
        [QUOTES]: [{ body: { AAA: { price: 12.5, previousClose: 10.9 } } }],
      })
      const answer = await reader(fetchImpl).read(need({ live: true }), [])
      expect(answer).toMatchObject({ live: { price: 12.5, previousClose: 11, date: '2026-12-22' } })
      expect(log[1]).toBe('/api/market/quotes?symbols=AAA')
    })

    it('has the close of the day before as previous close when the candle of today has none yet', async () => {
      const { fetchImpl } = fakeFetch({ [HISTORY]: [{ body: { price: 12.5, candles: candles(['2026-12-18', 10], ['2026-12-21', 11], ['2026-12-22', 0]) } }] })
      expect(await reader(fetchImpl).read(need({ live: true }), [])).toMatchObject({ live: { previousClose: 11, date: '2026-12-22' } })
    })

    it('has the day before the last trading day as previous close on a weekend', async () => {
      const { fetchImpl } = fakeFetch({ [HISTORY]: [{ body: { price: 10, candles: candles(['2026-12-17', 9], ['2026-12-18', 10]) } }] })
      expect(await reader(fetchImpl).read(need({ live: true }), [])).toMatchObject({ live: { price: 10, previousClose: 9, date: '2026-12-18' } })
    })

    it('has its own price as previous close when no earlier day is known, so the day change is 0', async () => {
      const { fetchImpl } = fakeFetch({ [HISTORY]: [{ body: { price: 12.5, candles: candles(['2026-12-22', 12]) } }] })
      expect(await reader(fetchImpl).read(need({ live: true }), [])).toMatchObject({ live: { price: 12.5, previousClose: 12.5 } })
    })

    it('has no date after today', async () => {
      const { fetchImpl } = fakeFetch({ [HISTORY]: [{ body: { price: 12.5, candles: candles(['2026-12-22', 12], ['2026-12-23', 12.4]) } }] })
      expect(await reader(fetchImpl).read(need({ live: true }), [])).toMatchObject({ live: { date: TODAY } })
    })

    it('is a failure when the history came but no source gives the price of now', async () => {
      const { fetchImpl } = fakeFetch({ [HISTORY]: [{ body: { candles: closes } }], [QUOTES]: [{ status: 502 }] })
      expect(await reader(fetchImpl).read(need({ live: true }), [])).toEqual({ state: 'failed' })
    })

    it('is not asked for a holding that does not need it', async () => {
      const { fetchImpl, log } = fakeFetch({ [HISTORY]: [{ body: { candles: closes } }] })
      const answer = await reader(fetchImpl).read(need(), [])
      expect(answer).not.toHaveProperty('live')
      expect(log).toHaveLength(1)
    })
  })

  describe('a split', () => {
    const saved = [
      { date: '2026-06-01', close: 90 },
      { date: '2026-12-16', close: 100 },
      { date: '2026-12-17', close: 104 },
    ]

    it('reads the whole history again when a final close no longer matches', async () => {
      const all = candles(['2026-06-01', 45], ['2026-12-16', 50], ['2026-12-17', 51], ['2026-12-21', 52])
      const { fetchImpl, log } = fakeFetch({ [HISTORY]: [{ body: { candles: all.slice(1) } }, { body: { candles: all } }] })
      const answer = await reader(fetchImpl).read(need(), saved)
      expect(log).toEqual(['/api/market/history?symbol=AAA&range=1mo', '/api/market/history?symbol=AAA&range=1y'])
      expect(answer).toMatchObject({ state: 'read', whole: true, points: [{ date: '2026-06-01', close: 45 }, {}, {}, {}] })
    })

    it('does not take a last saved close from the middle of a day for a split', async () => {
      const { fetchImpl, log } = fakeFetch({ [HISTORY]: [{ body: { candles: candles(['2026-12-16', 100], ['2026-12-17', 110], ['2026-12-21', 111]) } }] })
      expect(await reader(fetchImpl).read(need(), saved)).toMatchObject({ whole: false })
      expect(log).toHaveLength(1)
    })

    it('uses the last saved close when no earlier day is in the answer', async () => {
      const { fetchImpl } = fakeFetch({
        [HISTORY]: [
          { body: { candles: candles(['2026-12-17', 52], ['2026-12-21', 53]) } },
          { body: { candles: candles(['2026-06-01', 45], ['2026-12-17', 52]) } },
        ],
      })
      expect(await reader(fetchImpl).read(need(), saved)).toMatchObject({ whole: true })
    })

    it('needs no second read when the first one already holds the whole history', async () => {
      const recent = saved.slice(1)
      const { fetchImpl, log } = fakeFetch({ [HISTORY]: [{ body: { candles: candles(['2026-12-16', 50], ['2026-12-17', 51]) } }] })
      expect(await reader(fetchImpl).read(need(), recent)).toMatchObject({ whole: true })
      expect(log).toHaveLength(1)
    })

    it('is a failure when the whole history cannot be read, so two scales never mix', async () => {
      const { fetchImpl } = fakeFetch({ [HISTORY]: [{ body: { candles: candles(['2026-12-16', 50], ['2026-12-17', 51]) } }, { status: 502 }] })
      expect(await reader(fetchImpl).read(need(), saved)).toEqual({ state: 'failed' })
    })
  })

  it('reads at most 4 symbols at a time', async () => {
    let open = 0
    let most = 0
    const fetchImpl = (async () => {
      open++
      most = Math.max(most, open)
      await new Promise((resolve) => setTimeout(resolve, 2))
      open--
      return new Response(JSON.stringify({ candles: candles(['2026-12-21', 11]) }))
    }) as unknown as typeof fetch
    const prices = reader(fetchImpl)
    await Promise.all(Array.from({ length: 15 }, (_, i) => prices.read(need({ symbol: `S${i}` }), [])))
    expect(most).toBe(4)
  })
})

describe('createPool', () => {
  it('goes on after a job that throws', async () => {
    const run = createPool(1)
    const results = await Promise.allSettled([run(() => Promise.reject(new Error('no'))), run(async () => 'yes')])
    expect(results.map((r) => r.status)).toEqual(['rejected', 'fulfilled'])
  })
})

describe('createSyncFetch', () => {
  const silent = (() => new Promise<Response>(() => {})) as unknown as typeof fetch

  it('ends a request that never gets an answer', async () => {
    const request = createSyncFetch(silent, new AbortController().signal, 5)(BASE)
    await expect(request).rejects.toThrow('did not answer')
  })

  it('ends the open requests when the Sync stops, and starts no new one', async () => {
    const stop = new AbortController()
    let sent = 0
    const syncFetch = createSyncFetch(
      (() => {
        sent++
        return new Promise<Response>(() => {})
      }) as unknown as typeof fetch,
      stop.signal,
      60_000,
    )
    const open = syncFetch(BASE)
    stop.abort()
    await expect(open).rejects.toThrow()
    await expect(syncFetch(BASE)).rejects.toThrow()
    expect(sent).toBe(1)
  })

  it('passes the request and the answer through', async () => {
    const seen: RequestInit[] = []
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      seen.push(init)
      return new Response('ok')
    }) as unknown as typeof fetch
    const res = await createSyncFetch(fetchImpl, new AbortController().signal, 1000)(BASE, { method: 'POST', body: 'x' })
    expect(await res.text()).toBe('ok')
    expect(seen[0]).toMatchObject({ method: 'POST', body: 'x' })
    expect(seen[0]!.signal).toBeDefined()
  })
})
