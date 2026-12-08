# Jewelry is a precious-metals Asset with its investable flag off

Jewelry is not its own Asset kind. A precious-metals Asset whose investable flag is off is Jewelry: the Net worth page lists it in the Jewelry section, and the asset-class breakdown already puts it in "Other" (section 13.2 of the spec). Each item is one Asset. A weighed item gets its value from the Yahoo gold or silver price, as other metals do. A precious-metals Asset can also keep its purchase date, its cost and its sold price, and its `closedOn` date is the date it was sold.

**Why.** The spec already split precious metals by the investable flag (investable metals are Commodities, the others are jewelry), and the first user's loaded file follows that split. A new kind would need a migration that guesses which metals Assets are jewelry, and would add a second way to say the same thing.

**Considered options.**

- A new Asset kind `jewelry`: rejected. It needs a guess in the migration and a new rule in every place that sorts by kind (breakdowns, after tax, metals prices), for no new behavior.
- A separate `isJewelry` flag beside `investable`: rejected. Jewelry that counts as investable has no meaning in this app, so the two flags would always be opposite.
- One "jewelry collection" Asset that holds a list of pieces: rejected. Each piece has its own weight, purity, cost and sale, and the app already keeps one value and one history per Asset.

**Consequences.**

- Turning the investable flag on moves an item from the Jewelry section to the Assets list, and from "Other" to "Commodities" in the breakdowns. The form says this beside the checkbox.
- A sold item is a closed Asset. It shows in the Jewelry section with its sold price and net, not in the closed Assets list.
- The purchase date also starts the priced value of a weighed item: before it, the item falls back to its typed Valuations (usually none, so 0).
