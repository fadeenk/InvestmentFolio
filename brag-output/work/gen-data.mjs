// Generates a fictional, deterministic iFolio vault payload (accounts + transactions + price history).
// Every number here is synthetic demo data.
import { writeFileSync } from 'node:fs'

let seed = 20261020
function rnd() {
  seed |= 0
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
function gauss() {
  const u = Math.max(1e-9, rnd())
  const v = rnd()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}
const r2 = (x) => Math.round(x * 100) / 100
const r3 = (x) => Math.round(x * 1000) / 1000

// ── Business days ────────────────────────────────────────────────
const START = '2022-01-03'
const END = '2026-10-20'
const days = []
for (let d = new Date(START + 'T00:00:00Z'); d <= new Date(END + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1)) {
  const wd = d.getUTCDay()
  if (wd !== 0 && wd !== 6) days.push(d.toISOString().slice(0, 10))
}
const dayIndex = new Map(days.map((d, i) => [d, i]))
function onOrAfter(date) {
  for (let d = new Date(date + 'T00:00:00Z'); ; d.setUTCDate(d.getUTCDate() + 1)) {
    const s = d.toISOString().slice(0, 10)
    if (dayIndex.has(s)) return s
    if (s > END) return null
  }
}

// ── Market factor with designed regimes ──────────────────────────
const regimes = [
  ['2022-10-14', -0.0009],
  ['2023-07-31', 0.001],
  ['2023-10-27', -0.0012],
  ['2024-07-16', 0.0013],
  ['2024-08-05', -0.004],
  ['2025-02-19', 0.0008],
  ['2025-04-08', -0.004],
  ['2025-12-31', 0.0013],
  ['2026-05-29', 0.0004],
  ['2026-07-24', 0.0016],
  ['2026-08-07', -0.0035],
  ['2026-10-20', 0.0026],
]
const mkt = days.map((d, i) => {
  const drift = regimes.find(([until]) => d <= until)[1]
  if (i === days.length - 1) return 0.0062 // a green day for "today"
  return drift + gauss() * (d >= '2026-05-01' ? 0.0058 : 0.0072)
})

// ── Securities (fictional prices for public tickers) ─────────────
// type: Stock | ETF | Mutual Fund | Bond | Crypto | Cash Equivalent
const SEC = {
  VTI: { type: 'ETF', desc: 'VANGUARD TOTAL STOCK MARKET ETF', end: 331.2, beta: 1, vol: 0.003, y: 0.013, f: 'Q' },
  VXUS: { type: 'ETF', desc: 'VANGUARD TOTAL INTL STOCK ETF', end: 71.85, beta: 0.8, vol: 0.005, y: 0.03, f: 'Q' },
  SCHD: { type: 'ETF', desc: 'SCHWAB US DIVIDEND EQUITY ETF', end: 28.4, beta: 0.7, vol: 0.005, y: 0.036, f: 'Q' },
  AAPL: { type: 'Stock', desc: 'APPLE INC', end: 252.3, beta: 1.1, vol: 0.012, y: 0.0045, f: 'Q' },
  MSFT: { type: 'Stock', desc: 'MICROSOFT CORP', end: 512.6, beta: 1.1, vol: 0.011, y: 0.007, f: 'Q' },
  NVDA: { type: 'Stock', desc: 'NVIDIA CORP', end: 183.4, beta: 1.6, vol: 0.02, y: 0.0003, f: 'Q', idio: 0.0011 },
  GOOGL: { type: 'Stock', desc: 'ALPHABET INC CL A', end: 246.1, beta: 1.1, vol: 0.013, y: 0.004, f: 'Q' },
  AMZN: { type: 'Stock', desc: 'AMAZON.COM INC', end: 219.8, beta: 1.2, vol: 0.014, y: 0, f: 'Q' },
  COST: { type: 'Stock', desc: 'COSTCO WHOLESALE CORP', end: 918.4, beta: 0.8, vol: 0.009, y: 0.0055, f: 'Q' },
  JNJ: { type: 'Stock', desc: 'JOHNSON & JOHNSON', end: 186.2, beta: 0.5, vol: 0.008, y: 0.028, f: 'Q' },
  KO: { type: 'Stock', desc: 'COCA-COLA CO', end: 68.9, beta: 0.5, vol: 0.007, y: 0.03, f: 'Q' },
  O: { type: 'Stock', desc: 'REALTY INCOME CORP', end: 58.7, beta: 0.6, vol: 0.009, y: 0.055, f: 'M' },
  INTC: { type: 'Stock', desc: 'INTEL CORP', end: 24.1, beta: 1.1, vol: 0.016, y: 0.02, f: 'Q', idio: -0.0012 },
  DIS: { type: 'Stock', desc: 'WALT DISNEY CO', end: 112.4, beta: 1, vol: 0.013, y: 0, f: 'Q' },
  PYPL: { type: 'Stock', desc: 'PAYPAL HOLDINGS INC', end: 66.3, beta: 1.2, vol: 0.017, y: 0, f: 'Q', idio: -0.0004 },
  'BTC-USD': { type: 'Crypto', desc: 'BITCOIN USD', end: 108450, beta: 1.3, vol: 0.026, y: 0, f: 'Q', idio: 0.0006 },
  SWVXX: { type: 'Cash Equivalent', desc: 'SCHWAB VALUE ADVANTAGE MONEY FUND', end: 1, y: 0.042, f: 'M' },
  VOO: { type: 'ETF', desc: 'VANGUARD S&P 500 ETF', end: 612.4, beta: 1, vol: 0.0025, y: 0.012, f: 'Q' },
  QQQ: { type: 'ETF', desc: 'INVESCO QQQ TRUST', end: 598.1, beta: 1.25, vol: 0.005, y: 0.0055, f: 'Q' },
  AVUV: { type: 'ETF', desc: 'AVANTIS US SMALL CAP VALUE ETF', end: 99.3, beta: 1.1, vol: 0.007, y: 0.016, f: 'Q' },
  VNQ: { type: 'ETF', desc: 'VANGUARD REAL ESTATE ETF', end: 92.1, beta: 0.8, vol: 0.008, y: 0.038, f: 'Q' },
  BND: { type: 'Bond', desc: 'VANGUARD TOTAL BOND MARKET ETF', end: 74.2, beta: 0.05, vol: 0.0028, y: 0.037, f: 'M' },
  VTIAX: { type: 'Mutual Fund', desc: 'VANGUARD TOTAL INTL STOCK IDX ADM', end: 41.3, beta: 0.8, vol: 0.005, y: 0.03, f: 'Q' },
  FXAIX: { type: 'Mutual Fund', desc: 'FIDELITY 500 INDEX FUND', end: 231.5, beta: 1, vol: 0.0025, y: 0.012, f: 'Q' },
  VBTLX: { type: 'Bond', desc: 'VANGUARD TOTAL BOND MKT IDX ADM', end: 9.85, beta: 0.05, vol: 0.0026, y: 0.038, f: 'M' },
  FSPSX: { type: 'Mutual Fund', desc: 'FIDELITY INTL INDEX FUND', end: 54.2, beta: 0.8, vol: 0.005, y: 0.028, f: 'A' },
  FSMDX: { type: 'Mutual Fund', desc: 'FIDELITY MID CAP INDEX FUND', end: 36.4, beta: 1.05, vol: 0.005, y: 0.012, f: 'Q' },
  FXNAX: { type: 'Bond', desc: 'FIDELITY US BOND INDEX FUND', end: 10.62, beta: 0.05, vol: 0.0025, y: 0.036, f: 'M' },
  FZROX: { type: 'Mutual Fund', desc: 'FIDELITY ZERO TOTAL MARKET INDEX', end: 22.8, beta: 1, vol: 0.003, y: 0.011, f: 'A' },
  FZILX: { type: 'Mutual Fund', desc: 'FIDELITY ZERO INTL INDEX FUND', end: 15.6, beta: 0.8, vol: 0.005, y: 0.026, f: 'A' },
  FDRXX: { type: 'Cash Equivalent', desc: 'FIDELITY GOVERNMENT CASH RESERVES', end: 1, y: 0.041, f: 'M' },
}

const prices = {}
for (const [sym, s] of Object.entries(SEC)) {
  if (s.type === 'Cash Equivalent') {
    prices[sym] = days.map(() => 1)
    continue
  }
  const logs = [0]
  for (let i = 1; i < days.length; i++) {
    const r = s.beta * mkt[i] + (s.idio ?? 0) + gauss() * s.vol
    logs.push(logs[i - 1] + (i === days.length - 1 ? Math.max(r, 0.002 * s.beta) : r))
  }
  const k = s.end / Math.exp(logs[logs.length - 1])
  prices[sym] = logs.map((l) => (sym === 'BTC-USD' ? Math.round(k * Math.exp(l)) : r2(k * Math.exp(l))))
}
const px = (sym, date) => prices[sym][dayIndex.get(date)]

// ── Accounts ─────────────────────────────────────────────────────
const accounts = [
  { id: 'acct-brk', bank: 'OTHER', type: 'BROKERAGE', displayName: 'Brokerage', accountNumber: 'DEMO-0000-4821' },
  { id: 'acct-roth', bank: 'OTHER', type: 'ROTH', displayName: 'Roth IRA', accountNumber: 'DEMO-0000-7716' },
  { id: 'acct-ira', bank: 'OTHER', type: 'TRADITIONAL', displayName: 'Rollover IRA', accountNumber: 'DEMO-0000-3390' },
  { id: 'acct-401k', bank: 'OTHER', type: 'TRADITIONAL 401K', displayName: '401(k)', accountNumber: 'DEMO-0000-1184' },
  { id: 'acct-hsa', bank: 'OTHER', type: 'HSA', displayName: 'HSA', accountNumber: 'DEMO-0000-5502' },
  { id: 'acct-cash', bank: 'OTHER', type: 'CASH ONLY', displayName: 'High-Yield Cash', accountNumber: 'DEMO-0000-9067' },
].map((a) => ({ ...a, currentBalance: 0, cashBalance: 0, lastUpdatedAt: '2026-10-20T15:02:11.000Z', balanceHistory: [] }))

// ── Transactions ─────────────────────────────────────────────────
const txs = []
const held = new Map() // acct::sym -> qty
let txn = 0
function push(t) {
  txn++
  const id = `tx-${String(txn).padStart(5, '0')}`
  txs.push({
    id,
    externalId: `csv-${id}`,
    accountId: t.acct,
    type: t.type,
    assetType: t.sym ? SEC[t.sym]?.type ?? 'Cash' : 'Cash',
    symbol: t.sym ?? '',
    description: t.desc ?? (t.sym ? SEC[t.sym].desc : ''),
    quantity: t.qty ?? null,
    price: t.price,
    date: t.date,
    fees: 0,
    importSource: 'CSV_IMPORT',
    importedAt: '2026-10-20T15:02:11.000Z',
    notes: null,
    matchedLotIds: [],
  })
}
function deposit(acct, date, amount, type = 'DEPOSIT', desc = 'ELECTRONIC FUNDS TRANSFER') {
  date = onOrAfter(date)
  if (!date) return
  push({ acct, type, date, price: r2(amount), desc })
}
function buy(acct, date, sym, dollars, whole = false) {
  date = onOrAfter(date)
  if (!date) return
  const p = px(sym, date)
  let qty = whole ? Math.max(1, Math.floor(dollars / p)) : r3(dollars / p)
  if (sym === 'BTC-USD') qty = Math.round((dollars / p) * 10000) / 10000
  if (qty <= 0) return
  push({ acct, type: 'Buy', sym, date, qty, price: p })
  held.set(`${acct}::${sym}`, r3((held.get(`${acct}::${sym}`) ?? 0) + qty))
}
function sell(acct, date, sym, qty /* 'all' or number */) {
  date = onOrAfter(date)
  const key = `${acct}::${sym}`
  const have = held.get(key) ?? 0
  const q = qty === 'all' ? have : Math.min(qty, have)
  if (q <= 0) return
  push({ acct, type: 'Sell', sym, date, qty: q, price: px(sym, date) })
  held.set(key, r3(have - q))
}

// Event queue so dividends see holdings in date order
const events = []
const at = (date, fn) => events.push({ date: onOrAfter(date) ?? '9999', fn })

// Brokerage
at('2022-01-05', () => {
  deposit('acct-brk', '2022-01-05', 40000)
  for (const [s, d] of [['VTI', 9000], ['VXUS', 5000], ['AAPL', 4000], ['MSFT', 4000], ['INTC', 3000], ['DIS', 3000], ['KO', 3000], ['JNJ', 3000], ['COST', 3500]]) buy('acct-brk', '2022-01-06', s, d, SEC[s].type === 'Stock')
})
const rotation = ['VTI', 'NVDA', 'VXUS', 'AAPL', 'SCHD', 'MSFT', 'GOOGL', 'VTI', 'AMZN', 'O', 'COST', 'JNJ', 'KO', 'SCHD']
let rot = 0
for (let y = 2022; y <= 2026; y++) {
  for (let m = 1; m <= 12; m++) {
    const d = `${y}-${String(m).padStart(2, '0')}-16`
    if (d > END || (y === 2022 && m === 1)) continue
    at(d, () => {
      deposit('acct-brk', d, 2500)
      for (let k = 0; k < 2; k++) {
        const s = rotation[rot++ % rotation.length]
        buy('acct-brk', `${y}-${String(m).padStart(2, '0')}-17`, s, 1200, SEC[s].type === 'Stock' && SEC[s].end < 400)
      }
    })
  }
}
at('2023-01-12', () => buy('acct-brk', '2023-01-12', 'BTC-USD', 3000))
at('2024-03-05', () => buy('acct-brk', '2024-03-05', 'BTC-USD', 2000))
at('2025-04-07', () => buy('acct-brk', '2025-04-07', 'BTC-USD', 2500))
at('2023-06-01', () => { deposit('acct-brk', '2023-06-01', 8000); buy('acct-brk', '2023-06-02', 'SWVXX', 8000) })
at('2023-08-14', () => sell('acct-brk', '2023-08-14', 'INTC', 'all'))
at('2024-11-15', () => sell('acct-brk', '2024-11-15', 'DIS', 'all'))
at('2025-02-03', () => { deposit('acct-brk', '2025-02-03', 4000); buy('acct-brk', '2025-02-04', 'PYPL', 4000, true) })
at('2026-02-17', () => sell('acct-brk', '2026-02-17', 'PYPL', 'all'))
at('2026-03-16', () => sell('acct-brk', '2026-03-16', 'AAPL', 8))
at('2026-06-09', () => sell('acct-brk', '2026-06-09', 'NVDA', 15))
at('2026-09-14', () => sell('acct-brk', '2026-09-14', 'COST', 2))

// Roth IRA
at('2022-01-10', () => {
  deposit('acct-roth', '2022-01-10', 24000, 'TRANSFER_IN', 'ACCOUNT TRANSFER IN')
  for (const [s, w] of [['VOO', 0.4], ['QQQ', 0.25], ['AVUV', 0.15], ['VNQ', 0.1], ['SCHD', 0.1]]) buy('acct-roth', '2022-01-11', s, 24000 * w)
})
for (const [y, amt] of [[2023, 6500], [2024, 7000], [2025, 7000], [2026, 7500]]) {
  at(`${y}-01-06`, () => {
    deposit('acct-roth', `${y}-01-06`, amt, 'DEPOSIT', 'IRA CONTRIBUTION ' + y)
    for (const [s, w] of [['VOO', 0.4], ['QQQ', 0.25], ['AVUV', 0.15], ['VNQ', 0.1], ['SCHD', 0.1]]) buy('acct-roth', `${y}-01-07`, s, amt * w)
  })
}

// Rollover IRA
at('2022-03-14', () => {
  deposit('acct-ira', '2022-03-14', 92000, 'TRANSFER_IN', '401K ROLLOVER')
  for (const [s, w] of [['BND', 0.3], ['VTIAX', 0.25], ['FXAIX', 0.4], ['VBTLX', 0.05]]) buy('acct-ira', '2022-03-15', s, 92000 * w)
})
at('2024-05-13', () => buy('acct-ira', '2024-05-13', 'FXAIX', 6500))
at('2025-05-12', () => buy('acct-ira', '2025-05-12', 'VTIAX', 5200))

// 401(k): biweekly contributions
for (let d = new Date('2022-01-14T00:00:00Z'); d.toISOString().slice(0, 10) <= END; d.setUTCDate(d.getUTCDate() + 14)) {
  const ds = d.toISOString().slice(0, 10)
  at(ds, () => {
    deposit('acct-401k', ds, 1240, 'DEPOSIT', 'EMPLOYEE + EMPLOYER CONTRIBUTION')
    for (const [s, w] of [['FXAIX', 0.6], ['FSPSX', 0.2], ['FSMDX', 0.1], ['FXNAX', 0.1]]) buy('acct-401k', ds, s, 1240 * w)
  })
}

// HSA
at('2022-02-01', () => { deposit('acct-hsa', '2022-02-01', 2000, 'TRANSFER_IN', 'HSA TRANSFER IN'); buy('acct-hsa', '2022-02-01', 'FDRXX', 2000) })
for (let y = 2022; y <= 2026; y++) {
  for (let m = 1; m <= 12; m++) {
    const d = `${y}-${String(m).padStart(2, '0')}-03`
    if (d > END) continue
    at(d, () => {
      deposit('acct-hsa', d, 350, 'DEPOSIT', 'PAYROLL HSA CONTRIBUTION')
      buy('acct-hsa', d, 'FZROX', 210)
      buy('acct-hsa', d, 'FZILX', 90)
    })
  }
}
at('2023-05-22', () => deposit('acct-hsa', '2023-05-22', 180, 'WITHDRAWAL', 'QUALIFIED MEDICAL EXPENSE'))
at('2024-09-10', () => deposit('acct-hsa', '2024-09-10', 420, 'WITHDRAWAL', 'QUALIFIED MEDICAL EXPENSE'))
at('2025-11-18', () => deposit('acct-hsa', '2025-11-18', 95, 'WITHDRAWAL', 'QUALIFIED MEDICAL EXPENSE'))

// High-yield cash
let cashBal = 0
const rateFor = (d) => (d < '2022-06-01' ? 0.006 : d < '2022-12-01' ? 0.021 : d < '2023-06-01' ? 0.036 : d < '2024-09-01' ? 0.043 : d < '2025-06-01' ? 0.039 : 0.036)
at('2022-01-03', () => { deposit('acct-cash', '2022-01-03', 18000); cashBal += 18000 })
for (let y = 2022; y <= 2026; y++) {
  for (let m = 1; m <= 12; m++) {
    const dd = `${y}-${String(m).padStart(2, '0')}-`
    if (dd + '28' > END) continue
    at(dd + '05', () => { deposit('acct-cash', dd + '05', 500); cashBal += 500 })
    at(dd + '28', () => {
      const amt = r2((cashBal * rateFor(dd + '28')) / 12)
      push({ acct: 'acct-cash', type: 'Interest', date: onOrAfter(dd + '28'), price: amt, desc: 'INTEREST PAID' })
      cashBal += amt
    })
  }
}
at('2023-09-12', () => { deposit('acct-cash', '2023-09-12', 6000, 'WITHDRAWAL', 'ELECTRONIC FUNDS TRANSFER'); cashBal -= 6000 })
at('2025-03-03', () => { deposit('acct-cash', '2025-03-03', 4500, 'WITHDRAWAL', 'ELECTRONIC FUNDS TRANSFER'); cashBal -= 4500 })

// Dividends: generated from holdings at pay date
function payDividends(date) {
  const m = Number(date.slice(5, 7))
  for (const [key, qty] of held) {
    if (qty <= 0) continue
    const [acct, sym] = key.split('::')
    const s = SEC[sym]
    if (!s.y) continue
    const isQ = s.f === 'Q' && [3, 6, 9, 12].includes(m)
    const isM = s.f === 'M'
    const isA = s.f === 'A' && m === 12
    if (!isQ && !isM && !isA) continue
    const per = s.f === 'M' ? 12 : s.f === 'Q' ? 4 : 1
    const amt = r2((qty * px(sym, date) * s.y) / per)
    if (amt < 0.01) continue
    push({ acct, type: 'Dividend', sym, date, price: amt, desc: s.type === 'Cash Equivalent' ? 'MONEY MARKET DIVIDEND' : 'QUALIFIED DIVIDEND' })
  }
}
for (let y = 2022; y <= 2026; y++) {
  for (let m = 1; m <= 12; m++) {
    const d = onOrAfter(`${y}-${String(m).padStart(2, '0')}-24`)
    if (!d || d > END) continue
    at(d, () => payDividends(d))
  }
}

events.sort((a, b) => a.date.localeCompare(b.date))
for (const e of events) if (e.date !== '9999') e.fn()

// ── Price history payload ────────────────────────────────────────
const priceHistory = {}
for (const sym of Object.keys(SEC)) {
  if (SEC[sym].type === 'Cash Equivalent') continue
  priceHistory[sym] = days.map((d, i) => ({ date: d, close: prices[sym][i] }))
}
const quotes = {}
for (const sym of Object.keys(SEC)) {
  const p = prices[sym]
  quotes[sym] = { price: p[p.length - 1], previousClose: p[p.length - 2] }
}

const payload = {
  schemaVersion: 1,
  createdAt: '2022-01-03T17:20:00.000Z',
  lastSyncedAt: '2026-10-20T15:02:11.000Z',
  accounts,
  transactions: txs,
  positions: [],
  taxLots: [],
  closedLots: [],
  dividends: [],
  priceHistory,
  lastSyncSummary: {
    startedAt: '2026-10-20T15:02:04.000Z',
    completedAt: '2026-10-20T15:02:11.000Z',
    accountsSynced: 6,
    transactionsAdded: txs.length,
    positionsUpdated: 0,
    deduplicatedCount: 0,
    errors: [],
  },
  googleSheetsClientId: '',
  metadata: {
    displayPreferences: {
      theme: 'dark',
      currencyFormat: 'USD',
      dateFormat: 'MM/DD/YYYY',
      defaultAccountFilter: null,
      defaultCostBasisMethod: 'FIFO',
      defaultTimeRange: 'YTD',
    },
    costBasisMethodByAccount: {},
    lastSavedAt: '2026-10-20T15:02:13.000Z',
  },
}

writeFileSync(new URL('./seed-payload.json', import.meta.url), JSON.stringify(payload))
writeFileSync(new URL('./quotes.json', import.meta.url), JSON.stringify(quotes))
const byType = {}
for (const t of txs) byType[t.type] = (byType[t.type] ?? 0) + 1
console.log('transactions', txs.length, byType)
console.log('open holdings', [...held].filter(([, q]) => q > 0).length)
console.log('ends', Object.fromEntries(Object.entries(quotes).map(([k, v]) => [k, v.price])))
