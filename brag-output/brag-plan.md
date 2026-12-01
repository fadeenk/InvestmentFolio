# iFolio — brag plan

## What it is

iFolio is a private portfolio tracker that runs in your browser and keeps every account, position, tax lot and dividend in an AES-256-GCM encrypted vault file on your own device. No server ever sees the data.

- **For:** individual investors with several accounts (brokerage, Roth, IRA, 401(k), HSA, cash) who want one view of everything without handing their data to an aggregator.
- **What sets it apart:** it's zero-knowledge. You unlock the vault with a passphrase (PBKDF2-SHA256, 600,000 iterations), and everything is decrypted only in memory. Lock it and the data is cleared.
- **Best claim:** a portfolio tracker that can't see your portfolio.
- **Visual hook:** the app's own terminal vault card (`vault@iFolio:~$`), shown with a passphrase being typed and "Decrypting key…", then a dashboard full of data.
- **Share caption:** "A portfolio tracker that can't see your portfolio."

## Angle

The paradox hook (it can't see your portfolio), followed by a lot of real UI and data. The real app runs with a large fictional vault: 6 accounts, about 1,900 transactions over almost five years, about 30 open positions and four years of income. The video is bookended by the vault: it opens with an unlock and ends with a lock.

## Tone

`default` with a polished, terminal finish. It's clean and confident, moves on the beat, and keeps one emerald accent. Dark theme, which the design system calls a full citizen, with its neon terminal ramp.

## Visual identity (from `frontend/DESIGN.md` / `main.css`)

- Ink background `#0f1117`, raised `#1a1d27`, hairline `#2d3140`, text `#e8eaed`, muted `#9aa0a6`
- Single accent: emerald `#00c853` / `#00e676`
- Public Sans for prose, JetBrains Mono for numbers and terminal lines
- Squared 2px corners and hairline borders. The only extra framing is a thin window frame on a deep-ink backdrop with a faint emerald glow.

## Build approach

- The real Nuxt app runs from the dev server in headless Chromium. It is not rebuilt. ApexCharts animations, the sidebar hover, the page transitions and the vault spinner are all the app's own.
- A virtual clock (Date, performance.now, timers, rAF and CSS animations frozen through CDP) makes every frame a pure function of time.
- The vault unlock really happens. A real `.iFolio` file encrypted with the app's format is decrypted by the app's own code. The file handle is stubbed, and the market-data worker is mocked so nothing goes over the network.
- Captions, camera moves and the cursor are drawn in an overlay layer inside the same page.

## Privacy

All portfolio data is **fictional**: generated account names ("Brokerage", "Roth IRA"…), fake account numbers, and synthetic price histories for public tickers. Transaction counts and amounts are demo data, so no captions quote them. No real user data, secrets or internal hosts appear. The public URL `ifolio.mrkannah.com` comes from the deploy workflow.

## Storyboard (23.0s, 1920×1080, 30fps, 120 BPM; scene cuts land on beats)

| #   | Time      | Scene                 | On screen                                                                                                                                                                                                                                       | Caption                                                                                                                |
| --- | --------- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| 1   | 0.0–4.0   | **Hook: locked**      | Close on the real vault terminal card (right of center). The cursor clicks the passphrase field, 16 masked characters type in, the cursor clicks **Unlock**, and the real "Decrypting key…" spinner runs.                                       | Left, large: "A portfolio tracker / that **can't see** / your portfolio."                                              |
| 2   | 4.0–8.0   | **Reveal: dashboard** | The dashboard lands on the downbeat. The camera starts tight on Total Value and pulls back while the charts draw in, then the app settles into a framed window and scrolls through the charts. The cursor glides to the sidebar, which expands. | Kicker `iFolio` + "Every account. One encrypted vault."                                                                |
| 3   | 8.0–11.5  | **Positions**         | Open-positions table (about 30 rows) with live-priced value, unrealized and day G/L, and holding periods. It scrolls through the rows.                                                                                                          | "Gains, losses and holding periods for every position."                                                                |
| 4   | 11.5–15.0 | **Transactions**      | A ledger of about 1,900 rows. The cursor types `NVDA` into the symbol filter and the table narrows with each keystroke.                                                                                                                         | "Years of trades. Filter them as you type."                                                                            |
| 5   | 15.0–18.0 | **Income**            | Income totals, then a fast scroll past income-by-security that lands on the 12-month dividend and interest calendar.                                                                                                                            | "Every dividend and interest payment, month by month."                                                                 |
| 6   | 18.0–23.0 | **Lock + end card**   | The cursor clicks the lock icon, the data vanishes and the vault card returns. End card: vault icon, **iFolio**, the tagline, the URL.                                                                                                          | "Lock it. Gone from memory." → "iFolio / Private portfolio tracker — all data encrypted at rest / ifolio.mrkannah.com" |

## Sound

A 120 BPM minimal electronic cue in A minor. It opens on a sparse pad, with soft key ticks for the typing that are filtered into the same space. A riser runs under "Decrypting key…" into a sub-boom and Am(add9) stab right on the reveal. A groove of soft kick, hats, root bass and pluck arpeggio carries the data scenes. Navigation clicks are quiet, pitched ticks. At the lock the drums drop out and a low thunk lands on A, and the pad resolves under the end card.
