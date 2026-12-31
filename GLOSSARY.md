# iFolio

iFolio is a private net-worth app. Each user keeps all data in one encrypted `.iFolio` file. These terms describe what the app tracks and how it totals it.

## Language

**Asset**:
Anything the user owns that has a value. Each Asset has one kind (investment account, cash account, crypto account, property, vehicle, precious metals, private investment, money lent out, unvested stock).
_Avoid_: Holding, account (an account is only one kind of Asset)

**Debt**:
Anything the user owes. A Debt can link to the Asset it paid for, and can have a yearly interest rate.
_Avoid_: Liability, loan

**Valuation**:
The value of one Asset or Debt on one date, typed by the user or loaded by a script. A value that the app calculates from prices is not saved as a Valuation.
_Avoid_: Snapshot, balance record

**Owner**:
A name the user gives in the file, for example Me, Joint or a company. Each Asset and each Debt has exactly one Owner.
_Avoid_: Holder, entity

**Share**:
The percentage of an Asset or a Debt that counts for the user. Each Asset and each Debt has its own Share. Both start at 100%.
_Avoid_: Ownership percent, stake

**Net worth**:
The value × Share of every counted Asset, minus the value × Share of every Debt.
_Avoid_: Total wealth, equity (equity is one Asset minus its linked Debts)

**Investable assets**:
The value × Share of every counted Asset that has its investable flag on. Debts are not subtracted.
_Avoid_: Liquid assets, portfolio value

**Net worth growth**:
Net worth at the end of a year against Net worth at the end of the year before, in percent. It includes money that the user saved.
_Avoid_: Return, performance (these leave out new money)

**Shown under the total**:
Assets of the kinds money lent out and unvested stock. The app lists them below the totals. They count in neither total.
_Avoid_: Excluded assets, off-balance assets

## Updating

**Update page**:
The one page where the user brings the file up to date: it shows the Sources, takes Bank files and takes typed values. Its title is "Update balances".
_Avoid_: Import screen, refresh page

**Bank file**:
A CSV file that the user downloads from a bank or a broker. The app knows 4 formats by their columns: Schwab, Optum, Vestwell and its own general format.
_Avoid_: Statement, upload (the file never leaves the browser)

**Import**:
Adding the new records of the listed Bank files to the open file, with one press of "Save update". Records that are already there are skipped.
_Avoid_: Sync (a Sync reads the internet), upload

**Fund name**:
What an Optum file calls a fund. The user gives its ticker once, or says that it has none, and the file remembers the answer.
_Avoid_: Symbol, description

## Investments

**Position**:
The quantity of one security or coin that one account holds, with its price and cost.
_Avoid_: Holding, lot

**Cash reading**:
The cash of one investment or crypto account at the end of one day, typed by the user or read from Coinbase by a Sync. Later records move it. It is no record, so it is in no income, gain or deposit.
_Avoid_: Cash balance (that is the cash now, with or without a reading), adjustment, deposit

**Tax lot**:
One purchase of a Position, kept with its date and cost so the app can work out gain or loss on a sale. Stock lots are sold oldest first (FIFO). Crypto lots are kept per wallet and sold newest first (LIFO).
_Avoid_: Cost basis record, batch

**Closed lot**:
The shares that one sale took from one Tax lot, with their cost, proceeds and gain. A sale of part of a lot makes one too.
_Avoid_: Closed position (a Position closes only when no shares are left)

