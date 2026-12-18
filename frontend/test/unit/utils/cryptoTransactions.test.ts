import { describe, expect, it } from 'vitest'
import { AssetType, ImportSource, TransactionType } from '~/types/enums'
import {
  applyMarketPrices,
  autoLinkTransfers,
  buildCoinbaseTransactions,
  buildEtherscanTransactions,
  isMappedCoinbaseType,
  needsMarketPrice,
  scaleDecimals,
  toLocalDateTime,
} from '~/utils/cryptoTransactions'
import type { CoinbaseTransactionRecord, EtherscanInternalTx, EtherscanNormalTx, EtherscanTokenTx } from '~/utils/cryptoTransactions'
import { IN, OUT, cryptoTx } from '../../helpers/crypto'

const WALLETS = new Set(['w1', 'w2'])

describe('autoLinkTransfers', () => {
  it('pairs a transfer out with the matching transfer in of another wallet', () => {
    const out = cryptoTx({ accountId: 'w1', type: OUT, symbol: 'BTC', quantity: 1, price: 30000, date: '2024-03-01T12:00:00' })
    const arrive = cryptoTx({ accountId: 'w2', type: IN, symbol: 'BTC', quantity: 0.9995, price: 30000, date: '2024-03-01T12:20:00' })

    const pairs = autoLinkTransfers([out, arrive], WALLETS)

    expect(pairs).toBe(1)
    expect(out.linkId).toBeTruthy()
    expect(arrive.linkId).toBe(out.linkId)
  })

  it('does not pair legs of the same wallet, of different coins, or an in leg that is larger', () => {
    const out = cryptoTx({ accountId: 'w1', type: OUT, symbol: 'BTC', quantity: 1, price: 1, date: '2024-03-01T12:00:00' })
    const sameWallet = cryptoTx({ accountId: 'w1', type: IN, symbol: 'BTC', quantity: 1, price: 1, date: '2024-03-01T12:10:00' })
    const otherCoin = cryptoTx({ accountId: 'w2', type: IN, symbol: 'ETH', quantity: 1, price: 1, date: '2024-03-01T12:10:00' })
    const larger = cryptoTx({ accountId: 'w2', type: IN, symbol: 'BTC', quantity: 1.1, price: 1, date: '2024-03-01T12:10:00' })

    expect(autoLinkTransfers([out, sameWallet, otherCoin, larger], WALLETS)).toBe(0)
    expect(out.linkId).toBeNull()
  })

  it('does not pair when the amount shrank by more than 10% or the coins arrive after 3 days', () => {
    const out = cryptoTx({ accountId: 'w1', type: OUT, symbol: 'BTC', quantity: 1, price: 1, date: '2024-03-01T12:00:00' })
    const tooSmall = cryptoTx({ accountId: 'w2', type: IN, symbol: 'BTC', quantity: 0.85, price: 1, date: '2024-03-01T12:10:00' })
    const tooLate = cryptoTx({ accountId: 'w2', type: IN, symbol: 'BTC', quantity: 1, price: 1, date: '2024-03-05T12:00:00' })

    expect(autoLinkTransfers([out, tooSmall, tooLate], WALLETS)).toBe(0)
  })

  it('accepts an in leg that is dated a few minutes before the out leg', () => {
    const out = cryptoTx({ accountId: 'w1', type: OUT, symbol: 'BTC', quantity: 1, price: 1, date: '2024-03-01T12:00:00' })
    const arrive = cryptoTx({ accountId: 'w2', type: IN, symbol: 'BTC', quantity: 1, price: 1, date: '2024-03-01T11:55:00' })

    expect(autoLinkTransfers([out, arrive], WALLETS)).toBe(1)
  })

  it('pairs each leg once and takes the in leg that is closest in time', () => {
    const out1 = cryptoTx({ accountId: 'w1', type: OUT, symbol: 'BTC', quantity: 1, price: 1, date: '2024-03-01T12:00:00' })
    const out2 = cryptoTx({ accountId: 'w1', type: OUT, symbol: 'BTC', quantity: 1, price: 1, date: '2024-03-01T12:30:00' })
    const in1 = cryptoTx({ accountId: 'w2', type: IN, symbol: 'BTC', quantity: 1, price: 1, date: '2024-03-01T12:05:00' })
    const in2 = cryptoTx({ accountId: 'w2', type: IN, symbol: 'BTC', quantity: 1, price: 1, date: '2024-03-01T12:35:00' })

    expect(autoLinkTransfers([out1, out2, in1, in2], WALLETS)).toBe(2)
    expect(in1.linkId).toBe(out1.linkId)
    expect(in2.linkId).toBe(out2.linkId)
    expect(out1.linkId).not.toBe(out2.linkId)
  })

  it('leaves legs that already have a link alone', () => {
    const out = cryptoTx({ accountId: 'w1', type: OUT, symbol: 'BTC', quantity: 1, price: 1, date: '2024-03-01T12:00:00', linkId: 'kept' })
    const arrive = cryptoTx({ accountId: 'w2', type: IN, symbol: 'BTC', quantity: 1, price: 1, date: '2024-03-01T12:10:00' })

    expect(autoLinkTransfers([out, arrive], WALLETS)).toBe(0)
    expect(out.linkId).toBe('kept')
    expect(arrive.linkId).toBeNull()
  })
})

