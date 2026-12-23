# Correct numbers (stage 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the nine defects that make iFolio show wrong income, gains, lots, cash notes and job times.

**Architecture:** The stock rules move out of `utils/ledger.ts` into a pure `utils/stockLedger.ts`, beside `utils/cryptoLedger.ts`. `ledger.ts` keeps one job: write ledger results to the payload. Import matching, income totals, T-bill rules, Position cost and the cash note are small pure modules that the stores and pages call.

**Tech Stack:** Nuxt 4, Pinia, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-01-net-worth-design.md`, section 20.

**Execution:** inline in one session. Every task from 3 on shares the ledger and its types.

## Global Constraints

- Code, tests, spec, commits and PR text use invented data only.
- `schemaVersion` 8 becomes 9. A v8 file opens with every share count and account balance unchanged.
- Each fix starts with a test that fails on `3ac0131`.
- Out of scope: choosing lots for a sale, stock splits, interest on accounts with typed balances, moving Import or the refresh buttons.
- No `any`. Comments say only what the code cannot, in a line or two.

## Review Focus

1. A Schwab quantity with commas or a trailing minus (`"-1,250"`) must leave the account, not arrive. → Task 4
2. A cost typed after the shares were sold must turn "Gain unknown" into a gain. → Task 5
3. One T-bill bought in two lots, sold in part, then matured: interest is split per lot, and the parts add up. → Task 3
4. No income in the current year: the Income page shows the newest year that has income, not a blank menu. → Task 2
5. An older file whose saved share counts do not follow from its records must open with the saved counts. → Task 6

---

### Task 1: Import and save states (item 8, item 3)

**Files:**

- Create: `frontend/app/utils/importMatch.ts`
- Modify: `frontend/app/stores/sync.store.ts`, `frontend/app/stores/data.store.ts` (`insertMany`; delete `_csvFingerprint`, `isCsvDuplicate`), `frontend/app/pages/dashboard.vue:16`
- Test: `frontend/test/unit/utils/importMatch.test.ts`, `frontend/test/unit/stores/sync.test.ts`, `frontend/test/unit/stores/data-dedup.test.ts`, `frontend/test/nuxt/pages/dashboard.test.ts`

**Interfaces:**

- Produces: `type NewTransaction = Omit<Transaction, 'id' | 'importedAt'>`; `newRows(saved: readonly Transaction[], incoming: readonly NewTransaction[]): NewTransaction[]`, in file order.

- [ ] Tests: a file with only a header, and one with a missing column, leave `isSyncing` false and `syncStatus` `ERROR`; 2 identical rows in one batch add 2; a repeat adds 0; 1 saved + 2 in the file adds 1; a manual record is not compared; the Investments page keeps its content while `status` is `SAVING`.
- [ ] Run them on the old code: each fails. The old test "dedupes duplicate rows within one batch" states the defect, so it is replaced.
- [ ] Implement. `newRows` counts saved rows per key and uses each one up once. A row with an `externalId` is compared by that id only, as today.
- [ ] Run, then commit `fix: count identical import rows and end a stopped import`.

### Task 2: Income page (item 1)

**Files:**

- Create: `frontend/app/utils/income.ts`, `frontend/e2e/income-year.e2e.ts`
- Modify: `frontend/app/pages/income.vue`, `frontend/app/stores/data.store.ts` (delete the unused `incomeForSelectedYear`, `incomePriorYear`, `incomeYtdTotals`, `incomePriorYearTotals`, `incomeMonthlyGrid`, `incomeBySymbol`, `_aggregateIncome`), `frontend/app/types/vault.ts` (delete `MonthlyIncomeSummary`, `SecurityIncomeSummary`)
- Test: `frontend/test/unit/utils/income.test.ts`, `frontend/test/nuxt/pages/income.test.ts`

**Interfaces:**

- Produces: `interface IncomeTotals { dividends: number; interest: number; cryptoRewards: number; total: number }`; `totalIncome(records)`; `incomeYears(records): number[]` newest first; `incomeByMonth(records): IncomeTotals[]` (12 items); `incomeBySymbol(current, prior): SymbolIncome[]` where `SymbolIncome = IncomeTotals & { symbol: string; priorYearTotal: number }`.

- [ ] Unit tests: total is the sum of the 3 rounded categories for amounts of 0.004 each; a staking record is in `cryptoRewards` of its month; `incomeYears` gives `[2026, 2024, 2023]`.
- [ ] Page tests: 4 cards; the year table has one row per year; with income only in 2024 the page shows 2024; choosing 2024 leaves `dataStore.selectedTaxYear` alone.
- [ ] Playwright test `the year menu changes the year of the page`: a file with income in 2024, 2025 and 2026; choose 2024; the Total card shows the 2024 total and the 2024 label; the months show 2024 amounts. Run it on the old code: it fails.
- [ ] Implement, run, commit `fix: make the Income year menu work and count crypto rewards`.

### Task 3: Stock ledger (items 4, 6, 7, 9)

**Files:**

- Create: `frontend/app/utils/stockLedger.ts`, `frontend/app/utils/treasuryBills.ts`, `frontend/app/utils/positionCost.ts`, `frontend/test/helpers/stock.ts`
- Modify: `frontend/app/utils/ledger.ts` (delete the stock walk and `backfillClosedLots`), `frontend/app/types/vault.ts`, `frontend/app/stores/market.store.ts`, `frontend/app/stores/crypto.store.ts`, `frontend/app/stores/data.store.ts` (delete `refreshLotValues`; totals use `positionCost`), `frontend/app/pages/settings.vue`, `frontend/app/pages/dashboard.vue`
- Test: `frontend/test/unit/utils/stockLedger.test.ts`, `frontend/test/unit/utils/treasuryBills.test.ts`, `frontend/test/unit/stores/crypto.test.ts`, `frontend/test/unit/stores/marketLots.test.ts`, `frontend/test/nuxt/pages/settings.test.ts`

**Interfaces:**

- Produces in `stockLedger.ts`: `transactionCashDelta(tx): number` and `sharesDelta(tx): number` (moved here so the ledger and the balance history agree); `computeStockLedger(payload: VaultPayload, today?: string): StockLedgerResult` with `positions`, `taxLots`, `closedLots`, `income`, `cashByAccount: Map<string, number>` (its keys are the accounts with records) and `checks: TransferCheck[]`; `refreshLotValues(payload: VaultPayload): void`.
- Produces in `ledger.ts`: `recalculateDerivedDataFromTransactions(payload)` (stock and crypto), `recalculateCryptoRecords(payload)` (crypto only; the crypto store calls it).
- Produces in `treasuryBills.ts`: `isTreasuryBill(description: string): boolean`; `billDueDate(description: string): string | null`; `billInterest(input: { gain: number; discount: number; acquired: string; sold: string; due: string | null; matured: boolean }): number`.
- Produces in `positionCost.ts`: `positionCost(p: Position): number`; `positionGain(p: Position, price: number): number`.

- [ ] Sale tests: buy 20 at 100, sell 5 at 120 gives one closed lot (quantity 5, cost 500, gain 100) and an open lot of 15; a sale over two lots gives two closed lots, oldest first; a sale fee of 2 takes 2 off the proceeds.
- [ ] Bill tests: 10,000 face bought at 0.98, matured → interest 200, gain 0; sold halfway at 0.995 → interest 100, gain 50; sold halfway at 0.985 → interest 50, gain 0; sold at 0.97 → loss 100, no interest; no due date → gain 150, no interest; two lots, one sold early in part, then matured → interest per lot adds up (Review Focus 3).
- [ ] Price tests: a recalculation keeps `dayGainLoss` 15 and the quote price; twice the shares give twice the day change; a newer close in `priceHistory` wins; an open lot's `currentValue` is quantity × last price; a market refresh updates the lots; a crypto price refresh changes no field of a stock Position or account.
- [ ] Job time tests: an edit and a recalculation leave `lastSyncedAt` alone; a crypto Sync sets it and leaves `lastSyncSummary` alone; a Sync in which every connection fails changes neither.
- [ ] Settings test: no "Cost basis method" menu; the text "Stocks sell the oldest lot first" is on the page; a file with `AverageCost` saved gives FIFO lots.
- [ ] Run on the old code: each fails. Implement, run, commit `fix: record partial sales, T-bill interest and lot values`.

### Task 4: Schwab import (item 2 rows, item 4 prices)

**Files:**

- Modify: `frontend/app/utils/csv.ts`, `frontend/app/utils/importMatch.ts`, `frontend/app/stores/sync.store.ts`
- Test: `frontend/test/unit/utils/csv.test.ts`, `frontend/test/unit/utils/importMatch.test.ts`, `frontend/test/unit/stores/sync.test.ts`

**Interfaces:**

- `mapRow` also returns `securityTransfer?: SecurityTransfer`. The saved `quantity` keeps the sign of the file.

- [ ] Row tests: `50` → `TRANSFER_IN`, price 0, marked; `-1,250` → `TRANSFER_OUT` of 1,250 (Review Focus 1); no quantity with `$500.00` → cash `TRANSFER_IN` of 500; `-$500.00` → cash `TRANSFER_OUT` of 500; neither → the row is skipped; a quantity with no symbol → a row error.
- [ ] Bill price tests: Sell at `99.2` with amount `9920` for 10,000 → 0.992; Sell at `0.992` → 0.992; Buy at `98.00` → 0.98; blank price → from the amount.
- [ ] Match tests: saved `Buy` at price 0 converted by the migration, saved cash-only `Buy`, saved bill price per $100, saved bill with another price: a repeat import adds 0. Two bills of one day with the same quantity and different prices: both stay.
- [ ] Implement, run, commit `fix: read Schwab security transfers and T-bill prices`.

### Task 5: Security transfers in the ledger, on Positions and after tax (item 2)

**Files:**

- Create: `frontend/app/components/positions/PositionsCheckRecords.vue`, `frontend/app/components/positions/PositionsLotCost.vue`
- Modify: `frontend/app/utils/stockLedger.ts`, `frontend/app/utils/afterTax.ts`, `frontend/app/stores/data.store.ts`, `frontend/app/stores/market.store.ts` (balance history uses `sharesDelta`), `frontend/app/pages/positions.vue`, `frontend/app/pages/transactions.vue`
- Test: `frontend/test/unit/utils/stockLedger.test.ts`, `frontend/test/unit/utils/afterTax.test.ts`, `frontend/test/unit/stores/securityTransfers.test.ts`, `frontend/test/nuxt/pages/positions.test.ts`

**Interfaces:**

- `interface TransferCheck { transactionId: string; kind: 'same-shares' | 'left-account'; accountId: string; symbol: string; date: string; quantity: number; heldQuantity: number }`
- Store: `transferChecks`, `answeredTransfers`, `answerSameShares(id: string, same: boolean | null)`, `confirmSharesLeft(id: string)`, `setTransferCost(id: string, costBasis: number | null, acquiredOn: string | null)`.

- [ ] Ledger tests: transfer in of 10 beside 10 bought asks and counts 20; yes → 10, no lot; no → 20, no question; 9 held → no question; shares bought later → no question; transfer out of 12 from lots of 10 and 10 leaves 8 with no closed lot; a cost-missing lot adds value and no gain; its sale has `costMissing`, gain 0; a typed cost after the sale gives the gain (Review Focus 2); a typed purchase date sets the term and the order.
- [ ] After-tax test: 10 shares at 100 with cost missing add 1,000 of value and 0 tax.
- [ ] Balance test: the balance history counts a transfer in, a transfer out, and not a "same shares" transfer.
- [ ] Page tests: the question shows with 2 buttons and leaves after an answer; "Cost missing" and "Gain unknown" show; typing 1,500 and a date saves both.
- [ ] Implement, run, commit `feat: ask about moved shares and take their cost`.

### Task 6: Schema version 9 (items 2, 4, 8)

**Files:**

- Modify: `frontend/app/utils/migrate.ts`, `frontend/app/utils/ledger.ts` (`upgradeStockRecords(payload: VaultPayload): void`), `frontend/app/stores/vault.store.ts`
- Test: `frontend/test/unit/utils/migrate.test.ts`, `frontend/test/unit/stores/upgradeV9.test.ts`

- [ ] Tests: the conversion covers only a Schwab CSV `Buy` at price 0 with a quantity; open a v8 file with a transfer, a partial sale and a matured bill: quantities, `cashBalance`, `currentBalance` and `balanceHistory` are equal before and after, and the interest is in `dividends`; saved counts that do not follow from the records stay (Review Focus 5); a bad `securityTransfer` in a v9 file is filled with nulls; the Sync time comes from the connections; a Sync-written summary is rebuilt; a v10 file is refused.
- [ ] Implement, run, commit `feat: upgrade files to schema version 9`.

### Task 7: Cash below 0 (item 5)

**Files:**

- Create: `frontend/app/utils/cashNote.ts`
- Modify: `frontend/app/pages/dashboard.vue`, `frontend/app/components/dashboard/DashboardAccountsTable.vue`
- Test: `frontend/test/unit/utils/cashNote.test.ts`, `frontend/test/nuxt/pages/dashboard.test.ts`

**Interfaces:**

- `cashNote(account: Account, transactions: readonly Transaction[]): string | null`

- [ ] Tests: cash -900 with a 1,000 purchase 7 days before the newest record → not settled; the same purchase 8 days before → may be missing; purchases equal to the gap → not settled; cash 0 or above → null; the note is in the row of its account.
- [ ] Implement, run, commit `feat: explain cash below 0`.

### Task 8: Whole-app check

- [ ] Playwright test `a file with moved shares asks about them on Positions` for the check list, the cost form and the narrow layout.
- [ ] Update `AGENTS.md` (architecture lines: stock ledger, schema version 9).
- [ ] Full lint, format check, typecheck, unit, worker and Playwright runs. Then the `code-review` skill, fixes, push, PR.