**Security transfer**:
Shares of a security that came from, or went to, another broker with no purchase and no sale. It has no gain, and the broker's file gives no cost.
_Avoid_: Transfer (that word is for coins between the user's own crypto accounts), deposit

**Cost missing**:
A Tax lot from a Security transfer whose cost nobody typed yet. Its value counts, its gain does not.
_Avoid_: Zero cost, free shares

**Gain unknown**:
A Closed lot whose cost is missing. It is listed, and it is in no gain total.
_Avoid_: No gain

**T-bill interest**:
The part of a US Treasury bill's gain that is interest: all of it at maturity, and the share of the discount earned so far on an earlier sale.
_Avoid_: Short-term gain, discount gain

## Income

**Crypto rewards**:
The name of Crypto income on the Income page, next to Dividends and Interest.
_Avoid_: Staking (that is one kind of reward)

## Breakdowns

**Breakdown**:
One way to split the counted Assets: by asset class, stock details (region, company size, sector), tax treatment, liquidity, where held, or Owner. Debts and the Assets shown under the total are not in a breakdown.
_Avoid_: Allocation (that is the page name), report

**Fund data**:
What Yahoo says about one fund or stock: its category, its stock, bond and cash mix, its sector weights and its top holdings. The file saves it for 30 days.
_Avoid_: Profile, metadata

**Look-through**:
Splitting a fund that holds other funds across the classes, regions and sectors of the funds it holds. Target-date funds are looked through.
_Avoid_: Drill-down, unbundling

**Override**:
What the user sets by hand for one holding (its class, mix, region, company size, a stand-in ticker). It wins over Yahoo's data.
_Avoid_: Custom data, correction

**Not classified**:
Value that has no asset class yet, because the holding has no fund data and no override. The page lists these holdings.
_Avoid_: Unknown (the stock details use "Unknown" for a missing region, size or sector)

## Recap

**Recap**:
The page that shows one year with no amount: how its Net worth compares with the six years before it, its growth since January 1, and what the user owns at its end. Its only numbers are percentages and dates, and it names no account and no person, so a picture of it is safe to share.
_Avoid_: Report, summary, year in review

## After tax, metals and reminders

**After-tax view**:
A second view of the counted Assets, after tax and sale costs. It is an estimate from the rates in the file. The file keeps the market value.
_Avoid_: Net-of-tax value, liquidation value

**Old-value reminder**:
A notice that the newest typed value of a property, vehicle, private investment or money lent out is older than the days set for its kind.
_Avoid_: Stale value, alert

**Metal holding**:
The weight, unit and purity of a precious-metals Asset. With a weight, the app prices the Asset from the Yahoo gold or silver price instead of a typed value.
_Avoid_: Bullion record

**Jewelry**:
A precious-metals Asset that does not count in Investable assets. Each piece is one Asset, held or sold.
_Avoid_: Collectible, ornament

**Net (of a piece)**:
The sold price, or today's value of a piece still held, minus what the piece cost.
_Avoid_: Profit, gain (a gain is taxed; the app does not tax jewelry)

## Insurance

**Institution**:
The bank or broker that holds an account. Accounts with the same institution name are added together for the Insurance limit.
_Avoid_: Bank (the bank field only picks an import format), provider

**Coverage**:
The insurance that pays back an account if its Institution fails: FDIC (bank deposits), SIPC (a broker's securities and cash), or none (crypto).
_Avoid_: Protection, guarantee

**Insurance limit**:
The most that Coverage pays back for all the accounts of one Institution. The user can type a higher limit, for example for a trust with beneficiaries.
_Avoid_: Cap, FDIC limit (a SIPC limit is also an Insurance limit)

## Crypto

**Crypto account**:
An Asset of the crypto kind: one exchange or one wallet. Its value is its Positions at coin prices, plus its cash.
_Avoid_: Wallet (a wallet is one kind of crypto account), portfolio

**Transfer**:
Coins that move between two of the user's own crypto accounts. A Transfer moves the tax lots and their cost and has no gain or loss.
_Avoid_: Withdrawal, deposit (these are the two legs of a Transfer)

**Crypto income**:
Staking, earn, airdrop and mining rewards. Each is income at its USD value that day, and each starts a tax lot with that value as cost.
_Avoid_: Dividend (stock income)

**Sync**:
The action that reads new exchange records, prices and fund data. It starts when the user opens the file, or with the Sync button. Records already in the file are skipped.
_Avoid_: Import (an import reads a file the user picks), refresh, update

**Source**:
One thing that a Sync reads and that can fail apart from the others: stocks and funds, coins, gold and silver, fund data, or one exchange connection.
_Avoid_: Provider, feed

**Full Sync**:
A Sync in which no Source failed.
_Avoid_: Successful Sync, complete Sync

**Price is old**:
A coin whose newest price is more than 7 days old. The app keeps that price and shows the label.
