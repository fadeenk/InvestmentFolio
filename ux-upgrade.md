# UX upgrade: iFolio

Guide: AiTooltip/ux-upgrade, `ux-upgrade/SKILL.md` v2.0 at commit `5fd5b60` (MIT, by Jad at AI Tooltip). Branch: `ifolio-net-worth/ux-upgrade`.

## Where we are

Step 5 is done on this branch: Fadee picked all 3, they are in the app in its own look, and the `Now | 1 | 2 | 3` switch is gone. Not merged and not pushed. Fadee decides the merge.

## The app

- **What it does:** iFolio is a private net-worth app. One encrypted `.iFolio` file holds all Assets, Debts and values, and nothing leaves the browser.
- **Who it is for:** Fadee first, then anyone with a spread of accounts, property, crypto and debts. Used at a desktop.
- **Main jobs, most frequent first:**
  1. Open the app: select the file, type the passphrase, read the Net worth page.
  2. Update balances (about every 2 weeks): type a new value for each house, loan, car and private asset, then save the file.
  3. Check the Allocation page: asset class, region, size, tax, Owner.
  4. Add or change an Asset or Debt.
  5. Import or sync positions, transactions and crypto (Settings, Crypto).
- **Moments that matter:** reading Net worth right after unlock; finishing the 2-week update without losing a value; knowing the file is saved.
- **How each job works today:**
  - Open: Select the file, passphrase, Unlock. The app lands on Net worth.
  - Update: Net worth, "Update balances", pick a date, type in each row, "Save values" (or Enter in a row), then "Save vault now". A blank row means no change.
  - Allocation: sidebar, then toggle "Investable only", refresh fund data.
  - Add: "Add asset" opens a side form: kind, name, Owner, Share, first value.
  - Import: Settings, file pickers per account.

## What the testers found

Run on made-up data (13 typed items, 3 accounts built from positions), desktop 1280x800, one isolated browser each. Plain steps, design off. One round used a made-up file with empty positions; I fixed the file and the testers re-ran what it touched. Findings that came from the bad file are left out.

**In a hurry**

- The 2-week update needs 2 saves: "Save values", then "Save vault now". After "Saved 5 values" the footer still says "Unsaved", so it looks finished when it is not.
- "Save values" is below the fold on a 800px screen. The net worth after the update shows only after "Back".
- One bad value (`32k`, `$19,500`) blocks the whole batch. Enter saves only the row you are in.
- The user types in their own order; the page lists items in kind order.
- Stocks vs bonds vs cash: Allocation answers it, but only after "Investable assets only", and the user adds US + international stocks by hand. Dashboard "Total value" ($ of positions) looks like a net worth and is not.
- Old values show up only after 90 or 180 days; a checking balance 15 days old is never flagged.

**First time**

- "Select vault file" with an empty passphrase does nothing and says nothing.
- "Investable assets" and "Under the total" cannot be explained from the page. "After tax" has no rates visible.
- Add a motorcycle and its loan: about 16 actions, 7 fields, Owner and Share are decisions nobody needs. The "Paid for" list holds every asset.
- The "Add asset" form has no account kind. Accounts live in Settings.
- Allocation: the big number is Assets, not net worth. "No fund data yet" stays on screen even when the splits are filled in.
- "How did my net worth change this year?" has no answer. The user hovers the chart at both ends and subtracts.

**Every day**

- Repeat unlock: about 4 actions plus the file dialog each time in a clean browser.
- The update of 13 items is 77 keystrokes, and each new value is worked out by hand. No "same as last", no `+0.5%`, no pasting a spreadsheet column (it lands in one field). `-0.5%` and `645k` are errors. Enter saves one row and stays.
- A late entry (last Friday) leaves the date set to Friday for the next entry, and the Friday values are not visible afterwards.
- "What did my net worth do in 2 weeks and what moved it?" cannot be answered. No per-item change, no range switch on the chart.
- "Investable assets only" on Allocation resets when you leave and return. The Net worth page cannot hide Closed assets.

**Ways to use it that nobody planned for**

- Open the app straight into the update when values are due.
- Type a change ("+0.5%", "-200", "645k") instead of the new total.
- Paste a column of values from a spreadsheet.
- One save that finishes the update and the file.
- Work in "since last time" terms, not "total now".

