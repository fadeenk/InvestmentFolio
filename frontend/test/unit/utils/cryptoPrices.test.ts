import { describe, expect, it } from 'vitest'
import { OLD_PRICE_DAYS, buildPriceLookup, yahooSymbolFor } from '~/utils/cryptoPrices'
import { BUY, IN, cryptoPayload, cryptoTx } from '../../helpers/crypto'

const TODAY = '2024-06-30'

describe('crypto prices', () => {
  it('gives the Yahoo close of the day only when it is at most 3 days old', () => {
    const lookup = buildPriceLookup(cryptoPayload({ priceHistory: { 'ABC-USD': [{ date: '2024-06-10', close: 5 }] } }), TODAY)

    expect(lookup.yahooOn('ABC', '2024-06-10')).toBe(5)
    expect(lookup.yahooOn('abc', '2024-06-13')).toBe(5)
    expect(lookup.yahooOn('ABC', '2024-06-14')).toBe(0)
    expect(lookup.yahooOn('ABC', '2024-06-09')).toBe(0)
  })

  it('gives no Yahoo price of the day from the prices of the own trades', () => {
    const lookup = buildPriceLookup(
      cryptoPayload({ transactions: [cryptoTx({ accountId: 'w1', type: BUY, symbol: 'ABC', quantity: 1, price: 7, date: '2024-06-10T12:00:00' })] }),
      TODAY,
    )

    expect(lookup.priceOn('ABC', '2024-06-10')).toBe(7)
    expect(lookup.yahooOn('ABC', '2024-06-10')).toBe(0)
  })

  it('names the Yahoo symbol of a coin', () => {
    expect(yahooSymbolFor('btc')).toBe('BTC-USD')
  })

  it('takes the newest Yahoo close on or before the date', () => {
    const lookup = buildPriceLookup(
      cryptoPayload({
        priceHistory: {
          'BTC-USD': [
            { date: '2024-06-01', close: 100 },
            { date: '2024-06-10', close: 200 },
          ],
        },
      }),
      TODAY,
    )

    expect(lookup.priceOn('BTC', '2024-06-05')).toBe(100)
    expect(lookup.priceOn('btc', '2024-06-10')).toBe(200)
    expect(lookup.priceOn('BTC', '2024-05-31')).toBe(0)
  })

  it('uses the prices of the own trades for a coin Yahoo does not list', () => {
    const lookup = buildPriceLookup(
      cryptoPayload({
        transactions: [
          cryptoTx({ accountId: 'w1', type: BUY, symbol: 'OBSCURE', quantity: 1, price: 2, date: '2024-06-20T12:00:00' }),
          cryptoTx({ accountId: 'w1', type: BUY, symbol: 'OBSCURE', quantity: 1, price: 4, date: '2024-06-25T12:00:00' }),
        ],
      }),
      TODAY,
    )

    expect(lookup.info('OBSCURE')).toMatchObject({ price: 4, asOf: '2024-06-25', source: 'trades', isOld: false })
    expect(lookup.priceOn('OBSCURE', '2024-06-21')).toBe(2)
  })

  it('does not take a transfer price as a trade price', () => {
    const lookup = buildPriceLookup(
      cryptoPayload({ transactions: [cryptoTx({ accountId: 'w1', type: IN, symbol: 'OBSCURE', quantity: 1, price: 9, date: '2024-06-25T12:00:00' })] }),
      TODAY,
    )

    expect(lookup.info('OBSCURE').source).toBe('none')
  })

  it('ignores the trades of accounts that are not crypto accounts', () => {
    const lookup = buildPriceLookup(
      cryptoPayload({ transactions: [cryptoTx({ accountId: 'gone', type: BUY, symbol: 'OBSCURE', quantity: 1, price: 9, date: '2024-06-25T12:00:00' })] }),
      TODAY,
    )

    expect(lookup.info('OBSCURE').price).toBe(0)
  })

  it('prefers a newer own trade over an older Yahoo price', () => {
    const lookup = buildPriceLookup(
      cryptoPayload({
        priceHistory: { 'ABC-USD': [{ date: '2023-01-01', close: 1 }] },
        transactions: [cryptoTx({ accountId: 'w1', type: BUY, symbol: 'ABC', quantity: 1, price: 7, date: '2024-06-29T12:00:00' })],
      }),
      TODAY,
    )

    expect(lookup.info('ABC')).toMatchObject({ price: 7, source: 'trades' })
  })

  it('shows "price is old" when the newest price is more than a week old, and keeps that price', () => {
    const fresh = buildPriceLookup(cryptoPayload({ priceHistory: { 'ABC-USD': [{ date: '2024-06-23', close: 5 }] } }), TODAY)
    const old = buildPriceLookup(cryptoPayload({ priceHistory: { 'ABC-USD': [{ date: '2024-06-22', close: 5 }] } }), TODAY)

    expect(OLD_PRICE_DAYS).toBe(7)
    expect(fresh.info('ABC')).toMatchObject({ price: 5, isOld: false })
    expect(old.info('ABC')).toMatchObject({ price: 5, isOld: true, asOf: '2024-06-22' })
  })

  it('prices a worthless coin at 0, but keeps its old prices for history', () => {
    const lookup = buildPriceLookup(cryptoPayload({ worthlessCoins: ['ABC'], priceHistory: { 'ABC-USD': [{ date: '2024-06-23', close: 5 }] } }), TODAY)

    expect(lookup.info('ABC')).toMatchObject({ price: 0, worthless: true, isOld: false })
    expect(lookup.priceOn('ABC', '2024-06-24')).toBe(5)
  })

  it('reports no price for an unknown coin', () => {
    const lookup = buildPriceLookup(cryptoPayload(), TODAY)

    expect(lookup.info('NOPE')).toEqual({ price: 0, asOf: null, source: 'none', isOld: false, worthless: false })
  })

  it('skips Yahoo points with no close', () => {
    const lookup = buildPriceLookup(
      cryptoPayload({ priceHistory: { 'ABC-USD': [{ date: '2024-06-23', close: 5 }, { date: '2024-06-25' }, { date: '2024-06-26', close: 0 }] } }),
      TODAY,
    )

    expect(lookup.info('ABC')).toMatchObject({ price: 5, asOf: '2024-06-23' })
  })
})
