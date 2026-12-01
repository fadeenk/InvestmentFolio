# iFolio net worth: design

Status: phase 1 built on branch `ifolio-net-worth/phase-1`. Phases 2 to 6 are design only.

Terms (Asset, Debt, Valuation, Owner, Share, Net worth, Investable assets, Position, Tax lot) are defined in [GLOSSARY.md](../../../GLOSSARY.md). Two decisions are recorded as ADRs: [0001](../../adr/0001-history-from-valuations-not-snapshots.md) and [0002](../../adr/0002-exchange-keys-stay-in-encrypted-file.md).

The repo is public. Every example, test and fixture uses made-up data. No real figure, account name or sheet ID goes in the repo.

## 1. Goal

iFolio becomes a net-worth app that anyone can use. Each user's data stays in their own encrypted `.iFolio` file. The app shows all Assets and Debts, the Net worth and Investable assets totals, and (in later phases) allocation across asset classes and market segments.

For the first user, iFolio replaces two Google Sheets (a finance sheet and a shares sheet) and a crypto tax tracker, so that one place holds the data.

### Done when (whole project)

- iFolio shows all Assets and Debts, Net worth, Investable assets and the breakdowns in section 6.
- The finance sheet is a read-only archive and its weekly script is off.
- After the 2026 tax year, iFolio's crypto gains and income match the crypto tax tracker's.

## 2. What the app tracks

### Asset

Anything the user owns that has a value. Kinds:

| Kind               | Value source                   | Investable by default  | Counts in totals          |
| ------------------ | ------------------------------ | ---------------------- | ------------------------- |
| Investment         | calculated (Positions + cash)  | yes                    | yes                       |
| Cash account       | typed                          | yes                    | yes                       |
| Crypto account     | calculated (Positions)         | yes                    | yes                       |
| Property           | typed                          | no (rental: user sets) | yes                       |
| Vehicle            | typed                          | no                     | yes                       |
| Precious metals    | typed now; calculated, phase 5 | yes (jewelry: off)     | yes                       |
| Private investment | typed                          | yes                    | yes                       |
| Money lent out     | typed                          | no                     | no, shown under the total |
| Unvested stock     | typed                          | no                     | no, shown under the total |

Today's iFolio Account becomes the investment, cash and crypto kinds. An Asset of an account kind can switch between the two value sources (its "value mode"). An account with no importer yet, and history loaded by a script, use typed Valuations. The other kinds are always typed until phase 5 adds calculated precious metals. A calculated Asset uses typed Valuations for dates before its calculated history starts.

Every Asset has: `id`, `kind`, `displayName`, `ownerId`, `sharePct` (0 to 100, start 100), `investable` (flag), `valuationMode` (`typed` or `calculated`), `currency` (`USD` only for now), `closedOn` (date or null) and `notes`. The three account kinds also keep the old Account fields (`bank`, `type`, `accountNumber`, `currentBalance`, `cashBalance`, `lastUpdatedAt`, `balanceHistory`).

An Asset with `closedOn` has value 0 on and after that date. The app shows it as closed and keeps its history.

### Debt

Anything the user owes: mortgage, car loan, credit card, personal loan. Every Debt has: `id`, `displayName`, `ownerId`, `sharePct`, `linkedAssetId` (Asset or null), `closedOn`, `notes`. The Debt value is the balance owed, saved as a positive number. A Debt can link to the Asset it paid for. The app then shows equity for that Asset: Asset value × Asset share, minus the linked Debts' value × share.

### Valuation

`{ id, itemId, date, value, note? }`. `itemId` is an Asset id or a Debt id. `date` is `YYYY-MM-DD`. `value` is in USD. The value of a typed item on a date is the latest Valuation on or before that date. If none exists, the value is 0 and the app marks it "no value yet". One item has at most one Valuation per date: a new Valuation on the same date replaces the old one.

History and charts come from Valuations and price history. The app saves no snapshots (ADR 0001).

### Owner

