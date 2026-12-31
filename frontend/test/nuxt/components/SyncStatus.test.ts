import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, reactive } from 'vue'
import SyncStatus from '~/components/SyncStatus.vue'
import { useSyncStore } from '~/stores/sync.store'
import type { SyncSource } from '~/stores/sync.store'
import { useVaultStore } from '~/stores/vault.store'
import { DateFormat } from '~/types/enums'
import { VaultStatus, type VaultPayload } from '~/types/vault'
import { cryptoPayload } from '../../helpers/crypto'

const route = reactive({ path: '/net-worth' })
vi.mock('#app/composables/router', () => ({ useRoute: () => route }))

const stubs = {
  UButton: { props: ['label', 'disabled', 'loading'], template: '<button :disabled="disabled">{{ label }}</button>' },
  UPopover: {
    name: 'UPopover',
    props: ['open'],
    emits: ['update:open'],
    template: '<div><slot /><div data-testid="panel"><slot name="content" /></div></div>',
  },
}

const NOW = new Date(2026, 5, 10, 14, 30)
const at = (day: number, hour: number, minute: number) => new Date(2026, 5, day, hour, minute).toISOString()

function source(part: Partial<SyncSource> & Pick<SyncSource, 'id' | 'label'>): SyncSource {
  return { shortLabel: part.label.toLowerCase(), state: 'done', read: 0, failed: [], unlisted: [], newRecords: null, error: null, ...part }
}

const STOCKS = source({ id: 'stocks', label: 'Stocks and funds', shortLabel: 'stocks', read: 3 })
const COINBASE = source({ id: 'connection:x1', label: 'Coinbase', shortLabel: 'Coinbase', newRecords: 2 })

let wrapper: ReturnType<typeof mount> | undefined

function show(state: Partial<ReturnType<typeof useSyncStore>>, payload: Partial<VaultPayload> = {}) {
  const vault = useVaultStore()
  const base = cryptoPayload(payload)
  base.metadata.displayPreferences.dateFormat = DateFormat.YYYY_MM_DD
  vault.payload = base
  vault.status = VaultStatus.UNLOCKED
  const sync = useSyncStore()
  Object.assign(sync, state)
  wrapper = mount(SyncStatus, { global: { stubs } })
  const mounted = wrapper
  return {
    sync,
    text: () => mounted.find('[data-testid="sync-status"]').text(),
    panel: () => mounted.find('[data-testid="panel"]').text(),
    button: (label: string) => mounted.findAll('button').find((b) => b.text() === label),
  }
}

