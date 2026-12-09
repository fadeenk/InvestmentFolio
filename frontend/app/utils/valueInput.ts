// ─────────────────────────────────────────────────────────────────────────────
// utils/valueInput.ts
//
// Pure functions for the typed fields on the Update balances page: read what
// the user typed (a number, 645k, +0.5%, -200) and split pasted spreadsheet
// text into one value per row.
// ─────────────────────────────────────────────────────────────────────────────

export const DEBT_NEGATIVE_REASON = 'A debt balance cannot be negative.'
export const NO_LAST_VALUE_REASON = 'No last value to change.'

export type ParsedValue =
  | { status: 'blank' }
  /** `derived` is true when the text is not a plain number (a suffix, or a change from the last value). */
  | { status: 'ok'; value: number; derived: boolean }
  | { status: 'error'; reason: string }

/** Above this a value is a typo, and cents stay exact. */
const MAX_VALUE = 1e13

const SUFFIX_FACTOR: Record<string, number> = { k: 1e3, m: 1e6, b: 1e9 }

const NUMBER_TEXT = /^([+-])?(\d+(?:\.\d*)?|\.\d+)(%|[kmb])?$/i

/** Round to cents. The `toPrecision` step drops float noise first, so 644744.685 (stored as 644744.68499...) rounds up. */
function roundCents(n: number): number {
  const rounded = Math.round(Number((n * 100).toPrecision(15))) / 100
  return rounded === 0 ? 0 : rounded
}

/**
 * Read one typed value.
 * A plain number (`399000`, `$399,000`, `645k`, `1.2m`) is the new value.
 * A leading + or - (`+0.5%`, `-0.5%`, `+200`, `-200`) is a change from `lastValue`.
 * The result is rounded to cents. A debt cannot end below 0.
 */
export function parseValueInput(text: string, lastValue: number | null, type: 'asset' | 'debt' = 'asset'): ParsedValue {
  const trimmed = text.trim()
  if (trimmed === '') return { status: 'blank' }

  const compact = trimmed.replace(/[\s$,]/g, '').replace(/−/g, '-')
  const match = NUMBER_TEXT.exec(compact)
  if (!match) return { status: 'error', reason: 'Type a number, like 645000 or 645k. Use +0.5% or -200 for a change.' }

  const sign = match[1] ?? ''
  const amount = Number(match[2])
  const suffix = (match[3] ?? '').toLowerCase()
  if (!Number.isFinite(amount)) return { status: 'error', reason: 'That number is too large.' }

  let result: number
  if (suffix === '%') {
    if (sign === '') return { status: 'error', reason: 'A percent is a change: start it with + or -.' }
    if (lastValue === null) return { status: 'error', reason: NO_LAST_VALUE_REASON }
    result = lastValue * (1 + (sign === '-' ? -amount : amount) / 100)
  } else {
    const size = amount * (SUFFIX_FACTOR[suffix] ?? 1)
    if (sign === '') result = size
    else if (lastValue === null) return { status: 'error', reason: NO_LAST_VALUE_REASON }
    else result = lastValue + (sign === '-' ? -size : size)
  }

  if (!Number.isFinite(result) || Math.abs(result) > MAX_VALUE) return { status: 'error', reason: 'That number is too large.' }
  const value = roundCents(result)
  if (type === 'debt' && value < 0) return { status: 'error', reason: DEBT_NEGATIVE_REASON }
  return { status: 'ok', value, derived: sign !== '' || suffix !== '' }
}

/**
 * Split pasted text into one entry per row. Lines and tabs both separate entries, so a spreadsheet column
 * and a spreadsheet row both work. An empty cell stays as an empty entry, so it skips its row.
 * Returns null when the text holds at most one entry: that paste is a normal paste.
 */
export function splitPastedValues(text: string): string[] | null {
  const entries = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .flatMap((line) => line.split('\t'))
    .map((cell) =>
      cell
        .trim()
        .replace(/^"(.*)"$/, '$1')
        .trim(),
    )
  while (entries.length > 0 && entries[entries.length - 1] === '') entries.pop()
  return entries.length > 1 ? entries : null
}
