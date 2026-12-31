# iFolio net worth: design

Status: phases 1, 2, 4 and 5 are merged. Section 17 (accounts filter, Debt interest rate, Jewelry; schemaVersion 6) is built on branch `ifolio-net-worth/debts-accounts-jewelry`. Section 18 (Vestwell importer, the old phase 3; schemaVersion 7) is built on branch `ifolio-net-worth/vestwell-importer`. Section 19 (screens and insurance limits; schemaVersion 8) is built on branch `ifolio-net-worth/screens-and-insurance-limits`. Section 21 (one Sync) is built on branch `ifolio-net-worth/stage-2-one-sync`. Section 22 (one Update page) is built on branch `ifolio-net-worth/stage-3-update-page`. Sections 24 to 26 (notes, cash in an account, Recap; schemaVersion 10) are built on branch `ifolio-net-worth/add-three-features-to-ifolio-fadee`. Phase 6 is design only.

Terms (Asset, Debt, Valuation, Owner, Share, Net worth, Investable assets, Position, Tax lot) are defined in [GLOSSARY.md](../../../GLOSSARY.md). Three decisions are recorded as ADRs: [0001](../../adr/0001-history-from-valuations-not-snapshots.md), [0002](../../adr/0002-exchange-keys-stay-in-encrypted-file.md) and [0003](../../adr/0003-jewelry-is-precious-metals-not-investable.md).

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
3. **Phase 2 (built, section 11):** crypto transaction rules, Coinbase and Etherscan sync, crypto tax report. Then load 2: the crypto tax tracker's `tracker.csv`.
4. **Phase 3:** a Vestwell importer.
5. **Phase 4 (built, section 13):** breakdowns and look-inside-funds data.
6. **Phase 5 (built, section 15):** after-tax view, metal prices, old-value reminders, CSV export. Remove the Google Sheets push.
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
- **New crypto records:** a Sync reads them from Coinbase and Etherscan (section 21). Read-only keys (Coinbase "view" only) live only in the encrypted file. The browser signs each Coinbase request (each signed token lasts about 2 minutes). The Worker only passes requests on and saves nothing (ADR 0002). Records whose exchange ID is already in the file are skipped.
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

The "push to Google Sheets" button is removed (built in phase 5, section 15.6). It wrote to a personal sheet whose ID was in this public repo's code. JSON export stays, and CSV export is added (section 15.5).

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
- The Net worth page adds non-account kinds. Investment and cash accounts are still added in Settings (they need a bank, type and account number). The Settings form picks the kind from the account type: cash for "CASH ONLY", investment for every other type. Crypto accounts are added on the Crypto page (phase 2).
- A typed cash account keeps its Dashboard balance (`currentBalance` and `cashBalance`) equal to its newest Valuation. Price refreshes and ledger rebuilds do not change the balance of a typed account.
- A migrated cash account becomes typed, so transactions imported into it no longer change its net-worth value.
- Update balances applies one date to the whole save. A blank row means "no change".
- The history chart samples at most about 120 points and covers the span from the first dated value to today.

## 11. Phase 2: crypto

Phase 2 adds the crypto rules, the Coinbase and Etherscan sync, and the crypto tax report. The vocabulary is in [GLOSSARY.md](../../../GLOSSARY.md).

### 11.1 Types and file format (schemaVersion 3)

A new enum value or a new required field needs a `schemaVersion` bump, so the payload goes from `2` to `3`. A v2 file is upgraded on open and saved at once, like the v1 upgrade. An older build refuses a v3 file ("saved by a newer version").

- `TransactionType` gains `Staking`, `Earn`, `Airdrop` and `Mining` (crypto income).
- `ImportSource` gains `COINBASE_SYNC` and `ETHERSCAN_SYNC`.
- `Transaction` gains the optional `linkId`: the two legs of a coin-for-coin trade, or the two legs of a transfer between the user's own wallets, share one `linkId`.
- `IncomeRecord.incomeType` may now be one of the four crypto income types.
- The payload gains `exchangeConnections` (keys and addresses for Sync) and `worthlessCoins` (upper-case tickers). Both start empty.
- `ExchangeConnection` is a Coinbase key (`keyName`, `privateKey`) or an Etherscan address (`apiKey`, `address`, `chainId`, `lastBlock`). Each points at the crypto Asset that holds its records and keeps `lastSyncedAt` and an optional `startDate`: Sync ignores records before it. A connection whose Asset is gone, or is not a crypto Asset, is dropped on open. A connection with an unknown provider stops the open.

The migration only adds the two payload fields. It changes no record.

### 11.2 Crypto Assets

Each exchange or wallet is one Asset of the `crypto` kind, calculated from its Positions. The Crypto page adds one (name and Owner). A closed one keeps its history and shows as closed (the Net worth page closes it). The USD that bought the coins is not calculated from the records: a crypto Asset is worth its Positions plus the cash of its newest Cash reading (section 25). Fiat deposits and withdrawals are not records.

### 11.3 Crypto record convention

Records of a crypto account use `symbol` (coin ticker, upper case), `quantity` (coins, always positive: the type gives the direction), `price` (USD per coin at that moment) and `fees` (USD). The module `utils/cryptoLedger.ts` reads them; the stock ledger skips crypto accounts.

| Type                                   | Meaning                                                     |
| -------------------------------------- | ----------------------------------------------------------- |
| `Buy`                                  | Coins acquired for USD. Cost = quantity × price + fees.     |
| `Sell`                                 | Coins disposed for USD. Proceeds = quantity × price − fees. |
| `TRANSFER_OUT`, `TRANSFER_IN`          | Coins moving between wallets (see 11.4).                    |
| `Staking`, `Earn`, `Airdrop`, `Mining` | Income (see 11.4).                                          |

Other types on a crypto account are ignored.

### 11.4 Rules

- **Coin-for-coin trade.** Two records with one `linkId`: a `Sell` of the coin given and a `Buy` of the coin received, both at the USD value of the trade. The sale realizes gain or loss; the purchase opens a lot with that USD value as cost. A fee goes on the `Buy` leg, so it adds to the new lot's cost.
- **Transfer between own wallets.** A `TRANSFER_OUT` and a `TRANSFER_IN` with one `linkId`. The engine takes the lots from the source wallet (LIFO) and opens the same lots in the destination wallet with the original purchase date and cost. There is no gain. The coins that the network fee took (out quantity minus in quantity) are sold at the price on the out record, so a fee is a small disposal. A transfer in is never treated as earlier than its transfer out.
- **Coin migration.** A linked `TRANSFER_OUT` and `TRANSFER_IN` of two different coins is a coin rename (MATIC to POL). Every lot of the old coin moves to the new coin in the same wallet with its purchase date and cost. Its quantity is multiplied by the ratio in quantity ÷ out quantity (MKR to SKY is 1 to 24,000), so no coins count as extra and none as a fee. There is no gain and no income.
- **A transfer with no partner.** A `TRANSFER_OUT` with no matching in-record leaves the user's wallets: its lots go and nothing is realized (as in the tracker). A `TRANSFER_IN` with no partner is a purchase at its price.
- **Pairing.** Sync pairs the legs by itself (`autoLinkTransfers`): same coin, different wallets, the in leg arrives from 1 hour before to 3 days after the out leg, and its quantity is between 90% and 100% of the out quantity. Each leg pairs once, with the closest in time. A load script writes its own `linkId` values. The Crypto page lists every pair and can unlink one: each leg then stands alone, and Sync does not pair them again (an unlinked leg gets the `linkId` `unlinked:<id>`).
- **Income.** `Staking`, `Earn`, `Airdrop` and `Mining` records are income at quantity × price (the USD value that day). Each one writes an `IncomeRecord` (tax year from the record date) and opens a lot whose cost is that income.
- **Tax lots.** Lots are kept per wallet and per coin and sold newest first (LIFO). The rule is fixed for crypto accounts (the per-account cost basis setting does not apply). Rev. Proc. 2024-28 asks for per-wallet cost from 2025.
- **Closed lots.** Every sale writes one `ClosedLot` for each lot it uses, also when the lot is only partly used. (The stock ledger writes one only when a lot is used up; that is left as it is.) Holding period: long term means held more than one year, so a sale is long term only when its date is after the first anniversary of the purchase date (a purchase on 29 February has 1 March as its anniversary). The stock ledger keeps its own rule (366 days or more). The tax year is the year in the record's date text, which is the taxpayer's local date.
- **More coins in than out.** When a linked transfer in is larger than its transfer out, the extra coins count as a purchase at the price of the in record, and the Crypto page lists the record under "Check these records".
- **Not enough lots.** A sale or transfer that needs more coins than the lots hold counts the missing coins with cost 0, bought on the day of the record. The Crypto page lists these records under "Check these records".
- **Wash sales.** Crypto is left out. Every crypto lot has `isWashSale` false and `markWashSale` refuses a crypto lot.

### 11.5 Positions, prices and values

- A Position is the open quantity of one coin in one wallet. Its price comes from `utils/cryptoPrices.ts`.
- **Price source.** Yahoo daily closes (`BTC-USD`) are saved in `priceHistory` as `{ date, close }`. A coin that Yahoo does not list uses the `price` of the user's own Buy, Sell and income records. When both exist, the newer one wins. A coin with no price at all uses its average cost.
- **Price of a record.** The price saved on a synced record is its own USD value, except that an income record takes the Yahoo close of its day when there is one (at most 3 days older), because Coinbase rounds USD values to cents. A record whose own price is 0 takes the Yahoo close, then the newest known price.
- **Fetching.** A first fetch of a coin asks Yahoo for a range that reaches back to the oldest record that needs a price. A coin whose saved prices start later than that is fetched again. A 404 or an empty answer means "Yahoo does not list it". Any other failure (a rate limit, a network error) is reported as "could not read the price" and the next Sync tries again.
- Coin prices are one Source of the Sync (section 21).
- **Price is old.** When the newest price is more than 7 days old, the coin keeps that price and the Crypto page shows "price is old" with its date and source.
- **Worthless.** The user can mark a coin worthless on the Crypto page. Its price is 0 from then on, its cost stays, and the mark can be removed. Past dates keep their old prices.
- **Value and history.** A crypto Asset's `currentBalance` is the sum of its Positions. `balanceHistory` is holdings × price on the date: one point a week, one a day for the last 30 days, and today's balance as the last point. The Net worth page reads it as it reads any calculated Asset.
- The stock prices of a Sync skip crypto accounts, so a ticker such as `BTC` never goes to Yahoo as a stock.

### 11.6 Sync

This is what a Sync does with the exchange connections. Section 21 has its start, its prices, its status and its save. It needs the file unlocked and the Worker URL.

1. For each connection, read the records (11.7 and 11.8) and build transactions.
2. Skip every record whose `externalId` is already in the file, and put a source fee on a saved record with the same `externalId` when its fee differs. Ids are `coinbase:<id>` and `etherscan:<kind>:<hash>…`.
3. Read the prices that the new records need.
4. Add the new transactions, pair transfers, and rebuild lots and Positions.
5. A synced record that has no price (a price fetch failed, or Yahoo had none yet) is priced on a later Sync, from the Yahoo close of its day. A failing connection does not stop the others. The page shows what each one added, skipped and failed.
6. A connection with a `startDate` ignores older records and counts them as `before start date`.

Keys live only in the encrypted file (ADR 0002).

### 11.7 Coinbase

The key is a Coinbase CDP key with "view" permission. The browser signs an ES256 JWT for each request (`sub` and `kid` = the key name, `iss` = `cdp`, `exp` = `nbf` + 120 seconds, `uri` = `GET api.coinbase.com<path>`) and posts it to the Worker. It reads `/v2/accounts` and `/v2/accounts/{id}/transactions`, newest first, 100 a page by cursor (`starting_after`), and `/api/v3/brokerage/accounts` for the cash (25.5). Paging an account stops at a page whose records are each already in the file or of a type that is never saved. The key may be a SEC1 `EC PRIVATE KEY` or a PKCS8 `PRIVATE KEY` in PEM form.

