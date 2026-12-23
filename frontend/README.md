# iFolio Frontend

Nuxt 4 single-page frontend for iFolio.

## Purpose

The frontend is responsible for:

- Local encrypted vault lifecycle (create, open, save, lock)
- Portfolio UI (dashboard cards/charts/tables)
- Manual transaction imports (CSV) into the local vault
- Shared local calculations for balances, positions, tax lots, and income

Portfolio data remains local to the browser vault. Live market data (quotes + price history) is fetched through a Cloudflare Worker proxy to Yahoo Finance — no authentication required.

## Runtime Configuration

No required runtime environment variables.

## Import Workflow

Bank files go in on the Update page (`/net-worth/update`), beside the typed values:

- Drop one or more CSV files, or choose them. The app finds the format from the columns.
- Choose the account when more than one fits, and give the ticker of a new Optum fund name.
- Press "Save update".

Import behavior:

- The files are read in the browser only.
- Each file shows its new records, the ones that are already in the app and the rows with an error, before anything changes.
- One save adds all files and typed values. Account balances, positions, tax lots, and income are calculated again from the transaction ledger.

Supported CSV columns by account bank (a Vestwell file has its own columns: spec section 18):

- `OTHER`: `Date`, `type`, `action`, `symbol`, `amount`, `price`, `fees`, `total`
- `OPTUM`: `Date`, `Transaction type`, `Requested action`, `Amount`, `Fund name`, `Shares`, `Share price`
- `SCHWAB`: `Date`, `Action`, `Symbol`, `Description`, `Quantity`, `Price`, `Fees & Comm`, `Amount`

Optional passthrough columns (all formats): `assetType`, `externalId`, `notes`

## Development

Install dependencies from monorepo root:

```bash
npm install
```

Run frontend dev server:

```bash
npm run frontend
```

Or run directly in workspace:

```bash
npm --workspace=frontend run dev
```

## Scripts

From repository root:

- `npm run frontend` - start Nuxt dev server
- `npm run test:frontend` - frontend tests

From `frontend` workspace:

- `npm run dev`
- `npm run build`
- `npm run preview`
- `npm run lint`
- `npm run typecheck`
- `npm run test`
- `npm run test:run`

## Testing Notes

Core store tests live under:

- `test/unit/stores/vault.test.ts`
- `test/unit/stores/positions.test.ts`
- `test/unit/stores/ui.test.ts`

Typical targeted run:

```bash
npm --workspace=frontend exec vitest run test/unit/stores/vault.test.ts test/unit/stores/positions.test.ts
```
