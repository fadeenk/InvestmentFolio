import { describe, expect, it } from 'vitest'
import { DEBT_NEGATIVE_REASON, NO_LAST_VALUE_REASON, parseValueInput, splitPastedValues } from '~/utils/valueInput'
import { formatSignedCurrency, netWorthChange } from '~/utils/updateImpact'
import type { TypedChange } from '~/utils/updateImpact'

function ok(text: string, last: number | null = 1000, type: 'asset' | 'debt' = 'asset') {
  const r = parseValueInput(text, last, type)
  if (r.status !== 'ok') throw new Error(`expected ok for "${text}", got ${JSON.stringify(r)}`)
  return r
}

describe('parseValueInput: plain values', () => {
  it('treats empty text as blank', () => {
    expect(parseValueInput('', 5)).toEqual({ status: 'blank' })
    expect(parseValueInput('   ', null)).toEqual({ status: 'blank' })
  })

  it('reads plain numbers, dollars and commas', () => {
    expect(ok('399000')).toEqual({ status: 'ok', value: 399000, derived: false })
    expect(ok('$399,000').value).toBe(399000)
    expect(ok('1,234.56').value).toBe(1234.56)
    expect(ok('0').value).toBe(0)
    expect(ok('.5').value).toBe(0.5)
  })

  it('reads k, m and b suffixes in either case', () => {
    expect(ok('645k')).toEqual({ status: 'ok', value: 645000, derived: true })
    expect(ok('1.2m').value).toBe(1200000)
    expect(ok('1.2M').value).toBe(1200000)
    expect(ok('$2.5b').value).toBe(2500000000)
  })

  it('rounds to cents', () => {
    expect(ok('10.005').value).toBe(10.01)
    expect(ok('0.001').value).toBe(0)
    expect(ok('1.234k').value).toBe(1234)
  })

  it('works with no last value', () => {
    expect(ok('500', null).value).toBe(500)
    expect(ok('2k', null).value).toBe(2000)
  })

  it('refuses text that is not a number', () => {
    for (const text of ['abc', '12abc', '1e3', '0x10', '1.2.3', '5%', '$', '+', '-', 'k', '12k3']) {
      expect(parseValueInput(text, 1000).status, text).toBe('error')
    }
  })
})

describe('parseValueInput: changes from the last value', () => {
  it('reads a percent change', () => {
    expect(ok('+0.5%', 200000)).toEqual({ status: 'ok', value: 201000, derived: true })
    expect(ok('-0.5%', 200000).value).toBe(199000)
    expect(ok('+10%', 1000).value).toBe(1100)
  })

  it('reads an amount change', () => {
    expect(ok('+200', 1000).value).toBe(1200)
    expect(ok('-200', 1000).value).toBe(800)
    expect(ok('+1.5k', 1000).value).toBe(2500)
    expect(ok('-$1,000', 5000).value).toBe(4000)
    expect(ok('−200', 1000).value).toBe(800)
  })

  it('rounds a change to cents', () => {
    expect(ok('+0.1%', 333.33).value).toBe(333.66)
    expect(ok('+0.5%', 641537).value).toBe(644744.69)
  })

  it('refuses a change when there is no last value', () => {
    for (const text of ['+200', '-200', '+0.5%', '-0.5%']) {
      expect(parseValueInput(text, null)).toEqual({ status: 'error', reason: NO_LAST_VALUE_REASON })
    }
  })

  it('allows a change to 0 and a negative asset', () => {
    expect(ok('-100%', 1000).value).toBe(0)
    expect(ok('-1500', 1000, 'asset').value).toBe(-500)
  })

  it('refuses a debt that would go below 0', () => {
    expect(parseValueInput('-1500', 1000, 'debt')).toEqual({ status: 'error', reason: DEBT_NEGATIVE_REASON })
    expect(parseValueInput('-200%', 1000, 'debt')).toEqual({ status: 'error', reason: DEBT_NEGATIVE_REASON })
    expect(ok('-500', 1000, 'debt').value).toBe(500)
    expect(ok('-1000', 1000, 'debt').value).toBe(0)
  })

  it('does not return negative zero', () => {
    expect(Object.is(ok('-100%', 50).value, 0)).toBe(true)
  })
})

describe('splitPastedValues', () => {
  it('returns null for one entry', () => {
    expect(splitPastedValues('123')).toBeNull()
    expect(splitPastedValues('123\n')).toBeNull()
    expect(splitPastedValues('')).toBeNull()
  })

  it('splits lines, with Windows and old Mac line ends', () => {
    expect(splitPastedValues('1\n2\n3')).toEqual(['1', '2', '3'])
    expect(splitPastedValues('1\r\n2\r\n3\r\n')).toEqual(['1', '2', '3'])
    expect(splitPastedValues('1\r2')).toEqual(['1', '2'])
  })

  it('splits tabs', () => {
    expect(splitPastedValues('1\t2\t3')).toEqual(['1', '2', '3'])
  })

  it('keeps empty cells in the middle, so they skip a row', () => {
    expect(splitPastedValues('1\n\n3')).toEqual(['1', '', '3'])
  })

  it('trims cells and removes spreadsheet quotes', () => {
    expect(splitPastedValues(' "1,200" \n $3 ')).toEqual(['1,200', '$3'])
  })
})

describe('netWorthChange', () => {
  const base: TypedChange = { type: 'asset', lastValue: 1000, lastDate: '2025-01-01', value: 1500, sharePct: 100, belowTotal: false }

  it('adds an asset increase and subtracts a debt increase', () => {
    expect(netWorthChange([base], '2025-06-01')).toBe(500)
    expect(netWorthChange([{ ...base, type: 'debt' }], '2025-06-01')).toBe(-500)
    expect(netWorthChange([{ ...base, type: 'debt', value: 400 }], '2025-06-01')).toBe(600)
  })

  it('counts only the Share', () => {
    expect(netWorthChange([{ ...base, sharePct: 50 }], '2025-06-01')).toBe(250)
  })

  it('uses the whole value when there is no last value', () => {
    expect(netWorthChange([{ ...base, lastValue: null, lastDate: null }], '2025-06-01')).toBe(1500)
  })

  it('skips kinds under the total', () => {
    expect(netWorthChange([{ ...base, belowTotal: true }], '2025-06-01')).toBe(0)
  })

  it('skips a value dated before the newest value', () => {
    expect(netWorthChange([base], '2024-12-31')).toBe(0)
    expect(netWorthChange([base], '2025-01-01')).toBe(500)
  })

  it('adds several changes and rounds to cents', () => {
    const rows: TypedChange[] = [base, { ...base, type: 'debt', lastValue: 100, value: 40.55 }, { ...base, sharePct: 33.33, value: 1000.01 }]
    expect(netWorthChange(rows, '2025-06-01')).toBe(500 + 59.45 + 0)
  })

  it('is 0 for no changes', () => {
    expect(netWorthChange([], '2025-06-01')).toBe(0)
  })
})

describe('formatSignedCurrency', () => {
  it('shows the sign', () => {
    expect(formatSignedCurrency(1200)).toBe('+$1,200.00')
    expect(formatSignedCurrency(-300.5)).toBe('-$300.50')
    expect(formatSignedCurrency(0)).toBe('$0.00')
  })

  it('rejects a value above 10 trillion as a typo', () => {
    expect(parseValueInput('999999999999b', null)).toEqual({ status: 'error', reason: 'That number is too large.' })
    expect(parseValueInput('9999999999999', null)).toMatchObject({ status: 'ok' })
    expect(parseValueInput('10000000000001', null)).toMatchObject({ status: 'error' })
  })
})
