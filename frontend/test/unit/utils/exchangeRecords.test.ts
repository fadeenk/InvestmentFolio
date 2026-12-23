import { describe, expect, it } from 'vitest'
import { AssetKind, ImportSource, TransactionType } from '~/types/enums'
import type { EtherscanConnection, VaultPayload } from '~/types/vault'
import type { EtherscanNormalTx, EtherscanTokenTx } from '~/utils/cryptoTransactions'
import { applyConnection, coinsNeeded, finishCryptoRecords, knownExternalIds, readConnection } from '~/utils/exchangeRecords'
import { cryptoAccount, cryptoPayload, cryptoTx } from '../../helpers/crypto'

const ADDRESS = `0x${'a'.repeat(40)}`
const OTHER = `0x${'b'.repeat(40)}`
const NOW = '2026-12-22T14:00:00.000Z'

const connection: EtherscanConnection = {
  id: 'c1',
  provider: 'etherscan',
  accountId: 'w1',
  lastSyncedAt: null,
  startDate: null,
  apiKey: 'madeupkey',
  address: ADDRESS,
  chainId: 1,
  lastBlock: 0,
}

function received(hash: string, date: string, blockNumber = '100'): EtherscanNormalTx {
  const timeStamp = String(Date.parse(`${date}T12:00:00Z`) / 1000)
  return { hash, from: OTHER, to: ADDRESS, value: '1000000000000000000', isError: '0', gasUsed: '0', gasPrice: '0', timeStamp, blockNumber }
}

const spam: EtherscanTokenTx = {
  hash: '0xt1',
  from: OTHER,
  to: ADDRESS,
  value: '5000000',
  tokenSymbol: 'USDC',
  tokenDecimal: '6',
  contractAddress: `0x${'f'.repeat(40)}`,
  timeStamp: '1710072000',
  blockNumber: '101',
}

function service(normal: EtherscanNormalTx[], tokens: EtherscanTokenTx[] = []): typeof fetch {
  return (async (_url: RequestInfo | URL, init?: RequestInit) => {
    const { action } = JSON.parse(String(init?.body)) as { action: string }
    const result = action === 'txlist' ? normal : action === 'tokentx' ? tokens : []
    return new Response(JSON.stringify(result.length > 0 ? { status: '1', message: 'OK', result } : { status: '0', message: 'No transactions found', result }))
  }) as typeof fetch
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    Object.values(value).forEach(deepFreeze)
    Object.freeze(value)
  }
  return value
}

function file(overrides: Partial<VaultPayload> = {}): VaultPayload {
  return cryptoPayload({ assets: [cryptoAccount('w1', 'Sample wallet')], exchangeConnections: [{ ...connection }], ...overrides })
}

const read = (p: VaultPayload, fetchImpl: typeof fetch) =>
  readConnection(p.exchangeConnections[0]!, { workerBase: 'https://worker.example', fetchImpl, delayMs: 0 }, knownExternalIds(p))

describe('readConnection', () => {
  it('changes nothing in the file', async () => {
    const p = deepFreeze(file())
    const answer = await read(p, service([received('0x1', '2024-03-10')]))
    expect(answer).toMatchObject({ provider: 'etherscan', requests: 3 })
    expect(p.transactions).toEqual([])
  })
})

describe('coinsNeeded', () => {
  it('names each coin of the new records with its earliest day, and no copied token', async () => {
    const p = file()
    const answer = await read(p, service([received('0x2', '2024-03-12'), received('0x1', '2024-03-10')], [spam]))
    expect([...coinsNeeded(answer, new Set())]).toEqual([['ETH', '2024-03-10']])
  })

  it('leaves out what is in the file and what is before the start date', async () => {
    const p = file({ exchangeConnections: [{ ...connection, startDate: '2024-03-11' }] })
    const answer = await read(p, service([received('0x1', '2024-03-10'), received('0x2', '2024-03-12'), received('0x3', '2024-03-14')]))
    expect([...coinsNeeded(answer, new Set(['etherscan:tx:0x2']))]).toEqual([['ETH', '2024-03-14']])
  })
})

describe('applyConnection', () => {
  it('adds the new records with the prices that the file has by then', async () => {
    const p = file()
    const answer = await read(p, service([received('0x1', '2024-03-10', '105')]))
    p.priceHistory['ETH-USD'] = [{ date: '2024-03-10', close: 2000 }]

    expect(applyConnection(p, answer, NOW)).toMatchObject({ accountName: 'Sample wallet', added: 1, withoutPrice: 0, error: null })
    expect(p.transactions[0]).toMatchObject({ price: 2000, importedAt: NOW, importSource: ImportSource.ETHERSCAN_SYNC })
    expect(p.exchangeConnections[0]).toMatchObject({ lastSyncedAt: NOW, lastBlock: 105 })
  })

  it('does not add a record that came into the file during the read', async () => {
    const p = file()
    const answer = await read(p, service([received('0x1', '2024-03-10')]))
    applyConnection(p, answer, NOW)
    expect(applyConnection(p, answer, NOW)).toMatchObject({ added: 0, duplicates: 1 })
    expect(p.transactions).toHaveLength(1)
  })

  it.each([
    ['connection', (p: VaultPayload) => (p.exchangeConnections = [])],
    ['account', (p: VaultPayload) => (p.assets = [])],
    ['crypto account, which is another kind now', (p: VaultPayload) => Object.assign(p.assets[0]!, { kind: AssetKind.Cash })],
  ])('adds nothing when the user removed the %s during the read', async (_name, remove) => {
    const p = file()
    const answer = await read(p, service([received('0x1', '2024-03-10')]))
    remove(p)
    expect(applyConnection(p, answer, NOW)).toBeNull()
    expect(p.transactions).toEqual([])
  })
})

describe('finishCryptoRecords', () => {
  it('prices the synced records that have none, pairs transfers and rebuilds the lots', () => {
    const p = cryptoPayload({ assets: [cryptoAccount('w1'), cryptoAccount('w2')], priceHistory: { 'ETH-USD': [{ date: '2024-03-10', close: 2000 }] } })
    const base = { symbol: 'ETH', quantity: 1, price: 0, importSource: ImportSource.ETHERSCAN_SYNC }
    p.transactions = [
      cryptoTx({ ...base, accountId: 'w1', type: TransactionType.Buy, price: 1500, date: '2024-03-01T12:00:00' }),
      cryptoTx({ ...base, accountId: 'w1', type: TransactionType.TRANSFER_OUT, date: '2024-03-10T12:00:00' }),
      cryptoTx({ ...base, accountId: 'w2', type: TransactionType.TRANSFER_IN, date: '2024-03-10T12:05:00' }),
    ]
    expect(finishCryptoRecords(p)).toBe(1)
    expect(p.transactions.map((t) => t.price)).toEqual([1500, 2000, 2000])
    expect(p.positions).toMatchObject([{ accountId: 'w2', quantity: 1, avgCost: 1500 }])
  })
})