describe('Coinbase records', () => {
  function record(
    partial: Partial<CoinbaseTransactionRecord> & Pick<CoinbaseTransactionRecord, 'id' | 'type'>,
    coin: string,
    amount: string,
    usd: string,
  ): CoinbaseTransactionRecord {
    return {
      status: 'completed',
      amount: { amount, currency: coin },
      native_amount: { amount: usd, currency: 'USD' },
      created_at: '2024-03-10T12:00:00Z',
      ...partial,
    }
  }

  it('turns buys and sells into Buy and Sell at the USD price', () => {
    const { transactions, skipped } = buildCoinbaseTransactions(
      [record({ id: 'cb-1', type: 'buy' }, 'BTC', '0.5', '15000.00'), record({ id: 'cb-2', type: 'sell' }, 'btc', '-0.25', '-8000.00')],
      'w1',
    )

    expect(skipped).toEqual({})
    expect(transactions[0]).toMatchObject({
      externalId: 'coinbase:cb-1',
      accountId: 'w1',
      type: TransactionType.Buy,
      symbol: 'BTC',
      quantity: 0.5,
      price: 30000,
      importSource: ImportSource.COINBASE_SYNC,
    })
    expect(transactions[0]!.date.slice(0, 10)).toBe(toLocalDateTime(new Date('2024-03-10T12:00:00Z')).slice(0, 10))
    expect(transactions[1]).toMatchObject({ type: TransactionType.Sell, symbol: 'BTC', quantity: 0.25, price: 32000 })
  })

  it('stores the commission of a buy advanced_trade_fill as its fee', () => {
    const { transactions } = buildCoinbaseTransactions(
      [record({ id: 'cb-buy-fill', type: 'advanced_trade_fill', advanced_trade_fill: { commission: '10.00' } }, 'BTC', '0.5', '15000.00')],
      'w1',
    )

    // 0.5 BTC for $15,000 is $30,000 per BTC, and the $10 commission comes on top.
    expect(transactions[0]).toMatchObject({
      externalId: 'coinbase:cb-buy-fill',
      type: TransactionType.Buy,
      quantity: 0.5,
      price: 30000,
      fees: 10,
    })
  })

  it('stores the commission of a sell advanced_trade_fill as its fee', () => {
    const { transactions } = buildCoinbaseTransactions(
      [record({ id: 'cb-sell-fill', type: 'advanced_trade_fill', advanced_trade_fill: { commission: '7.50' } }, 'BTC', '-0.25', '-8000.00')],
      'w1',
    )

    // 0.25 BTC for $8,000 is $32,000 per BTC, and the $7.50 commission is netted out of the proceeds.
    expect(transactions[0]).toMatchObject({
      externalId: 'coinbase:cb-sell-fill',
      type: TransactionType.Sell,
      quantity: 0.25,
      price: 32000,
      fees: 7.5,
    })
  })

  it('leaves fees at 0 when an advanced_trade_fill has no or malformed commission', () => {
    const fills = [
      record({ id: 'cb-no-fee', type: 'advanced_trade_fill' }, 'BTC', '0.5', '15000.00'),
      record({ id: 'cb-empty-fee', type: 'advanced_trade_fill', advanced_trade_fill: { commission: '' } }, 'BTC', '0.5', '15000.00'),
      record({ id: 'cb-bad-fee', type: 'advanced_trade_fill', advanced_trade_fill: { commission: 'abc' } }, 'BTC', '0.5', '15000.00'),
      record({ id: 'cb-negative-fee', type: 'advanced_trade_fill', advanced_trade_fill: { commission: '-5' } }, 'BTC', '0.5', '15000.00'),
      record({ id: 'cb-buy-stray', type: 'buy', advanced_trade_fill: { commission: '10.00' } }, 'BTC', '0.5', '15000.00'),
    ]

    const { transactions } = buildCoinbaseTransactions(fills, 'w1')

    expect(transactions.map((tx) => tx.fees)).toEqual([0, 0, 0, 0, 0])
  })

  it('leaves fees at 0 on both legs of a fill for a product quoted in another coin', () => {
    const { transactions } = buildCoinbaseTransactions(
      [
        record(
          { id: 'cb-usdc-btc', type: 'advanced_trade_fill', advanced_trade_fill: { commission: '10.00', product_id: 'BTC-USDC' } },
          'BTC',
          '0.5',
          '15000.00',
        ),
        record(
          { id: 'cb-usdc-usdc', type: 'advanced_trade_fill', advanced_trade_fill: { commission: '10.00', product_id: 'BTC-USDC' } },
          'USDC',
          '-15000',
          '-15000.00',
        ),
      ],
      'w1',
    )

    expect(transactions.map((tx) => tx.fees)).toEqual([0, 0])
  })

  it('only puts the commission on the base coin leg of a USD-quoted fill', () => {
    const { transactions } = buildCoinbaseTransactions(
      [
        record(
          { id: 'cb-usd-btc', type: 'advanced_trade_fill', advanced_trade_fill: { commission: '10.00', product_id: 'BTC-USD' } },
          'BTC',
          '0.5',
          '15000.00',
        ),
        record({ id: 'cb-usd-other', type: 'advanced_trade_fill', advanced_trade_fill: { commission: '10.00', product_id: 'BTC-USD' } }, 'ETH', '1', '3000.00'),
      ],
      'w1',
    )

    expect(transactions.map((tx) => tx.fees)).toEqual([10, 0])
  })

  it('gives the two legs of a coin-for-coin trade the same link', () => {
    const { transactions } = buildCoinbaseTransactions(
      [
        record({ id: 'cb-3', type: 'trade', trade: { id: 'trade-9' } }, 'ETH', '-1', '-1800.00'),
        record({ id: 'cb-4', type: 'trade', trade: { id: 'trade-9' } }, 'BTC', '0.06', '1800.00'),
      ],
      'w1',
    )

    expect(transactions.map((t) => t.type)).toEqual([TransactionType.Sell, TransactionType.Buy])
    expect(transactions[0]!.linkId).toBe('coinbase-trade:trade-9')
    expect(transactions[1]!.linkId).toBe('coinbase-trade:trade-9')
    expect(transactions[1]!.price).toBeCloseTo(30000, 6)
  })

  it('turns sends and receives into transfers, valued at the USD amount', () => {
    const { transactions } = buildCoinbaseTransactions(
      [record({ id: 'cb-5', type: 'send' }, 'BTC', '-0.1', '-3000.00'), record({ id: 'cb-6', type: 'send' }, 'BTC', '0.1', '3000.00')],
      'w1',
    )

    expect(transactions[0]).toMatchObject({ type: TransactionType.TRANSFER_OUT, quantity: 0.1, linkId: null })
    expect(transactions[0]!.price).toBeCloseTo(30000, 6)
    expect(transactions[1]).toMatchObject({ type: TransactionType.TRANSFER_IN, quantity: 0.1 })
    expect(transactions[1]!.price).toBeCloseTo(30000, 6)
  })

  it('turns staking rewards and earn payouts into income', () => {
    const { transactions } = buildCoinbaseTransactions(
      [record({ id: 'cb-7', type: 'staking_reward' }, 'ETH', '0.001', '2.00'), record({ id: 'cb-8', type: 'earn_payout' }, 'XLM', '5', '0.50')],
      'w1',
    )

    expect(transactions[0]).toMatchObject({ type: TransactionType.Staking, symbol: 'ETH', quantity: 0.001 })
    expect(transactions[0]!.price).toBeCloseTo(2000, 6)
    expect(transactions[1]).toMatchObject({ type: TransactionType.Earn, symbol: 'XLM' })
    expect(transactions[1]!.price).toBeCloseTo(0.1, 9)
  })

  it('counts staked ETH (ETH2) as ETH', () => {
    const { transactions } = buildCoinbaseTransactions([record({ id: 'cb-10', type: 'staking_reward' }, 'ETH2', '0.01', '20.00')], 'w1')

    expect(transactions[0]!.symbol).toBe('ETH')
  })

  it('skips what it cannot place and counts the reasons', () => {
    const { transactions, skipped } = buildCoinbaseTransactions(
      [
        record({ id: 'a', type: 'fiat_deposit' }, 'USD', '100', '100'),
        record({ id: 'b', type: 'staking_transfer' }, 'ETH', '1', '2000'),
        record({ id: 'c', type: 'staking_transfer' }, 'ETH', '1', '2000'),
        record({ id: 'd', type: 'buy', status: 'pending' }, 'BTC', '1', '1'),
        record({ id: 'e', type: 'buy' }, 'BTC', '1', '1'),
        { ...record({ id: 'f', type: 'buy' }, 'BTC', '1', '1'), native_amount: { amount: '1', currency: 'EUR' } },
        record({ id: 'g', type: 'buy' }, 'BTC', '0', '0'),
      ],
      'w1',
    )

    expect(transactions.map((t) => t.externalId)).toEqual(['coinbase:e'])
    expect(skipped).toEqual({ fiat_deposit: 1, staking_transfer: 2, pending: 1, 'non-usd': 1, empty: 1 })
  })
})

