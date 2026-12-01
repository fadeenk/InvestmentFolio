# History comes from dated Valuations and prices, not saved snapshots

Net worth history is calculated on demand. A typed Asset or Debt gets its past value from its dated Valuations (the latest one on or before the date). A calculated Asset gets its past value from transactions and price history. The file stores no "net worth on day X" snapshots and the app runs no snapshot job.

**Why.** The app runs in the browser with no server and no scheduler, so a snapshot job could only run when the user opens the app. A snapshot taken late or never leaves a gap that cannot be repaired. Dated Valuations and price history can be loaded from old sheets and files, edited later and recalculated with no gap.

**Considered options.** Daily snapshots saved in the file: rejected because they have gaps, cannot be corrected and grow the file with every visit.

**Consequences.**

- The per-account `balanceHistory` on a calculated Asset is a derived cache. The app rebuilds it from transactions and prices, and the app may drop it at any time.
- A correction to an old Valuation changes the history at once.
- A load script writes history as dated Valuations, plus Assets and Debts that end on a date.