The file keeps a list `{ id, name }`. A new file starts with one Owner named "Me". The user adds more (Joint, Family trust, a company). Each Asset and each Debt has one Owner. The app does not delete an Owner that an item still uses.

### Share %

Each Asset and each Debt has its own Share, and both start at 100%. Net worth counts value × share. Example: the user owns 75% of a property worth 500,000 and owes 100% of its 300,000 loan. The property counts 375,000, the loan counts 300,000, and the equity is 75,000.

### Two totals

- **Net worth** = Σ (Asset value × share) over counted Assets − Σ (Debt value × share).
- **Investable assets** = Σ (Asset value × share) over counted Assets whose `investable` flag is on. Debts are not subtracted.

### Under the total

Money lent out and unvested stock show below the totals in their own list and subtotal. They count in neither total. Their `investable` flag is always off.

### Currency

US dollars only for now. Each Asset saves a currency (`USD`) for later.

## 3. Values

- The app saves the market value.
- **Update balances** screen (phase 1): lists every typed Asset and Debt that is not closed. It shows the age of each value and saves new values in one pass, all with one date.
- **After-tax view** (phase 5): a second view shows the value after tax and sale costs.
  - Taxable accounts and crypto pay tax on real unrealized gains from tax lots, at a long-term and a short-term rate.
  - Traditional 401k and IRA pay the income tax rate on the whole balance.
  - Roth and HSA pay none.
  - Property has a sale-cost %, 8% by default. Startups have a discount per item.
  - The user sets the rates once per file.
- **Precious metals** (phase 5): the user enters weight and purity. The app prices them daily from Yahoo gold and silver prices.
- **Old-value reminders** (phase 5): property, vehicles, startups and money lent out stay typed. The app reminds the user when a value is old (for example 90 days for property, 180 days for a car).

## 4. File format (phase 1)

The outer binary envelope does not change: magic bytes `FOLI`, version byte `0x01`, PBKDF2 iteration count, salt, algorithm byte, IV, then AES-256-GCM ciphertext. Only the decrypted JSON payload changes. `schemaVersion` goes from `1` to `2`.

### Payload v2

```jsonc
{
  "schemaVersion": 2,
  "createdAt": "2026-01-01T00:00:00.000Z",
  "lastSyncedAt": null,
  "owners": [{ "id": "o1", "name": "Me" }],
  "assets": [
    // account kinds keep the old Account fields
    {
      "id": "a1",
      "kind": "investment",
      "displayName": "Sample brokerage",
      "ownerId": "o1",
      "sharePct": 100,
      "investable": true,
      "valuationMode": "calculated",
      "currency": "USD",
      "closedOn": null,
      "notes": "",
      "bank": "OTHER",
      "type": "BROKERAGE",
      "accountNumber": "0000",
      "currentBalance": 0,
      "cashBalance": 0,
      "lastUpdatedAt": "2026-01-01T00:00:00.000Z",
    },
    {
      "id": "a2",
      "kind": "property",
      "displayName": "Sample house",
      "ownerId": "o1",
      "sharePct": 75,
      "investable": false,
      "valuationMode": "typed",
      "currency": "USD",
      "closedOn": null,
      "notes": "",
    },
  ],
  "debts": [{ "id": "d1", "displayName": "Sample mortgage", "ownerId": "o1", "sharePct": 100, "linkedAssetId": "a2", "closedOn": null, "notes": "" }],
  "valuations": [
    { "id": "v1", "itemId": "a2", "date": "2026-01-15", "value": 500000 },
    { "id": "v2", "itemId": "d1", "date": "2026-01-15", "value": 300000 },
  ],
  // unchanged from v1: transactions, positions, taxLots, closedLots, dividends,
  // priceHistory, metadata, lastSyncSummary, googleSheetsClientId
}
```

`accounts` is removed. Transactions, Positions, tax lots and income records keep their `accountId` field. It now holds the id of an Asset of an account kind. The migration keeps the old ids, so no record changes.

### Rules for a script that writes a file (load 1)

