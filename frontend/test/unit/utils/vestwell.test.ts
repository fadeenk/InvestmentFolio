import { describe, expect, it } from 'vitest'
import { AccountType, AssetKind, AssetType, Bank, ImportSource, TransactionType, ValuationMode } from '~/types/enums'
import type { Account } from '~/types/vault'
import { VESTWELL_COLUMNS, VESTWELL_FUND_PROXIES, placeVestwellRows, readVestwellCsv } from '~/utils/vestwell'

const HEADER = 'Transaction Type,Security Ticker,Security Name,Dollars,Units,Unit Price,Trade Date,Settlement Date,Contribution Year,Funding Source'

function account(id: string, type: AccountType, bank: Bank = Bank.VESTWELL, closedOn: string | null = null): Account {
  return {
    id,
    kind: AssetKind.Investment,
    ownerId: 'owner-me',
    sharePct: 100,
    investable: true,
    valuationMode: ValuationMode.Calculated,
    currency: 'USD',
    closedOn,
    notes: '',
    bank,
    type,
    displayName: `Sample ${id}`,
    accountNumber: '0000',
    currentBalance: 0,
    cashBalance: 0,
    lastUpdatedAt: '2026-01-01T00:00:00.000Z',
  }
}

const TRAD = account('trad', AccountType.TRADITIONAL401K)
const ROTH = account('roth', AccountType.Roth401K)
const ACCOUNTS = [TRAD, ROTH]

const csv = (...rows: string[]): string => [HEADER, ...rows].join('\n')

const CONTRIBUTION = 'Employee Contribution,,,$100.00,0,,12/05/2026,12/05/2026,2026,Salary Deferral'
const BUY = 'Investing Saver Contribution,97184W251,BlackRock Equity Index Fund CL AG,-$100.00,2.000,$50.00,12/05/2026,12/05/2026,2026,Salary Deferral'

/** Read a file and give its rows their accounts, as an import does. */
function readAndPlace(text: string, accounts: readonly Account[]) {
  const read = readVestwellCsv(text)
  if (!read.ok) return read
  const placed = placeVestwellRows(read.file.rows, accounts)
  if (!placed.ok) return placed
  const { prices, proxies, unmapped } = read.file
  return { ok: true as const, value: { transactions: placed.transactions, prices, proxies, unmapped } }
}

function errorsOf(text: string, accounts: readonly Account[] = ACCOUNTS): string[] {
  const result = readAndPlace(text, accounts)
  if (result.ok) throw new Error('expected the file to be rejected')
  return result.errors
}