| Coinbase type                                                                      | iFolio record                                                 |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `buy`, `sell`, `advanced_trade_fill`, `trade`                                      | `Buy` if the amount is positive, else `Sell`                  |
| `trade` (coin for coin)                                                            | the same, and both legs share `coinbase-trade:<id>`           |
| `send`, `exchange_deposit`, `exchange_withdrawal`, `pro_deposit`, `pro_withdrawal` | `TRANSFER_IN` or `TRANSFER_OUT` by the sign                   |
| `staking_reward`, `inflation_reward`                                               | `Staking`                                                     |
| `earn_payout`, `interest`                                                          | `Earn`                                                        |
| `tx` (uncategorized)                                                               | `TRANSFER_IN` or `TRANSFER_OUT` by the sign, to check         |
| `transfer` (between two Coinbase accounts of the key)                              | no record; a lone leg as `send`                               |
| `asset_migration` (coin rename)                                                    | linked `TRANSFER_OUT` and `TRANSFER_IN`; a lone leg as `send` |

The USD value is the record's `native_amount`. Coinbase rounds it to cents, so a small reward would get a price of 0 or one that is far off. An income record therefore takes the Yahoo price of the day when Yahoo has one, and any other record takes it when its own price is 0 (`applyMarketPrices`). A record with no price at all is saved with price 0 and counted on the page.

Coinbase lists staked ETH as `ETH2`. Both count as ETH, so `staking_transfer` and `retail_eth2_deprecation` (moves between them) are not records and are skipped.

The records of the fiat wallet (USD) are not read, and a record in a fiat currency is not a record. A Sync reads only how much USD is there, from `/api/v3/brokerage/accounts` (25.5). `vault_withdrawal` moves coins inside Coinbase, which is one crypto Asset, so it is skipped too. A transfer to or from Coinbase Pro (`pro_*`, `exchange_*`) pairs with the other leg when the Pro account is its own crypto Asset in the file; with no other leg, a transfer in is a purchase and a transfer out removes lots with no gain (11.4).

An `advanced_trade_fill` carries its commission in `advanced_trade_fill.commission`, in the quote currency of `advanced_trade_fill.product_id`. For a USD-quoted product (`BTC-USD`), the fill's quantity × price equals its gross `native_amount` and the commission comes on top, so the record's `fees` is that commission on the base-coin leg. A fill quoted in another coin, a non-base leg, and every other Coinbase type have `fees` 0.

A record that is not completed, not in USD, empty or of another type is skipped and counted by reason on the Crypto page. A live check against a real account showed these types with no rule: `fiat_deposit` and `fiat_withdrawal` (USD is not kept), and `staking_transfer` and `retail_eth2_deprecation` (see above). Paging an account stops at a page whose records are each already in the file or of a type that is never saved.

Three more types have these rules (decided 2026-12-08):

- **`tx`.** Coinbase calls it "default transaction type, uncategorized". It becomes `TRANSFER_IN` or `TRANSFER_OUT` by the sign, like `send`: with no partner, coins that arrived are a purchase at their USD value and coins that left go with no gain (11.4). It is not income. Sync saves it with `uncategorized: true`, the Sync summary counts it as "uncategorized: check", and the Crypto page lists it. The user keeps it as a transfer or makes coins that arrived `Staking`, `Earn`, `Airdrop` or `Mining`. Income takes the Yahoo price of the day when there is one, and a link to another leg is undone first. A checked record moves to a closed list, "Checked Coinbase records", where the user can change coins that arrived again; a change back to a transfer makes the record `TRANSFER_IN` again at the price that income gave it (the Yahoo price of the day), and a link undone for income stays undone (`unlinked:<id>`), so a later Sync does not pair it again.
- **`transfer`.** A move between two of the user's own Coinbase accounts. A leg whose other account (`to` on an out leg, `from` on an in leg) is in `/v2/accounts` is not a record, because both accounts are in the one Coinbase Asset (as `vault_withdrawal`). A leg that names no account and mirrors such a leg, or another leg that names no account (same coin, opposite amounts, within a minute), is not a record either. A leg that names an account not in `/v2/accounts` never pairs this way. Both count as `transfer between own Coinbase accounts`. A lone leg whose other account is not in `/v2/accounts` (a removed wallet) counts like `send`.
- **`asset_migration`.** A token migration: an out leg of the old coin and an in leg of the new coin. Sync pairs an out leg of a known old coin with an in leg of its new coin dated within a minute (`MATIC` to `POL`, `DAI` to `USDS`, `MKR` to `SKY`) and gives both `coinbase-migration:<out id>`. When one leg was saved at an earlier Sync (its partner was pending), the saved leg gets the link too, unless it has a link already. The ledger then moves the lots (11.4, coin migration), and the Transfers list shows both quantities ("2 MKR → 48,000 SKY (coin migration)"). A lone leg counts like `send`.

A Coinbase connection keeps `rulesVersion`, the version of these rules at its last Sync. When the rules are newer, the next Sync reads every page of every account once, so records that older rules skipped come in and a newly read field can fill a saved record; later Syncs stop paging early again. Sync matches saved records by `externalId` and puts a fill's commission on the saved record when its fee differs, keeping the record's id. The Sync result counts those records as `updated`, and `lastSyncSummary.transactionsUpdated` keeps the optional total. The field is optional, so the file format does not change. When the file opens, a value that is not a number is dropped.

### 11.8 Etherscan

One connection is one address, read with Etherscan API v2 (`chainid`, `module=account`, `action` = `txlist`, `txlistinternal`, `tokentx`), 1,000 records a page, from the last block that was synced. The Worker builds the Etherscan URL, so no address or key is in a URL.

- Normal transaction in: `TRANSFER_IN` of ETH. Out: `TRANSFER_OUT` of the value plus the gas fee. A transaction that moves no ETH (a contract call, or a failed one) is a `Sell` of the gas fee, "Network fee".
- Internal transaction to the address: `TRANSFER_IN` of ETH.
- Token transfer: `TRANSFER_IN` or `TRANSFER_OUT` of the token, with its own decimals. Two identical transfers in one transaction get ids that differ by a counter. A token that copies the name of a real coin (`ETH`, `WETH`, `USDC`, `USDT`, `DAI`, `WBTC`) from another contract is a look-alike: it is left out and counted as `lookalike token` (checked on chain 1 only).
- USD value: the Yahoo price of the coin on the day. A record with no price is saved with price 0 and counted on the page.

### 11.9 Worker pass-through

- `POST /api/proxy/coinbase`, body `{ path, query }`, header `Authorization: Bearer <jwt>`. Only these pass: the paths `/v2/accounts` and `/v2/accounts/<id>/transactions` with the query keys `limit` and `starting_after`, and the path `/api/v3/brokerage/accounts` with `limit` and `cursor`. Coinbase documents no format for that cursor, so any text of 1 to 1024 printable ASCII characters passes, and the Worker encodes it. The Worker sends a `GET` to Coinbase.
- `POST /api/proxy/etherscan`, body `{ chainid, module, action, address, startblock, endblock, page, offset, sort }`, header `X-Etherscan-Key`. Only the three actions and a well-formed address pass. The Worker adds the key to the Etherscan URL.
- Both answer with the upstream status and body. The Worker keeps no key, token, request or response and logs none. CORS allows the extra header.
- The JSON export on the Settings page leaves `exchangeConnections` out, and "Delete vault data" removes the keys with the rest, so a key never leaves the encrypted file.
- Cloudflare Workers Logs (`observability.enabled`) keep invocation logs. No address or key is in a URL, but check once in the Cloudflare dashboard that the `X-Etherscan-Key` header shows as redacted; if it does not, turn invocation logs off.

### 11.10 Crypto tax report

`utils/cryptoReport.ts` builds the report for one tax year from `closedLots` and `dividends` of crypto accounts.

- **Sales (like form 8949):** one row for each lot sold: description (quantity and coin), date acquired, date sold, proceeds, cost basis, gain or loss, term, wallet. Totals for short term, long term and all. A CSV download has the form's columns.
- **Income (like the 1099 totals):** the sum for each income type and the total.
- The page is `/crypto/tax`. The year list holds every year with a crypto sale or income.

### 11.11 Load 2 (outside the repo)

A one-time script loads `tracker.csv` into the file with these rules.

| Tracker type                                | iFolio                                                                                                                  |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Trade                                       | a `Sell` of the sold coin and a `Buy` of the bought coin, one `linkId`, at the two fiat values; a fee goes on the `Buy` |
| Withdraw and Deposit with one Transfer-Code | a `TRANSFER_OUT` and a `TRANSFER_IN`, one `linkId`; out quantity = withdrawn amount plus a fee in the same coin         |
| Deposit with no Transfer-Code               | a `Buy` at the fiat value                                                                                               |
| Withdraw with no Transfer-Code              | an unpaired `TRANSFER_OUT`                                                                                              |
| Dividend                                    | `Staking`, or `Earn` when the comment says Earn, at the fiat value                                                      |
| Airdrop, Mining                             | `Airdrop`, `Mining`                                                                                                     |
| Expense                                     | a `Sell` at the fiat value                                                                                              |
| Lost                                        | a `Sell` at its fiat value                                                                                              |

Each `Exchange` becomes one crypto Asset (the `Account` values are sub-accounts of it and go to the same Asset). The tracker has no Coinbase or Etherscan record ids, so the script writes no `externalId`. Sync cannot tell its records from the loaded ones, so the user sets the `startDate` of each connection to the day after the last loaded record before the first Sync. Exchanges that no longer exist get `closedOn`. The `Wallet` column has one value and is ignored. A `Transfer-Code` on other types is ignored. The script writes `price` as fiat value ÷ quantity.

## 12. Phase 2 decisions

Chosen as minor and reversible, from the brief and this spec:

- Crypto lots are always LIFO. The cost basis setting of an account does not change them.
- The records of a crypto Asset give no USD cash. Fiat deposits and withdrawals are not records. Since 2026-12-30 a Cash reading gives it (section 25).
- Network-fee coins in a transfer are sold at the out price. An unpaired transfer out realizes nothing. An unpaired transfer in is a purchase.
- Sync pairs transfers by amount and time (1 hour before to 3 days after, 90% to 100% of the amount).
- Missing lots count at cost 0 and show as a warning.
- Every partial sale writes a `ClosedLot` (the stock ledger keeps its own behavior).
- A trade fee goes on the purchase leg.
- The Worker proxy takes `POST` bodies, so no address or key is in a URL. The Etherscan key travels in the `X-Etherscan-Key` header.
- Yahoo prices are saved as `{ date, close }` only. "Price is old" starts after 7 days.
- The balance history of a crypto Asset is weekly, then daily for the last 30 days, with a point on each December 31. Without that point, the growth of a past year (section 26) would change when the day leaves the last 30 days.
- The Crypto page (`/crypto`) holds Sync, prices, coins, accounts and connections. The report is `/crypto/tax`.
- Unmapped Coinbase types are skipped and counted, not guessed. The user decided `tx`, `transfer` and `asset_migration` on 2026-12-08 (11.7).
- Staked ETH (`ETH2`) counts as ETH.
- Income records take the Yahoo price of the day when there is one, because Coinbase rounds USD values to cents.
- A connection has an optional `startDate`. It is how a loaded history and Sync avoid adding the same records twice.
- Fiat wallets and fiat records are skipped. `vault_withdrawal` is skipped. Transfers to and from Coinbase Pro pair only when the Pro account is its own crypto Asset.
- A token that copies the name of a real coin from another contract is left out.
- Long term for crypto means more than one year (after the first anniversary); the stock ledger is unchanged.
- Crypto income and gains show on the Crypto pages. The Income, Dashboard and Tax summaries of the stock accounts do not add them.
- A failed price fetch (a rate limit, a network error) is reported as a failure, not as "Yahoo does not list it".
- A Coinbase `advanced_trade_fill` on the base coin of a USD-quoted product stores `advanced_trade_fill.commission` as `fees`; non-USD-quoted fills, non-base legs and other Coinbase records have `fees` 0. A resync backfills the commission on saved fills by `externalId` without changing their ids (rulesVersion 2).

