# InvestmentFolio

Monorepo (`npm workspaces`): `frontend/` (Nuxt 4 SPA) + `worker/` (Cloudflare Worker).
The worker has its own `AGENTS.md` with Cloudflare-specific guidance.

## Commands

| Command                                 | Purpose                                                             |
| --------------------------------------- | ------------------------------------------------------------------- |
| `npm run frontend`                      | Nuxt dev server on `localhost:3000`                                 |
| `npm run worker`                        | Wrangler dev server                                                 |
| `npm test`                              | Tests across both workspaces                                        |
| `npm run test:frontend`                 | Frontend unit tests only                                            |
| `npm --workspace=frontend run test:e2e` | Playwright browser tests (layout) in `frontend/e2e/`                |
| `npm run lint`                          | ESLint, Auto-fix lint violations, zero warnings allowed             |
| `npm run format`                        | Prettier write (no semi, single quotes, trailing commas, 100 width) |
| `npm run typecheck`                     | Both workspaces                                                     |
| `npm run --workspace=worker cf-typegen` | Regenerate Worker types after binding changes                       |

CI order (also the preferred local order): `lint -> format -> typecheck -> test`.

## Architecture

- **Privacy-first**: vault encrypts/decrypts locally (Web Crypto API: AES-256-GCM, PBKDF2-HMAC-SHA256, 600K iterations). No portfolio data touches any server. The Worker is a CORS proxy for Yahoo Finance market data (no auth required).
- **Data flow**: Pages -> Pinia stores -> presentational chart components (charts never import stores).
- **Types**: All in `app/types/` (enums.ts, vault.ts) -- never inlined into components.
- **Entrypoints**: `app/app.vue` (frontend), `worker/src/index.ts` (worker).
- **Domain language**: [GLOSSARY.md](GLOSSARY.md) defines Asset, Debt, Valuation, Owner, Share, Net worth and more. Use those terms. Decisions are in `docs/adr/`; the net-worth design is in `docs/superpowers/specs/2026-12-01-net-worth-design.md`.
- **Stocks**: `app/utils/stockLedger.ts` computes the lots (FIFO), sales, income, Positions and cash of the stock accounts from their transactions; `app/utils/ledger.ts` writes them. A T-bill discount is interest (`app/utils/treasuryBills.ts`). A Schwab "Security Transfer" moves shares with no cost (`transactions[].securityTransfer`); Positions asks about it. `app/utils/importMatch.ts` decides which CSV rows are new. `app/utils/cashNote.ts` explains cash below 0. `app/utils/pastPrices.ts` is the one place that prices a holding on a past day, for the balance history and the Recap. Design: spec sections 20 and 21.5.
- **Crypto**: crypto accounts follow their own rules in `app/utils/cryptoLedger.ts` (per-wallet LIFO lots, transfers, income); the stock ledger skips them. `app/utils/exchangeRecords.ts` reads Coinbase and Etherscan through the Worker's `/api/proxy/*` routes, which keep nothing (ADR 0002). Keys live in `payload.exchangeConnections`. Design: spec section 11.
- **Sync**: one Sync (`stores/sync.store.ts`) reads exchange records, prices and fund data on open or with the button in the top strip, and it is the only code that reads the Worker. The readers in `app/utils/` return answers and leave the payload alone; `app/utils/syncApply.ts` puts them all in with one calculation and one save. Change data after an `await` through the live payload, never through a copy from before it: the user edits during a Sync. Design: spec section 21.
- **Breakdowns**: `app/utils/allocation.ts` builds them (asset class, stock details, tax, liquidity, where held, Owner) from `fundData` and `fundOverrides` in the payload. `app/utils/fundComposition.ts` looks through funds; `app/utils/fundTables.ts` maps Yahoo categories to region and size. `app/utils/fundReader.ts` reads Yahoo through the Worker route `/api/market/fund`. Design: spec section 13.
- **After tax, metals, reminders**: `app/utils/afterTax.ts` estimates each Asset after tax from the rates in `payload.afterTaxSettings`; `app/utils/metals.ts` prices a precious-metals Asset with a weight from Yahoo `GC=F` and `SI=F`; `app/utils/reminders.ts` lists old typed values; `app/utils/exportCsv.ts` writes the CSV export. Design: spec sections 15 and 16.
- **Jewelry, account filter**: Jewelry is a precious-metals Asset with `investable` off (ADR 0003); `app/utils/jewelry.ts` builds its section with purchase, sale and net. `composables/useAccountFilter.ts` hides closed accounts on Investments and Positions. Design: spec section 17.
- **Import**: bank files and typed values go in on the Update page (`pages/net-worth/update.vue`) with one save (`composables/useUpdateSave.ts`). `app/utils/bankFile.ts` finds the format from the columns. `app/utils/importPlan.ts` plans what the listed files add; the page shows that plan and the save makes it again. `app/utils/importApply.ts` puts the files into a copy with one calculation. An Optum record keeps its fund name as description: that name finds a repeat row, and the ticker does when the user changed the description. `payload.fundTickers` holds the user's ticker for each name. `test/fixtures/import-parity.json` came from an import that is gone, so it cannot be made again: a test that differs from it shows a changed result. Design: spec section 22.
- **Income charts**: `app/utils/incomeCharts.ts` makes the data of the 3 income charts on Investments (years, account colors, the box of a year), and `app/utils/yearBars.ts` places the bars and labels. `components/charts/YearBarsChart.vue` draws plain SVG, not ApexCharts. Design: spec section 23.
- **Notes**: `components/ItemNote.vue` is the note icon of a row and the box it opens. Put it last in its line and keep the 22 px to its right free. Design: spec section 24.
- **Cash readings**: an investment or crypto account can have cash that the user types on the Update page or that a Sync reads from Coinbase (`Account.cashReadings`). `createCashReader` in `app/utils/cashReadings.ts` is the one place that decides the cash of a day; every balance, chart and breakdown asks it. Design: spec section 25.
- **Recap**: `pages/recap.vue` shows one year in percentages, safe to share: `app/utils/recap.ts` returns no amount and no name (a bar is a part of the tallest bar), and the page, its labels, its images and the Sync status above it keep that. `app/utils/recapCharts.ts` draws the page and the PNG from the same SVG. A new element type in a chart needs a line in `app/utils/recapImage.ts`, or the PNG misses it. Design: spec section 26.
- **Vestwell import**: `app/utils/vestwell.ts` reads a Vestwell transaction CSV (two 401(k) accounts, split by Funding Source). It lists a row that it cannot read and imports the others; a missing column rejects the file. Funds with no public ticker take their price from the file and a public stand-in for fund data. Design: spec section 18.
- **Insurance limits**: `app/utils/insurance.ts` groups accounts by Institution and Coverage (FDIC, SIPC, none) and compares each total with its limit; the user's limits are in `payload.insuranceLimits`. The Investments page (`pages/dashboard.vue`) shows investment accounts only. Design: spec section 19.
- **Vault file**: payload `schemaVersion` 10. `app/utils/migrate.ts` upgrades older files on open, and `upgradeStockRecords` in `ledger.ts` brings their stock records to the current rules without changing a share count or a balance. Account kinds (investment, cash, crypto) are Assets in `payload.assets`; use `accountsOf(payload)` or `vault.accounts` to list them. A new enum value or a new required field needs a `schemaVersion` bump: an older build would otherwise replace the value it does not know, and the file is saved after each migration.