describe('Etherscan records', () => {
  const ADDRESS = `0x${'a'.repeat(40)}`
  const OTHER = `0x${'b'.repeat(40)}`
  const OTHER_2 = `0x${'c'.repeat(40)}`
  const TIME = '1710072000' // 2024-03-10 12:00:00 UTC
  const PRICES: Record<string, number> = { ETH: 2000, USDC: 1 }
  const priceOn = (coin: string) => PRICES[coin] ?? 0

  function normal(partial: Partial<EtherscanNormalTx> & Pick<EtherscanNormalTx, 'hash' | 'from' | 'to' | 'value'>): EtherscanNormalTx {
    return { isError: '0', gasUsed: '0', gasPrice: '0', timeStamp: TIME, blockNumber: '100', ...partial }
  }

  it('turns ETH received into a transfer in', () => {
    const { transactions } = buildEtherscanTransactions({
      address: ADDRESS.toUpperCase().replace('0X', '0x'),
      accountId: 'w1',
      normal: [normal({ hash: '0xh1', from: OTHER, to: ADDRESS, value: '1000000000000000000' })],
      internal: [],
      tokens: [],
      priceOn,
    })

    expect(transactions).toHaveLength(1)
    expect(transactions[0]).toMatchObject({
      externalId: 'etherscan:tx:0xh1',
      type: TransactionType.TRANSFER_IN,
      symbol: 'ETH',
      quantity: 1,
      price: 2000,
      importSource: ImportSource.ETHERSCAN_SYNC,
      accountId: 'w1',
    })
  })

  it('adds the network fee to the coins that leave', () => {
    const { transactions } = buildEtherscanTransactions({
      address: ADDRESS,
      accountId: 'w1',
      // 0.5 ETH sent; 21,000 gas at 1 gwei = 0.000021 ETH
      normal: [normal({ hash: '0xh2', from: ADDRESS, to: OTHER, value: '500000000000000000', gasUsed: '21000', gasPrice: '1000000000' })],
      internal: [],
      tokens: [],
      priceOn,
    })

    expect(transactions[0]).toMatchObject({ type: TransactionType.TRANSFER_OUT, symbol: 'ETH' })
    expect(transactions[0]!.quantity).toBeCloseTo(0.500021, 9)
  })

  it('sells the fee of a contract call that moves no ETH, and of a failed transaction', () => {
    const { transactions } = buildEtherscanTransactions({
      address: ADDRESS,
      accountId: 'w1',
      normal: [
        normal({ hash: '0xh3', from: ADDRESS, to: OTHER, value: '0', gasUsed: '50000', gasPrice: '2000000000' }),
        normal({ hash: '0xh4', from: ADDRESS, to: OTHER, value: '1000000000000000000', isError: '1', gasUsed: '30000', gasPrice: '1000000000' }),
      ],
      internal: [],
      tokens: [],
      priceOn,
    })

    expect(transactions.map((t) => t.type)).toEqual([TransactionType.Sell, TransactionType.Sell])
    expect(transactions[0]!.quantity).toBeCloseTo(0.0001, 12)
    expect(transactions[1]!.quantity).toBeCloseTo(0.00003, 12)
    expect(transactions[0]!.description).toBe('Network fee')
  })

  it('turns internal transfers to the address into transfers in, and skips failed ones', () => {
    const internal: EtherscanInternalTx[] = [
      { hash: '0xi1', from: OTHER, to: ADDRESS, value: '200000000000000000', isError: '0', traceId: '0_1', timeStamp: TIME, blockNumber: '101' },
      { hash: '0xi2', from: OTHER, to: ADDRESS, value: '200000000000000000', isError: '1', traceId: '0_1', timeStamp: TIME, blockNumber: '101' },
    ]

    const { transactions } = buildEtherscanTransactions({ address: ADDRESS, accountId: 'w1', normal: [], internal, tokens: [], priceOn })

    expect(transactions).toHaveLength(1)
    expect(transactions[0]).toMatchObject({ externalId: 'etherscan:internal:0xi1:0_1', type: TransactionType.TRANSFER_IN, quantity: 0.2 })
  })

  it('reads token transfers with their own decimals and ignores transfers between other addresses', () => {
    const token = (partial: Partial<EtherscanTokenTx>): EtherscanTokenTx => ({
      hash: '0xt1',
      from: OTHER,
      to: ADDRESS,
      value: '2500000',
      tokenSymbol: 'USDC',
      tokenDecimal: '6',
      contractAddress: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
      timeStamp: TIME,
      blockNumber: '102',
      ...partial,
    })

    const { transactions } = buildEtherscanTransactions({
      address: ADDRESS,
      accountId: 'w1',
      normal: [],
      internal: [],
      tokens: [token({}), token({ hash: '0xt2', from: ADDRESS, to: OTHER, value: '1000000' }), token({ hash: '0xt3', from: OTHER, to: OTHER_2 })],
      priceOn,
    })

    expect(transactions).toHaveLength(2)
    expect(transactions[0]).toMatchObject({ type: TransactionType.TRANSFER_IN, symbol: 'USDC', quantity: 2.5, price: 1 })
    expect(transactions[1]).toMatchObject({ type: TransactionType.TRANSFER_OUT, quantity: 1 })
    expect(new Set(transactions.map((t) => t.externalId)).size).toBe(2)
  })

  it('counts the transactions that have no USD price', () => {
    const { transactions, withoutPrice } = buildEtherscanTransactions({
      address: ADDRESS,
      accountId: 'w1',
      normal: [],
      internal: [],
      tokens: [
        {
          hash: '0xt9',
          from: OTHER,
          to: ADDRESS,
          value: '5',
          tokenSymbol: 'WEIRD',
          tokenDecimal: '0',
          contractAddress: `0x${'e'.repeat(40)}`,
          timeStamp: TIME,
          blockNumber: '1',
        },
      ],
      priceOn,
    })

    expect(transactions[0]!.price).toBe(0)
    expect(withoutPrice).toBe(1)
  })
})

