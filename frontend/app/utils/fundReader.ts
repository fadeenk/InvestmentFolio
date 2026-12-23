// ─────────────────────────────────────────────────────────────────────────────
// utils/fundReader.ts
//
// Reads fund data (asset mix, category, holdings) from Yahoo through the Worker.
// It changes nothing: the caller saves the profiles.
// ─────────────────────────────────────────────────────────────────────────────

import type { FundProfile, VaultPayload } from '@/types/vault'
import { isFundDataStale, wantedSymbols } from '@/utils/allocation'
import { normalizeSymbol } from '@/utils/fundComposition'

/** The Worker takes at most this many symbols per request. */
const BATCH_SIZE = 10
/** Funds of funds are read level by level: holdings, then what they hold, and so on. */
const MAX_ROUNDS = 4

interface FundResponse {
  profiles: Record<string, Omit<FundProfile, 'fetchedAt'>>
  notFound: string[]
  failed: Record<string, string>
}

export type FundInput = Pick<VaultPayload, 'assets' | 'positions' | 'fundOverrides' | 'fundData'>

export interface FundReadOptions {
  /** Worker base URL, with no trailing slash. */
  base: string
  fetchImpl: typeof fetch
  /** Symbols to read although their data is not old yet. */
  again?: 'all' | ReadonlySet<string>
  /** Symbols to leave out, for example the ones that Yahoo does not list. */
  skip?: ReadonlySet<string>
}

export interface FundRead {
  profiles: Record<string, FundProfile>
  /** Symbols that Yahoo does not list. */
  notFound: string[]
  /** Symbols with no answer. They keep their saved data. */
  failed: string[]
}

function isFundResponse(value: unknown): value is FundResponse {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  return typeof v.profiles === 'object' && v.profiles !== null && Array.isArray(v.notFound) && typeof v.failed === 'object' && v.failed !== null
}

/** The answer for one batch, or null when two requests brought none. The second request asks only for what is missing. */
async function readBatch(symbols: readonly string[], { base, fetchImpl }: FundReadOptions): Promise<FundResponse | null> {
  const answer: FundResponse = { profiles: {}, notFound: [], failed: {} }
  let isAnswered = false
  let open = symbols
  for (let attempt = 0; attempt < 2 && open.length > 0; attempt++) {
    try {
      const res = await fetchImpl(`${base}/api/market/fund?symbols=${open.map(encodeURIComponent).join(',')}`)
      const body: unknown = res.ok ? await res.json() : null
      if (!isFundResponse(body)) continue
      isAnswered = true
      Object.assign(answer.profiles, body.profiles)
      answer.notFound.push(...body.notFound)
      answer.failed = body.failed
      open = Object.keys(body.failed)
    } catch {
      // The second attempt, or the caller, deals with it.
    }
  }
  return isAnswered ? answer : null
}

/** The symbols whose fund data is missing or older than 30 days, and the ones to read again. */
export function fundSymbolsToRead(input: FundInput, { again, skip }: Pick<FundReadOptions, 'again' | 'skip'> = {}): string[] {
  return wantedSymbols(input).filter((symbol) => {
    if (skip?.has(symbol)) return false
    const saved = input.fundData[symbol]
    return again === 'all' || again?.has(symbol) || !saved || isFundDataStale(saved)
  })
}

export async function readFundData(input: FundInput, options: FundReadOptions): Promise<FundRead> {
  const read: FundRead = { profiles: {}, notFound: [], failed: [] }
  const asked = new Set(options.skip)

  for (let round = 0; round < MAX_ROUNDS; round++) {
    // The holdings of a fund that this read just brought decide what to read next.
    const known = { ...input, fundData: { ...input.fundData, ...read.profiles } }
    const need = fundSymbolsToRead(known, { again: options.again, skip: asked })
    if (need.length === 0) break
    for (const symbol of need) asked.add(symbol)

    for (let i = 0; i < need.length; i += BATCH_SIZE) {
      const batch = need.slice(i, i + BATCH_SIZE)
      const answer = await readBatch(batch, options)
      if (!answer) {
        // The service is down: do not wait for each batch that is left.
        read.failed.push(...need.slice(i))
        return read
      }
      const fetchedAt = new Date().toISOString()
      for (const [symbol, profile] of Object.entries(answer.profiles)) {
        const key = normalizeSymbol(symbol)
        read.profiles[key] = { ...profile, symbol: key, fetchedAt }
      }
      read.notFound.push(...answer.notFound.map(normalizeSymbol))
      read.failed.push(...Object.keys(answer.failed).map(normalizeSymbol))
    }
  }
  return read
}
