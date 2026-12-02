# iFolio net worth: design

Status: phase 1 is merged. Phase 2 is built on branch `ifolio-net-worth/phase-2` (sections 11 and 12). Phases 3 to 6 are design only.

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
3. **Phase 2 (built, section 11):** crypto transaction rules, Coinbase and Etherscan sync, crypto tax report. Then load 2: the crypto tax tracker's `tracker.csv`.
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

Each exchange or wallet is one Asset of the `crypto` kind, calculated from its Positions. The Crypto page adds one (name and Owner). A closed one keeps its history and shows as closed (the Net worth page closes it). The USD that bought the coins is not kept in the Asset: a crypto Asset is worth its Positions only, and its `cashBalance` is 0. Fiat deposits and withdrawals are not records.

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
- Prices refresh only on the Crypto page (Sync and Refresh prices), not with the stock refresh.
- **Price is old.** When the newest price is more than 7 days old, the coin keeps that price and the Crypto page shows "price is old" with its date and source.
- **Worthless.** The user can mark a coin worthless on the Crypto page. Its price is 0 from then on, its cost stays, and the mark can be removed. Past dates keep their old prices.
- **Value and history.** A crypto Asset's `currentBalance` is the sum of its Positions. `balanceHistory` is holdings × price on the date: one point a week, one a day for the last 30 days, and today's balance as the last point. The Net worth page reads it as it reads any calculated Asset.
- The stock price refresh (`refreshMarketData`) skips crypto accounts, so a ticker such as `BTC` never goes to Yahoo as a stock.

### 11.6 Sync

Sync runs when the user presses Sync on the Crypto page. It needs the file unlocked and the Worker URL.

1. For each connection, read the records (11.7 and 11.8) and build transactions.
2. Skip every record whose `externalId` is already in the file. Ids are `coinbase:<id>` and `etherscan:<kind>:<hash>…`.
3. Add the new transactions, pair transfers, rebuild lots and Positions, and save when the file has a writable handle.
4. Fetch Yahoo prices for every coin in a crypto account (a connection fetches the prices its new records need first, to value them).
5. A synced record that has no price (a price fetch failed, or Yahoo had none yet) is priced on a later Sync or price refresh, from the Yahoo close of its day. A failing connection does not stop the others. The page shows what each one added, skipped and failed.
6. A connection with a `startDate` ignores older records and counts them as `before start date`.

Keys live only in the encrypted file (ADR 0002). The Sync summary is saved in `lastSyncSummary`.

### 11.7 Coinbase

The key is a Coinbase CDP key with "view" permission. The browser signs an ES256 JWT for each request (`sub` and `kid` = the key name, `iss` = `cdp`, `exp` = `nbf` + 120 seconds, `uri` = `GET api.coinbase.com<path>`) and posts it to the Worker. It reads `/v2/accounts` and `/v2/accounts/{id}/transactions`, newest first, 100 a page by cursor (`starting_after`). Paging an account stops at a page whose records are each already in the file or of a type that is never saved. The key may be a SEC1 `EC PRIVATE KEY` or a PKCS8 `PRIVATE KEY` in PEM form.

| Coinbase type                                                                      | iFolio record                                       |
| ---------------------------------------------------------------------------------- | --------------------------------------------------- |
| `buy`, `sell`, `advanced_trade_fill`, `trade`                                      | `Buy` if the amount is positive, else `Sell`        |
| `trade` (coin for coin)                                                            | the same, and both legs share `coinbase-trade:<id>` |
| `send`, `exchange_deposit`, `exchange_withdrawal`, `pro_deposit`, `pro_withdrawal` | `TRANSFER_IN` or `TRANSFER_OUT` by the sign         |
| `staking_reward`, `inflation_reward`                                               | `Staking`                                           |
| `earn_payout`, `interest`                                                          | `Earn`                                              |

The USD value is the record's `native_amount`. Coinbase rounds it to cents, so a small reward would get a price of 0 or one that is far off. An income record therefore takes the Yahoo price of the day when Yahoo has one, and any other record takes it when its own price is 0 (`applyMarketPrices`). A record with no price at all is saved with price 0 and counted on the page.

Coinbase lists staked ETH as `ETH2`. Both count as ETH, so `staking_transfer` and `retail_eth2_deprecation` (moves between them) are not records and are skipped.

