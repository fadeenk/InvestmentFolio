# Notes, cash in an account and Recap: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** The user keeps a note on each Asset and Debt, corrects the cash of an investment or crypto account, and shares a yearly Recap that shows percentages only.

**Architecture:** Task 1 is the shared base on the feature branch. Tasks 2, 3 and 4 start from it in three worktrees at the same time, and Task 5 merges and checks them. Cash is a dated correction (`Account.cashReadings`) that one reader (`utils/cashReadings.ts`) applies everywhere. Recap data comes from pure functions that return percentages only, and one set of SVG charts draws both the page and the images.

**Tech Stack:** Nuxt 4, Pinia, Nuxt UI 4, Tailwind 4, Vitest 4, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-01-net-worth-design.md`, sections 24 (notes), 25 (cash) and 26 (Recap). The rules are there. This plan says where the code goes.

**Execution:** one delegate for each of Tasks 2, 3 and 4, in its own worktree.

## Global Constraints

- The repo is public. Code, tests, docs and commits use made-up data only.
- Source files have no comments: tests, scripts and config too. Remove the comments of each function, type or component that you change. Keep lines that a tool reads (`eslint-disable`, `@ts-expect-error`). A fact that the next person would get wrong goes in the spec section of the feature.
- No `any`. Terms come from `GLOSSARY.md`. UI text follows ASD-STE100 Simplified Technical English.
- `frontend/DESIGN.md` is the design system: `rounded-sm`, hairline borders, mono numerals, no shadows, red only for a loss, both themes. A new icon must be in the client bundle (`e2e/icons.e2e.ts`).
- Every page works at 360 px wide with no sideways scroll of the page.
- Change data after an `await` through the live payload.
- Task 1 owns `GLOSSARY.md`, `AGENTS.md` and `types/vault.ts`. Each other task edits only its own spec section, when the built behavior needs another sentence.

## Review Focus

1. The user types a cash amount for a past date while a newer reading exists: today's balance stays, and the save bar shows a change of 0. → Task 3
2. The user clears the cash of an account that has no records: the old typed amount must not stay as the balance. → Task 3
3. A Sync of Coinbase gives no USD wallet, or a balance that is not a number: the saved cash stays, also at midnight and on the second Sync of a day. → Task 3
4. A year that starts with a Net worth of 0 or less: the Recap shows a dash, never `Infinity%` or `NaN%`. → Task 4
5. A tooltip, an `aria-label` or the Sync status in the top strip names an account on the Recap page. → Task 4

---

### Task 1: Shared base (done on the feature branch)

**Produces:**

- `types/vault.ts`: `interface CashReading { date: string; amount: number }`, `Account.cashReadings?: CashReading[]`. `SCHEMA_VERSION` is 10.
- `utils/cashReadings.ts`:
  - `hasCashReadings(asset: Asset): asset is Account`: true for a calculated investment or crypto account
  - `cashReadingOn(account, date): CashReading | undefined`: the newest reading on or before a day
  - `withCashReading(readings, reading): CashReading[]`: a new list with the reading of its day replaced
  - `cashMovements(account, transactions, today): CashMovement[]`: the records that move the cash; none for a crypto account
  - `createCashReader(readings, movements): (day: string) => number`: the cash at the end of a day
- `utils/allocation.ts`: `buildBreakdowns(input, { subtractLinkedDebts, valuesOn, investableOnly, today })`. The cash of a calculated crypto account (`cashBalance`) is in the class Cash.
- `utils/cryptoLedger.ts`: the balance history has a point on each December 31.
- `playwright.config.ts`: `E2E_PORT` sets the port.

### Task 2: Notes (spec section 24)

**Files:** create `components/ItemNote.vue`; modify `components/net-worth/NetWorthItemForm.vue`, `NetWorthAssetsTable.vue`, `NetWorthDebtsTable.vue`, `NetWorthJewelryTable.vue`, `components/dashboard/DashboardAccountsTable.vue`, `components/crypto/CryptoConnections.vue`, `pages/settings.vue`, `stores/data.store.ts`. Tests: `test/nuxt/components/ItemNote.test.ts`, the existing tests of each changed file, `e2e/notes.e2e.ts`.

**Produces:** `<ItemNote :name="string" :note="string" />`: renders nothing for a blank note, else a button (`aria-label` "Note: {name}") that opens the note in a `UPopover`. `dataStore.addAccount` and `updateAccount` take `notes`.

- [x] `ItemNote`: nothing for `''` and `' \n '`; the button and the text for a real note; line breaks kept; `<b>x</b>` shows as those characters; Escape closes it and the focus goes back to the button
- [x] The Notes field of the Asset and Debt form has many lines, and a saved note keeps its line breaks through a save and a reload of the file
- [x] The account form in Settings adds and edits the note
- [x] Each list of spec section 24 shows the icon for an item with a note and none for the item beside it
- [x] Playwright at 1280 px and 360 px: the row keeps its height and width with the icon, a note of 60 lines scrolls inside its box, and the box stays on the screen

### Task 3: Cash in an account (spec section 25)

**Files:** modify `utils/ledger.ts`, `utils/stockBalances.ts`, `utils/cryptoLedger.ts`, `utils/cashNote.ts`, `utils/coinbase.ts`, `utils/exchangeRecords.ts`, `utils/syncApply.ts`, `utils/netWorth.ts` (rows of the page), `utils/updateImpact.ts`, `stores/netWorth.store.ts`, `stores/data.store.ts`, `composables/useUpdateEntries.ts`, `composables/useUpdateSave.ts`, `pages/net-worth/update.vue`, `components/net-worth/UpdateSaveBar.vue`. Check `utils/insurance.ts`, `utils/afterTax.ts`, `stores/crypto.store.ts`, `pages/dashboard.vue` and `utils/portfolioHistory.ts`, and change them only where a rule of 25.3 fails. Tests: the existing unit tests of those files, `test/unit/stores/cashReadings.test.ts`, `test/nuxt/pages/` for the Update page, `e2e/cash.e2e.ts`.

**Consumes:** everything of Task 1 except the options of `buildBreakdowns`.

**Produces:** the cash of 25.2 in `account.cashBalance`, `currentBalance` and `balanceHistory` after each path that calculates a balance: an edit of a record, an import, a Sync, a save of the Update page, and the edits of the Crypto page.

- [x] Cash of an investment account, by each of those paths: the $2,000 and $50 example, a record dated the day of the reading, two readings, no records at all, and a clear
- [x] Balance history of an investment and of a crypto account: the days before the first reading stay, the days after it have the cash
- [x] Income, closed lots, tax lots and Positions are the same with and without a reading
- [x] A change of an account to the kind Cash removes its readings
- [x] Coinbase: USD wallet, no USD wallet, a balance that is not a number, 0, a EUR wallet, two connections with one wallet id, a typed amount that the Sync replaces, a second Sync with the same amount. Extend `test/helpers/worker.ts` with the balance
- [x] An edit of the user during a Sync is kept
- [x] Update page: the group, a typed amount with a past date, "Use calculated cash" with undo, both in one save with a bank file, keys and paste across the two groups
- [x] `cashNote` counts only the records after the reading in effect
- [x] Playwright at 1280 px and 360 px: type the cash, save, and see it on Net worth, Allocation and Investments

### Task 4: Recap (spec section 26)

**Files:** create `utils/holdingsOn.ts`, `utils/recap.ts`, `utils/recapImage.ts`, `pages/recap.vue`, `components/recap/*.vue`; modify `utils/navigation.ts`, `components/SyncStatus.vue`, `utils/syncText.ts`. Tests: `test/unit/utils/holdingsOn.test.ts`, `recap.test.ts`, `test/nuxt/pages/recap.test.ts`, `e2e/recap.e2e.ts`.

**Consumes:** `createCashReader`, `cashMovements`, `buildBreakdowns(…, { subtractLinkedDebts: true, valuesOn })`, `buildNetWorth(input, date, today)`, `sharesDelta` and `cashEquivalentSymbols` (`utils/stockLedger.ts`), `earliestDataDate`.

**Produces:**

- `holdingsOn(payload: VaultPayload, date: string, today: string): Pick<AllocationInput, 'assets' | 'positions'>`: the Positions of the stock accounts on that day, and the crypto accounts with the cash of that day in `cashBalance`. The value of an account comes from `buildNetWorth`, so the parts are scaled or filled with cash by `buildBreakdowns`.
- `recapYears(payload, today): number[]`
- `buildRecap(payload, year, today): Recap` with

```ts
interface Recap {
  year: number
  endsOn: string
  growthPct: number | null
  years: { year: number; growthPct: number | null }[]
  line: { date: string; pct: number }[]
  owned: { key: string; label: string; pct: number }[]
}
```

- [x] `holdingsOn`: shares, closes and cash of a past December 31, with a sale and a price change after it; a T-bill at $1; a crypto account with a reading before and after the day
- [x] `recapYears`: data from 2018-12-31 gives 2019 first; data from 2026-03-01 gives 2026; no data gives the current year only
- [x] Growth: +13%, a negative year, a start of 0, a start below 0, the current year up to today, a closed Asset
- [x] What I own: linked Debts, equity below 0, a Debt with no link, an Asset that is not investable, a Share of 50%, groups before 2026 and from 2026, "<1%"
- [x] The Recap of a past year is the same after new records, prices and readings of a later year
- [x] The data and the rendered page hold no amount and no name: a vault whose amounts and names are easy to search for
- [x] The page follows the approved mockup, in both themes, at 1280 px and 360 px. The charts have text for a screen reader, and work with the keyboard and a tap
- [x] Each PNG has its size, its file name and drawn charts; the full image is 1080 × 1350. The images use the fonts of the app with no request to the internet
- [x] The Sync status names no Source on this page, and does on the others

### Task 5: Merge and check

- [x] Merge the three branches into the feature branch
- [x] `AGENTS.md`: one line for each feature
- [x] A Recap of a year with a Cash reading: both the pie and the growth have the cash
- [x] `lint`, `format`, `typecheck`, `test`, `test:e2e`, then the `code-review` skill
