# iFolio

iFolio is a private net-worth app. Each user keeps all data in one encrypted `.iFolio` file. These terms describe what the app tracks and how it totals it.

## Language

**Asset**:
Anything the user owns that has a value. Each Asset has one kind (investment account, cash account, crypto account, property, vehicle, precious metals, private investment, money lent out, unvested stock).
_Avoid_: Holding, account (an account is only one kind of Asset)

**Debt**:
Anything the user owes. A Debt can link to the Asset it paid for.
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

**Shown under the total**:
Assets of the kinds money lent out and unvested stock. The app lists them below the totals. They count in neither total.
_Avoid_: Excluded assets, off-balance assets

## Investments

**Position**:
The quantity of one security or coin that one account holds, with its price and cost.
_Avoid_: Holding, lot

**Tax lot**:
One purchase of a Position, kept with its date and cost so the app can work out gain or loss on a sale.
_Avoid_: Cost basis record, batch