## 13. Phase 4: breakdowns and fund data

Phase 4 adds the breakdowns of section 7, the fund data they need, and the page `/allocation`. The vocabulary is in [GLOSSARY.md](../../../GLOSSARY.md).

### 13.1 Types and file format (schemaVersion 4)

A new required field needs a `schemaVersion` bump, so the payload goes from `3` to `4`. A v3 file is upgraded on open and saved at once. An older build refuses a v4 file.

- `fundData`: `Record<symbol, FundProfile>`. Keys are upper-case symbols. A `FundProfile` is what the Worker returned (13.4) plus `fetchedAt` (ISO 8601). Starts empty.
- `fundOverrides`: `Record<symbol, FundOverride>`. Starts empty. A `FundOverride` is what the user changed for one holding (13.6).
- New enums in `types/enums.ts`: `AllocationClass`, `Region`, `CompanySize`, `Sector`, `TaxTreatment`, `Liquidity`.
- The migration adds the two fields and changes no record. It drops a saved profile that has no read time or an unknown quote type (the app reads it again), and an override field that has a value it does not know. It keeps every other value.

### 13.2 How each Asset sorts

Only Assets that count in the total and are not closed are in the breakdowns. Money lent out and unvested stock are left out, and so are Debts. Every amount is value × Share. The total of each breakdown is the Assets total on the Net worth page (or the Investable total, when the page filter is on).

| Kind                            | Asset class                                                        | Tax treatment                                              | Liquidity                                                                  | Where held                      |
| ------------------------------- | ------------------------------------------------------------------ | ---------------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------- |
| Cash account                    | Cash                                                               | Taxable                                                    | Cash now                                                                   | its bank and name               |
| Investment account              | each Position by look-through (13.5); the account's own cash: Cash | by account type: brokerage taxable, Roth, traditional, HSA | Roth and traditional types: locked until 59½. Others: see below this table | its bank and name               |
| Crypto account                  | Crypto                                                             | Taxable                                                    | Cash within a month                                                        | its bank and name               |
| Property                        | Real estate                                                        | Taxable                                                    | Hard to sell                                                               | "Held directly", the Asset name |
| Vehicle                         | Other                                                              | Taxable                                                    | Cash within a month                                                        | "Held directly", the Asset name |
| Precious metals, investable     | Commodities                                                        | Taxable                                                    | Cash within a month                                                        | "Held directly", the Asset name |
| Precious metals, not investable | Other (jewelry)                                                    | Taxable                                                    | Hard to sell                                                               | "Held directly", the Asset name |
| Private investment              | Private companies                                                  | Taxable                                                    | Hard to sell                                                               | "Held directly", the Asset name |

- **Investment account liquidity** (brokerage and HSA types): the cash part is "cash now" and every other part is "cash within a month". The Owner breakdown groups by the Asset's Owner.
- **Tax treatment by account type:** `BROKERAGE` and `CASH ONLY` are taxable. `ROTH` and `401K ROTH` are tax-free. `TRADITIONAL` and `TRADITIONAL 401K` are tax-deferred. `HSA` is HSA. An unknown type counts as taxable. An Asset that is not an account counts as taxable.
- **Account value and Positions.** An investment account has the value that the Net worth page shows. Its open Positions (the latest record of each symbol, quantity above 0) take their market value. The rest of the value (value minus Positions) is cash when the account is calculated, and "not classified" when the account is typed. When the Positions are worth more than the account, they shrink in proportion and no cash is left.
- **Treasury bills and other cash equivalents** (Position asset type `CashEquivalent`) are Cash. A Position of asset type Bond with no fund data is Bonds. A Position with no fund data and no other hint is "not classified".

### 13.3 The breakdowns

`utils/allocation.ts` builds all of them in one pass over "slices". A slice is a part of one Asset (one Position, or the cash of an account) with its amount and its composition (13.5). The composition holds fractions of one dollar for each asset class, region, company size and sector.

1. **Asset class:** US stocks, International stocks, Bonds, Cash, Real estate, Crypto, Private companies, Commodities, Other, Not classified.
2. **Stock details:** region (US, developed, emerging), company size (large, mid, small) and the 11 sectors. They cover only the US and International stock classes, so their total is the stock total. A part with no data counts as "Unknown".
3. **Tax treatment:** taxable, tax-deferred, tax-free (Roth), HSA.
4. **Liquidity:** cash now, cash within a month, locked until age 59½, hard to sell.
5. **Where it is held:** bank or broker, with its accounts below it. **Owner:** each Owner's total.

Each row shows the amount and its percent of the total.

### 13.4 Fund data from Yahoo

