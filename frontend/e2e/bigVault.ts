import type { Transaction, VaultPayload } from '../app/types/vault'
import { recalculateDerivedDataFromTransactions } from '../app/utils/ledger'
import { addDays, todayISO } from '../app/utils/netWorth'
import { BUY, SELL, cryptoAccount, cryptoTx } from '../test/helpers/crypto'
import { buy, deposit, sell, stockAccount, stockPayload } from '../test/helpers/stock'

const STOCKS = 40
const COINS = 20
const RECORDS = 5000
const YEARS = 7

const cents = (value: number): number => Math.round(value * 100) / 100

/** Always the same numbers, so two runs measure the same file. */
function numbers(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648
    return state / 2147483648
  }
}

/** A made-up file of about 14 MB: 5,000 records, 60 symbols, and 7 years of prices with every field that older versions saved. */
export function bigVault(): VaultPayload {
  const today = todayISO()
  const first = addDays(today, -365 * YEARS)
  const next = numbers(7)
  const stocks = Array.from({ length: STOCKS }, (_, i) => `SYM${String(i).padStart(2, '0')}`)
  const coins = Array.from({ length: COINS }, (_, i) => `CN${String(i).padStart(2, '0')}`)

  const priceHistory: VaultPayload['priceHistory'] = {}
  for (const symbol of [...stocks, ...coins.map((coin) => `${coin}-USD`)]) {
    let close = 20 + next() * 200
    const isCoin = symbol.endsWith('-USD')
    priceHistory[symbol] = Array.from({ length: 365 * YEARS - 7 }, (_, day) => addDays(first, day))
      .filter((date) => isCoin || ![0, 6].includes(new Date(date).getUTCDay()))
      .map((date) => {
        close = Math.max(1, close * (0.985 + next() * 0.0305))
        return {
          date,
          open: cents(close * 0.99),
          high: cents(close * 1.01),
          low: cents(close * 0.98),
          close: cents(close),
          volume: Math.floor(next() * 1e8),
        } as never
      })
  }

  const records: Transaction[] = [deposit(5_000_000, first), deposit(5_000_000, first, { accountId: 'acc2' })]
  const shares = new Map<string, number>()
  for (let i = 0; records.length < RECORDS; i++) {
    const date = addDays(first, Math.floor((i / RECORDS) * (365 * YEARS - 10)))
    const isCoin = i % 3 === 0
    const symbol = isCoin ? coins[i % COINS]! : stocks[i % STOCKS]!
    const accountId = isCoin ? `w${1 + (i % 2)}` : `acc${1 + (i % 2)}`
    const key = `${accountId} ${symbol}`
    const held = shares.get(key) ?? 0
    const price = Math.round((20 + next() * 200) * 100) / 100
    const isSale = held > 5 && next() > 0.6
    const quantity = isSale ? 2 : 5
    shares.set(key, held + (isSale ? -quantity : quantity))
    if (isCoin) records.push(cryptoTx({ accountId, type: isSale ? SELL : BUY, symbol, quantity, price, date: `${date}T12:00:00` }))
    else records.push((isSale ? sell : buy)(quantity, price, date, { accountId, symbol }))
  }

  const payload = stockPayload(records, {
    schemaVersion: 9,
    assets: [stockAccount('acc1'), stockAccount('acc2'), cryptoAccount('w1'), cryptoAccount('w2')],
    priceHistory,
  })
  recalculateDerivedDataFromTransactions(payload)
  return payload
}

/** The closes of the last month for each symbol of the file, as the Worker answers them. */
export function freshPrices(payload: VaultPayload): Record<string, Array<{ date: string; close: number }>> {
  const today = todayISO()
  return Object.fromEntries(
    Object.entries(payload.priceHistory).map(([symbol, points]) => {
      const saved = points.filter((point) => point.date >= addDays(today, -31))
      const last = saved.at(-1)?.close ?? 100
      const days = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6))
      const added = days.filter((date) => date > (saved.at(-1)?.date ?? '')).map((date) => ({ date, close: last * 1.01 }))
      return [symbol, [...saved.map(({ date, close }) => ({ date, close })), ...added]]
    }),
  )
}
