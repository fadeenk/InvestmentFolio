import { describe, expect, it } from 'vitest'
import { TransactionType } from '~/types/enums'
import { buildCoinbaseTransactions, isMappedCoinbaseType } from '~/utils/cryptoTransactions'
import { MIGRATIONS, coinbaseRecord as record } from '../../helpers/coinbase'

describe('Coinbase tx records (uncategorized)', () => {
  it('turns a tx record into a transfer by its sign and marks it for the user to check', () => {
    const { transactions, skipped, uncategorized } = buildCoinbaseTransactions(
      [record({ id: 't1', type: 'tx' }, 'BTC', '0.01', '300.00'), record({ id: 't2', type: 'tx' }, 'ETH', '-0.5', '-1000.00')],
      'w1',
    )

    expect(skipped).toEqual({})
    expect(uncategorized).toBe(2)
    expect(transactions[0]).toMatchObject({ externalId: 'coinbase:t1', type: TransactionType.TRANSFER_IN, symbol: 'BTC', quantity: 0.01, uncategorized: true })
    expect(transactions[0]!.price).toBeCloseTo(30000, 6)
    expect(transactions[1]).toMatchObject({ type: TransactionType.TRANSFER_OUT, symbol: 'ETH', quantity: 0.5, uncategorized: true })
  })

  it('does not mark records of a known type', () => {
    const { transactions, uncategorized } = buildCoinbaseTransactions([record({ id: 's1', type: 'send' }, 'BTC', '0.01', '300.00')], 'w1')

    expect(uncategorized).toBe(0)
    expect(transactions[0]!.uncategorized).toBeUndefined()
  })

  it('pages past tx, transfer and asset_migration records, because they now become records', () => {
    expect(isMappedCoinbaseType('tx')).toBe(true)
    expect(isMappedCoinbaseType('transfer')).toBe(true)
    expect(isMappedCoinbaseType('asset_migration')).toBe(true)
  })
})

describe('Coinbase transfer records (between own Coinbase accounts)', () => {
  const OWN = new Set(['acct-btc', 'acct-btc-vault'])
  const account = (id: string) => ({ id, resource: 'account' })

  it('drops both legs of a move between two accounts of the key: the coins stay in the one Coinbase Asset', () => {
    const { transactions, skipped } = buildCoinbaseTransactions(
      [
        record({ id: 'm-out', type: 'transfer', to: account('acct-btc-vault') }, 'BTC', '-0.2', '-6000.00'),
        record({ id: 'm-in', type: 'transfer', from: account('acct-btc') }, 'BTC', '0.2', '6000.00'),
      ],
      'w1',
      { coinbaseAccountIds: OWN },
    )

    expect(transactions).toEqual([])
    expect(skipped).toEqual({ 'transfer between own Coinbase accounts': 2 })
  })

  it('counts a leg whose other account is not in the key as a transfer by its sign', () => {
    const { transactions, skipped } = buildCoinbaseTransactions(
      [
        record({ id: 'nh-in', type: 'transfer', from: account('acct-nicehash') }, 'BTC', '0.05', '1500.00'),
        record({ id: 'nh-out', type: 'transfer', to: account('acct-nicehash') }, 'BTC', '-0.01', '-300.00'),
      ],
      'w1',
      { coinbaseAccountIds: OWN },
    )

    expect(skipped).toEqual({})
    expect(transactions.map((t) => [t.externalId, t.type, t.quantity])).toEqual([
      ['coinbase:nh-in', TransactionType.TRANSFER_IN, 0.05],
      ['coinbase:nh-out', TransactionType.TRANSFER_OUT, 0.01],
    ])
    expect(transactions[0]!.price).toBeCloseTo(30000, 6)
  })

  it.each([
    ['the out leg', 'to', '-0.2', 'from', '0.2'],
    ['the in leg', 'from', '0.2', 'to', '-0.2'],
  ] as const)('drops both legs when only %s names the other account', (_name, side, amount, _otherSide, otherAmount) => {
    const { transactions, skipped } = buildCoinbaseTransactions(
      [
        record({ id: 'named', type: 'transfer', [side]: account('acct-btc-vault') }, 'BTC', amount, '6000.00'),
        record({ id: 'bare', type: 'transfer' }, 'BTC', otherAmount, '6000.00'),
      ],
      'w1',
      { coinbaseAccountIds: OWN },
    )

    expect(transactions).toEqual([])
    expect(skipped).toEqual({ 'transfer between own Coinbase accounts': 2 })
  })

  it('pairs two mirrored legs that name no account: same coin, opposite amounts, same moment', () => {
    const { transactions, skipped } = buildCoinbaseTransactions(
      [record({ id: 'x-out', type: 'transfer' }, 'ETH', '-1.5', '-3000.00'), record({ id: 'x-in', type: 'transfer' }, 'ETH', '1.5', '3000.00')],
      'w1',
    )

    expect(transactions).toEqual([])
    expect(skipped).toEqual({ 'transfer between own Coinbase accounts': 2 })
  })
})

describe('Coinbase asset_migration records (a coin rename)', () => {
  it.each([
    ['MATIC to POL', MIGRATIONS.maticToPol, 'MATIC', 94.73824968, 'POL', 94.738249686],
    ['DAI to USDS', MIGRATIONS.daiToUsds, 'DAI', 0.00000489, 'USDS', 0.00000489],
    ['MKR to SKY', MIGRATIONS.mkrToSky, 'MKR', 0.00000098, 'SKY', 0.02352],
  ])('links the out and in legs of %s', (_name, records, oldCoin, oldQuantity, newCoin, newQuantity) => {
    const { transactions, skipped } = buildCoinbaseTransactions(records, 'w1')

    expect(skipped).toEqual({})
    expect(transactions).toHaveLength(2)
    const [out, arrive] = transactions
    expect(out).toMatchObject({ type: TransactionType.TRANSFER_OUT, symbol: oldCoin, quantity: oldQuantity })
    expect(arrive).toMatchObject({ type: TransactionType.TRANSFER_IN, symbol: newCoin, quantity: newQuantity })
    expect(out!.linkId).toBe(`coinbase-migration:${records[0]!.id}`)
    expect(arrive!.linkId).toBe(out!.linkId)
  })

  it('counts a lone leg as a transfer by its sign, with no link', () => {
    const { transactions } = buildCoinbaseTransactions([MIGRATIONS.maticToPol[1]!], 'w1')

    expect(transactions[0]).toMatchObject({ type: TransactionType.TRANSFER_IN, symbol: 'POL', linkId: null })
  })

  it('does not pair coins that are not a known old and new pair, or legs far apart in time', () => {
    const { transactions } = buildCoinbaseTransactions(
      [
        record({ id: 'a', type: 'asset_migration', created_at: '2025-10-15T14:00:00Z' }, 'MATIC', '-1', '-1.00'),
        record({ id: 'b', type: 'asset_migration', created_at: '2025-10-15T14:00:00Z' }, 'SKY', '1', '1.00'),
        record({ id: 'c', type: 'asset_migration', created_at: '2025-10-16T14:00:00Z' }, 'POL', '1', '1.00'),
      ],
      'w1',
    )

    expect(transactions.map((t) => t.linkId)).toEqual([null, null, null])
  })
})