## Testing

- **Frontend**: Vitest + `@nuxt/test-utils`, jsdom env, globals auto-imported (`vi`, `describe`, `it`, `expect`). Tests in `test/unit/` (stores, utils) and `test/nuxt/` (components).
- **Layout**: happy-dom computes no layout. Test widths and overflow in Playwright (`frontend/e2e/*.e2e.ts`, compare element edges). `e2e/vault.ts` opens a made-up vault file in the browser; `e2e/disk.ts` gives it a file on disk that the app can write, and made-up Worker answers. A read fails when the app replaces the file at that moment, so read it with `readDisk`, which tries again.
- **Two worktrees at once**: Playwright reuses a server that already listens on its port, so it can test the code of the other worktree. Give each run its own port: `E2E_PORT=3131 npm --workspace=frontend run test:e2e`.
- **Worker**: Vitest + `@cloudflare/vitest-pool-workers`. Tests in `test/`.
- Pinia tests: call `setActivePinia(createPinia())` in `beforeEach`.
- Component tests: `mount()` from `@nuxt/test-utils`, assert on SVG elements.
- Single-file run: `npm --workspace=frontend run test -- test/unit/stores/portfolio.test.ts`

## Code Conventions

- **No `any`**: use `unknown` + narrowing or `satisfies`. Violations fail CI.

## Git Workflow

1. Feature branch from `develop`
2. Pre-push: typecheck + unit tests
3. PR against `develop` -> CI runs lint, format check, typecheck, tests
4. Merge to `develop` (staging)
5. PR `develop -> main` -> needs approval + green CI
6. Merge to `main` -> auto-deploys frontend (GitHub Pages) and worker (Cloudflare)

## CI/CD

- **CI** (`.github/workflows/ci.yml`): on PR to main/develop, push to develop. Lint -> format check -> typecheck -> test.
- **Frontend Deploy**: `npm --workspace=frontend run build`, push `.output/public` to `gh-pages`. Use the same command to check a production build. `nuxt generate` makes a different build: icons that are not in the bundle come from the internet.
- **Worker Deploy**: `wrangler deploy` via GitHub Action.
- `NUXT_PUBLIC_WORKER_URL` env var needed at frontend build time (set as GitHub `vars.WORKER_URL`).

## UI Components

For detailed documentation of available UI components refernce [NuxtUI Documentation](https://ui.nuxt.com/llms.txt)

## Gotchas

- The frontend `tsconfig.json` uses project references to `.nuxt/` generated configs -- these are created by `nuxt prepare` (runs automatically via `postinstall`).
- The live site is static files with no server. `nuxt dev` and `nuxt preview` answer `/api/_nuxt_icon/`, so an icon that is missing from the client bundle shows only on the live site; `frontend/e2e/icons.e2e.ts` blocks that route.
- Run `wrangler types` after changing `worker/wrangler.jsonc` bindings.
- Run `npm test` yourself before you report a change done, and report the result.