- **Worker route:** `GET /api/market/fund?symbols=A,B` (at most 10, upper-case letters, digits, `.`, `-`, `^`, `=`). The Worker opens a Yahoo session (cookie from `fc.yahoo.com`, then a crumb from `getcrumb`), keeps both in memory for 30 minutes, and reads `quoteSummary` with the modules `quoteType,price,assetProfile,fundProfile,topHoldings`. A rejected crumb or a rate limit opens a new session and tries again (3 tries). The Worker keeps no user data. It answers `{ profiles, notFound, failed }`.
- **FundProfile:** `symbol`, `name`, `quoteType` (`ETF`, `MUTUALFUND`, `EQUITY`, `OTHER`), `category` (Yahoo's category name), `mix` (stock, bond, cash, other; fractions of the fund; preferred shares and convertibles count as bonds), `sectors` (the 11 sectors; fractions of the stock part), `holdings` (the top 10: symbol, name, weight) and, for a single stock, `sector`, `country` and `marketCap`.
- **Odd answers.** A negative part in Yahoo's mix counts as 0. A result with no category, mix, sectors, holdings or stock facts counts as not listed.
- **Saved for 30 days.** The app saves each profile in `fundData` with `fetchedAt`. A profile older than 30 days is stale. A Sync reads what is missing or stale (section 21).
- **What is fetched.** The symbols of the open Positions of the counted investment accounts (not crypto, not cash equivalents, not a name with spaces) whose profile is missing or stale. Then, for each fund of funds (13.5) with at most 8 holdings, the holdings that have no fresh profile. This repeats up to 3 levels.
- **When Yahoo fails.** A symbol that Yahoo does not list is remembered in the session and reported. A failure (rate limit, network) keeps the saved profile. The page shows the date of the oldest profile it uses.
- **Live check, 2026-12-01** (the Worker run locally, Yahoo live): an S&P 500 ETF gave the category "Large Blend", the mix, 11 sector weights and 10 holdings. A Vanguard target-date fund gave the category "Target-Date 2050", the mix, 11 sectors and 4 holdings that are funds. A Vanguard LifeStrategy fund gave the mix, 11 sectors and 4 fund holdings, but no category. A total international ETF gave "Foreign Large Blend". A single stock gave sector, country and market value. A real estate ETF gave "Real Estate". A gold ETF gave "Commodities Focused" with a mix of 100% "other". A made-up ticker and a Treasury CUSIP came back as not found. Sector weights add up to 1 of the stock part, not of the fund.

### 13.5 Look-through rules

`utils/fundComposition.ts` turns one symbol into a composition.

1. **User choices first** (13.6).
2. **No data.** With no profile and no override, the Position's asset type decides: Bond is Bonds, Cash and CashEquivalent are Cash, Crypto is Crypto, anything else is "not classified".
3. **Single stock** (`EQUITY`). Sector "Real Estate" counts as Real estate (public REITs). Any other stock is US stocks when its country is the United States and International stocks otherwise. Region is US, developed or emerging by country (a built-in list of emerging countries). Size comes from market value: 10 billion or more is large, 2 billion or more is mid, below that is small. The sector comes from Yahoo.
4. **Fund** (`ETF`, `MUTUALFUND`, `OTHER`):
   - The mix comes from Yahoo (normalised to add up to 1). Stock part, bond part, cash part, other part.
   - The category table (`utils/fundTables.ts`) maps Yahoo's category name to region weights and size weights, for example "Large Blend" is US large, "Foreign Large Blend" is international developed large, "Diversified Emerging Mkts" is emerging, "Target-Date 2050" and the allocation categories use a blend (60 to 65% US). Some categories put the whole fund in one class: "Real Estate" and "Global Real Estate" are Real estate, and every "Commodities …" category is Commodities (a gold ETF has a mix of 100% "other", which says nothing).
   - The stock part is split across the regions: US weight goes to US stocks, developed and emerging weight to International stocks. A stock part with no known region is "not classified". Size and sector follow the stock part.
   - A fund with no mix uses the Position's asset type, as in rule 2.
5. **Funds of funds** (VASGX, target-date funds) are looked through. A fund is a fund of funds when its category is a target-date or allocation category, or when its holdings add up to 90% or more and every holding looks like a mutual fund ticker (four letters and an X). Each holding that has its own profile and is a fund is resolved by these rules, up to 3 levels deep, and weighted by its share. The part of the fund that holdings do not cover keeps the fund's own composition. If the covered share is below 50%, the fund keeps its own composition.
6. **Funds with no ticker** (a name, or a CUSIP) have no data. The user can set them by hand or point them at a similar public fund (13.6).

### 13.6 What the user can change per fund

`fundOverrides[symbol]` (symbol in upper case, also for a name) holds any of:

- `assetClass`: the whole holding is one class (Bonds, Cash, Real estate, Crypto, Private companies, Commodities, Other).
- `mix`: stock, bond and cash fractions (normalised), for a mixed fund.
- `region` and `size`: one region and one company size for the stock part. Yahoo's data fills what the user leaves out.
- `proxy`: a public ticker whose data this holding uses (for a fund that has no ticker). The Position keeps its own value.
- `lookThrough`: `true` or `false` forces or stops the fund-of-funds rule.

`assetClass` and `mix` also stop look-through. When both are set, the class wins and the app keeps only the class. A holding with a class set by the user is not read from Yahoo. The "Funds" table on the page lists each holding with its data date and a short summary, and a row opens an editor. "Clear" removes the override.

### 13.7 The page

`/allocation` (sidebar entry "Allocation"). It shows a data-date line, a filter (All counted assets or Investable only), one card for each breakdown (a donut chart and a table), the "Where held" table, the Funds table with its editor, and a "Needs a class" notice that lists the holdings with a "not classified" part. Charts read ready-made rows, so they never import stores (data flow in `AGENTS.md`).

## 14. Phase 4 decisions

Chosen as minor and reversible, from the brief and this spec:

- Debts are not in the breakdowns. Money lent out and unvested stock are not in them either, so each total equals the Assets total.
- A vehicle and jewelry go in a class named "Other". Precious metals that are investable go in Commodities.
- Crypto is "cash within a month", not "cash now". HSA investments are "cash within a month" (medical use is penalty free at any age). Roth accounts are locked until 59½ (their contributions can be taken out, but the app does not split them).
- Assets that are not accounts count as taxable.
- A filter on the page switches between all counted assets and investable assets.
- Unknown data is shown as "Not classified" or "Unknown", never guessed. A stock fund whose category is not in the table, and a stock with no country, stay unclassified until the user sets a region.
- Preferred shares and convertibles in a fund's mix count as bonds. The "other" part of a mix counts as Other.
- A category maps to one set of region weights, so "Foreign Large Blend" is all developed even though such a fund holds some emerging markets. The user can change a fund's region, and a fund of funds is more exact because it is looked through.
- Fund data is fetched only when the user presses the button.
- The Worker reads one symbol at a time with a 250 ms pause, so Yahoo does not rate-limit it. A request holds at most 10 symbols.
- The overrides are keyed by symbol, so they work for a holding saved by name.

## 15. Phase 5: after-tax view, metals, reminders, CSV

Phase 5 adds the after-tax view, priced precious metals, old-value reminders and CSV export, and removes the Google Sheets push. The vocabulary is in [GLOSSARY.md](../../../GLOSSARY.md).

### 15.1 Types and file format (schemaVersion 5)

A new required field needs a `schemaVersion` bump, so the payload goes from `4` to `5`. A v4 file is upgraded on open and saved at once. An older build refuses a v5 file.

- `afterTaxSettings`: `{ longTermRatePct, shortTermRatePct, incomeRatePct, propertySaleCostPct }`. Percentages from 0 to 100. Defaults: 15, 24, 22 and 8. The user sets them once per file.
- `reminderDays`: days after which a typed value is old, for each of `property`, `vehicle`, `private-investment` and `lent-out`. Defaults: 90, 180, 180 and 90. `0` turns the reminder off for that kind.
- `googleSheetsClientId` is removed from the payload type. The migration deletes it when it finds it, on every open.
- An Asset of the kind `precious-metals` may have `metal`: `{ metal: 'gold' | 'silver', weight, unit: 'troy-oz' | 'gram', purityPct }`. Its value mode is `calculated` while `metal` is set and `typed` without it.
- An Asset of the kind `private-investment` may have `discountPct` (0 to 100, default 0): the after-tax discount of that item.
- New enums in `types/enums.ts`: `Metal` (`gold`, `silver`) and `WeightUnit` (`troy-oz`, `gram`).
- The migration adds `afterTaxSettings` and `reminderDays` with defaults. It replaces a rate or an age that is not a number in range with the default. It drops a `metal` value with an unknown metal or unit, or a weight or purity that is not above 0. It forces `typed` on a non-account Asset that has no valid `metal`. It changes no record.

### 15.2 After-tax view

`utils/afterTax.ts` takes the Net worth snapshot, the Positions, the tax lots and `afterTaxSettings` and returns one row for each Asset plus totals. The app still saves only the market value. The view is a toggle on the Net worth page ("Market value" or "After tax").

Each row shows the counted value (value × Share), the tax or cost, the after-tax value and a short basis label. Share applies to every amount.

| Asset                                                          | After-tax value                                                                                              |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Cash account                                                   | Market value. No tax.                                                                                        |
| Investment account of type brokerage (or an unknown type)      | Market value minus tax on the unrealized gain of its open tax lots.                                          |
| Crypto account                                                 | Market value minus tax on the unrealized gain of its open tax lots (the crypto rules of 11.4, so LIFO lots). |
| Investment account of type traditional IRA or traditional 401k | Market value × (1 − income tax rate), on the whole balance.                                                  |
| Investment account of type Roth IRA, Roth 401k or HSA          | Market value. No tax.                                                                                        |
| Property                                                       | Market value × (1 − sale cost %).                                                                            |
| Private investment                                             | Market value × (1 − the item's discount %).                                                                  |
| Vehicle, precious metals, money lent out, unvested stock       | Market value. No tax and no cost.                                                                            |

- **Gain from tax lots.** For each open lot (`isOpen`, remaining quantity above 0): value = remaining quantity × the price of the Position of that account and symbol (the lot's own `currentValue` when there is no Position), cost = `adjustedCostBasis`, gain = value − cost. A lot is long term when it was held for 366 days or more (stock rule) or for more than one year (crypto rule, as in the report). The gains of each term are summed for one Asset. A net loss in one term offsets a gain in the other. Tax = long-term gain × long-term rate + short-term gain × short-term rate, never below 0 (a net loss gives no refund). Losses do not carry across Assets.
- **Value with no lot.** The tax comes from the lots only. Cash in the account, and the value of a typed account that has no lots, carry no tax. An account of a taxable type with no open lots shows the label "No tax lots".
- **Totals.** The after-tax total of Assets, the after-tax Net worth (Debts are not reduced) and the after-tax Investable assets. Assets shown under the total are listed with their market value and count in no total.
- The history chart stays in market value.

### 15.3 Precious metals

- The user enters weight, unit and purity (a percent: 24 karat is 100, 14 karat is 58.5, a 999 silver bar is 99.9) on the form of a precious-metals Asset. The value is `weight in troy ounces × purity ÷ 100 × price per ounce`. A gram is 1/31.1034768 troy ounce.
- Prices come from Yahoo through the Worker path that the stock prices use (`/api/market/history`): `GC=F` for gold and `SI=F` for silver. Both are futures prices in USD per troy ounce. The app saves them in `priceHistory` as `{ date, close }`.
- **Reading.** Gold and silver are one Source of the Sync (section 21), only when the file has a metal holding. The first read asks for one year of history. The Net worth page says so when a held metal has no price yet.
- **History.** The value on a past date uses the newest saved close on or before that date. A date before the first saved close uses the typed Valuations, as a calculated account does.
- **Today.** The value of today uses the newest saved close, even one dated tomorrow, because Yahoo dates a futures session in UTC. The page shows that close as dated today.
- **Live check, 2026-12-01** (the Worker run locally, Yahoo live): `GET /api/market/history?symbol=GC%3DF&range=1mo` and the same for `SI%3DF` each gave 22 daily candles. The newest candle, dated 2026-12-02 in UTC, closed at 3598.90 for gold and 42.615 for silver. `GET /api/market/quotes?symbols=GC%3DF,SI%3DF` gave the same prices (previous close 3627.70 and 43.273).
- An Asset with no weight stays typed. Setting a weight changes the value mode to `calculated`, and clearing it returns to `typed`. A calculated metals Asset is not on the Update balances screen.
- The Allocation page treats metals as before (13.2).

### 15.4 Old-value reminders

`utils/reminders.ts` lists every open, typed Asset of the kinds property, vehicle, private investment and money lent out whose newest Valuation is older than the days in `reminderDays`, or that has no Valuation. The Net worth page shows the list with a link to Update balances, and the Update balances screen marks each row that is due. A Debt has no reminder.

### 15.5 CSV export

The Settings page has two CSV buttons beside the JSON export. Both leave out account numbers and exchange keys. A text cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading `'`, so a spreadsheet does not read it as a formula.

- **Net worth CSV:** one row for each Asset and Debt, with kind, name, owner, Share, investable flag, market value, counted value, after-tax counted value (Assets), date of the value, closed date and notes.
- **Valuations CSV:** one row for each Valuation with the date, item name, kind and value.

### 15.6 Removing the Google Sheets push

The "Sync to Sheets" button, its composable, the settings section for the client ID, the Google Identity type file and the spreadsheet ID are removed. A file that still holds `googleSheetsClientId` opens: the migration deletes the field (15.1).

## 16. Phase 5 decisions

Chosen as minor and reversible, from the brief and this spec:

- Default rates: 15% long term, 24% short term, 22% income tax. They are US-style guesses for a first run. The user sets their own per file.
- The default startup discount is 0%, not 20%. The first user's old sheet already priced startups at 80%, and Load 1 kept those values, so a default discount would cut them twice. The user sets a discount per item once the typed value is a market value.
- Vehicles and jewelry carry no after-tax cost, because Load 1 kept the car at 0.9 of its value.
- The property sale cost defaults to 8% (from the brief). Load 1 stored real estate at market value, so this does not cut twice.
- Reminder ages: property 90 days, vehicle 180 (from the brief), private investment 180, money lent out 90. They are set per file and per kind.
- Metals use the futures symbols `GC=F` and `SI=F`. Yahoo's chart route reads them like any other symbol. Purity is a percent, so karat and fineness both work.
- Metals gains are not taxed in the after-tax view (collectibles rates differ), and a metals Asset keeps no cost basis.
- Losses offset gains inside one Asset only. Across Assets the app does not net them, so the estimate can be high for a user with losses in another account.
- The view applies the rates to unrealized gains only. It does not model the tax bracket, state tax, the net investment income tax or the step-up at death.
- The tax of a stock lot uses the Position price, because the stored `currentValue` of a stock lot is computed at the purchase price.
- The metal prices are read only for a file that holds a metal. The Worker sees only the two commodity symbols. Section 21 replaced the read at the opening of the Net worth page.
- The CSV export covers items and Valuations, not transactions. The JSON export stays the full export.
- Known limit: a metal holding with no purchase date has no start date. The app values such a weighed Asset at its current weight on every past date that has a saved close (up to one year, from the first fetch) and uses typed Valuations only before the first close. Adding a weight to an older typed Asset therefore changes that year of history. Section 17.4 adds the purchase date, which starts the priced value.
- A save after a price read goes only through a writable file handle and never downloads a copy (section 21.5).

## 17. Accounts filter, Debt interest rate, Jewelry

Three Tasks after phase 5. The vocabulary is in [GLOSSARY.md](../../../GLOSSARY.md).

### 17.1 File format (schemaVersion 6)

A new required field needs a `schemaVersion` bump, so the payload goes from `5` to `6`. A v5 file is upgraded on open and saved at once. An older build refuses a v6 file.

- Each Debt gains `interestRatePct`: the yearly rate in percent (`2.625` is 2.625%), from 0 to 100, or `null` when the user has not set one. The migration sets `null` on a Debt that has none, and replaces a value that is not a number from 0 to 100 with `null`.
- A precious-metals Asset may have `purchasedOn` (date), `purchaseCost` (USD, 0 or more) and `soldPrice` (USD, 0 or more). The sale date is `closedOn`. The migration drops a value that is not a date or not an amount of 0 or more, and drops the three fields from every other kind.

### 17.2 Accounts filter

The Dashboard and Positions pages filter by account. The filter is one menu with a search field, so its width does not grow with the number of accounts. An account is closed on and after its `closedOn` date.

- Closed accounts are hidden from the filter, from the Dashboard accounts table and from the Dashboard Balances chart.
- The Portfolio value and Performance charts always sum every account, so hiding a closed account does not drop its balances from before it closed. The overview cards, the Allocation chart and the income charts (section 23) also count every account: a closed account holds nothing today, and its past income is real.
- The switch "Show closed accounts (n)" shows them again. It appears only when an account is closed. The choice is saved in the browser, not in the file.
- When the selected account becomes hidden, the filter goes back to all accounts.
- The same switch hides closed accounts in the account filters of the Transactions and Income pages (each page keeps its own choice), and in the Settings account list. Moving an account up or down in Settings swaps it with the next shown account, so a hidden account keeps its place. The Settings default account filter keeps a saved account that is closed, so the menu does not go blank.
- The main column of the layout can shrink below the width of its content (`min-w-0`), so a wide child cannot push the page past the screen.
- A Playwright test (`frontend/e2e/accounts-layout.e2e.ts`) opens a made-up file with many long account names and checks that each control's right edge is inside the filter bar, the bar inside the page column and the column inside the window.

### 17.3 Debt interest rate

The Debt form has the field "Interest rate %" (optional). The Debts tables on the Net worth page show it in the "Rate" column, with two or three decimals. The Net worth CSV has the column "Interest rate %" (empty for Assets). The rate changes no total: the app does not calculate interest.

### 17.4 Jewelry

Jewelry is a precious-metals Asset with its investable flag off (ADR 0003). The old sheet's Jewelry tab maps to it like this:

| Sheet column           | iFolio                                                                           |
| ---------------------- | -------------------------------------------------------------------------------- |
| Item                   | the Asset name                                                                   |
| Rarity (0.95)          | `metal.purityPct` (95); the table also shows the karat (87.5% is 21K)            |
| weight (g)             | `metal.weight` with the unit grams                                               |
| cost                   | `purchaseCost`                                                                   |
| current value          | weight × purity × the Yahoo gold or silver price; a typed value without a weight |
| Purchase Date          | `purchasedOn`                                                                    |
| Cost per gram          | cost ÷ weight in grams (calculated)                                              |
| Sold date, Sold price  | `closedOn`, `soldPrice`                                                          |
| Net                    | sold price (or today's value) minus cost (calculated)                            |
| 21K and 24K gold price | per gram, from the newest saved `GC=F` close (calculated, not saved)             |

- **The section.** `utils/jewelry.ts` builds the rows from the Net worth snapshot. The Net worth page shows a Jewelry section below the Assets: held items first, then sold items, by name. A footer gives the counted cost and the counted value of the held items (each times its Share). A row's Net is on the whole piece, as in the sheet. The section header shows the gold price per gram of 24K and 21K gold and has the button "Add jewelry". Jewelry is not listed in the Assets table or in the closed Assets table.
- **Add and edit.** "Add jewelry" opens the asset form as precious metals, not investable, with the weight in grams. The form of a precious-metals Asset has a "Purchase" part (Bought on, Cost). When the item is closed, the form asks for the "Sold price".
- **Value.** A weighed item is priced as in 15.3, but only on and after its purchase date. Before it, the item uses its typed Valuations (usually none, so 0). A sold item is worth 0 from its sale date, as any closed Asset.
- **Net.** Net is empty when the cost is not known, and for a sold item with no sold price. It is not taxed: the after-tax view keeps jewelry at market value (16).
- **Totals and breakdowns.** Nothing changes: jewelry counts in Net worth, not in Investable assets, and is "Other" in the asset-class breakdown.
- **CSV.** The Net worth CSV has the columns Metal, Purity %, Weight (g), Bought on, Cost, Sold price and Net, before Notes. They are filled for every precious-metals Asset, with the values of the Jewelry section; the sale date is "Closed on".
- **Silver.** The section header also shows the price per gram of pure silver from the newest saved `SI=F` close. Karat is for gold only: a silver item shows its purity in percent, and the form's purity help for silver gives no karat.
- **Before the first piece.** While the file has no jewelry, the page header has the button "Add jewelry". After the first piece, the button is in the Jewelry section.
- **No value yet.** A held item with no value yet (no Valuation, or no price on or after its purchase date) has an empty Net.

## 18. Vestwell importer

The Task "Build the Vestwell importer" (the old phase 3). The user downloads a transaction report from Vestwell ("Download Report") and adds it on the Update page (section 22). The code is `utils/vestwell.ts`: `readVestwellCsv` reads the file, and `placeVestwellRows` finds the accounts.

### 18.1 File format (schemaVersion 7)

The bank list gains `VESTWELL`. A new enum value needs a `schemaVersion` bump, so the payload goes from `6` to `7`. A v6 file is upgraded on open and saved at once. An older build refuses a v7 file. The migration changes nothing else.

### 18.2 The file

One file holds the two 401(k) accounts of one plan. The header has these columns, all required, in any order: Transaction Type, Security Ticker, Security Name, Dollars, Units, Unit Price, Trade Date, Settlement Date, Contribution Year, Funding Source. Dollars look like `-$0.09` or `"$1,234.50"`; dates are `MM/DD/YYYY`.

| Funding Source  | Account                                                            |
| --------------- | ------------------------------------------------------------------ |
| Salary Deferral | the open Vestwell account of type `TRADITIONAL 401K` (traditional) |
| Employee Roth   | the open Vestwell account of type `401K ROTH` (Roth)               |

| Transaction Type             | Rules for the row                                      | Becomes                                        |
| ---------------------------- | ------------------------------------------------------ | ---------------------------------------------- |
| Employee Contribution        | no ticker, Units 0, Dollars above 0                    | DEPOSIT of the Dollars                         |
| Investing Saver Contribution | ticker, Dollars below 0, Units above 0, Unit Price > 0 | Buy of the Units                               |
| Dividend                     | ticker, Dollars above 0, Units 0, no Unit Price        | Dividend of the Dollars, income of the account |
| Dividend Reinvestment        | the same as Investing Saver Contribution               | Buy of the Units                               |
| Sell for Fees                | ticker, Dollars above 0, Units below 0, Unit Price > 0 | Sell of the Units                              |
| Asset Fee                    | no ticker, Units 0, Dollars below 0                    | WITHDRAWAL of the Dollars (described as a fee) |

- **The rows that it knows go in, and the rest are listed** (decision from Fadee, 2026-12-23). These rows are left out: a Transaction Type or Funding Source not in the tables, a row that breaks its rules, a Trade Date that is not a real date, and Units times Unit Price more than $1 + 1% away from Dollars. The page lists them as "These rows are not imported", before the save and in its result, also for a file that finds no account, with the row number (counted from the first data row) and the reason. It shows 5 of them and the count of the rest.
- A row that is left out adds no record, no price and no stand-in, and it does not hold back the rows of the other account. When a later build knows its Transaction Type, the same file adds only that row.
- **The whole file is refused** when a required column is missing, when it has no data rows, when no row can be read (the reasons name at most 10 rows and count the rest), and when the vault does not have exactly one open account for a Funding Source of a row that can be read. Nothing is saved then, not even a price.
- **Price of a buy or a sale.** Dollars are exact and Unit Price is rounded to cents, so the saved price is Dollars ÷ Units. The cash the Buy uses then equals the Dollars of the file, and the account's cash returns to 0 after the contribution, the buy, the fee and the sale of units for the fee.
- **A reinvested dividend** is 2 rows, a Dividend and a Dividend Reinvestment with the same Dollars. Together they leave the cash as it was, add the Units and count as income.
- **Trade Date** is the date of the record. Settlement Date and Contribution Year must exist but are not read.
- **Duplicates.** The file has no record id, so each row gets an `externalId` of the funding source, type, date, ticker, Dollars and Units (the parsed numbers, so `$100.00` and `100` give one id), plus its number among the rows of the file with the same values. The Unit Price is not in the id: rows that differ only there have the same shares, cash and record price, so only their count matters. Reading the same file, a copy that a spreadsheet re-wrote, or a later file that repeats rows, adds nothing twice. Two identical rows in one file both stay. A record that a CSV import wrote can be edited and deleted (only records of an exchange Sync are locked); a deleted row comes back with the next import of a file that has it.
- **Ledger.** Records of one date run with deposits and buys first, then sales and withdrawals, so a fee sale that is listed before its buy, or a buy that a later import restores, still finds its shares. A Position keeps shares to 6 decimals (a fee sale of 0.037 shares), and a dollar amount to cents.
- **Funds with no public ticker.** A ticker of 9 letters and digits is a CUSIP. Its price comes from the file: each Buy or Sell (a Dividend has no price) gives the point of its day (`date`, `close` = Unit Price) in `priceHistory`, and the market refresh keeps it because Yahoo does not list the symbol. When the rows of a file give one fund more than one Unit Price on one day, the first one in the file is the point of that day, and every row is still a record (decision from Fadee, 2026-12-23). A point from a later file replaces the saved point of the same day. For the look-inside-funds data the import sets `fundOverrides[CUSIP].proxy` when the user has set no override for it: `97184W251` (BlackRock Equity Index, S&P 500) uses `VOO`, `97184W269` (BlackRock EAFE Equity Index) uses `EFA`, `97184X887` (BlackRock Extended Equity Market Index) uses `VXF`. A fund with a public ticker (`FPADX`) uses Yahoo as it is. A CUSIP that is not in this list still imports with its file price; the import then shows a warning that names it, and the user sets a stand-in on the Allocation page.
- **Accounts the vault needs.** One open Vestwell account per type, as in the first table. The file finds them by itself. A vault with two open accounts of one type, or none, refuses a file with a row for that funding source that can be read.

## 19. Screens and insurance limits

Decisions from Fadee (2026-12-13). The code is `utils/insurance.ts`, `utils/totalsExplained.ts`, `components/net-worth/NetWorthInsuranceTable.vue`, and the sort and sources in `utils/allocation.ts`.

### 19.1 File format (schemaVersion 8)

- An account may hold `institution` (a name the user types) and `coverage` (`fdic`, `sipc` or `none`). Both are optional. With no `coverage`, a cash account is FDIC, an investment account is SIPC, and a crypto account is none.
- The payload gains `insuranceLimits`: the limits the user typed, in USD, by `<coverage>:<institution in lower case>`. A limit that is not a positive number is dropped on open.
- `Coverage` is a new enum, so the payload goes from `7` to `8`. An unknown coverage stops the open.

### 19.2 Insurance limits

- One row per Institution and Coverage, on the Net worth page. Names match without regard to case or outer spaces. With no institution typed, the known bank (Schwab, Optum, Vestwell) is the name. An account with neither is its own row, so unrelated banks are not added up.
- A row uses the full value of each open account, not value × Share: insurance covers the whole account.
- Built-in limits: FDIC $250,000. SIPC $500,000, of which at most $250,000 cash (the accounts' `cashBalance`). Wealthfront FDIC $8,000,000, with a note on its partner-bank sweep and the $16,000,000 joint limit. A limit the user types replaces the built-in limit, cash part included.
- The app does not model ownership categories. A row adds up every category, so the notes under the table say that each FDIC category (single, joint per co-owner, retirement, trust per beneficiary up to 5) and each SIPC capacity (individual, joint, IRA, trust) has its own limit, and the user types the limit.
- Rows over their limit come first. The top section shows "N over limit" and links to the section.

### 19.3 Net worth screen

- The chart axis shows the year on a Jan 1 tick and the month on the 1st of a month (`DATETIME_TICKS`).
- An info button next to Net worth and Investable assets lists the kinds each total includes, and what it leaves out: items under the total, closed items, Assets with investable off, and Debts for Investable assets.
- The counted Assets show in one section per kind, with a subtotal. Each section opens and closes.

### 19.4 Allocation and Investments

- Each breakdown lists its rows largest first. Unknown, Other and Not classified come last. Equal rows keep the table order. The chart colors follow the row order.
- Each row has an info button that lists its holdings ("SYMBOL · account") and whole Assets with the value of each, largest first, at most 10.
- The Dashboard is now "Investments" (path `/dashboard` stays). It shows investment accounts only: cash and crypto accounts leave its account menu, table, summary, charts and income.

## 20. Correct numbers

Decisions from Fadee (2026-12-22), stage 1 of 3. Stage 2 is one Sync that starts on open (section 21). Stage 3 is one Update page with the imports (section 22). The stock rules are in `utils/stockLedger.ts`; `utils/ledger.ts` writes their result to the payload.

### 20.1 File format (schemaVersion 9)

| Field                             | Meaning                                                                                                                                                   |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `transactions[].securityTransfer` | Marks a `TRANSFER_IN` or `TRANSFER_OUT` that moves shares, not cash. Without it, a transfer in an investment account moves cash, as before                |
| `…securityTransfer.sameShares`    | The answer to "Are these the same shares?": `true`, `false`, or `null` before the answer. `false` on a `TRANSFER_OUT`: the user said that the shares left |
| `…securityTransfer.costBasis`     | Total USD cost of the shares, typed by the user. `null`: the cost is missing                                                                              |
| `…securityTransfer.acquiredOn`    | Purchase date (YYYY-MM-DD), typed by the user. `null`: the transfer date counts                                                                           |
| `taxLots[].costMissing`           | The lot came from a security transfer with no cost                                                                                                        |
| `closedLots[].costMissing`        | The gain of this sale is unknown; `realizedGainLoss` is 0                                                                                                 |
| `closedLots[].interest`           | The part of the proceeds that is T-bill interest, not gain                                                                                                |
| `positions[].costBasis`           | Total cost of the shares whose cost is known                                                                                                              |
| `positions[].costMissingQuantity` | Shares whose cost is missing                                                                                                                              |
| `positions[].pricedOn`            | Date of the price that the Position shows                                                                                                                 |
| `lastSyncedAt`, `lastSyncSummary` | The time of the last Sync (Coinbase and Etherscan), and the last CSV import. Each changes only when its own job runs                                      |

All the new fields are optional. The version goes from `8` to `9` because an older build would read a security transfer as cash.

A v8 file changes like this on its first open:

- A CSV-imported Schwab `Buy` at price 0 with a quantity becomes a security transfer in. Its share count stays.
- The tax lots, closed lots, income and Positions of the stock accounts are calculated again with the rules below, but only for an account whose share counts stay the same. The other accounts keep their records until the next edit or import.
- No account balance and no balance history changes, and crypto accounts are left alone.
- `lastSyncedAt` takes the newest Sync time of the exchange connections. An import summary that a Sync wrote is rebuilt from the newest imported records.

### 20.2 Income

- The year menu on Income changes that page only. The year on closed positions is separate.
- The menu and the year table list every year that has income for the chosen account, newest first. When the chosen year has none, the page shows the newest year that has.
- The categories are Dividends, Interest and Crypto rewards (staking, earn, airdrop, mining). Each is rounded to cents and Total is their sum, in the cards, the year table, the months and the securities.

### 20.3 Security transfers

A Schwab "Security Transfer" row holds no cost. Its rules:

- **Quantity above 0:** the shares arrive and open a lot labelled "Cost missing". **Below 0:** the shares leave. The oldest lots close with no gain and no closed-lot record. An amount on a row with a quantity is not cash.
- **No quantity, an amount:** cash only, in or out by the sign of the amount.
- **Same shares?** When the lots bought earlier in the account still hold at least as many shares of the symbol on the transfer date, Positions asks "Are these the same shares?" under "Check these records". With yes, the transfer opens no lot. Until then, and with no, the shares count. An answer can be changed.
- **Cost.** The user types the total cost and the purchase date on Positions, also after the shares are sold. With no cost, the lot adds its value but no gain to the totals and to the after-tax view. A sale of it is "Gain unknown" and is in no gain total.
- **Older files.** An older build saved every row as a `Buy` at price 0 and counted shares that left as shares that arrived. The file keeps those counts on open, and Positions asks "Did these shares leave the account?" for a row with a quantity below 0. A cash-only row of an older file was saved as a `Buy` at its signed amount and keeps its cash effect. When the user changes its type to a transfer on Transactions, the amount loses its sign and the type gives the direction, so a repeat import still matches it.

### 20.4 Import

- Identical rows count. When a file holds a row 2 times and the account has it 1 time, the import adds 1. A repeat import adds nothing. Records typed by hand are not compared.
- A security transfer matches a saved one by date, symbol and signed quantity, so an answer or a typed cost changes nothing. A `Buy` that an older build saved for a cash-only row matches its new form.
- **Schwab charges**: a `Foreign Tax Paid` or `ADR Mgmt Fee` row takes its amount out of the cash of the account, as a `WITHDRAWAL`. A positive amount is a refund and becomes a `DEPOSIT`. The row keeps its symbol, and it changes no share, lot or Position. The dividend of that day keeps its full amount, so the income totals do not change.
- The description of a charge starts with the action of the row: `Foreign Tax Paid: SAMPLE HLDGS CORP F`. The Transactions page shows it. A charge row with no amount is an error with its row number.
- **Schwab reinvestments**: a `Reinvest Dividend`, `Short Term Cap Gain Reinvest` or `Long Term Cap Gain Reinvest` row becomes a `Dividend` of its amount. Each one has a `Reinvest Shares` row, which becomes a `Buy` at the quantity and the price of the file. Together they count as income, add the shares and leave the cash as it was. Schwab rounds the price, so the cash can differ by a cent.
- The import refuses each action that the app does not know, and names it. A new action needs its own rule.

### 20.5 T-bills

A bill is a record whose description starts with "US TREASURY BIL". Its due date is in the purchase description ("... DUE 05/26/26"). The maturity row says "MATURED" and has no due date.

- **At maturity** (a "MATURED" row, or a sale on or after the due date), the gain is interest on that day.
- **On an earlier sale**, interest is the smaller of the gain and the ratable share of the discount. The rest is a short-term gain. Discount = face value minus cost. Ratable share = discount × days held ÷ days from the day after the purchase up to and including the due date.
- **A loss** stays a capital loss. With no due date known, the gain stays a short-term gain.
- The interest is an income record, so it shows on Income, and it leaves the gain of the closed lot.

Source: IRS Publication 550 (2025), <https://www.irs.gov/publications/p550>, read 2026-12-22.

- Chapter 1, "U.S. Treasury Bills, Notes, and Bonds", Treasury bills: "The difference between the discounted price you pay for the bills and the face value you receive at maturity is interest income. Generally, you report this interest income when the bill is paid at maturity."
- Chapter 4, "Discounted Debt Instruments", Short-term government obligations: "Treat gains on short-term federal, state, or local government obligations (other than tax-exempt obligations) as ordinary income up to your ratable share of the acquisition discount. … Acquisition discount is the stated redemption price at maturity minus your basis in the obligation." The section starts with the rule that any other gain or loss is a capital gain or loss.
- Chapter 1, "Market Discount Bonds", Ratable accrual method (which "Discount on Short-Term Obligations" also uses): "Figure the daily installments by dividing the market discount by the number of days after the date you acquired the bond, up to and including its maturity date. Multiply the daily installments by the number of days you held the bond".

**Price.** Schwab lists a bill's price per $100 of face value, and some rows per $1. The import compares the listed price, and the listed price ÷ 100, with Amount ÷ Quantity (fees taken out) and saves the one that fits. When neither fits, it saves the price from the Amount. A bill row matches a saved one per $1 or per $100, and then by date, bill and quantity alone, so a repeat import adds nothing whatever price was saved.

**Worth $1 a share.** Positions, the balance history and the Sync use one rule for the symbols that are worth $1 a share and need no price (`cashEquivalentSymbols` in `utils/stockLedger.ts`). The records of one bill can have different kinds: older imports saved a T-bill as Bond, newer imports save it as Cash Equivalent. A symbol of the stock accounts is worth $1 a share when one of these is true:

- Its newest purchase, or other record that brings shares in, says Cash Equivalent.
- Its newest record that moves shares says Cash Equivalent.
- One of its records says Bond and describes a T-bill.

An older purchase with the wrong kind does not decide, so a stock keeps its closes after a correction. A fund with a name like a T-bill follows the kind of its records. A Sync and an edit bring a saved Position of an older kind to this rule.

### 20.6 Gains, prices and lots

- Each sale records the gain of the shares it sold, one closed lot for each lot it took from. As in the crypto ledger, the fee of the sale comes off the proceeds.
- Stocks sell the oldest lot first, and Settings says so. Lots of one day sell in the order of the file. The cost basis menus are gone. A choice saved in an older file is not used.
- A recalculation keeps the last price and the day change of each Position. A newer close in the saved price history replaces the price and sets the day change to 0. A Sync that gets no price for a symbol follows the same rule.
- An open lot shows its value at the price of its Position, also after a Sync.

### 20.7 Cash below 0

Cash leaves on the order date, but a new T-bill is paid for on its issue date, up to 5 days later. When an investment account's cash is below 0, the accounts table on Investments shows one of two notes:

- "Includes purchases that have not settled": the purchases dated in the 7 days up to the account's newest record are at least as large as the gap.
- "Cash is below 0. A record may be missing.": otherwise.

Dates and amounts stay as they are.

## 21. One Sync

Decisions from Fadee (2026-12-22), stage 2 of 3. One Sync replaces the 8 buttons on 6 pages that each read one kind of data. The import of bank files is in section 22.

A Sync has two steps. First it reads every Source at the same time and changes nothing in the open file. Then it puts all answers into a copy, calculates once, takes the copy over, and saves once. `stores/sync.store.ts` runs both and holds the status. The parts are `utils/pricePlan.ts` (what to read), `utils/priceReader.ts`, `utils/exchangeRecords.ts`, `utils/fundReader.ts` (read), `utils/syncApply.ts` (calculate) and `utils/syncText.ts` (the words of the status).

### 21.1 File format (still schemaVersion 9)

| Field            | Meaning                                                                                      |
| ---------------- | -------------------------------------------------------------------------------------------- |
| `lastFullSyncAt` | The time of the last full Sync. Optional                                                     |
| `syncOnOpen`     | `false` when the user turned "Sync when I open the file" off. Optional: without it, it is on |
| `priceHistory`   | Each day holds `date` and `close` only                                                       |
| `priceGaps`      | For each symbol: the days that Yahoo had no close for, and when it was asked. Optional       |

The new fields are optional and an older build ignores them, so the version stays 9. An older file loses the unused price fields (open, high, low, volume) when it opens. Its share counts, balances and closes stay the same.

### 21.2 Start

- A Sync starts after the file opens when the switch is on, the device is online, and the last full Sync is more than 15 minutes old. A `lastFullSyncAt` in the future counts as old.
- The Sync button starts one at any time. A file opened offline starts its Sync when the device comes online.
- "Rebuild ledger" in Settings also ends with a Sync.
- When the user locks the file or opens another one, the Sync stops and changes nothing.

### 21.3 Which prices are read

- **Held** (stocks, funds, coins not marked worthless, metals): from the last saved close to today. Each read overlaps the saved days by 7 days.
- **No longer held:** only when the days it was held have a hole of more than 7 days between two closes. For a stock, only days from 2026-06-01 count, because the balance history starts there.
- **A hole that Yahoo cannot fill** (a coin bought before the first close of Yahoo, or more than 10 years ago) is saved in `priceGaps` and read again after 30 days. Yahoo gives daily closes for 10 years at most.
- **Never held** (a symbol only in dividend or interest records) and cash equivalents: never.
- **New in this Sync:** a coin that first shows in a new record, and a holding that the user adds during the reads, get their price in the same Sync.
- **Price from a bank file** (18.2): not read, also not for fund data, and not a failure. The status says "Price from your file" with its date.
- **Split.** The read compares a saved close with the fresh close of the same day. A difference above 1% means another scale, so the whole history is read again. The last saved day can hold a price from the middle of that day, so the day before it decides when there is one.
- **Price of now.** A stock needs the price of now and the close of the day before. The Worker sends the price with the history. A Worker without that field answers one more request for the symbol (`/api/market/quotes`).

### 21.4 Limits and failures

- Prices are read 4 at a time. A failed read is tried once more after half a second. A request with no answer ends after 15 seconds. After 4 symbols in a row with no answer, the service counts as down and the rest are not asked.
- Fund data is read when it is missing or older than 30 days, 10 symbols in one request. A symbol with no answer is asked for once more. "Read all fund data again" in Settings reads all of it.
- Two connections of one exchange are read one after another, because the limit on requests belongs to the exchange. Coinbase and Etherscan are read at the same time.
- A Source that fails keeps its saved values and is named. The others finish and are saved. "Try again" reads only what failed. When all of it answers then, the Sync counts as full from the time of its first run.
- A symbol that Yahoo does not list is a failure only when it is held and has saved closes: its price would grow old. In each other case the panel names it.
- When no Source answers, the open data stays exactly as it is.

### 21.5 The end of a Sync

- The balance of each calculated account is its Positions plus its cash, at the same prices that Positions shows. The balance history has a point for each weekday, for each December 31 and for each day with a cash reading (25), and the point of today is that balance. An account with no records and no Positions keeps the balance that the user typed.
- A past day of the history, and the Positions of a past day in the Recap (26.2), take the price of a holding from the first of these that there is: $1 for a cash equivalent, the newest saved close on or before the day, the price that the user or a Sync saved on the Position when the symbol has no close at all, and the average cost of the shares on that day. Today's Position of a holding with no price is also worth its average cost, so its history has no step (the price is rounded to cents, so a large holding can differ by some cents), and a later purchase or sale does not change an older day.
- One case still changes an older day: a full sale of a holding that has a saved price and no close. The file keeps no price of a closed Position, so its older days then count at the average cost. A Sync and an import save closes with a price, so such a holding can only come from a file that was made before schema version 9. After a Sync it stays only for a symbol that Yahoo does not list.
- The balance history counts a cash equivalent at $1 a share on each day it was held (20.5), also after the bill was redeemed. An edit of a record and a Sync calculate the history with the same rule. Before the Sync, an edit took the kinds from the open Positions only. A redeemed bill then counted as 0 until the next price update, so the history of an account with such bills goes up to its correct value.
- The file is saved only when a value or a record changed. A Sync that only moves times keeps them for the next save.
- An edit that the user makes during a Sync stays, because the answers go into the data as it is at the end.
- The save asks for no permission and downloads nothing. With no file to write, the footer shows "Unsaved".

### 21.6 A newer file on disk

Before each save, the app compares the first 54 bytes of the file on disk with the version it opened or last saved. They hold the salt and the initialization vector, which is new in each save. When they differ, another device or program wrote the file. The app then does not overwrite it, and offers "Reload the file" and "Save a copy". A file with another passphrase locks the app and asks for it.

### 21.7 Status

The top strip of each page has one status and one button. On a phone they have their own line.

| Status                                    | When                                                                     |
| ----------------------------------------- | ------------------------------------------------------------------------ |
| Updating: stocks, coins, …                | A Sync runs. The list holds what is still being read                     |
| Up to date, 2:21 PM                       | The last Sync was full, today, in this session or in the last 15 minutes |
| Could not read …. The rest is up to date. | A Source failed. The button is "Try again"                               |
| Offline. Values from …                    | The device is offline. The time is that of the last full Sync            |
| Last Sync …                               | The last full Sync is older, or it ran before midnight                   |
| No Sync yet, Nothing to read yet          | A new file, and a file with nothing to read                              |

A click on the status lists each Source with its result, the count of new records, the reason of a failure, and the symbols that Yahoo does not list.

### 21.8 Worker

`GET /api/market/history` also sends `price`, Yahoo's `regularMarketPrice`. The old frontend ignores it. The Worker stays a stateless pass-through. The service worker of the browser keeps no market answers any more: an old answer would hide a failure, and it kept the tickers outside the encrypted file.

### 21.9 Measured, 2026-12-22

- **Time.** A production build in Chromium with 25 stocks and 25 coins and a week-old file, 3 runs each: 3.4, 2.4 and 2.4 seconds against the live Worker (the version with no `price`), and 1.9 seconds in each run against the new Worker on the same PC. The first Sync of a file with no prices and no fund data took 11.7 seconds.
- **Size.** A made-up file of 16.8 MB with 5,000 records and 60 symbols: the longest block of the page during a Sync was 146 ms. `e2e/sync.e2e.ts` checks a file of about 14 MB.

### 21.10 Known limits

- A held symbol that Yahoo stopped listing stays a failure, so no Sync of that file is full, and one starts at each open.

## 22. One Update page

Decisions from Fadee (2026-12-22), stage 3 of 3. The user updates every account on one page: `/net-worth/update` (Update balances). Settings has no import any more and links to this page.

| Part             | What it does                                                                                                                                 |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Updates itself   | Each Source that the file needs, with what the last Sync gave for it                                                                         |
| From a bank file | The user drops files anywhere on the page, or chooses them. Each account that takes files shows the age of its last record                   |
| Type these       | The typed values: paste, keys, value date, hints and errors as before. On a phone, the last value and its age are under the name of the item |
| Save update      | One button for all of it. The bar stays on the screen                                                                                        |

The code: `utils/bankFile.ts` (read one file), `utils/importPlan.ts` (what the listed files add), `utils/importApply.ts` (put them into a copy of the data), `stores/import.store.ts` (the list), `composables/useUpdateSave.ts` (the save) and `utils/importText.ts` (the words).

### 22.1 File format (still schemaVersion 9)

| Field         | Meaning                                                                                                                      |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `fundTickers` | For each fund name of an Optum file, in upper case: its ticker, or `null` when the user said that it has no ticker. Optional |

An older file does not change when it opens. The build before this stage opens a file that has the field, and keeps the field. That build does not know the tickers, so an Optum import in it adds the rows of a fund again under the fund name (22.8).

### 22.2 Which format, which account

- The columns decide the format: Vestwell, Schwab, Optum, then the general format. A file with most columns of a format gets a message that names the missing ones. Any other file gets "The app does not know this file".
- An open account fits when its bank is that of the format. The general format fits the bank Other. A cash account with a typed balance does not fit, because its balance does not follow its records.
- One account that fits is picked. With more, the row of the file asks: buttons for up to 4 accounts, a menu for more. With none, the row says so.
- A crypto account has the bank Other too. The rows of a file become coins there, so the row always asks before a file goes into one.
- A Vestwell file finds its 2 accounts by itself (18.2).

### 22.3 Before the save

- Nothing in the open data changes. A file is read in the browser only and is not sent anywhere.
- Each file shows its new records, the ones that are already in the app, the ones in another file on the list, the rows with an error and the rows that are left out. The user can open the list of new records.
- The files count in list order by the rule of 20.4. A row that 2 files hold is added once.
- The counts follow each edit of the open data, also those of a Sync. The save counts again.
- A lock empties the list. A reload of the same file from the disk keeps it.

### 22.4 Fund names of Optum files

An Optum file names a fund and gives no ticker, so a Sync cannot read its price.

- The row of the file asks for the ticker of each new name. "It has no ticker" is an answer too: the fund then keeps its name as symbol, as before. The answer goes into `fundTickers`, so the next file does not ask.
- A new record gets the ticker as symbol and keeps the fund name as description. Repeat rows are found by the fund name, so a repeat import adds nothing, whatever the ticker is. A record whose description the user changed is found by its ticker.
- The save moves the saved records of that name in that account to the ticker. The page says how many before the save. Share counts and cash stay the same. What the user set for the holding on Allocation moves too.
- "Tickers of … Optum funds" lists the saved answers. A change there moves the records of that fund in every Optum account, with the same Save.
- **Price check.** The page compares the share price in the file with the close of the ticker on that day. More than 5% apart, or a ticker that Yahoo does not list, gives a warning. It does not stop the save, because a fund can have a price that Yahoo does not have. The check sends only the ticker to the Worker, as a Sync does.

### 22.5 The save

- These stop the save, and the bar names each one: a file that needs an account or a ticker, a changed ticker with no text, a typed value with an error, and a file that is still being read. A file that cannot go in does not stop the save. The bar and the result name it.
- The files are calculated on a copy with one calculation. The typed values are checked before the first change. Then the copy and the values go in together, and the file is written once. An error in a calculation changes nothing.
- When the file on disk cannot be written, or is newer (21.6), the update stays in the open file and the button says "Save file again". The next save adds nothing twice. "Reload the file" takes the update away, and its result with it.
- **Net worth in the bar.** With typed values the bar shows the net worth now and after those values, and says that they are the typed values only. For files it shows no number before the save, because their effect can depend on a price that is not read yet.

### 22.6 After the save

- The page says what each file did, and shows the balance of each touched account and the net worth, before the save and now. "Now" follows the data, so it is right after a Sync too.
- When a file brought a symbol with no price, a Sync starts. Until it ends, the page names the symbol and says that it counts at cost. An offline device starts that Sync when it comes online. When the page was closed first, the next open starts it, also less than 15 minutes after a full Sync. A Sync is not full when a symbol came in after its last read.

### 22.7 Phone menu

At 360 px the bottom bar holds Net worth, Allocation, Investments and Crypto, and "More" with Positions, Transactions, Income and Settings. Each page is 2 taps away or less. The name of an open page of the menu takes the place of "More". The sidebar and the bar use one list (`utils/navigation.ts`).

### 22.8 Checked, and known limits

- **Same results as before.** `test/fixtures/import-parity.json` holds what the old import in Settings gave for one made-up file of each format. The new import gives the same records, lots, Positions, balances and prices.
- **Size, 2026-12-22.** A made-up file of about 14 MB with 5,000 records, 3 files with more than 5,000 rows, a production build in Chromium, 4 runs: the drop took 56 to 63 ms and the save 191 to 226 ms. The longest block of the page was 137 ms. `e2e/update-page.e2e.ts` measures it.
- An Optum import in the build before this stage counts the shares of a fund with a saved ticker twice. This can happen only on a device that still runs that build.
- A record from a file has the time of midnight in the time zone of the device. The same file on a device in another time zone does not match those records. It was so before this stage.

## 23. Income charts

Decision from Fadee (2026-12-23): one chart had a series for each account and each type of income, and with 13 accounts nobody could read it. The Investments page has 3 charts in its place. `utils/incomeCharts.ts` makes their data, `utils/yearBars.ts` places the bars and the labels, and `components/charts/YearBarsChart.vue` draws them.

1. **Income by year**: one bar for each year, with dividends and interest stacked.
2. **Dividends by account**: one bar for each year, stacked by account.
3. **Interest by account**: the same for interest.

### 23.1 Rules

- The 3 charts have the same years, from the first to the last year with income. A year with no income in between keeps its place.
- Every year stays on the chart. With less space the bars get thinner. The totals above the bars show only when all of them fit, and year labels that would touch are left out. The last year always has its label. A bar has no numbers in it.
- A chart by account gives 5 accounts a color: those with the highest amount in any one year of that chart. A new, large account thus has a color in its first year. The others are one gray part, "N other accounts".
- The colors are `--chart-0`, `1`, `2`, `4`, `3`, from the bottom of a bar to its top. Neighbors in this order stay apart for a color-blind reader in both themes. The order 0 to 4 does not pass in the light theme. When an account has no income in a year, 2 other colors can touch in that bar. A gap of 2 px keeps those parts apart, when the upper part is higher than 4 px.
- An account with a color in both charts has the same color in both. One color can stand for one account in the dividends chart and for another in the interest chart, because there are only 5.
- A selected account keeps the color that it has beside the others. A chart by account has no legend when one account is selected, or when the page has only one. When only one of several accounts has income, the legend names it.
- The legend is below the chart and takes no space from the bars.
- A part of a bar that is thinner than half a pixel is not drawn. The box of the year has its amount.

### 23.2 The box of a year

- It opens when the pointer is over a year, on a tap, and with the arrow keys. Escape, or a tap outside the chart, closes it.
- Income by year: the total, dividends, interest, the 6 largest accounts, and one line for the others.
- By account: the total and the 10 largest accounts of that year with their colors, also those in the gray part, and one line for the others.
- It is beside its year. On a narrow screen it is below the bars. It moves up or down to stay inside the part of the page that shows.
- An account name is text that the user types, so it is never read as HTML.

## 24. Notes

Decision from Fadee (2026-12-30). Every Asset and every Debt has one free-text note with room for many lines. The field `notes` was in the file from the start (section 2), so the file format does not change.

- The user types the note in the form of an Asset or a Debt, and in the account form in Settings. The field has many lines and no length limit.
- A row shows a note icon only when its item has a note. A note of only spaces and empty lines counts as no note.
- The icon opens the note in a box beside the row. The box keeps the line breaks. A long note scrolls inside the box.
- The rows are those of Assets, Debts and Jewelry on Net worth, the accounts on Investments, the accounts in Settings and the crypto accounts on Crypto.
- The icon takes no width in its line, so a row has the same size with a note and without one. It covers the 22 px to the right of the text: put it last in the line, and keep that space free.
- A crypto account has no account number. Settings saves an account with an empty number only when the account had none before.
- A note is text that the user types, so it is never read as HTML.
- The CSV export has a Notes column (15.5).

## 25. Cash in an account

Decision from Fadee (2026-12-30). An account at a broker or an exchange can hold cash that its records do not show: Optum gives no record for some of it, and Coinbase keeps a USD wallet. The user types that cash, and a Sync reads it from Coinbase. `utils/cashReadings.ts` holds the rules.

### 25.1 File format (schemaVersion 10)

| Field                  | Meaning                                                                                                                  |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `Account.cashReadings` | Cash readings, oldest first, one for each day: `{ date, amount }`. Optional. Only investment and crypto accounts have it |

- A build of schemaVersion 9 would calculate the cash without the readings and save the wrong balance. The new version number makes it refuse the file.
- The migration adds no field and changes no balance. A version 9 file already follows the stock rules of section 20, so its lots are not calculated again.
- A reading with no valid date or amount is dropped when the file opens. So is a reading of any other kind of Asset.
- `utils/migrate.ts` changes the payload in place, so a field that it does not know stays in the file. A file is saved right after a migration, so the migration never replaces a value that it does not know. It keeps an unknown bank or account type, and it refuses the file for an unknown kind of Asset or value mode.

### 25.2 Rules

- **Cash on a day** is the amount of the newest reading on or before that day, plus the records after the day of the reading. With no reading by then, it is the sum of all records up to that day. Example: $2,000 typed today and a $50 dividend next week give $2,050.
- A reading is the cash at the end of its day. A record of the same day does not move it, whatever the time of the record.
- A new reading replaces only the reading of its own day. The older ones stay, so the balance on a past day, and the Recap of a past year, do not change.
- A reading is a correction, not a record. It is in no income, gain, deposit or cost.
- **Clear** removes all readings of the account, and the calculated cash comes back. An account with no records has a calculated cash of 0.
- Only a calculated investment or crypto account takes readings. The typed value of any other Asset is its whole value.
- An account with no records and no Positions is worth its reading. Before its first reading an investment account keeps its saved balances. The history of a crypto account is always calculated, so with no records it starts at the first reading.
- A clear of an account with no records gives a cash and a balance of 0, also on the days that had a reading. A balance that the user typed before the first reading does not come back as the balance of today.
- The balance history of an investment account starts at 2026-06-01. An older reading counts from that day. In an account with no records and no Positions it counts from its own day.
- A reading dated after today (from a device in another time zone) waits for its day.
- An account that changes to the kind Cash loses its readings.
- The records of an exchange do not say what happened to the USD, so no record moves the cash of a crypto account. It stays the same until the next reading.

### 25.3 Where the cash counts

- A crypto account is worth its Positions plus its cash. Its balance history has the cash from the first reading on, and a point on the day of each reading.
- **Allocation:** the cash of a crypto account is in the class Cash and in "Cash now". Its coins stay in the class Crypto.
- **After tax:** cash has no gain, so a taxable account and a crypto account pay no tax on it.
- **Insurance:** the cash of a broker counts against the SIPC cash limit (19.2). A crypto account has no Coverage, so its cash has none.
- **Cash below 0** (20.7): when a reading is in effect, only the records after it explain a gap.

### 25.4 Update balances

- The group "Cash in accounts" is below the typed values, in the same table. It has one row for each open, calculated investment or crypto account. Keys, paste, hints and errors work as in the other rows.
- A row shows the cash now, and where it comes from: calculated from the records, or the age and the date of the reading. "No cash yet" is for a crypto account with no reading, and for an account with nothing in it.
- An investment account with no records can have a balance that the user typed when they added it. The row shows that balance, because a typed amount replaces it. The change in the save bar counts it as gone.
- A typed amount is saved with the value date of the page, in the same save.
- A row with a reading has "Use calculated cash". The save clears the readings. Until then the user can undo it. The row shows the calculated cash that the save gives. An amount that the user types or pastes takes the place of the clear.
- The net worth in the save bar has the typed cash and the clears in it. A value date before a newer reading changes nothing today, and the bar says so with a change of 0.
- With files, the cash is a part of the one calculation of the import (section 22). With no files, `utils/cashUpdate.ts` calculates the balances on a copy, and the lots stay as they are. An amount that cannot be saved stops the save before anything changes.

### 25.5 Coinbase

- A Sync reads the USD accounts in the answer of `GET /api/v3/brokerage/accounts`. The cash is `available_balance` plus `hold` of those accounts, rounded to cents after the sum. The Sync writes it as a reading of today, so it replaces an amount that the user typed.
- `GET /v2/accounts` does not give the cash. The `balance` of its USD wallet leaves out the USD that open orders hold, so it is `0.00` when open buy orders hold all of it. The coins and their records still come from the v2 paths (11.7).
- The answer has `accounts`, `has_next` and `cursor`, at most 250 accounts a page. A USD account has a `uuid`, the `type` `ACCOUNT_TYPE_FIAT`, the `currency` `USD`, and the money objects `available_balance` and `hold`. Each has a `value` (text, up to 15 decimals) and a `currency`. The key with "view" permission can read it.
- Coinbase answers for the portfolio of the key only. The USD of another portfolio needs a second connection with a key of that portfolio.
- The app reads an amount only when the account and its money are both in USD and the value is a plain number.
- When this read fails, or its answer is not usable (no `hold`, a value that is not a number, a page that is missing), the saved cash stays and the records of the Sync still go in. The Sync does not show it as a failure. It never uses the v2 balance in its place. This also covers a new app with a Worker that does not know the path yet.
- The day of the reading is the local day on which the Sync puts its answers in.
- When the amount in effect is already the same, the Sync writes nothing. An account that never had cash gets no reading of 0.
- When the user types or clears the cash of an account during a Sync, that Sync leaves the cash of the account as the user made it.
- When the answer has no USD account, the saved cash stays. A balance of 0 is an amount.
- Two connections of one crypto account count each account `uuid` once. When one of them gives no balance, the saved cash stays. That is also so for "Try again", which reads only the connection that failed: the next full Sync writes the sum.
- Money in another currency is left out, because the app counts only USD. When a fiat account names no currency, or its money is in another currency than the account, the saved cash stays.
- The records of a USD wallet are still not read (11.7).
- The Update page says on the row of such an account that a Sync replaces the amount.

## 26. Recap

Decision from Fadee (2026-12-30). A page that shows one year in percentages, safe to share. Its layout is the mockup that Fadee approved. `pages/recap.vue` shows it, and `utils/recap.ts` makes its data. `utils/holdingsOn.ts` gives the Positions and the crypto cash of a past day. `utils/recapCharts.ts` places the charts, holds the colors and has the words.

### 26.1 The page

- The page is `/recap`, "Recap" in the menu, under "More" on a phone.
- The year picker goes from the first year to the current one, newest first, and starts at the current one. The first year is the year of the day after the oldest data of the file: data from 2018-12-31 starts at 2019. It is never before 2019 (decision from Fadee). Records of an exchange can be older than all other data, and a growth from crypto alone to the whole Net worth says nothing.
- From top to bottom: the year, its Net worth growth, and 3 charts:
  1. **Net worth by year, and the change from the year before** (decision from Fadee): the bars of the chosen year and the six years before it, as far back as the picker goes. 2026 has 2020 to 2026, and 2022 has 2019 to 2022. The height of a bar is the Net worth at the end of that year, from a baseline of 0. The label on the bar is the change from the end of the year before. There is no value axis, so the heights show only how the years compare. The chosen year is bright, the others are dim. A Net worth below 0 is red and goes down from the baseline, with its label under it. A year with a lower Net worth than the year before is not red: its label has the minus sign. In a narrow chart the labels get smaller, and then they turn on their side.
  2. **During the year, since January 1**: a line in percent that ends in a dot with its percentage. The axis is the whole year, so the line of the current year stops at today. The line of a year below 0 is red.
  3. **What I own**: a donut and a list with a percentage for each group. The title of the current year has the date ("What I own, on December 30, 2026"), because an image outlives the day. The title of a past year is "What I own, at the end of 2025".
- A pointer, a tap or the arrow keys read one year, week or group in a small box. The box of a year names both years ("2024 against 2023"), or only the year when it has no percentage. A screen reader gets each chart as a list: each year, the last week of each month, and each group. The sentence of a year has the change, and the height of its bar as a part of the tallest one. For a Net worth below 0 it says "below 0" and no height.

### 26.2 The numbers

- **Net worth growth** of a year is the Net worth at the end of the year against the Net worth on December 31 of the year before. The end of the current year is today. It includes the money that the user saved.
- A year that starts with a Net worth of 0 or less, or with no data, has no percentage. It keeps its bar, with a dash.
- The oldest bar has a percentage when the file knows the end of the year before it, also when that year has no bar.
- The line starts at 0% on December 31 of the year before, and its last point is the growth of the year. It has a point each 7 days from that December 31. The balance history of a crypto account keeps the same days after its first December 31, so the line of a past year does not change when the history drops its daily points.
- Every percentage is a whole number, rounded one time from the exact value, so the end of the line and the label of the year agree. A group above 0% and below 1% shows "<1%".
- **What I own** counts the equity of each Asset in the total: its value × Share, minus its linked Debts. An Asset with less than 0 left counts as 0. A Debt with no linked Asset is not in it. Homes, cars and jewelry count, also when they are not Investable assets.
- From 2026 on, the groups are the asset classes of section 7. Before 2026 the file has totals and no Positions, so all investment accounts are one group, Investments. Every other Asset is in the class of its kind, the same one as from 2026 on: a private investment is in Private companies, and precious metals that are investable are in Commodities. Other has vehicles, and precious metals that are not investable (jewelry). Money lent out and unvested stock are not in the total, so no donut has them.
- For a past year, the Positions on December 31 are calculated from the records and the saved closes (ADR 0001). The value of each account on that day is the one that Net worth uses. The mix of a fund comes from its newest fund data. A holding with no close follows the price rule of 21.5.
- A group has the same color in every year. Other and Not classified are gray. Investments (before 2026) has the color of US stocks, because no year has both.
- The chart series of the app has pairs that look alike in one donut, such as its two purples. So bonds, commodities, crypto and private companies have their own colors here (`--recap-*` in `main.css`). The distance between two groups is at least 12 in both themes (OKLab × 100), and `recapCharts.test.ts` measures all 45 pairs. This is for normal color vision. Some pairs stay close for a color-blind reader, who has the list: it has the order of the donut, clockwise from the top, with a name and a percentage for each group.
- An account before 2026 is in one group with its whole value: the cash of a crypto account counts as crypto there.

### 26.3 Nothing private

- The page, its tooltips, the text for screen readers, the images and their file names hold percentages, years, dates and the names of the groups. They hold no amount and no name of an account, an Asset, a bank or an Owner.
- The data of the page has no place for an amount: `utils/recap.ts` returns percentages, and the height of a bar as a part of the tallest one.
- While the Recap is open, the Sync status in the top strip names no Source. It says "Updating" or "Some values are not up to date". Its panel closes when the user comes to the page. The panel keeps its details when the user opens it there.

### 26.4 Images

- "Save image" gives one PNG of 1080 × 1350 with the whole recap. Each chart has its own button for a PNG of that chart.
- An image has the same charts, fonts and theme as the page. `components/recap/RecapImage.vue` puts the SVG charts of the page in one SVG, 540 wide, outside the screen. `utils/recapImage.ts` draws it on a canvas at 2 times that size, so a chart image is 1080 wide too. It copies the calculated style of each element, because a canvas does not know the CSS variables.
- The canvas uses the web fonts of the page after `document.fonts.load`. Ask for the first family only: the list also has fallback fonts of the system, and one that is not installed makes the whole load fail.
- The canvas draws `g`, `path`, `rect`, `circle`, `line` and one-line `text` only. Another element in a Recap chart shows on the page and is missing in the image.
- The file names are `ifolio-recap-2026.png`, `ifolio-recap-2026-net-worth.png`, `ifolio-recap-2026-year.png` and `ifolio-recap-2026-owned.png`.
- The browser draws the image. Nothing leaves the device.