## The 3 upgrades

Both build on the 2-week update (job 2) and on reading the result (job 1).

### 1. Finish the update in one move (quick win)

- **Need:** Type the new values, see what they do to net worth, and have the file saved, without scrolling or a second save.
- **Interaction:** A bar sits at the bottom of the update page. It shows "Net worth now $A, after $B (+$C)" as you type, and one "Save update" button. The button records the values and saves the file in one step (when the browser cannot write the file, it downloads it and says so). A bad value is marked in its own row and the button waits; good rows never lose their text.
- **Why:** The tester in a hurry did 8 to 10 actions and still saw "Unsaved". The every-day tester never saw the new total.
- **Pick:** yes ("all 3", 2026-12-08)

### 2. Type, do not click (bold)

- **Need:** Say what changed in a few keystrokes when most values moved a little.
- **Interaction:** Enter moves to the next row (Shift+Enter or the up arrow goes back). A field accepts `645k`, `1.2m`, `$399,000`, and a change: `+0.5%`, `-200`. A hint under the field shows the result ("= $645,000"). Pasting a column from a spreadsheet into any field fills that row and the rows below it, one value per line. Items that are due move to the top.
- **Why:** The every-day tester typed 77 keys and worked out 13 numbers by hand. Pasting a column landed in one field.
- **Pick:** yes ("all 3", 2026-12-08)

### 3. See what changed (bold)

- **Need:** Pick two dates in one move and see how net worth changed and what moved it.
- **Interaction:** On the Net worth page a "Change" strip sits under the figures. Chips (2 weeks, 3 months, Year to date, 1 year, All) set the range. It shows net worth and investable change in dollars and percent, and the 5 items that moved it most. Dragging on the chart picks any range and updates the strip. The Assets and Debts tables get a "Change" column for the same range.
- **Why:** The tester who uses it every day could not answer "what did my net worth do in 2 weeks"; the first-time tester hovered both ends of the chart and subtracted.
- **Pick:** yes ("all 3", 2026-12-08)

## The preview

- **Last preview commit (with the switch):** `00c33cc` on branch `ifolio-net-worth/ux-upgrade` (return to it with `git checkout 00c33cc`).
- **Where:** worktree `C:\Users\fadee\.t3\worktrees\InvestmentFolio\ifolio-net-worth-ux-upg-8e6b8b8303a3b5b9`.
- **Start it:** `cd frontend` then `npx nuxt dev --port 3140`. Open `http://localhost:3140`. The Worker URL is the live read-only one.
- **Made-up file:** `C:\Users\fadee\Documents\ifolio-ux-preview\demo.iFolio`, passphrase `preview-passphrase`. A clean copy is `demo-original.iFolio` in the same folder. Saving in the app writes to the file you opened.
- **Switch:** `Now | 1 | 2 | 3` shows on the Net worth page and the Update balances page. 1 and 2 act on Update balances; 3 acts on Net worth. They are independent.
- **Preview-only code** (removed in step 5, see the commit after `55f61fd`): `stores/uxPreview.ts`, `components/UxSwitch.vue`, the `ux.choice` branches in `pages/net-worth/index.vue`, `pages/net-worth/update.vue`.
- **Tested:** 873 frontend and 47 worker tests pass; lint, format and typecheck pass in the commit hooks.

## What changed in the app (step 5)

- Net worth: a Change strip, drag-on-chart ranges and a Change column. The chart now has one point per day.
- Update balances: one "Save update" bar, typed changes (645k, +0.5%, -200), Enter and arrow keys move between rows, paste a column, due items first.
- Removed: `stores/uxPreview.ts`, `components/UxSwitch.vue` and every `ux.choice` branch.

## Review (step 5)

- Checks in CI order pass: lint, format, typecheck, 883 frontend and 47 worker tests, 10 Playwright e2e tests.
- Reviewers found real problems (double save, page rebuild while saving, paste rows, Change labels for debts). The fix commit is `ea890cd`.
- The Gemini 4 Hydrogen gate did not run: its quota is used up. Opus 5.5 reviewed instead. Fadee decides if a Gemini gate pass is needed before merge.
- Known and left as is: ESLint `--fix` and Prettier disagree on `<input />` in two older files.
