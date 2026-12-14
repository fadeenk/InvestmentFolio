import { describe, expect, it } from 'vitest'
import { AccountType, AssetKind, Bank, Coverage, ValuationMode } from '~/types/enums'
import type { Asset } from '~/types/vault'
import { buildInsurance, coverageOf, insuranceKey, institutionName } from '~/utils/insurance'
import type { AssetLine } from '~/utils/netWorth'
import { account, otherAsset } from '../../helpers/allocation'

function line(asset: Asset, value: number, isClosed = false): AssetLine {
  return {
    asset,
    ownerName: 'Sample trust',
    value,
    counted: (value * asset.sharePct) / 100,
    asOf: null,
    isClosed,
    belowTotal: false,
    equity: null,
    linkedDebtIds: [],
  }
}

function cashAccount(id: string, institution: string): Asset {
  return account({ id, displayName: `Sample ${id}`, kind: AssetKind.Cash, type: AccountType.CASH, valuationMode: ValuationMode.Typed, institution })
}

describe('institutionName and coverageOf', () => {
  it('uses the typed name, then the known bank, and is empty for an unnamed other bank', () => {
    expect(institutionName(account({ id: 'a', displayName: 'A', institution: ' Sample Bank ' }))).toBe('Sample Bank')
    expect(institutionName(account({ id: 'a', displayName: 'A', bank: Bank.SCHWAB }))).toBe('Schwab')
    expect(institutionName(account({ id: 'a', displayName: 'A' }))).toBe('')
  })

  it('defaults cash to FDIC, investment to SIPC and crypto to none, and keeps a set coverage', () => {
    expect(coverageOf(account({ id: 'a', displayName: 'A', kind: AssetKind.Cash }))).toBe(Coverage.Fdic)
    expect(coverageOf(account({ id: 'a', displayName: 'A' }))).toBe(Coverage.Sipc)
    expect(coverageOf(account({ id: 'a', displayName: 'A', kind: AssetKind.Crypto }))).toBe(Coverage.None)
    expect(coverageOf(account({ id: 'a', displayName: 'A', coverage: Coverage.Fdic }))).toBe(Coverage.Fdic)
  })
})

describe('buildInsurance', () => {
  it('groups accounts by institution, not case-sensitive, with the full value and not value × Share', () => {
    const half = { ...cashAccount('c1', 'Sample Bank'), sharePct: 50 }
    const rows = buildInsurance([line(half, 200_000), line(cashAccount('c2', 'sample bank'), 100_000)], {})
    expect(rows).toHaveLength(1)
    expect(rows[0]!.total).toBe(300_000)
    expect(rows[0]!.limit).toBe(250_000)
    expect(rows[0]!.over).toBe(50_000)
    expect(rows[0]!.accounts.map((a) => a.id)).toEqual(['c1', 'c2'])
  })

  it('keeps FDIC and SIPC accounts at one institution apart', () => {
    const brokerage = account({ id: 'b1', displayName: 'Sample brokerage', institution: 'Sample Bank' })
    const rows = buildInsurance([line(cashAccount('c1', 'Sample Bank'), 100), line(brokerage, 200)], {})
    expect(rows.map((r) => r.coverage).sort()).toEqual([Coverage.Fdic, Coverage.Sipc])
  })

  it('applies the SIPC cash limit inside the $500,000 limit', () => {
    const brokerage = account({ id: 'b1', displayName: 'Sample brokerage', institution: 'Sample Broker', cashBalance: 300_000 })
    const [row] = buildInsurance([line(brokerage, 400_000)], {})
    expect(row!.limit).toBe(500_000)
    expect(row!.cashLimit).toBe(250_000)
    expect(row!.over).toBe(50_000)
  })

  it('gives Wealthfront cash its built-in $8,000,000 limit with a note on the joint limit', () => {
    const [row] = buildInsurance([line(cashAccount('c1', 'Wealthfront'), 1_000_000)], {})
    expect(row!.limit).toBe(8_000_000)
    expect(row!.over).toBe(0)
    expect(row!.note).toContain('$16,000,000')
  })

  it('uses a limit the user typed instead of the built-in one, cash limit included', () => {
    const key = insuranceKey(Coverage.Fdic, 'Sample Bank')
    const [row] = buildInsurance([line(cashAccount('c1', 'Sample Bank'), 900_000)], { [key]: 1_000_000 })
    expect(row!.customLimit).toBe(true)
    expect(row!.limit).toBe(1_000_000)
    expect(row!.over).toBe(0)
  })

  it('gives each account with no institution its own row, so unrelated banks are not added up', () => {
    const rows = buildInsurance([line(cashAccount('c1', ''), 200_000), line(cashAccount('c2', ''), 200_000)], {})
    expect(rows).toHaveLength(2)
    expect(rows.every((r) => !r.institutionSet && r.over === 0)).toBe(true)
  })

  it('shows crypto as not covered, with no warning', () => {
    const wallet = account({ id: 'w1', displayName: 'Sample wallet', kind: AssetKind.Crypto, institution: 'Sample Exchange' })
    const [row] = buildInsurance([line(wallet, 1_000_000)], {})
    expect(row!.limit).toBeNull()
    expect(row!.over).toBe(0)
  })

  it('leaves out closed accounts, Assets that are not accounts and accounts with no value', () => {
    const house = otherAsset({ id: 'h1', displayName: 'Sample house', kind: AssetKind.Property })
    const rows = buildInsurance([line(cashAccount('c1', 'Sample Bank'), 500_000, true), line(house, 900_000), line(cashAccount('c2', 'Sample Bank'), 0)], {})
    expect(rows).toEqual([])
  })

  it('puts rows over their limit first, then the largest', () => {
    const rows = buildInsurance(
      [line(cashAccount('c1', 'Bank A'), 100_000), line(cashAccount('c2', 'Bank B'), 260_000), line(cashAccount('c3', 'Bank C'), 200_000)],
      {},
    )
    expect(rows.map((r) => r.institution)).toEqual(['Bank B', 'Bank C', 'Bank A'])
  })
})