describe('scaleDecimals', () => {
  it.each([
    ['1000000000000000000', 18, 1],
    ['123456', 6, 0.123456],
    ['0001500000', 6, 1.5],
    ['5', 0, 5],
    ['abc', 6, 0],
    ['', 6, 0],
  ])('%s with %i decimals is %f', (value, decimals, expected) => {
    expect(scaleDecimals(value, decimals)).toBe(expected)
  })

  it('keeps the tiny amounts of 18 decimals', () => {
    expect(scaleDecimals('1', 18)).toBe(1e-18)
  })
})

describe('toLocalDateTime', () => {
  it('writes the local date and time with no zone', () => {
    expect(toLocalDateTime(new Date(2024, 2, 5, 7, 8, 9))).toBe('2024-03-05T07:08:09')
  })
})

describe('market prices', () => {
  // Yahoo knows ETH and BTC. Own trades know ODD.
  const prices = {
    yahooOn: (coin: string) => ({ ETH: 2000, BTC: 30000 })[coin] ?? 0,
    priceOn: (coin: string) => ({ ETH: 2000, BTC: 30000, ODD: 4 })[coin] ?? 0,
  }
  const draft = (partial: Partial<Parameters<typeof needsMarketPrice>[0]> & { symbol: string; date?: string }) => ({
    externalId: null,
    accountId: 'w1',
    type: TransactionType.Buy,
    assetType: AssetType.Crypto,
    description: '',
    quantity: 1,
    price: 100,
    date: '2024-03-10T12:00:00',
    fees: 0,
    importSource: ImportSource.COINBASE_SYNC,
    notes: null,
    matchedLotIds: [],
    ...partial,
  })

  it('gives an income record the Yahoo price of the day, because the exchange rounds its USD value to cents', () => {
    const staking = draft({ symbol: 'ETH', type: TransactionType.Staking, price: 5000 })

    expect(applyMarketPrices([staking], prices)).toBe(0)
    expect(staking.price).toBe(2000)
  })

  it('keeps the own price of an income record when Yahoo has no price of the day, even if own trades have an older one', () => {
    const staking = draft({ symbol: 'ODD', type: TransactionType.Staking, price: 3 })

    expect(applyMarketPrices([staking], prices)).toBe(0)
    expect(staking.price).toBe(3)
  })

  it('keeps the own price of a record that is not income', () => {
    const priced = draft({ symbol: 'BTC', price: 29000 })

    applyMarketPrices([priced], prices)

    expect(priced.price).toBe(29000)
  })

  it('gives a record with no price the Yahoo price of the day, then the newest known price', () => {
    const viaYahoo = draft({ symbol: 'BTC', type: TransactionType.TRANSFER_IN, price: 0 })
    const viaTrades = draft({ symbol: 'ODD', price: 0 })

    expect(applyMarketPrices([viaYahoo, viaTrades], prices)).toBe(0)
    expect(viaYahoo.price).toBe(30000)
    expect(viaTrades.price).toBe(4)
  })

  it('counts the records that still have no price', () => {
    const unknown = draft({ symbol: 'NOPE', price: 0 })

    expect(applyMarketPrices([unknown], prices)).toBe(1)
    expect(unknown.price).toBe(0)
  })

  it('says which records need a market price', () => {
    expect(needsMarketPrice({ type: TransactionType.Earn, price: 5 })).toBe(true)
    expect(needsMarketPrice({ type: TransactionType.Buy, price: 0 })).toBe(true)
    expect(needsMarketPrice({ type: TransactionType.Sell, price: 5 })).toBe(false)
  })
})

