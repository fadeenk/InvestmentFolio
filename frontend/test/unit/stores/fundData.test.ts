import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useFundDataStore } from '~/stores/fundData.store'
import { useVaultStore } from '~/stores/vault.store'
import { AllocationClass, AssetType, CompanySize, Region } from '~/types/enums'
import { SyncStatus, VaultStatus } from '~/types/vault'
import type { FundProfile, Position } from '~/types/vault'
import { account, position, profile } from '../../helpers/allocation'
import { cryptoPayload } from '../../helpers/crypto'

type WorkerGlobal = typeof globalThis & { __FOLIO_WORKER_URL__?: string }

interface FakeYahoo {
  profiles?: FundProfile[]
  /** Symbols Yahoo does not list. */
  missing?: string[]
  /** Answer every request with this status. */
  status?: number
}

/** A fake Worker `/api/market/fund`. Each request's symbols are added to `log`. */
function fakeFetch(yahoo: FakeYahoo, log: string[][] = []): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = new URL(String(input))
    const symbols = (url.searchParams.get('symbols') ?? '').split(',')
    log.push(symbols)
    if (yahoo.status && yahoo.status !== 200) return new Response(JSON.stringify({ error: 'busy' }), { status: yahoo.status })
    const found = Object.fromEntries((yahoo.profiles ?? []).filter((p) => symbols.includes(p.symbol)).map((p) => [p.symbol, p]))
    const notFound = symbols.filter((s) => (yahoo.missing ?? []).includes(s))
    return new Response(JSON.stringify({ profiles: found, notFound, failed: {} }), { status: 200 })
  }) as typeof fetch
}

function setup(positions: Position[] = [position('brk', 'SPXX', 1000)]) {
  setActivePinia(createPinia())
  const vault = useVaultStore()
  vault.payload = cryptoPayload({ assets: [account({ id: 'brk', displayName: 'Sample brokerage', currentBalance: 1000 })], positions })
  vault.status = VaultStatus.UNLOCKED
  return { vault, funds: useFundDataStore() }
}

beforeEach(() => {
  ;(globalThis as WorkerGlobal).__FOLIO_WORKER_URL__ = 'https://worker.example'
})

afterEach(() => {
  delete (globalThis as WorkerGlobal).__FOLIO_WORKER_URL__
})

const SPXX = profile({ symbol: 'SPXX', name: 'Sample US Index', category: 'Large Blend', mix: { stock: 1, bond: 0, cash: 0, other: 0 } })