describe('a Vestwell file', () => {
  it('maps each transaction type and routes rows by funding source', () => {
    const result = readAndPlace(
      csv(
        CONTRIBUTION,
        BUY,
        'Asset Fee,,,-$1.50,0,,12/06/2026,12/06/2026,2026,Employee Roth',
        'Sell for Fees,97184W251,BlackRock Equity Index Fund CL AG,$1.50,-0.030,$50.00,12/06/2026,12/06/2026,2026,Employee Roth',
      ),
      ACCOUNTS,
    )
    if (!result.ok) throw new Error(result.errors.join(' '))

    const [deposit, buy, fee, sell] = result.value.transactions
    expect(deposit).toMatchObject({ accountId: 'trad', type: TransactionType.DEPOSIT, symbol: '', quantity: null, price: 100, fees: 0 })
    expect(buy).toMatchObject({
      accountId: 'trad',
      type: TransactionType.Buy,
      symbol: '97184W251',
      description: 'BlackRock Equity Index Fund CL AG',
      assetType: AssetType.MutualFund,
      quantity: 2,
      price: 50,
      importSource: ImportSource.CSV_IMPORT,
    })
    expect(fee).toMatchObject({ accountId: 'roth', type: TransactionType.WITHDRAWAL, symbol: '', quantity: null, price: 1.5 })
    expect(sell).toMatchObject({ accountId: 'roth', type: TransactionType.Sell, symbol: '97184W251', quantity: 0.03, price: 50 })
    expect(new Date(deposit!.date).getFullYear()).toBe(2026)
    expect(new Date(deposit!.date).getMonth()).toBe(11)
    expect(new Date(deposit!.date).getDate()).toBe(5)
  })

  it('prices a buy from its dollars so the cash it uses matches the file', () => {
    const result = readAndPlace(
      csv('Investing Saver Contribution,97184W251,BlackRock Equity Index Fund CL AG,-$100.00,3.000,$33.33,12/05/2026,12/05/2026,2026,Salary Deferral'),
      ACCOUNTS,
    )
    if (!result.ok) throw new Error(result.errors.join(' '))
    const tx = result.value.transactions[0]!
    expect((tx.quantity ?? 0) * tx.price).toBeCloseTo(100, 8)
  })

  it('takes the price of a fund with no public ticker from the file and leaves a public fund to Yahoo', () => {
    const result = readAndPlace(
      csv(
        BUY,
        'Investing Saver Contribution,FPADX,Sample Public Fund,-$40.00,4.000,$10.00,12/05/2026,12/05/2026,2026,Salary Deferral',
        'Investing Saver Contribution,97184W251,BlackRock Equity Index Fund CL AG,-$110.00,2.000,$55.00,12/12/2026,12/12/2026,2026,Employee Roth',
      ),
      ACCOUNTS,
    )
    if (!result.ok) throw new Error(result.errors.join(' '))
    expect(result.value.prices).toEqual({
      '97184W251': [
        { date: '2026-12-05', close: 50 },
        { date: '2026-12-12', close: 55 },
      ],
    })
  })

  it('lists a public stand-in for each fund with no public ticker', () => {
    const result = readAndPlace(
      csv(BUY, 'Investing Saver Contribution,FPADX,Sample Public Fund,-$40.00,4.000,$10.00,12/05/2026,12/05/2026,2026,Salary Deferral'),
      ACCOUNTS,
    )
    if (!result.ok) throw new Error(result.errors.join(' '))
    expect(result.value.proxies).toEqual({ '97184W251': 'VOO' })
    expect(result.value.unmapped).toEqual([])
  })

  it('keeps the stand-ins for the three Vestwell index funds', () => {
    expect(VESTWELL_FUND_PROXIES).toEqual({ '97184W251': 'VOO', '97184W269': 'EFA', '97184X887': 'VXF' })
  })

  it('lists a fund with no public ticker and no known stand-in, so the user can set one', () => {
    const result = readAndPlace(
      csv('Investing Saver Contribution,12345A678,Sample Trust Fund,-$40.00,4.000,$10.00,12/05/2026,12/05/2026,2026,Salary Deferral'),
      ACCOUNTS,
    )
    if (!result.ok) throw new Error(result.errors.join(' '))
    expect(result.value.unmapped).toEqual(['12345A678'])
    expect(result.value.proxies).toEqual({})
  })

  it('gives a row the same id when a spreadsheet re-wrote the amounts', () => {
    const original = readAndPlace(csv(BUY), ACCOUNTS)
    const rewritten = readAndPlace(
      csv('Investing Saver Contribution,97184W251,BlackRock Equity Index Fund CL AG,-100,2,50,12/05/2026,12/05/2026,2026,Salary Deferral'),
      ACCOUNTS,
    )
    if (!original.ok || !rewritten.ok) throw new Error('expected both files to parse')
    expect(rewritten.value.transactions[0]!.externalId).toBe(original.value.transactions[0]!.externalId)
  })

  it('gives identical rows of one file their own ids and the same ids when the file is read again', () => {
    const first = readAndPlace(csv(CONTRIBUTION, CONTRIBUTION), ACCOUNTS)
    const second = readAndPlace(csv(CONTRIBUTION, CONTRIBUTION), ACCOUNTS)
    if (!first.ok || !second.ok) throw new Error('expected both files to parse')
    const ids = first.value.transactions.map((t) => t.externalId)
    expect(new Set(ids).size).toBe(2)
    expect(ids).toEqual(second.value.transactions.map((t) => t.externalId))
  })

  it('does not tie an id to the funding source label alone: the same row in the other account has another id', () => {
    const result = readAndPlace(csv(CONTRIBUTION, CONTRIBUTION.replace('Salary Deferral', 'Employee Roth')), ACCOUNTS)
    if (!result.ok) throw new Error(result.errors.join(' '))
    const [a, b] = result.value.transactions
    expect(a!.externalId).not.toEqual(b!.externalId)
  })

  it('accepts a quoted amount with a thousands separator and Windows line endings', () => {
    const text = [HEADER, 'Employee Contribution,,,"$1,234.50",0,,12/05/2026,12/05/2026,2026,Salary Deferral', ''].join('\r\n')
    const result = readAndPlace(text, ACCOUNTS)
    if (!result.ok) throw new Error(result.errors.join(' '))
    expect(result.value.transactions[0]!.price).toBe(1234.5)
  })

  describe('rejects the whole file', () => {
    it.each(VESTWELL_COLUMNS)('when the %s column is missing', (column) => {
      const kept = VESTWELL_COLUMNS.filter((c) => c !== column)
      const row: Record<string, string> = {
        'Transaction Type': 'Employee Contribution',
        'Security Ticker': '',
        'Security Name': '',
        Dollars: '$100.00',
        Units: '0',
        'Unit Price': '',
        'Trade Date': '12/05/2026',
        'Settlement Date': '12/05/2026',
        'Contribution Year': '2026',
        'Funding Source': 'Salary Deferral',
      }
      const text = [kept.join(','), kept.map((c) => row[c]).join(',')].join('\n')
      const errors = errorsOf(text)
      expect(errors).toHaveLength(1)
      expect(errors[0]).toContain('Missing required column')
      expect(errors[0]).toContain(column)
    })

    it('names every missing column', () => {
      const [error] = errorsOf('Dollars,Units\n$1.00,0')
      expect(error).toContain('Transaction Type')
      expect(error).toContain('Funding Source')
    })

    it('when the file has no data rows', () => {
      expect(errorsOf(HEADER)[0]).toContain('no data rows')
    })

    it('when a transaction type is unknown, even if every other row is good', () => {
      const errors = errorsOf(csv(CONTRIBUTION, BUY, 'Employer Match,,,$5.00,0,,12/05/2026,12/05/2026,2026,Salary Deferral'))
      expect(errors).toHaveLength(1)
      expect(errors[0]).toContain('Row 3')
      expect(errors[0]).toContain('Employer Match')
    })

    it('when a funding source is unknown', () => {
      const errors = errorsOf(csv(CONTRIBUTION, CONTRIBUTION.replace('Salary Deferral', 'Employer Match')))
      expect(errors[0]).toContain('Row 2')
      expect(errors[0]).toContain('Employer Match')
    })

    it('when the vault has no account for a funding source in the file', () => {
      const errors = errorsOf(csv(CONTRIBUTION, CONTRIBUTION.replace('Salary Deferral', 'Employee Roth')), [TRAD])
      expect(errors[0]).toContain('Roth 401(k)')
    })

    it('when two open accounts could take a funding source', () => {
      const errors = errorsOf(csv(CONTRIBUTION), [TRAD, account('trad-2', AccountType.TRADITIONAL401K), ROTH])
      expect(errors[0]).toContain('more than one')
    })

    it('ignores closed accounts and accounts of another institution when it picks the account', () => {
      const result = readAndPlace(csv(CONTRIBUTION), [
        account('closed', AccountType.TRADITIONAL401K, Bank.VESTWELL, '2020-01-01'),
        account('other', AccountType.TRADITIONAL401K, Bank.OTHER),
        TRAD,
        ROTH,
      ])
      if (!result.ok) throw new Error(result.errors.join(' '))
      expect(result.value.transactions[0]!.accountId).toBe('trad')
    })

    it.each([
      ['a trade date that is not a date', 'Employee Contribution,,,$100.00,0,,13/45/2026,12/05/2026,2026,Salary Deferral', 'Trade Date'],
      ['a trade date in another format', 'Employee Contribution,,,$100.00,0,,2026-12-05,12/05/2026,2026,Salary Deferral', 'Trade Date'],
      ['dollars that are not a number', 'Employee Contribution,,,abc,0,,12/05/2026,12/05/2026,2026,Salary Deferral', 'Dollars'],
      ['no dollars', 'Employee Contribution,,,,0,,12/05/2026,12/05/2026,2026,Salary Deferral', 'Dollars'],
      ['a contribution that takes money out', 'Employee Contribution,,,-$100.00,0,,12/05/2026,12/05/2026,2026,Salary Deferral', 'Dollars'],
      ['a contribution with a ticker', 'Employee Contribution,97184W251,,$100.00,0,,12/05/2026,12/05/2026,2026,Salary Deferral', 'Security Ticker'],
      ['a contribution with units', 'Employee Contribution,,,$100.00,2,,12/05/2026,12/05/2026,2026,Salary Deferral', 'Units'],
      ['a buy with no ticker', 'Investing Saver Contribution,,Name,-$100.00,2.000,$50.00,12/05/2026,12/05/2026,2026,Salary Deferral', 'Security Ticker'],
      ['a buy with positive dollars', 'Investing Saver Contribution,97184W251,Name,$100.00,2.000,$50.00,12/05/2026,12/05/2026,2026,Salary Deferral', 'Dollars'],
      ['a buy with negative units', 'Investing Saver Contribution,97184W251,Name,-$100.00,-2.000,$50.00,12/05/2026,12/05/2026,2026,Salary Deferral', 'Units'],
      ['a buy with zero units', 'Investing Saver Contribution,97184W251,Name,-$100.00,0,$50.00,12/05/2026,12/05/2026,2026,Salary Deferral', 'Units'],
      ['a buy with no unit price', 'Investing Saver Contribution,97184W251,Name,-$100.00,2.000,,12/05/2026,12/05/2026,2026,Salary Deferral', 'Unit Price'],
      [
        'a buy whose dollars do not match units times price',
        'Investing Saver Contribution,97184W251,Name,-$100.00,2.000,$500.00,12/05/2026,12/05/2026,2026,Salary Deferral',
        'Units',
      ],
      ['a fee sale with positive units', 'Sell for Fees,97184W251,Name,$1.50,0.030,$50.00,12/05/2026,12/05/2026,2026,Salary Deferral', 'Units'],
      ['a fee sale with negative dollars', 'Sell for Fees,97184W251,Name,-$1.50,-0.030,$50.00,12/05/2026,12/05/2026,2026,Salary Deferral', 'Dollars'],
      ['an asset fee with positive dollars', 'Asset Fee,,,$1.50,0,,12/05/2026,12/05/2026,2026,Salary Deferral', 'Dollars'],
      ['an asset fee with units', 'Asset Fee,,,-$1.50,3,,12/05/2026,12/05/2026,2026,Salary Deferral', 'Units'],
    ])('on %s', (_label, row, field) => {
      const errors = errorsOf(csv(CONTRIBUTION, row))
      expect(errors).toHaveLength(1)
      expect(errors[0]).toContain('Row 2')
      expect(errors[0]).toContain(field)
    })

    it('with two prices for one fund on one day', () => {
      const errors = errorsOf(
        csv(BUY, 'Investing Saver Contribution,97184W251,BlackRock Equity Index Fund CL AG,-$110.00,2.000,$55.00,12/05/2026,12/05/2026,2026,Employee Roth'),
      )
      expect(errors[0]).toContain('97184W251')
      expect(errors[0]).toContain('12/05/2026')
    })

    it('and reports every bad row, up to a limit', () => {
      const bad = 'Mystery,,,$1.00,0,,12/05/2026,12/05/2026,2026,Salary Deferral'
      const errors = errorsOf(csv(...Array.from({ length: 30 }, () => bad)))
      expect(errors.length).toBeLessThan(30)
      expect(errors.at(-1)).toMatch(/more/)
    })
  })
})