describe('Coinbase records: fiat and moves inside Coinbase', () => {
  const rec = (
    partial: Partial<CoinbaseTransactionRecord> & Pick<CoinbaseTransactionRecord, 'id' | 'type'>,
    coin: string,
    amount: string,
    usd: string,
  ): CoinbaseTransactionRecord => ({
    status: 'completed',
    amount: { amount, currency: coin },
    native_amount: { amount: usd, currency: 'USD' },
    created_at: '2024-03-10T12:00:00Z',
    ...partial,
  })

  it('leaves out records in a fiat currency: a crypto account holds no USD', () => {
    const { transactions, skipped } = buildCoinbaseTransactions(
      [
        rec({ id: 'f1', type: 'buy' }, 'USD', '-100', '-100.00'),
        rec({ id: 'f2', type: 'advanced_trade_fill' }, 'EUR', '50', '55.00'),
        rec({ id: 'c1', type: 'buy' }, 'BTC', '1', '100.00'),
      ],
      'w1',
    )

    expect(transactions.map((t) => t.externalId)).toEqual(['coinbase:c1'])
    expect(skipped).toEqual({ fiat: 2 })
  })

  it('does not turn a vault move into a record, because the vault is inside the same crypto account', () => {
    const { transactions, skipped } = buildCoinbaseTransactions([rec({ id: 'v1', type: 'vault_withdrawal' }, 'BTC', '1', '100.00')], 'w1')

    expect(transactions).toEqual([])
    expect(skipped).toEqual({ vault_withdrawal: 1 })
  })

  it('knows which Coinbase types can become records', () => {
    expect(isMappedCoinbaseType('staking_reward')).toBe(true)
    expect(isMappedCoinbaseType('send')).toBe(true)
    expect(isMappedCoinbaseType('fiat_deposit')).toBe(false)
    expect(isMappedCoinbaseType('vault_withdrawal')).toBe(false)
  })
})

