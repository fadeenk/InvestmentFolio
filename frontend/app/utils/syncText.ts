// The words of the Sync status in the top strip and its panel.

import type { SyncSource, SyncView } from '@/stores/sync.store'
import type { VaultPayload } from '@/types/vault'
import { todayISO } from '@/utils/netWorth'

/** More symbols than this are counted, not named. */
const NAMED_SYMBOLS = 3

export interface SyncTextInput {
  view: SyncView
  sources: readonly SyncSource[]
  lastError: string | null
  lastFullSyncAt: string | null
  newestPriceDay: string | null
  now: Date
  formatDate: (value: string) => string
  namesSources: boolean
}

function listOf(names: readonly string[]): string {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}

/** "2:21 PM" today, with the date in front on another day. */
export function syncTime(iso: string, now: Date, formatDate: (value: string) => string): string {
  const time = new Date(iso)
  const clock = time.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  const day = todayISO(time)
  return day === todayISO(now) ? clock : `${formatDate(day)}, ${clock}`
}

/** The histories are sorted by date. */
export function newestPriceDay(priceHistory: VaultPayload['priceHistory']): string | null {
  let newest: string | null = null
  for (const points of Object.values(priceHistory)) {
    const day = points.at(-1)?.date
    if (day && (newest === null || day > newest)) newest = day
  }
  return newest
}

function isPartlyRead(source: SyncSource): boolean {
  return source.state === 'done' || source.read > 0
}

/** The failed source, or the symbols when it is only a few of them. */
function failedNames(source: SyncSource): string[] {
  if (source.error !== null || source.id === 'funds' || !isPartlyRead(source)) return [source.shortLabel]
  return source.failed.length <= NAMED_SYMBOLS ? source.failed : [`${source.failed.length} ${source.label.toLowerCase()}`]
}

export function syncHeadline(input: SyncTextInput): string {
  const { view, sources, lastFullSyncAt, now, formatDate, namesSources } = input
  const time = (iso: string): string => syncTime(iso, now, formatDate)

  switch (view) {
    case 'updating': {
      if (!namesSources) return 'Updating'
      const reading = sources.filter((source) => source.state === 'reading').map((source) => source.shortLabel)
      return reading.length > 0 ? `Updating: ${reading.join(', ')}` : 'Updating'
    }
    case 'offline': {
      if (lastFullSyncAt) return `Offline. Values from ${time(lastFullSyncAt)}`
      return input.newestPriceDay ? `Offline. Values from ${formatDate(input.newestPriceDay)}` : 'Offline'
    }
    case 'failed': {
      if (input.lastError !== null) return 'The Sync failed. Nothing changed.'
      if (!namesSources) return 'Some values are not up to date'
      const failed = sources.filter((source) => source.state === 'failed')
      const rest = sources.some(isPartlyRead) ? ' The rest is up to date.' : ''
      return `Could not read ${listOf(failed.flatMap(failedNames))}.${rest}`
    }
    case 'empty':
      return 'Nothing to read yet'
    case 'never':
      return 'No Sync yet'
    case 'fresh':
    case 'saved': {
      if (!lastFullSyncAt) return 'No Sync yet'
      const isToday = todayISO(new Date(lastFullSyncAt)) === todayISO(now)
      return `${view === 'fresh' && isToday ? 'Up to date,' : 'Last Sync'} ${time(lastFullSyncAt)}`
    }
  }
}

function count(n: number, one: string): string {
  return `${n} ${one}${n === 1 ? '' : 's'}`
}

/** One source on the Update page. */
export interface SourceState {
  id: string
  label: string
  /** `saved`: this session did not read it. */
  state: SyncSource['state'] | 'saved'
  lines: string[]
}

/** Every source that the file needs, with what the last Sync gave for it. */
export function sourceStates(needed: ReadonlyArray<Pick<SyncSource, 'id' | 'label'>>, sources: readonly SyncSource[], lastFull: string | null): SourceState[] {
  const read = new Map(sources.map((source) => [source.id, source]))
  const states = needed.map(({ id, label }): SourceState => {
    const source = read.get(id)
    if (source) return { id, label, state: source.state, lines: sourceLines(source) }
    return { id, label, state: 'saved', lines: [lastFull ? `Last Sync ${lastFull}` : 'Not read yet'] }
  })
  const listed = new Set(needed.map(({ id }) => id))
  const others = sources.filter((source) => !listed.has(source.id))
  return [...states, ...others.map((source) => ({ id: source.id, label: source.label, state: source.state, lines: sourceLines(source) }))]
}

/** What one source gave, one line for each fact. */
export function sourceLines(source: SyncSource): string[] {
  if (source.state === 'reading') return ['Reading…']
  if (source.error !== null) return [`${source.error.replace(/\.$/, '')}. The saved records stay.`]

  const lines: string[] = []
  if (source.id.startsWith('connection:')) {
    lines.push(source.newRecords === null ? 'Read' : source.newRecords === 0 ? 'No new records' : count(source.newRecords, 'new record'))
  } else if (source.id === 'funds') {
    if (source.read > 0) lines.push(`${count(source.read, 'fund')} read`)
    else if (source.state === 'done' && source.unlisted.length === 0) lines.push('Less than 30 days old')
  } else if (source.read > 0) lines.push(`${count(source.read, 'price')} read`)

  if (source.failed.length > 0) lines.push(`No answer for ${listOf(source.failed)}. The saved values stay.`)
  if (source.unlisted.length > 0) lines.push(`Yahoo does not list ${listOf(source.unlisted)}`)
  return lines
}
