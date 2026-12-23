import { describe, expect, it } from 'vitest'
import type { PriceCheck } from '~/stores/import.store'
import type { SyncSource } from '~/stores/sync.store'
import type { NewTransaction } from '~/utils/importMatch'
import { checkText, fileCounts, moveText, plural, waitText } from '~/utils/importText'
import { sourceStates } from '~/utils/syncText'

const records = (n: number) => Array.from({ length: n }, () => ({}) as NewTransaction)
const counts = { added: records(0), inApp: 0, inOtherFile: 0, rowErrors: [], leftOut: 0 }

describe('fileCounts', () => {
  it('says when a file brings nothing new', () => {
    expect(fileCounts({ ...counts, inApp: 14 })).toEqual(['No new records', '14 already in the app'])
  })

  it('names every kind of row that does not go in', () => {
    expect(fileCounts({ added: records(1200), inApp: 1, inOtherFile: 2, rowErrors: ['Row 3'], leftOut: 1 })).toEqual([
      '1,200 new records',
      '1 already in the app',
      '2 in another file here',
      '1 row with an error',
      '1 row left out',
    ])
  })
})

describe('waitText', () => {
  it('says what a file waits for', () => {
    expect(waitText({ name: 'a.csv', state: 'ready', unanswered: [] })).toBeNull()
    expect(waitText({ name: 'a.csv', state: 'rejected', unanswered: [] })).toBeNull()
    expect(waitText({ name: 'a.csv', state: 'needs-account', unanswered: [] })).toBe('a.csv needs an account.')
    expect(waitText({ name: 'a.csv', state: 'needs-ticker', unanswered: ['FUND A'] })).toBe('a.csv needs the ticker of FUND A.')
    expect(waitText({ name: 'a.csv', state: 'needs-ticker', unanswered: ['FUND A', 'FUND B'] })).toBe('a.csv needs the tickers of 2 funds.')
  })
})

describe('moveText', () => {
  it('speaks of the future before the save, and of the past after it', () => {
    expect(moveText({ name: 'FUND A', ticker: 'SMPLX', count: 1 }, false)).toBe('1 saved record of FUND A moves to SMPLX. The share count stays the same.')
    expect(moveText({ name: 'FUND A', ticker: 'SMPLX', count: 2 }, false)).toContain('2 saved records of FUND A move to SMPLX.')
    expect(moveText({ name: 'FUND A', ticker: null, count: 2 }, true)).toBe('2 saved records of FUND A moved to the fund name.')
  })
})

describe('checkText', () => {
  const check = (state: PriceCheck['state'], close: number | null): PriceCheck => ({
    ticker: 'SMPLX',
    state,
    filePrice: { date: '2026-03-02', price: 50 },
    close: close === null ? null : { date: '2026-03-02', close },
  })
  const text = (state: PriceCheck['state'], close: number | null = null) => checkText(check(state, close), (day) => day)

  it('warns when the price is far from the file, or when there is no such ticker', () => {
    expect(text('far', 210)).toEqual({ text: 'Check the ticker. SMPLX closed at $210.00 on 2026-03-02, and the file says $50.00.', isWarning: true })
    expect(text('unlisted')).toMatchObject({ isWarning: true })
  })

  it('does not warn when the price fits or could not be read', () => {
    expect(text('match', 50.01).isWarning).toBe(false)
    expect(text('reading').isWarning).toBe(false)
    expect(text('unknown')).toEqual({ text: 'The price of SMPLX could not be checked now.', isWarning: false })
  })
})

describe('plural', () => {
  it('writes one and many', () => {
    expect([plural(1, 'file'), plural(0, 'file'), plural(5000, 'record')]).toEqual(['1 file', '0 files', '5,000 records'])
  })
})

describe('sourceStates', () => {
  const source: SyncSource = {
    id: 'stocks',
    label: 'Stock prices',
    shortLabel: 'stock prices',
    state: 'failed',
    read: 1,
    failed: ['ABCD'],
    unlisted: [],
    newRecords: null,
    error: null,
  }

  it('shows a source before the first Sync of this session', () => {
    const needed = [{ id: 'funds', label: 'Fund data' }]
    expect(sourceStates(needed, [], 'today, 9:00 AM')).toEqual([{ id: 'funds', label: 'Fund data', state: 'saved', lines: ['Last Sync today, 9:00 AM'] }])
    expect(sourceStates(needed, [], null)[0]!.lines).toEqual(['Not read yet'])
  })

  it('shows what the last Sync gave, also for a source that the file needs no more', () => {
    const states = sourceStates([{ id: 'funds', label: 'Fund data' }], [source], null)
    expect(states.map(({ id, state }) => [id, state])).toEqual([
      ['funds', 'saved'],
      ['stocks', 'failed'],
    ])
    expect(states[1]!.lines.length).toBeGreaterThan(0)
  })
})
