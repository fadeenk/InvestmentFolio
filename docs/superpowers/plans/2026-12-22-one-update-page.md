# One Update page (stage 3) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The user updates everything on one page: bank files are dropped there, checked before the save, and go in with the typed values in one save.

**Architecture:** Pure modules read a file (`utils/bankFile.ts`), decide what each listed file adds (`utils/importPlan.ts`) and put it into a copy of the open data with one calculation (`utils/importApply.ts`). `stores/import.store.ts` holds the listed files, the picks and the fund tickers, and nothing in the open data changes before the save. `composables/useUpdateSave.ts` joins the files, the typed values and the file write.

**Tech Stack:** Nuxt 4, Pinia, Nuxt UI 4, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-01-net-worth-design.md`, section 22 (task 9 writes it from the approved design; the brief's 10 items are its source).

**Execution:** inline in one session. The tasks share one set of types.

## Global Constraints

- Code, tests, spec, commits and PR text use invented data only. No list of known funds in the code.
- `schemaVersion` stays 9: the one new field, `fundTickers`, is optional. Opening an older file keeps each share count and account balance.
- A bank file is read in the browser only. Only a ticker that the user typed goes to the Worker.
- A repeat import adds nothing. One import through the new page gives the same records, lots, Positions and balances as the old Settings path, for each of the 4 formats.
- Edits by a Sync or by the user between the drop and the save are kept, and the counts are taken again at the save.
- A drop of 3 files and the save keep the page responsive on a 14 MB file with 5,000 records.
- Out of scope: new bank formats, stock splits, picking the account from the file name, how the Sync reads.
- No `any`. Comments say only what the code cannot, in a line or two.

## Decisions the brief leaves to the code

- **Which accounts fit a file:** the open accounts whose bank is the format of the file, as in Settings today. One fit is picked, more are asked, and a pick can be changed.
- **Which accounts show the age of their last record:** open investment accounts, and each other open account that has a record from a file. An account with an exchange connection updates itself, so it is not listed.
- **Order of formats:** a file that has the columns of a bank and of the general format is that bank's.
- **Rows of 2 files:** the files count in list order. A row that an earlier file already adds is shown as "in another file here".
- **Rows that a format skips** ("Full Redemption Adj", a transfer of nothing) are counted and named, not dropped in silence.
- **A file that waits for an answer** (account or ticker) blocks the save, like a typed value that is not a number. A file that cannot go in (unknown, no account, rejected) does not block, and the save bar and the result name it.
- **Save bar with files:** before the save it shows Net worth now, and "after the typed values" when there are any. It says that the files change it too, with no number. After the save it shows Net worth before the save and now; "now" is live, so a Sync that ends later corrects it. Each account whose balance changed is listed the same way.
- **Phone menu:** Net worth, Allocation, Investments, Crypto and More. More opens Positions, Transactions, Income and Settings. So each page, also Tax report and Update balances, is 2 taps away at most.
- **Fund tickers:** `fundTickers` maps a fund name in upper case to its ticker, or to `null` for "it has no ticker". The Update page lists the answers under the bank files, and "Change" there goes in with the same Save.
- **Records of a fund** in an Optum account: those with the name as symbol, and imported ones with the name as description. Repeat rows are matched by the name, so the answer never makes a row look new.
- **Sync after Save:** the normal Sync, not a special read. When one runs, it is asked again after it ends, and offline it waits until the device is online.

## Review Focus

1. The user edits or deletes a record, or a Sync adds one, after the drop: the save uses the data of that moment. → Task 3
2. The user locks the file with files on the list: the next file that opens must not show them. → Task 4
3. A file that is dropped beside the drop zone: the browser would leave the page and lose the open data. → Task 6
4. The write of the file fails after the files went into the open data: "Save file again" adds nothing twice and still says what went in. → Task 5
5. A ticker that was typed wrong and saved: the user can change it and the records move again, also back to "no ticker". → Task 3, Task 7

---

### Task 1: Read a bank file

**Files:** create `frontend/app/utils/bankFile.ts`; modify `utils/csv.ts` (export `csvColumns(text)`), `utils/vestwell.ts` (split reading from placing). Test: `test/unit/utils/bankFile.test.ts`, `test/unit/utils/vestwell.test.ts`.

**Produces:**

- `type FileRow = Omit<NewTransaction, 'accountId'>`
- `type BankFile = { kind: 'account'; bank: Exclude<Bank, Bank.VESTWELL>; rows: FileRow[]; rowErrors: string[]; leftOut: number } | { kind: 'vestwell'; file: VestwellFile } | { kind: 'rejected'; bank: Bank | null; reasons: string[] }`
- `bankOfColumns(columns: readonly string[]): Bank | null`, `readBankFile(file: Blob): Promise<BankFile>`, `FORMAT_NAMES: Record<Bank, string>`
- in `vestwell.ts`: `readVestwellCsv(text): { ok: true; file: VestwellFile } | { ok: false; errors: string[] }`, `placeVestwellRows(file, accounts): { ok: true; transactions: NewTransaction[] } | { ok: false; errors: string[] }`

- [ ] Tests: each of the 4 headers gives its bank in any column order and case; a header with the columns of Schwab and of the general format is Schwab; an unknown header, an empty file and a header with no rows are rejected with a reason; a header that misses one Schwab column names that column; a row error says `Row 3: …` and the other rows stay; a skipped row is counted; an unknown file is not read past its first 64 KB.
- [ ] Run, implement, run, commit `feat: find the bank format from the columns of a file`.

### Task 2: Plan what the files add

**Files:** create `utils/importPlan.ts`; modify `types/vault.ts` (`fundTickers?: Record<string, string | null>`), `utils/migrate.ts`, `utils/importMatch.ts` (`newRows(saved: readonly NewTransaction[], …)`), `pages/settings.vue` ("Delete vault data" clears the field). Test: `test/unit/utils/importPlan.test.ts`, `test/unit/utils/fundTickers.test.ts`, `migrate.test.ts`.

**Produces:**

- `interface StagedFile { id: string; name: string; content: BankFile; accountId: string | null }`
- `interface FundQuestion { name: string; suggestion: string; sample: { date: string; price: number } | null }`, `interface FundMove { name: string; to: string; count: number }`
- `interface FilePlan { id; name; bank: Bank | null; state: 'ready' | 'needs-account' | 'needs-ticker' | 'no-account' | 'rejected'; choices: AccountRef[]; accounts: AccountRef[]; added: NewTransaction[]; inApp: number; inOtherFile: number; rowErrors: string[]; leftOut: number; reasons: string[]; questions: FundQuestion[]; moves: FundMove[]; needStandIn: string[] }`
- `planImport(p, staged, answers: FundTickers, today): ImportPlan` with `{ files: FilePlan[]; changes: FundMove[]; symbols: Map<string, string>; tickers: FundTickers }` (`symbols`: record id → new symbol)
- `parseTicker(text): { ticker: string } | { error: string } | null`, `importAccounts(p, today): Array<AccountRef & { lastDate: string | null; ageDays: number | null }>`

- [ ] Tests, files: one fit is picked; 2 fits ask; a closed account does not fit; none says so; a Vestwell file fills 2 accounts; the counts of 2 files that overlap, also with a row that is 2 times in one of them; the same file 2 times; a pick for an account that is gone asks again.
- [ ] Tests, tickers: a new name asks; an answer sets the symbol and keeps the name as description; a saved answer does not ask; saved records under the name are counted as moves and match the rows; `null` keeps the name; a change moves the records of every Optum account to the new ticker and back to the name; 2 files with one new name ask once; a CUSIP or a text with spaces is no ticker.
- [ ] Run, implement, run, commit `feat: plan what bank files add before the save`.

### Task 3: Put the files into the open data, equal to the old path

**Files:** create `utils/importApply.ts`, `utils/workingCopy.ts` (moved out of `syncApply.ts`). Test: `test/unit/utils/importApply.test.ts`, `test/unit/stores/importParity.test.ts`, `test/fixtures/import-parity.json`.

**Produces:** `applyImport(current, staged, answers, now, today): { next: Pick<VaultPayload, …>; plan: ImportPlan; symbols: string[] }`. The caller assigns `next` to the live payload.

- [ ] Parity test, while the old path is there: for each format, one file into a file with older records of the same account. `importCsv` and `applyImport` give equal records, lots, closed lots, income, Positions, balances, prices and overrides once ids and times are blanked. The result of the old path is saved as the fixture, so the test stays after the old path is gone.
- [ ] Tests: `current` is not changed; 2 files give one calculation; a ticker moves records with equal share counts and cash, and carries the override of the name over; a repeat import adds nothing after a move; Vestwell prices and stand-ins go in, and a stand-in of the user stays.
- [ ] Run, implement, run, commit `feat: add bank files to the open data with one calculation`.

### Task 4: The import store

**Files:** rewrite `stores/import.store.ts`; modify `stores/vault.store.ts` (`revision` is a ref), `stores/sync.store.ts` (`readNewSymbols`, `readClose`). Test: `test/unit/stores/import.test.ts`, `test/unit/stores/sync.test.ts`.

**Produces:**

- import store: `files`, `reading: number`, `plan`, `addFiles(list: Iterable<File>)`, `removeFile(id)`, `pickAccount(id, accountId | null)`, `setTicker(name, text | null)`, `changeTicker(name)`, `cancelTicker(name)`, `checkTicker(name)`, `calculate(): ImportCalculation | null`, `commit(calculation)`, `reset()`
- sync store: `readNewSymbols(symbols: readonly string[], options?)`, `readClose(symbol, date, options?): Promise<{ date: string; close: number } | 'unlisted' | null>`

- [ ] Tests: an edit or a new record between the drop and the save changes the counts and stays; a lock clears the list, a reload of the same file keeps it; a file that was dropped during the save stays on the list; the tests of the old store go through the new one.
- [ ] Tests, Sync: a new symbol starts one after the save; a symbol with closes starts none; during a Sync it starts after it ends, and not for a symbol which that Sync read or named; offline it waits; a name with no ticker starts none.
- [ ] Run, implement, run, commit `feat: hold the listed bank files until the save`.

### Task 5: One Save

**Files:** modify `composables/useUpdateSave.ts`, `components/net-worth/UpdateSaveBar.vue`; create `components/net-worth/UpdateImportResult.vue`. Test: `test/nuxt/pages/update.test.ts`.

- [ ] Tests: files and typed values go in with one save of the vault; a file that waits for an account disables the button and is named; a failed write keeps the values and the files, and the next save adds nothing twice; an error in the calculation changes nothing; the result names each file, each changed balance, and Net worth before and now; a file that did not go in is named.
- [ ] Run, implement, run, commit `feat: save bank files and typed values in one move`.

### Task 6: The page

**Files:** modify `pages/net-worth/update.vue`; create `components/net-worth/UpdateSources.vue`, `UpdateBankFiles.vue`, `UpdateFileRow.vue`, `UpdateFundTicker.vue`; modify `utils/syncText.ts` (`sourceStates`). Test: `test/nuxt/pages/update.test.ts`, `e2e/update-page.e2e.ts`.

- [ ] Playwright: a drop of 2 files with one Save; a Schwab file that needs an account; an unknown file beside a good one; the same file dropped 2 times; typed values with a file; a drop outside the zone; the fund question; a new symbol gets its price after the save; the page at 360 px.
- [ ] Run, implement, run, commit `feat: one Update page for bank files and typed values`.

### Task 7: Remove the old import, change a ticker later

**Files:** modify `pages/settings.vue`, `app.vue`, `stores/ui.ts` (`activeModal`, `openModal`, `closeModal`), `stores/data.store.ts` (`insertMany`), `types/vault.ts` (`SyncStatus`). Test: `settings.test.ts`, `ui.test.ts`, `data-dedup.test.ts`.

- [ ] Tests: Settings has no file input, links to the Update page, and has no "Refresh Prices"; the list of fund tickers offers "Change", and the change goes in with Save.
- [ ] Run, implement, run, commit `refactor: remove the import in Settings and the old status window`.

### Task 8: Phone menu

**Files:** create `utils/navigation.ts` (`NAV_ITEMS`, `isActiveRoute`), `components/AppBottomBar.vue`; modify `app.vue`, `components/AppSidebar.vue`. Test: `e2e/update-page.e2e.ts`.

- [ ] Playwright at 360 px: no label is cut or overlaps its neighbour, nothing scrolls sideways, and each of the 8 pages opens with 2 taps or less.
- [ ] Run, implement, run, commit `feat: every page in the phone menu`.

### Task 9: Big file, words, records

**Files:** `e2e/update-page.e2e.ts`, `GLOSSARY.md`, `AGENTS.md`, `frontend/README.md`, spec section 22 (and the lines of 18, 20 and 21 that name Settings).

- [ ] Playwright: 3 files with 5,000 rows on the 14 MB file; measure the longest block of the page for the drop and for the save, on the dev server and on a production build.
- [ ] Run all checks, the production build and the `code-review` skill. Fix, push, open the PR.