describe('Etherscan records: look-alike tokens and repeated transfers', () => {
  const ADDRESS = `0x${'a'.repeat(40)}`
  const OTHER = `0x${'b'.repeat(40)}`
  const REAL_USDC = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'
  const FAKE = `0x${'f'.repeat(40)}`
  const token = (partial: Partial<EtherscanTokenTx>): EtherscanTokenTx => ({
    hash: '0xt1',
    from: OTHER,
    to: ADDRESS,
    value: '1000000',
    tokenSymbol: 'USDC',
    tokenDecimal: '6',
    contractAddress: REAL_USDC,
    timeStamp: '1710072000',
    blockNumber: '1',
    ...partial,
  })
  const build = (tokens: EtherscanTokenTx[], chainId?: number) =>
    buildEtherscanTransactions({ address: ADDRESS, accountId: 'w1', normal: [], internal: [], tokens, priceOn: () => 1, chainId })

  it('keeps the real contract of a coin and leaves out a token that copies its name', () => {
    const { transactions, skipped } = build([
      token({}),
      token({ hash: '0xt2', contractAddress: FAKE }),
      token({ hash: '0xt3', tokenSymbol: 'ETH', contractAddress: FAKE }),
    ])

    expect(transactions.map((t) => t.externalId)).toEqual([`etherscan:token:0xt1:${REAL_USDC}:${OTHER}:${ADDRESS}:1000000`])
    expect(skipped).toEqual({ 'lookalike token': 2 })
  })

  it('does not check the contract of a coin on another chain', () => {
    const { transactions } = build([token({ contractAddress: FAKE })], 137)

    expect(transactions).toHaveLength(1)
  })

  it('keeps an unknown token', () => {
    const { transactions, skipped } = build([token({ tokenSymbol: 'ODD', contractAddress: FAKE })])

    expect(transactions).toHaveLength(1)
    expect(skipped).toEqual({})
  })

  it('gives two identical transfers in one transaction two different ids', () => {
    const { transactions } = build([token({}), token({})])

    expect(transactions).toHaveLength(2)
    expect(new Set(transactions.map((t) => t.externalId)).size).toBe(2)
  })

  it('gives the same ids on the next read', () => {
    const first = build([token({}), token({})]).transactions.map((t) => t.externalId)
    const second = build([token({}), token({})]).transactions.map((t) => t.externalId)

    expect(second).toEqual(first)
  })
})
