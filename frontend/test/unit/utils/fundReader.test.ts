import { describe, expect, it } from 'vitest'
import { AssetType } from '~/types/enums'
import type { FundProfile, Position, VaultPayload } from '~/types/vault'
import { fundSymbolsToRead, readFundData } from '~/utils/fundReader'
import { account, position, profile } from '../../helpers/allocation'
import { cryptoPayload } from '../../helpers/crypto'

const base = 'https://worker.example'
const FRESH = new Date().toISOString()
const OLD = '2026-01-01T00:00:00.000Z'

function fakeFetch(profiles: FundProfile[], log: string[][], options: { missing?: string[]; statuses?: number[] } = {}): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const symbols = (new URL(String(input)).searchParams.get('symbols') ?? '').split(',')
    log.push(symbols)
    const status = options.statuses?.shift() ?? 200
    if (status !== 200) return new Response(JSON.stringify({ error: 'busy' }), { status })
    const found = Object.fromEntries(profiles.filter((p) => symbols.includes(p.symbol)).map((p) => [p.symbol, p]))
    return new Response(JSON.stringify({ profiles: found, notFound: symbols.filter((s) => options.missing?.includes(s)), failed: {} }))
  }) as typeof fetch
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    Object.values(value).forEach(deepFreeze)
    Object.freeze(value)
  }
  return value
}

function file(positions: Position[], fundData: Record<string, FundProfile> = {}): VaultPayload {
  return deepFreeze(cryptoPayload({ assets: [account({ id: 'brk', displayName: 'Sample brokerage', currentBalance: 1000 })], positions, fundData }))
}

const SPXX = profile({ symbol: 'SPXX', category: 'Large Blend' })

describe('readFundData', () => {
  it('reads what is missing, with the time of the read, and changes nothing in the file', async () => {
    const log: string[][] = []
    const read = await readFundData(file([position('brk', 'SPXX', 1000)]), { base, fetchImpl: fakeFetch([SPXX], log) })
    expect(log).toEqual([['SPXX']])
    expect(read).toMatchObject({ profiles: { SPXX: { symbol: 'SPXX', category: 'Large Blend' } }, notFound: [], failed: [] })
    expect(Date.now() - new Date(read.profiles.SPXX!.fetchedAt).getTime()).toBeLessThan(60_000)
  })

  it('reads data older than 30 days, and not newer data', () => {
    const positions = [position('brk', 'SPXX', 1000)]
    expect(fundSymbolsToRead(file(positions, { SPXX: { ...SPXX, fetchedAt: OLD } }))).toEqual(['SPXX'])
    expect(fundSymbolsToRead(file(positions, { SPXX: { ...SPXX, fetchedAt: FRESH } }))).toEqual([])
    expect(fundSymbolsToRead(file(positions, { SPXX: { ...SPXX, fetchedAt: FRESH } }), { again: 'all' })).toEqual(['SPXX'])
    expect(fundSymbolsToRead(file(positions, { SPXX: { ...SPXX, fetchedAt: FRESH } }), { again: new Set(['SPXX']) })).toEqual(['SPXX'])
    expect(fundSymbolsToRead(file(positions), { skip: new Set(['SPXX']) })).toEqual([])
  })

  it('reads the funds that a fund of funds holds level by level, from what it just read', async () => {
    const child = profile({ symbol: 'VSTKX', quoteType: 'MUTUALFUND' })
    const parent = profile({
      symbol: 'PRNT',
      quoteType: 'MUTUALFUND',
      category: 'Target-Date 2050',
      mix: { stock: 0.9, bond: 0.1, cash: 0, other: 0 },
      holdings: [{ symbol: 'VSTKX', name: 'Stock fund', weight: 1 }],
    })
    const log: string[][] = []
    const read = await readFundData(file([position('brk', 'PRNT', 1000, AssetType.MutualFund)]), { base, fetchImpl: fakeFetch([parent, child], log) })
    expect(log).toEqual([['PRNT'], ['VSTKX']])
    expect(Object.keys(read.profiles)).toEqual(['PRNT', 'VSTKX'])
  })

  it('sends at most 10 symbols in one request', async () => {
    const symbols = Array.from({ length: 12 }, (_, i) => `F${String(i + 1).padStart(2, '0')}`)
    const log: string[][] = []
    const fetchImpl = fakeFetch(
      symbols.map((symbol) => profile({ symbol })),
      log,
    )
    await readFundData(file(symbols.map((s) => position('brk', s, 10))), { base, fetchImpl })
    expect(log.map((batch) => batch.length)).toEqual([10, 2])
  })

  it('names a symbol that Yahoo does not list apart from a failure', async () => {
    const read = await readFundData(file([position('brk', 'SPXX', 1000)]), { base, fetchImpl: fakeFetch([], [], { missing: ['SPXX'] }) })
    expect(read).toEqual({ profiles: {}, notFound: ['SPXX'], failed: [] })
  })

  it('tries a failed request once more', async () => {
    const log: string[][] = []
    const read = await readFundData(file([position('brk', 'SPXX', 1000)]), { base, fetchImpl: fakeFetch([SPXX], log, { statuses: [502] }) })
    expect(log).toHaveLength(2)
    expect(read.failed).toEqual([])
  })

  it('asks once more for only the funds that got no answer', async () => {
    const other = profile({ symbol: 'OTHR' })
    const read = async (busy: number) => {
      const log: string[][] = []
      const answer = fakeFetch([SPXX, other], log)
      const fetchImpl = (async (input: RequestInfo | URL) => {
        const res = await answer(input)
        if (busy-- <= 0) return res
        const body = (await res.json()) as { profiles: Record<string, unknown> }
        const { OTHR: _busy, ...profiles } = body.profiles
        return new Response(JSON.stringify({ ...body, profiles, failed: { OTHR: 'Yahoo request failed: 429' } }))
      }) as typeof fetch
      const result = await readFundData(file([position('brk', 'SPXX', 500), position('brk', 'OTHR', 500)]), { base, fetchImpl })
      return { log, read: Object.keys(result.profiles).sort(), failed: result.failed }
    }
    expect(await read(1)).toEqual({ log: [['SPXX', 'OTHR'], ['OTHR']], read: ['OTHR', 'SPXX'], failed: [] })
    expect(await read(2)).toEqual({ log: [['SPXX', 'OTHR'], ['OTHR']], read: ['SPXX'], failed: ['OTHR'] })
  })

  it('names every symbol that is left when the service is down, after two requests', async () => {
    const symbols = Array.from({ length: 35 }, (_, i) => `F${String(i + 1).padStart(2, '0')}`)
    const log: string[][] = []
    const read = await readFundData(file(symbols.map((s) => position('brk', s, 10))), {
      base,
      fetchImpl: fakeFetch([], log, { statuses: Array(20).fill(503) }),
    })
    expect(log).toHaveLength(2)
    expect(read.failed).toEqual(symbols)
  })
})
