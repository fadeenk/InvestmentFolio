import { describe, expect, it } from 'vitest'
import { AssetKind } from '~/types/enums'
import type { Asset, Debt } from '~/types/vault'
import type { AssetLine, DebtLine } from '~/utils/netWorth'
import { explainTotals } from '~/utils/totalsExplained'
import { account, otherAsset } from '../../helpers/allocation'

function line(asset: Asset, opts: { isClosed?: boolean; belowTotal?: boolean } = {}): AssetLine {
  return {
    asset,
    ownerName: 'Me',
    value: 1,
    counted: 1,
    asOf: null,
    isClosed: opts.isClosed ?? false,
    belowTotal: opts.belowTotal ?? false,
    equity: null,
    linkedDebtIds: [],
  }
}

function debtLine(isClosed = false): DebtLine {
  const debt = { id: 'd1', displayName: 'Sample loan' } as Debt
  return { debt, ownerName: 'Me', value: 1, counted: 1, asOf: null, isClosed, linkedAssetName: null }
}

describe('explainTotals', () => {
  const assets = [
    line(account({ id: 'b1', displayName: 'Sample brokerage' })),
    line(account({ id: 'b2', displayName: 'Sample Roth' })),
    line(otherAsset({ id: 'h1', displayName: 'Sample house', kind: AssetKind.Property })),
    line(otherAsset({ id: 'l1', displayName: 'Loan to a friend', kind: AssetKind.LentOut }), { belowTotal: true }),
    line(otherAsset({ id: 'c1', displayName: 'Sample old car', kind: AssetKind.Vehicle }), { isClosed: true }),
  ]
  const result = explainTotals({ assets, debts: [debtLine()] })

  it('counts the kinds in Net worth and subtracts the Debts', () => {
    expect(result.netWorth.includes).toEqual(['Investment accounts (2)', 'Property (1)', 'Minus Debts (1)'])
  })

  it('names the items under the total and counts the closed items it leaves out', () => {
    expect(result.netWorth.excludes).toEqual(['Items under the total: Loan to a friend', 'Closed items (1)'])
  })

  it('counts only investable kinds in Investable assets and names the Assets that are not investable', () => {
    expect(result.investable.includes).toEqual(['Investment accounts (2)'])
    expect(result.investable.excludes).toEqual([
      'Not investable: Sample house',
      'Debts (not subtracted)',
      'Items under the total: Loan to a friend',
      'Closed items (1)',
    ])
  })
})