describe('SyncStatus', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setInterval', 'clearInterval'] })
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = undefined
    route.path = '/net-worth'
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('names what is still being read, and takes no second start', () => {
    const { text, button } = show({ phase: 'reading', sources: [STOCKS, { ...COINBASE, state: 'reading' }] })
    expect(text()).toBe('Updating: Coinbase')
    expect(button('Sync')!.attributes('disabled')).toBeDefined()
  })

  it('says "Up to date" with the time, and the button starts a Sync', async () => {
    const { sync, text, button } = show({ isFresh: true, sources: [STOCKS] }, { lastFullSyncAt: at(10, 14, 21) })
    expect(text()).toBe('Up to date, 2:21 PM')

    sync.start = vi.fn()
    await button('Sync')!.trigger('click')
    expect(sync.start).toHaveBeenCalledTimes(1)
  })

  it('does not say "Up to date" when the day has changed', async () => {
    const { text } = show({ isFresh: true, sources: [STOCKS] }, { lastFullSyncAt: at(10, 14, 21) })
    vi.setSystemTime(new Date(2026, 5, 11, 9, 0))
    vi.advanceTimersByTime(60_000)
    await wrapper!.vm.$nextTick()
    expect(text()).toBe('Last Sync 2026-06-10, 2:21 PM')
  })

  it.each([
    ['one source', [STOCKS, { ...COINBASE, state: 'failed', error: 'Coinbase: no answer' }], 'Could not read Coinbase. The rest is up to date.'],
    ['two symbols', [{ ...STOCKS, state: 'failed', failed: ['ABCD', 'EFGH'] }], 'Could not read ABCD and EFGH. The rest is up to date.'],
    ['many symbols', [{ ...STOCKS, state: 'failed', failed: ['A', 'B', 'C', 'D'] }], 'Could not read 4 stocks and funds. The rest is up to date.'],
    ['every source', [{ ...STOCKS, state: 'failed', read: 0, failed: ['ABCD'] }], 'Could not read stocks.'],
  ] as Array<[string, SyncSource[], string]>)('names %s with no answer', (_name, sources, expected) => {
    expect(show({ sources }).text()).toBe(expected)
  })

  it.each(['/recap', '/recap/'])('names no source on the Recap page %s, in the line and for a screen reader, and does on the others', async (path) => {
    const line = () => [text(), wrapper!.get('[role="status"]').text()]
    const { sync, text } = show({ sources: [STOCKS, { ...COINBASE, state: 'failed', error: 'Coinbase: no answer' }] })
    route.path = path
    await nextTick()
    expect(line()).toEqual(['Some values are not up to date', 'Some values are not up to date'])

    Object.assign(sync, { phase: 'reading', sources: [STOCKS, { ...COINBASE, state: 'reading' }] })
    await nextTick()
    expect(line()).toEqual(['Updating', 'Updating'])

    route.path = '/net-worth'
    await nextTick()
    expect(text()).toBe('Updating: Coinbase')
  })

  it('closes the open panel when the user comes to the Recap page', async () => {
    show({ sources: [COINBASE] })
    const popover = wrapper!.getComponent({ name: 'UPopover' })
    await popover.vm.$emit('update:open', true)
    route.path = '/income'
    await nextTick()
    expect(popover.props('open')).toBe(true)
    route.path = '/recap'
    await nextTick()
    expect(popover.props('open')).toBe(false)
    await popover.vm.$emit('update:open', true)
    await nextTick()
    expect(popover.props('open')).toBe(true)
  })

  it('reads only the failed ones with "Try again", and still offers a whole Sync', async () => {
    const { sync, button } = show({ sources: [STOCKS, { ...COINBASE, state: 'failed', error: 'Coinbase: no answer' }] })
    sync.retryFailed = vi.fn()
    sync.start = vi.fn()
    expect(button('Sync')).toBeUndefined()

    await button('Try again')!.trigger('click')
    expect(sync.retryFailed).toHaveBeenCalledTimes(1)
    await button('Sync everything')!.trigger('click')
    expect(sync.start).toHaveBeenCalledTimes(1)
  })

  it('says so when the calculation failed', () => {
    const { text, panel } = show({ lastError: 'Sample error', sources: [STOCKS] })
    expect(text()).toBe('The Sync failed. Nothing changed.')
    expect(panel()).toContain('Sample error')
  })

  it('says "Offline" with the time of the values', () => {
    const { text } = show({ isOnline: false }, { lastFullSyncAt: at(9, 8, 5) })
    expect(text()).toBe('Offline. Values from 2026-06-09, 8:05 AM')
  })

  it('says "Offline" with the day of the newest price in a file with no full Sync', () => {
    const priceHistory = { ABCD: [{ date: '2026-06-05', close: 10 }], EFGH: [{ date: '2026-06-08', close: 10 }] }
    expect(show({ isOnline: false }, { priceHistory }).text()).toBe('Offline. Values from 2026-06-08')
    wrapper!.unmount()
    expect(show({ isOnline: false }).text()).toBe('Offline')
  })

  it('shows the last Sync, or that there was none, before one ran', () => {
    expect(show({}, { lastFullSyncAt: at(8, 8, 5) }).text()).toBe('Last Sync 2026-06-08, 8:05 AM')
    wrapper!.unmount()
    expect(show({}).text()).toBe('No Sync yet')
    wrapper!.unmount()
    expect(show({ hasRun: true, sources: [] }).text()).toBe('Nothing to read yet')
  })

  it('lists each source with its result and the count of new records', () => {
    const { panel } = show({
      isFresh: true,
      sources: [
        STOCKS,
        COINBASE,
        source({ id: 'connection:x2', label: 'Etherscan', newRecords: 0 }),
        source({ id: 'coins', label: 'Coins', read: 1, unlisted: ['OBSCURE'] }),
        source({ id: 'funds', label: 'Fund data' }),
      ],
      fromFile: [{ symbol: 'SAMPLE 2050 FUND', date: '2026-05-31' }],
    })
    expect(panel()).toContain('Stocks and funds3 prices read')
    expect(panel()).toContain('Coinbase2 new records')
    expect(panel()).toContain('EtherscanNo new records')
    expect(panel()).toContain('Coins1 price read')
    expect(panel()).toContain('Yahoo does not list OBSCURE')
    expect(panel()).toContain('Fund dataLess than 30 days old')
    expect(panel()).toContain('SAMPLE 2050 FUND Price from your file, 2026-05-31')
  })

  it('does not say that fund data is new when Yahoo has none', () => {
    const { panel } = show({ sources: [source({ id: 'funds', label: 'Fund data', unlisted: ['ABCD'] })] })
    expect(panel()).toContain('Yahoo does not list ABCD')
    expect(panel()).not.toContain('30 days')
  })

  it('gives the reason of each failure, and says that the saved values stay', () => {
    const { panel } = show({
      sources: [
        { ...STOCKS, state: 'failed', failed: ['ABCD'] },
        { ...COINBASE, state: 'failed', newRecords: null, error: 'Coinbase: rate limit' },
      ],
    })
    expect(panel()).toContain('No answer for ABCD. The saved values stay.')
    expect(panel()).toContain('Coinbase: rate limit. The saved records stay.')
  })
})