The fiat wallet (USD) is not read, and a record in a fiat currency is not a record: a crypto account holds no USD (11.2). `vault_withdrawal` moves coins inside Coinbase, which is one crypto Asset, so it is skipped too. A transfer to or from Coinbase Pro (`pro_*`, `exchange_*`) pairs with the other leg when the Pro account is its own crypto Asset in the file; with no other leg, a transfer in is a purchase and a transfer out removes lots with no gain (11.4).

The `fee` of a buy or a sell is not a field of the v2 transaction. The record's `native_amount` is the amount that left or reached the account, so it already includes any fee, and `fees` on a Coinbase record is 0.

A record that is not completed, not in USD, empty or of another type is skipped and counted by reason on the Crypto page. A live check against a real account showed these types with no rule: `fiat_deposit` and `fiat_withdrawal` (USD is not kept), `staking_transfer` and `retail_eth2_deprecation` (see above), and `asset_migration`, `tx` and `transfer`. The last three are skipped until the user decides what they are. Paging an account stops at a page whose records are each already in the file or of a type that is never saved.

### 11.8 Etherscan

One connection is one address, read with Etherscan API v2 (`chainid`, `module=account`, `action` = `txlist`, `txlistinternal`, `tokentx`), 1,000 records a page, from the last block that was synced. The Worker builds the Etherscan URL, so no address or key is in a URL.

- Normal transaction in: `TRANSFER_IN` of ETH. Out: `TRANSFER_OUT` of the value plus the gas fee. A transaction that moves no ETH (a contract call, or a failed one) is a `Sell` of the gas fee, "Network fee".
- Internal transaction to the address: `TRANSFER_IN` of ETH.
- Token transfer: `TRANSFER_IN` or `TRANSFER_OUT` of the token, with its own decimals. Two identical transfers in one transaction get ids that differ by a counter. A token that copies the name of a real coin (`ETH`, `WETH`, `USDC`, `USDT`, `DAI`, `WBTC`) from another contract is a look-alike: it is left out and counted as `lookalike token` (checked on chain 1 only).
- USD value: the Yahoo price of the coin on the day. A record with no price is saved with price 0 and counted on the page.

### 11.9 Worker pass-through

- `POST /api/proxy/coinbase`, body `{ path, query }`, header `Authorization: Bearer <jwt>`. Only the paths `/v2/accounts` and `/v2/accounts/<id>/transactions` and the query keys `limit` and `starting_after` pass. The Worker sends a `GET` to Coinbase.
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
- A crypto Asset holds no USD cash. Fiat deposits and withdrawals are not records.
- Network-fee coins in a transfer are sold at the out price. An unpaired transfer out realizes nothing. An unpaired transfer in is a purchase.
- Sync pairs transfers by amount and time (1 hour before to 3 days after, 90% to 100% of the amount).
- Missing lots count at cost 0 and show as a warning.
- Every partial sale writes a `ClosedLot` (the stock ledger keeps its own behavior).
- A trade fee goes on the purchase leg.
- The Worker proxy takes `POST` bodies, so no address or key is in a URL. The Etherscan key travels in the `X-Etherscan-Key` header.
- Yahoo prices are saved as `{ date, close }` only. "Price is old" starts after 7 days.
- The balance history of a crypto Asset is weekly, then daily for the last 30 days.
- The Crypto page (`/crypto`) holds Sync, prices, coins, accounts and connections. The report is `/crypto/tax`.
- Unmapped Coinbase types are skipped and counted, not guessed (`asset_migration`, `tx` and `transfer` showed up in a live check).
- Staked ETH (`ETH2`) counts as ETH.
- Income records take the Yahoo price of the day when there is one, because Coinbase rounds USD values to cents.
- A connection has an optional `startDate`. It is how a loaded history and Sync avoid adding the same records twice.
- Fiat wallets and fiat records are skipped. `vault_withdrawal` is skipped. Transfers to and from Coinbase Pro pair only when the Pro account is its own crypto Asset.
- A token that copies the name of a real coin from another contract is left out.
- Long term for crypto means more than one year (after the first anniversary); the stock ledger is unchanged.
- Crypto income and gains show on the Crypto pages. The Income, Dashboard and Tax summaries of the stock accounts do not add them.
- A failed price fetch (a rate limit, a network error) is reported as a failure, not as "Yahoo does not list it".
- Coinbase `fees` are 0 because `native_amount` already includes the fee.