A script can add Assets, Debts, Owners and Valuations to a v2 payload. On open, the app normalizes the payload: it fills defaults for every top-level field the script leaves out (`transactions`, `positions`, `taxLots`, `closedLots`, `dividends`, `priceHistory`, `metadata` and the rest) and for any missing optional field (for example `bank: "OTHER"`, `accountNumber: ""`, `currentBalance: 0`, `valuationMode` by kind, `ownerId` = the first Owner, `sharePct: 100`, `closedOn: null`) and drops a Valuation whose `itemId` matches no item. It does not rewrite valid data.

History items (an old property, a paid-off loan) are normal Assets and Debts with `closedOn` set and dated Valuations before that date. Before its first Valuation, a typed item is worth 0. An account-kind item that has only Valuations needs `"valuationMode": "typed"`: the default for an investment account is `calculated`, and a calculated account with no transactions is worth 0. A Valuation cannot be dated after today: the app shows today's values and ignores a later one.

### Migration v1 to v2

Runs on open when `schemaVersion` is missing or 1:

1. Create one Owner "Me".
2. Each `accounts[]` entry becomes an Asset with the same `id` and fields. Its `kind` is `cash` when `type` is `CASH ONLY`, and `investment` for every other type. `ownerId` is the new Owner, `sharePct` 100, `investable` true, `currency` `USD`, `closedOn` null, `notes` "". `valuationMode` is `typed` for cash and `calculated` for investment.
3. Each migrated cash Asset gets one Valuation: its `currentBalance`, dated the day of `lastUpdatedAt`.
4. `debts` and `valuations` start empty except for step 3.
5. `schemaVersion` is set to 2 and `accounts` is deleted.

The app saves the migrated file at once when it has a writable file handle. If it has none (a file opened with the fallback file picker), it marks the file as changed and the user saves it. If a write to the file handle fails, the app does not download a copy: the file stays marked as changed.

Older iFolio builds do not check the schema version. Opened with a v2 file, they show no accounts. Update every device and installed app before opening a migrated file.

The migration keeps every value it does not recognise: an unknown bank or account type stays as written, and an older account type name (`CASH`) is mapped to `CASH ONLY`. A file with an unknown asset kind or value mode does not open (the app asks the user to update). A new enum value or a new required field needs a `schemaVersion` bump.

## 5. Phase plan

Each phase is one PR, and iFolio keeps working after each one.

1. **Phase 1 (built):** Asset, Debt, Valuation, Owner, Share, the two totals, the Update balances screen, a net-worth history line chart, the migration, this spec, the glossary and the 2 ADRs.
2. **Load 1 (later, outside the repo):** a throwaway script writes the sheet history and the current items into a new `.iFolio` file, using the rules in section 4.
3. **Phase 2:** crypto transaction rules, Coinbase and Etherscan sync, crypto tax report. Then load 2: the crypto tax tracker's `tracker.csv`.
4. **Phase 3:** a Vestwell importer.
5. **Phase 4:** breakdowns and look-inside-funds data.
6. **Phase 5:** after-tax view, metal prices, old-value reminders, CSV export. Remove the Google Sheets push.
7. **Phase 6:** switch over.

### Phase 1 build

- Types: `AssetKind`, `ValuationMode`, `Owner`, `Asset`, `Debt`, `Valuation`, payload v2.
- `utils/netWorth.ts`: pure functions for value on a date, totals, rows and series.
- `utils/migrate.ts`: normalize and migrate a decrypted payload.
- `stores/netWorth.store.ts`: add, edit, close and remove items; Owners; save a set of Valuations in one pass.
- Pages: `/net-worth` (landing page after unlock: totals, history chart, lists, add and edit forms) and `/net-worth/update` (Update balances). Owners are managed on the Settings page.
- Existing stores read the account kinds from `payload.assets`. `vault.accounts` stays as the list of account-kind Assets, so Dashboard, Positions, Transactions, Income and Settings keep working.

## 6. Data sources (later phases)

