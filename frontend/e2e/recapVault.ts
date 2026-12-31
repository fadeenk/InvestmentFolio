import { AssetKind, AssetType, ValuationMode } from '../app/types/enums'
import type { Account, Valuation, VaultPayload } from '../app/types/vault'
import { computeCryptoLedger } from '../app/utils/cryptoLedger'
import { addDays } from '../app/utils/netWorth'
import { generateBalanceHistories } from '../app/utils/stockBalances'
import { computeStockLedger } from '../app/utils/stockLedger'
import { account, otherAsset, profile, profiles } from '../test/helpers/allocation'
import { BUY, cryptoTx } from '../test/helpers/crypto'
import { buy, deposit, stockPayload } from '../test/helpers/stock'

const YEAR_END_WORTH: ReadonlyArray<readonly [number, number]> = [
  [2018, 200_113],
  [2019, 224_127],
  [2020, 271_193],
  [2021, 363_399],
  [2022, 334_327],
  [2023, 397_849],
  [2024, 457_527],
  [2025, 558_183],
]
const MORTGAGE = 311_317
const LINKED = 'ZQHOUSEID'

export const PRIVATE_NAMES = /ZQ[A-Z]+/

export function recapVault(today: string, overrides: Partial<VaultPayload> = {}): VaultPayload {
  const valuations: Valuation[] = []
  const typed = (itemId: string, date: string, value: number) => valuations.push({ id: `${itemId}-${date}`, itemId, date, value: Math.round(value) })

  for (const [year, worth] of YEAR_END_WORTH) {
    const date = `${year}-12-31`
    typed('ZQBROKERID', date, worth * 0.44)
    typed('ZQHOUSEID', date, MORTGAGE + worth * 0.3)
    typed('ZQMORTGAGEID', date, MORTGAGE)
    typed('ZQBANKID', date, worth * 0.16)
    typed('ZQWALLETID', date, worth * 0.07)
    typed('ZQCARID', date, worth * 0.03)
  }
  const bank = [0.98, 1.04, 0.99, 1.1, 1.16, 1.12, 1.2, 1.24, 1.1, 1.18, 1.3, 1.32]
  bank.forEach((part, i) => typed('ZQBANKID', addDays('2026-01-20', i * 30), 89_309 * part))

  const closes = (first: number, last: number) => {
    const days = Array.from({ length: 330 }, (_, i) => addDays('2026-05-28', i)).filter((date) => date <= today)
    return days.map((date, i) => ({ date, close: first + ((last - first) * Math.min(i, 217)) / 217 + Math.sin(i / 9) * first * 0.015 }))
  }

  const payload = stockPayload(
    [
      deposit(249_731, '2026-05-29', { accountId: 'ZQBROKERID' }),
      buy(1601, 100, '2026-05-29', { accountId: 'ZQBROKERID', symbol: 'ZQUS', assetType: AssetType.ETF }),
      buy(502, 100, '2026-05-29', { accountId: 'ZQBROKERID', symbol: 'ZQINTL', assetType: AssetType.ETF }),
      buy(301, 100, '2026-05-29', { accountId: 'ZQBROKERID', symbol: 'ZQBOND', assetType: AssetType.ETF }),
      cryptoTx({ accountId: 'ZQWALLETID', type: BUY, symbol: 'ZQC', quantity: 13, price: 2503, date: '2026-05-29T12:00:00' }),
    ],
    {
      owners: [{ id: 'ZQOWNERID', name: 'ZQOWNER' }],
      assets: [
        account({ id: 'ZQBROKERID', displayName: 'ZQBROKER', ownerId: 'ZQOWNERID', institution: 'ZQINSTITUTION', accountNumber: '918273645', notes: 'ZQNOTE' }),
        account({ id: 'ZQBANKID', displayName: 'ZQBANK', ownerId: 'ZQOWNERID', kind: AssetKind.Cash, valuationMode: ValuationMode.Typed }),
        account({ id: 'ZQWALLETID', displayName: 'ZQWALLET', ownerId: 'ZQOWNERID', kind: AssetKind.Crypto }),
        otherAsset({ id: 'ZQHOUSEID', displayName: 'ZQHOUSE', ownerId: 'ZQOWNERID', kind: AssetKind.Property }),
        otherAsset({ id: 'ZQCARID', displayName: 'ZQCAR', ownerId: 'ZQOWNERID', kind: AssetKind.Vehicle }),
      ],
      debts: [
        {
          id: 'ZQMORTGAGEID',
          displayName: 'ZQMORTGAGE',
          ownerId: 'ZQOWNERID',
          sharePct: 100,
          linkedAssetId: LINKED,
          interestRatePct: null,
          closedOn: null,
          notes: 'ZQNOTE',
        },
      ],
      valuations,
      priceHistory: { ZQUS: closes(100, 118), ZQINTL: closes(100, 109), ZQBOND: closes(100, 101), 'ZQC-USD': closes(2503, 2711) },
      fundData: profiles([
        profile({ symbol: 'ZQUS', category: 'Large Blend', mix: { stock: 1, bond: 0, cash: 0, other: 0 } }),
        profile({ symbol: 'ZQINTL', category: 'Foreign Large Blend', mix: { stock: 1, bond: 0, cash: 0, other: 0 } }),
        profile({ symbol: 'ZQBOND', category: 'Intermediate Core Bond', mix: { stock: 0, bond: 1, cash: 0, other: 0 } }),
      ]),
      syncOnOpen: false,
      ...overrides,
    },
  )

  const crypto = computeCryptoLedger(payload, today)
  payload.positions = [...computeStockLedger(payload, today).positions, ...crypto.positions]
  generateBalanceHistories(payload, today)
  for (const wallet of payload.assets.filter((asset): asset is Account => asset.kind === AssetKind.Crypto)) {
    wallet.currentBalance = crypto.balanceByAccount.get(wallet.id) ?? 0
    wallet.balanceHistory = crypto.balanceHistoryByAccount.get(wallet.id) ?? []
  }
  return payload
}

export function amountsOf(payload: VaultPayload): string[] {
  const values = [
    ...payload.valuations.map(({ value }) => value),
    ...payload.assets.flatMap((asset) => ('currentBalance' in asset ? [asset.currentBalance, asset.cashBalance] : [])),
    ...payload.positions.map(({ marketValue }) => marketValue),
  ].filter((value) => value >= 1000)
  return [...new Set(values.flatMap((value) => [String(Math.round(value)), Math.round(value).toLocaleString('en-US')]))]
}
