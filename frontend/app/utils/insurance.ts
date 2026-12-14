// ─────────────────────────────────────────────────────────────────────────────
// utils/insurance.ts
//
// FDIC and SIPC limits, one row per Institution and Coverage (spec section 19).
// Insurance covers the whole account, so rows use the full value, not value × Share.
// ─────────────────────────────────────────────────────────────────────────────

import { AssetKind, Bank, Coverage } from '@/types/enums'
import type { Account } from '@/types/vault'
import { isAccountAsset } from '@/utils/assetKinds'
import type { AssetLine } from '@/utils/netWorth'

const BANK_LABELS: Record<string, string> = { SCHWAB: 'Schwab', OPTUM: 'Optum', VESTWELL: 'Vestwell' }

export const FDIC_LIMIT = 250_000
export const SIPC_LIMIT = 500_000
export const SIPC_CASH_LIMIT = 250_000

export const COVERAGE_LABELS: Record<Coverage, string> = {
  [Coverage.Fdic]: 'FDIC',
  [Coverage.Sipc]: 'SIPC',
  [Coverage.None]: 'Not covered',
}

/** The rule of each coverage, shown once under the table. */
export const COVERAGE_NOTES: Record<Coverage, string> = {
  [Coverage.Fdic]:
    'FDIC covers $250,000 per depositor, per bank, per ownership category. Each category has its own $250,000: single, joint ($250,000 per co-owner), retirement, and trust ($250,000 per beneficiary, at most 5 = $1,250,000). The row adds up all categories, so type your limit if your accounts at this bank are in more than one.',
  [Coverage.Sipc]:
    'SIPC covers $500,000 per customer in each separate capacity (individual, joint, IRA, trust and others), at most $250,000 of it cash. It does not cover a fall in market value. The row adds up all capacities, so type your limit if your accounts at this broker are in more than one.',
  [Coverage.None]: 'Neither FDIC nor SIPC covers a crypto account.',
}

interface BuiltInLimit {
  limit: number | null
  /** SIPC only: the most cash covered. */
  cashLimit: number | null
  /** The rule of this institution when it is not the rule of its coverage; else null. */
  note: string | null
}

/** Institutions whose own FDIC limit is higher than the usual one, by lower-case name. */
const FDIC_SWEEP_LIMITS: Record<string, BuiltInLimit> = {
  wealthfront: {
    limit: 8_000_000,
    cashLimit: null,
    note: 'Wealthfront sweeps cash to partner banks: FDIC covers up to $8,000,000 for an individual account and $16,000,000 for a joint account.',
  },
}

/** The bank or broker name the user typed, else the label of the known bank. Empty when neither names one. */
export function institutionName(account: Account): string {
  const typed = account.institution?.trim()
  if (typed) return typed
  return account.bank === Bank.OTHER ? '' : (BANK_LABELS[account.bank] ?? account.bank)
}

/** The coverage the user set, else the default of the kind. */
export function coverageOf(account: Account): Coverage {
  return account.coverage ?? defaultCoverage(account.kind)
}

export function defaultCoverage(kind: AssetKind): Coverage {
  if (kind === AssetKind.Cash) return Coverage.Fdic
  if (kind === AssetKind.Investment) return Coverage.Sipc
  return Coverage.None
}

/** The key of a user limit in `payload.insuranceLimits`. */
export function insuranceKey(coverage: Coverage, institution: string): string {
  return `${coverage}:${institution.trim().toLowerCase()}`
}

export function builtInLimit(coverage: Coverage, institution: string): BuiltInLimit {
  if (coverage === Coverage.Fdic) return FDIC_SWEEP_LIMITS[institution.trim().toLowerCase()] ?? { limit: FDIC_LIMIT, cashLimit: null, note: null }
  if (coverage === Coverage.Sipc) return { limit: SIPC_LIMIT, cashLimit: SIPC_CASH_LIMIT, note: null }
  return { limit: null, cashLimit: null, note: null }
}

export interface InsuredAccount {
  id: string
  name: string
  /** Full value (before Share). */
  value: number
  cash: number
}

export interface InsuranceRow {
  key: string
  /** The institution name; for an account with no institution, the account name. */
  institution: string
  /** False when the account names no institution: its row holds that one account. */
  institutionSet: boolean
  coverage: Coverage
  accounts: InsuredAccount[]
  total: number
  cashTotal: number
  /** Null for an account no insurance covers. */
  limit: number | null
  cashLimit: number | null
  /** True when the limit is one the user typed. */
  customLimit: boolean
  /** Value above the limit (0 when covered). */
  over: number
  /** The institution's own rule (Wealthfront); null when the rule of its coverage applies. */
  note: string | null
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

/** Rows over their limit first, then largest first. Closed accounts and accounts with no value are left out. */
export function buildInsurance(lines: readonly AssetLine[], userLimits: Readonly<Record<string, number>>): InsuranceRow[] {
  const groups = new Map<string, { institution: string; institutionSet: boolean; coverage: Coverage; accounts: InsuredAccount[] }>()
  for (const line of lines) {
    const asset = line.asset
    if (line.isClosed || !isAccountAsset(asset) || line.value <= 0) continue
    const coverage = coverageOf(asset)
    const name = institutionName(asset)
    const key = name ? insuranceKey(coverage, name) : `account:${asset.id}`
    const group = groups.get(key) ?? { institution: name || asset.displayName, institutionSet: name !== '', coverage, accounts: [] }
    group.accounts.push({ id: asset.id, name: asset.displayName, value: line.value, cash: Math.min(Math.max(asset.cashBalance, 0), line.value) })
    groups.set(key, group)
  }

  const rows: InsuranceRow[] = [...groups.entries()].map(([key, g]) => {
    const total = round2(g.accounts.reduce((s, a) => s + a.value, 0))
    const cashTotal = round2(g.accounts.reduce((s, a) => s + a.cash, 0))
    const builtIn = builtInLimit(g.coverage, g.institution)
    const typed = g.institutionSet && g.coverage !== Coverage.None ? userLimits[key] : undefined
    const customLimit = typed !== undefined
    const limit = customLimit ? typed : builtIn.limit
    // A typed limit replaces the whole rule, cash part included.
    const cashLimit = customLimit ? null : builtIn.cashLimit
    const over = limit === null ? 0 : round2(Math.max(0, total - limit, cashLimit === null ? 0 : cashTotal - cashLimit))
    return {
      key,
      institution: g.institution,
      institutionSet: g.institutionSet,
      coverage: g.coverage,
      accounts: g.accounts.sort((a, b) => b.value - a.value),
      total,
      cashTotal,
      limit,
      cashLimit,
      customLimit,
      over,
      note: builtIn.note,
    }
  })
  return rows.sort((a, b) => Number(b.over > 0) - Number(a.over > 0) || b.total - a.total)
}