- **Stocks:** the Schwab and Optum CSV imports exist. Vestwell accounts get an importer in phase 3. A fund with no public ticker takes its price from the Vestwell file and uses a similar public fund for look-inside data. Tests and the repo use made-up data only.
- **Crypto history:** a one-time load of the crypto tax tracker's `tracker.csv` (a few thousand transactions over several years).
- **New crypto records:** Coinbase and Etherscan sync when the user presses Sync. Read-only keys (Coinbase "view" only) live only in the encrypted file. The browser signs each Coinbase request (each signed token lasts about 2 minutes). The Worker only passes requests on and saves nothing (ADR 0002). Records whose exchange ID is already in the file are skipped.
- **Crypto rules:**
  - Each exchange or wallet is one crypto Asset. Closed ones keep their history and show as closed.
  - A coin-for-coin trade becomes a linked sale and purchase at the USD value.
  - A transfer between the user's own wallets moves tax lots and their cost, with no gain.
  - Staking and "earn" rewards are income at their USD value that day and start a new tax lot.
  - Tax lots are kept per wallet, in LIFO order (the IRS wants per-wallet crypto cost from 2025, Rev. Proc. 2024-28).
  - Crypto is left out of the wash-sale check.
- **Crypto prices:** Yahoo daily prices (for example `BTC-USD`). Coins Yahoo does not list use the prices of the user's own trades. A coin with no new price keeps its last price and shows "price is old". The user can mark it worthless.
- **Look-inside-funds data:** sectors and the stock/bond/cash mix come from Yahoo `quoteSummary` through the Worker, cached 30 days. A live test showed that it needs a cookie and a crumb, and gives 11 sector weights, the mix and the top 10 holdings, but no region or size, only a category name. Region and size come from a built-in table that maps Yahoo's category name ("Large Blend" is US large, "Foreign Large Blend" is international developed). The user can edit it per fund. Funds of funds are looked through. For single stocks, sector and country come from Yahoo and size comes from market value. The app shows its data date and keeps its saved copy if Yahoo fails.

## 7. Breakdowns (phase 4)

1. **Asset class:** US stocks, international stocks, bonds, cash, real estate (property and public REITs), crypto, private companies, commodities (commodity funds and precious metals).
2. **Stock details:** region (US, developed, emerging), company size (large, mid, small), the 11 standard sectors.
3. **Tax treatment:** taxable, tax-deferred, tax-free (Roth), HSA.
4. **Liquidity:** cash now, cash within a month, locked until age 59½, hard to sell.
5. **Where it is held** (bank or broker, and account), and Owner.

Target-date and mixed funds split across classes by their stock/bond/cash mix.

## 8. After the switch (phases 5 and 6)

The "push to Google Sheets" button is removed. It writes to a personal sheet whose ID is in this public repo's code. JSON export stays, and CSV export is added.

## 9. Not in this plan

- Target allocations and contribution planning.
- Retirement projection and what-if scenarios.
- Bank connections. SimpleFIN may come later. Plaid does not fit, because it needs a server that holds a secret.
- Automatic home values (Zillow has no public API).
- Other currencies.

## 10. Phase 1 decisions

Settled with the project owner:

- The Net worth page is the landing page after unlock.
- A v1 file is upgraded and saved at once (no backup copy).
- Each Asset has a typed or calculated value mode.
- Phase 1 draws a net-worth history line chart.

Chosen as minor and reversible:

- Precious metals and private investments are investable by default. Home, vehicle, money lent out and unvested stock are not.
- The Net worth page adds non-account kinds. Investment and cash accounts are still added in Settings (they need a bank, type and account number). The Settings form picks the kind from the account type: cash for "CASH ONLY", investment for every other type. Crypto accounts arrive in phase 2.
- A typed cash account keeps its Dashboard balance (`currentBalance` and `cashBalance`) equal to its newest Valuation. Price refreshes and ledger rebuilds do not change the balance of a typed account.
- A migrated cash account becomes typed, so transactions imported into it no longer change its net-worth value.
- Update balances applies one date to the whole save. A blank row means "no change".
- The history chart samples at most about 120 points and covers the span from the first dated value to today.