describe('fund data store: refresh', () => {
  it('reads the missing symbols and saves each profile with its read time', async () => {
    const { vault, funds } = setup()
    const log: string[][] = []

    const summary = await funds.refreshFundData(false, fakeFetch({ profiles: [SPXX] }, log))

    expect(log).toEqual([['SPXX']])
    expect(summary).toEqual({ updated: 1, notFound: [], failed: [] })
    const saved = vault.payload!.fundData.SPXX!
    expect(saved).toMatchObject({ symbol: 'SPXX', category: 'Large Blend', name: 'Sample US Index' })
    expect(Date.now() - new Date(saved.fetchedAt).getTime()).toBeLessThan(60_000)
    expect(funds.status).toBe(SyncStatus.SUCCESS)
    expect(vault.isDirty).toBe(true)
  })

  it('does not ask for names, Treasury bills, coins or closed accounts', async () => {
    const { vault, funds } = setup([
      position('brk', 'SPXX', 500),
      position('brk', 'Sample HSA Fund', 100, AssetType.MutualFund),
      position('brk', '912345AB1', 100, AssetType.CashEquivalent),
    ])
    vault.payload!.assets.push(account({ id: 'old', displayName: 'Sample closed', closedOn: '2026-01-01' }))
    vault.payload!.positions.push(position('old', 'OLDX', 100))
    const log: string[][] = []

    await funds.refreshFundData(false, fakeFetch({ profiles: [SPXX] }, log))

    expect(log).toEqual([['SPXX']])
  })

  it('reads the funds that a fund of funds holds, in a second round', async () => {
    const { vault, funds } = setup([position('brk', 'PRNT', 1000, AssetType.MutualFund)])
    const parent = profile({
      symbol: 'PRNT',
      quoteType: 'MUTUALFUND',
      category: 'Target-Date 2050',
      mix: { stock: 0.9, bond: 0.1, cash: 0, other: 0 },
      holdings: [
        { symbol: 'VSTKX', name: 'Stock fund', weight: 0.6 },
        { symbol: 'VBNDX', name: 'Bond fund', weight: 0.4 },
      ],
    })
    const log: string[][] = []

    const summary = await funds.refreshFundData(
      false,
      fakeFetch({ profiles: [parent, profile({ symbol: 'VSTKX', quoteType: 'MUTUALFUND' }), profile({ symbol: 'VBNDX', quoteType: 'MUTUALFUND' })] }, log),
    )

    expect(log).toEqual([['PRNT'], ['VSTKX', 'VBNDX']])
    expect(summary?.updated).toBe(3)
    expect(Object.keys(vault.payload!.fundData).sort()).toEqual(['PRNT', 'VBNDX', 'VSTKX'])
  })

  it('does not read fresh data again, reads stale data, and reads everything again on request', async () => {
    const { vault, funds } = setup()
    vault.payload!.fundData.SPXX = { ...SPXX, fetchedAt: new Date().toISOString() }
    const log: string[][] = []

    await funds.refreshFundData(false, fakeFetch({ profiles: [SPXX] }, log))
    expect(log).toEqual([])

    vault.payload!.fundData.SPXX = { ...SPXX, fetchedAt: '2026-01-01T00:00:00.000Z' }
    await funds.refreshFundData(false, fakeFetch({ profiles: [SPXX] }, log))
    expect(log).toEqual([['SPXX']])

    vault.payload!.fundData.SPXX = { ...SPXX, fetchedAt: new Date().toISOString() }
    await funds.refreshFundData(true, fakeFetch({ profiles: [SPXX] }, log))
    expect(log).toEqual([['SPXX'], ['SPXX']])
  })

  it('sends at most 10 symbols in one request', async () => {
    const symbols = Array.from({ length: 12 }, (_, i) => `F${String(i + 1).padStart(2, '0')}`)
    const { funds } = setup(symbols.map((s) => position('brk', s, 10)))
    const log: string[][] = []

    await funds.refreshFundData(false, fakeFetch({ profiles: symbols.map((symbol) => profile({ symbol })) }, log))

    expect(log.map((batch) => batch.length)).toEqual([10, 2])
  })

  it('keeps the saved copy and reports the symbol when Yahoo fails', async () => {
    const { vault, funds } = setup()
    const old = { ...SPXX, fetchedAt: '2026-01-01T00:00:00.000Z' }
    vault.payload!.fundData.SPXX = old

    const summary = await funds.refreshFundData(false, fakeFetch({ status: 500 }))

    expect(summary).toEqual({ updated: 0, notFound: [], failed: ['SPXX'] })
    expect(vault.payload!.fundData.SPXX).toEqual(old)
    expect(funds.lastError).toContain('SPXX')
    expect(funds.status).toBe(SyncStatus.ERROR)
  })

  it('names a symbol that Yahoo does not list and does not ask for it again', async () => {
    const { funds } = setup()
    const log: string[][] = []

    const first = await funds.refreshFundData(false, fakeFetch({ missing: ['SPXX'] }, log))
    await funds.refreshFundData(false, fakeFetch({ missing: ['SPXX'] }, log))

    expect(first).toEqual({ updated: 0, notFound: ['SPXX'], failed: [] })
    expect(log).toEqual([['SPXX']])
    expect(funds.lastError).toBeNull()
  })

  it('does not mark the file as changed when nothing was read', async () => {
    const { vault, funds } = setup()

    await funds.refreshFundData(false, fakeFetch({ status: 500 }))

    expect(vault.isDirty).toBe(false)
  })

  it('asks again for a symbol that Yahoo did not list when the user reads everything again', async () => {
    const { funds } = setup()
    const log: string[][] = []

    await funds.refreshFundData(false, fakeFetch({ missing: ['SPXX'] }, log))
    await funds.refreshFundData(true, fakeFetch({ profiles: [SPXX] }, log))

    expect(log).toEqual([['SPXX'], ['SPXX']])
  })

  it('reads the data of a stand-in ticker for a holding with no ticker', async () => {
    const { vault, funds } = setup([position('brk', 'Sample HSA Fund', 1000, AssetType.MutualFund)])
    vault.payload!.fundOverrides['SAMPLE HSA FUND'] = { proxy: 'SPXX' }
    const log: string[][] = []

    await funds.refreshFundData(false, fakeFetch({ profiles: [SPXX] }, log))

    expect(log).toEqual([['SPXX']])
  })
})

describe('fund data store: overrides', () => {
  it('saves the override of a holding under its upper-case symbol', () => {
    const { vault, funds } = setup()

    funds.setOverride(' sample hsa fund ', {
      assetClass: AllocationClass.Bonds,
      region: Region.Us,
      size: CompanySize.Large,
      proxy: ' vtest ',
      lookThrough: false,
    })

    expect(vault.payload!.fundOverrides).toEqual({
      'SAMPLE HSA FUND': { assetClass: AllocationClass.Bonds, region: Region.Us, size: CompanySize.Large, proxy: 'VTEST', lookThrough: false },
    })
    expect(vault.isDirty).toBe(true)
  })

  it('removes the override when nothing is left in it, and on clear', () => {
    const { vault, funds } = setup()
    funds.setOverride('ONEX', { region: Region.Emerging })
    funds.setOverride('TWOX', { size: CompanySize.Mid })

    funds.setOverride('ONEX', {})
    funds.clearOverride('twox')

    expect(vault.payload!.fundOverrides).toEqual({})
  })

  it('keeps only the class when an override has both a class and a mix', () => {
    const { vault, funds } = setup()

    funds.setOverride('ONEX', { assetClass: AllocationClass.Cash, mix: { stock: 0.5, bond: 0.5, cash: 0 } })

    expect(vault.payload!.fundOverrides).toEqual({ ONEX: { assetClass: AllocationClass.Cash } })
  })

  it('refuses a mix with nothing in it, a holding that uses itself, and an empty symbol', () => {
    const { funds } = setup()

    expect(() => funds.setOverride('ONEX', { mix: { stock: -1, bond: 2, cash: 0 } })).toThrow('0 or more')
    expect(() => funds.setOverride('ONEX', { mix: { stock: 0, bond: 0, cash: 0 } })).toThrow('mix')
    expect(() => funds.setOverride('ONEX', { proxy: 'onex' })).toThrow('own data')
    expect(() => funds.setOverride('  ', { region: Region.Us })).toThrow('Symbol')
  })
})
