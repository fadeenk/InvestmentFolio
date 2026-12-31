// ─────────────────────────────────────────────────────────────────────────────
// utils/importApply.ts
//
// Puts the listed bank files into a copy of the open data, with one calculation.
// The open data stays as it is until the caller takes the copy over, so a save
// adds all files or nothing.
// ─────────────────────────────────────────────────────────────────────────────

import type { FundOverride, SyncSummary, VaultPayload } from '@/types/vault'
import { applyCashUpdate, calculateCash } from '@/utils/cashUpdate'
import type { CashUpdate } from '@/utils/cashUpdate'
import { randomUUID } from '@/utils/crypto'
import { planImport } from '@/utils/importPlan'
import type { FundTickers, ImportPlan, StagedFile } from '@/utils/importPlan'
import { recalculateDerivedDataFromTransactions } from '@/utils/ledger'
import { planPrices } from '@/utils/pricePlan'
import { generateBalanceHistories } from '@/utils/stockBalances'
import { mergeCloses } from '@/utils/syncApply'
import { workingCopy } from '@/utils/workingCopy'

export interface ImportOutcome {
  /** The parts of the payload that an import can change. */
  next: Pick<
    VaultPayload,
    'assets' | 'transactions' | 'positions' | 'taxLots' | 'closedLots' | 'dividends' | 'priceHistory' | 'fundOverrides' | 'fundTickers' | 'lastSyncSummary'
  >
  plan: ImportPlan
  /** Symbols of this import that have no price yet and that a Sync can read. */
  symbols: string[]
}

/** Copy what the user set for a holding to its new symbol. The old entry goes when no record has the old symbol. */
function moveOverrides(p: VaultPayload, moved: ReadonlyMap<string, ReadonlySet<string>>): void {
  if (moved.size === 0) return
  const inUse = new Set(p.transactions.map((tx) => tx.symbol.toUpperCase()))
  for (const [from, targets] of moved) {
    const override = p.fundOverrides[from]
    if (!override) continue
    const { proxy, ...rest } = override
    for (const to of targets) {
      if (p.fundOverrides[to]) continue
      const carried: FundOverride = proxy === undefined || proxy === to ? rest : { ...rest, proxy }
      if (Object.keys(carried).length > 0) p.fundOverrides[to] = carried
    }
    if (!inUse.has(from)) Reflect.deleteProperty(p.fundOverrides, from)
  }
}

function summaryOf(plan: ImportPlan, now: string): SyncSummary {
  const files = plan.files.filter((file) => file.state === 'ready')
  const filled = new Set(files.flatMap((file) => file.added.map((row) => row.accountId)))
  return {
    startedAt: now,
    completedAt: now,
    accountsSynced: filled.size,
    transactionsAdded: files.reduce((sum, file) => sum + file.added.length, 0),
    positionsUpdated: 0,
    deduplicatedCount: files.reduce((sum, file) => sum + file.inApp + file.inOtherFile, 0),
    errors: files.flatMap((file) => file.rowErrors.map((error) => `${file.name}, ${error}`)),
  }
}

export function applyImport(
  current: VaultPayload,
  staged: readonly StagedFile[],
  answers: FundTickers,
  now: string,
  today: string,
  cash?: CashUpdate,
): ImportOutcome {
  const p = workingCopy(current)
  const plan = planImport(p, staged, answers, today)
  const waiting = plan.files.find((file) => file.state === 'needs-account' || file.state === 'needs-ticker')
  if (waiting) throw new Error(`${waiting.name} still needs ${waiting.state === 'needs-account' ? 'an account' : 'the ticker of a fund'}.`)

  const ready = new Set(plan.files.filter((file) => file.state === 'ready').map((file) => file.id))
  const added = plan.files.flatMap((file) => (ready.has(file.id) ? file.added : []))

  for (const { id, content } of staged) {
    if (content.kind !== 'vestwell' || !ready.has(id)) continue
    for (const [symbol, points] of Object.entries(content.file.prices)) p.priceHistory[symbol] = mergeCloses(p.priceHistory[symbol] ?? [], points, false)
    for (const [symbol, proxy] of Object.entries(content.file.proxies)) p.fundOverrides[symbol] ??= { proxy }
  }

  const moved = new Map<string, Set<string>>()
  for (const tx of p.transactions) {
    const symbol = plan.symbols.get(tx.id)
    if (symbol === undefined) continue
    const from = tx.symbol.toUpperCase()
    moved.set(from, (moved.get(from) ?? new Set()).add(symbol))
    tx.symbol = symbol
  }
  p.transactions.push(...added.map((row) => ({ ...row, id: randomUUID(), importedAt: now })))
  moveOverrides(p, moved)
  if (Object.keys(plan.tickers).length > 0) p.fundTickers = plan.tickers

  if (cash) applyCashUpdate(p, cash)
  if (added.length > 0 || moved.size > 0) {
    recalculateDerivedDataFromTransactions(p, today)
    generateBalanceHistories(p, today)
  } else if (cash) {
    calculateCash(p, today)
  }
  if (ready.size > 0) p.lastSyncSummary = summaryOf(plan, now)

  const isNew = new Set([...added.map((row) => row.symbol.toUpperCase()), ...plan.symbols.values()])
  for (const [name, ticker] of Object.entries(plan.tickers)) if (ticker === null) isNew.delete(name)
  const symbols =
    isNew.size === 0 ? [] : planPrices(p, { today }).needs.flatMap(({ symbol, name }) => (isNew.has(name) && !p.priceHistory[symbol]?.length ? [name] : []))

  const { assets, transactions, positions, taxLots, closedLots, dividends, priceHistory, fundOverrides, fundTickers, lastSyncSummary } = p
  return {
    next: {
      assets,
      transactions,
      positions,
      taxLots,
      closedLots,
      dividends,
      priceHistory,
      fundOverrides,
      ...(fundTickers ? { fundTickers } : {}),
      lastSyncSummary,
    },
    plan,
    symbols,
  }
}
