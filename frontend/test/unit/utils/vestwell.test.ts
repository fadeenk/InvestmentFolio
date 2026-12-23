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

/** A kind of row that the importer does not know. */
const MATCH = 'Employer Match,,,$5.00,0,,12/05/2026,12/05/2026,2026,Salary Deferral'
const DIVIDEND = 'Dividend,SMPLX,Sample Emerging Markets Idx,$1.12,0,,12/11/2026,12/11/2026,2026,Salary Deferral'
const REINVESTMENT = 'Dividend Reinvestment,SMPLX,Sample Emerging Markets Idx,-$1.12,0.075,$15.00,12/11/2026,12/14/2026,2026,Salary Deferral'

/** Read a file and give its rows their accounts, as an import does. */
function readAndPlace(text: string, accounts: readonly Account[]) {
  const read = readVestwellCsv(text)
  if (!read.ok) return read
  const placed = placeVestwellRows(read.file.rows, accounts)
  if (!placed.ok) return placed
  const { prices, proxies, unmapped, rowErrors } = read.file
  return { ok: true as const, value: { transactions: placed.transactions, prices, proxies, unmapped, rowErrors } }
}

function errorsOf(text: string, accounts: readonly Account[] = ACCOUNTS): string[] {
  const result = readAndPlace(text, accounts)
  if (result.ok) throw new Error('expected the file to be rejected')
  return result.errors
}

/** What goes in from a file with rows that are left out. */
function readPart(text: string, accounts: readonly Account[] = ACCOUNTS) {
  const result = readAndPlace(text, accounts)
  if (!result.ok) throw new Error(result.errors.join(' '))
  return result.value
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

  it('makes a Dividend record of a dividend, and a buy of its reinvestment', () => {
    const result = readAndPlace(csv(DIVIDEND, DIVIDEND.replace('Salary Deferral', 'Employee Roth'), REINVESTMENT), ACCOUNTS)
    if (!result.ok) throw new Error(result.errors.join(' '))

    const [trad, roth, buy] = result.value.transactions
    const dividend = { type: TransactionType.Dividend, symbol: 'SMPLX', description: 'Sample Emerging Markets Idx', quantity: null, price: 1.12, fees: 0 }
    expect(trad).toMatchObject({ ...dividend, accountId: 'trad', assetType: AssetType.MutualFund, importSource: ImportSource.CSV_IMPORT })
    expect(roth).toMatchObject({ ...dividend, accountId: 'roth' })
    expect(buy).toMatchObject({ accountId: 'trad', type: TransactionType.Buy, symbol: 'SMPLX', quantity: 0.075 })
    expect(buy!.quantity! * buy!.price).toBeCloseTo(1.12, 8)
    expect(new Set(result.value.transactions.map((tx) => tx.externalId)).size).toBe(3)
  })

  it('takes a price from the reinvestment of a fund with no public ticker, and none from its dividend', () => {
    const dividend = DIVIDEND.replace('SMPLX', '97184W269')
    const alone = readAndPlace(csv(dividend), ACCOUNTS)
    const both = readAndPlace(csv(dividend, REINVESTMENT.replace('SMPLX', '97184W269')), ACCOUNTS)
    const noStandIn = readAndPlace(csv(DIVIDEND.replace('SMPLX', '12345A678')), ACCOUNTS)
    if (!alone.ok || !both.ok || !noStandIn.ok) throw new Error('expected the files to be read')
    expect(alone.value).toMatchObject({ prices: {}, proxies: { '97184W269': 'EFA' }, unmapped: [] })
    expect(both.value).toMatchObject({ prices: { '97184W269': [{ date: '2026-12-11', close: 15 }] }, proxies: { '97184W269': 'EFA' } })
    expect(noStandIn.value).toMatchObject({ prices: {}, proxies: {}, unmapped: ['12345A678'] })
  })

  it('keeps the ids that saved records have', () => {
    const fee = 'Asset Fee,,,-$1.50,0,,12/06/2026,12/06/2026,2026,Employee Roth'
    const sale = 'Sell for Fees,97184W251,BlackRock Equity Index Fund CL AG,$1.50,-0.030,$50.00,12/06/2026,12/06/2026,2026,Employee Roth'
    const result = readAndPlace(csv(CONTRIBUTION, CONTRIBUTION, BUY, fee, sale), ACCOUNTS)
    if (!result.ok) throw new Error(result.errors.join(' '))
    expect(result.value.transactions.map((tx) => tx.externalId)).toEqual([
      'vestwell|salary deferral|employee contribution|2026-12-05||100|0|1',
      'vestwell|salary deferral|employee contribution|2026-12-05||100|0|2',
      'vestwell|salary deferral|investing saver contribution|2026-12-05|97184W251|-100|2|1',
      'vestwell|employee roth|asset fee|2026-12-06||-1.5|0|1',
      'vestwell|employee roth|sell for fees|2026-12-06|97184W251|1.5|-0.03|1',
    ])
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

  it('takes every row of a fund that has several unit prices on one day, and the first price of the file for that day', () => {
    const { transactions, prices, proxies, rowErrors } = readPart(
      csv(
        BUY,
        'Investing Saver Contribution,97184W251,BlackRock Equity Index Fund CL AG,-$110.04,2.000,$55.00,12/05/2026,12/05/2026,2026,Employee Roth',
        'Sell for Fees,97184W251,BlackRock Equity Index Fund CL AG,$0.90,-0.020,$45.00,12/05/2026,12/05/2026,2026,Salary Deferral',
      ),
    )
    expect(transactions.map(({ accountId, type, quantity }) => [accountId, type, quantity])).toEqual([
      ['trad', TransactionType.Buy, 2],
      ['roth', TransactionType.Buy, 2],
      ['trad', TransactionType.Sell, 0.02],
    ])
    // Dollars ÷ Units, not the Unit Price of the row and not the price of the day.
    expect(transactions[1]!.price).toBeCloseTo(55.02, 8)
    expect(transactions[2]!.price).toBeCloseTo(45, 8)
    expect(prices).toEqual({ '97184W251': [{ date: '2026-12-05', close: 50 }] })
    expect(proxies).toEqual({ '97184W251': 'VOO' })
    expect(rowErrors).toEqual([])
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

    it('when no row can be read, and says how many errors it does not list', () => {
      const bad = 'Mystery,,,$1.00,0,,12/05/2026,12/05/2026,2026,Salary Deferral'
      expect(errorsOf(csv(bad))).toEqual([expect.stringContaining('Row 1: Transaction Type "Mystery"')])
      const errors = errorsOf(csv(...Array.from({ length: 30 }, () => bad)))
      expect(errors).toHaveLength(11)
      expect(errors.at(-1)).toBe('20 more rows have errors.')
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
  })

  describe('leaves out a row that it cannot read, and takes the others', () => {
    it('with a transaction type that it does not know', () => {
      const { transactions, rowErrors } = readPart(csv(CONTRIBUTION, MATCH, BUY))
      expect(transactions.map((tx) => tx.type)).toEqual([TransactionType.DEPOSIT, TransactionType.Buy])
      expect(rowErrors).toEqual(['Row 2: Transaction Type "Employer Match" is not one this importer knows.'])
    })

    it('with a funding source that it does not know', () => {
      const { transactions, rowErrors } = readPart(csv(CONTRIBUTION, CONTRIBUTION.replace('Salary Deferral', 'Employer Money')))
      expect(transactions).toHaveLength(1)
      expect(rowErrors).toEqual(['Row 2: Funding Source "Employer Money" is not Salary Deferral or Employee Roth.'])
    })

    it('and keeps a reason for each of 30 rows', () => {
      const { rowErrors } = readPart(csv(CONTRIBUTION, ...Array.from({ length: 30 }, () => MATCH)))
      expect(rowErrors).toHaveLength(30)
      expect(rowErrors.at(-1)).toMatch(/^Row 31: /)
    })

    it('and takes no price and no stand-in from it', () => {
      const { prices, proxies, unmapped } = readPart(
        csv(CONTRIBUTION, BUY.replace('-$100.00', '$100.00'), BUY.replace('97184W251', '12345A678').replace('$50.00', '$500.00')),
      )
      expect({ prices, proxies, unmapped }).toEqual({ prices: {}, proxies: {}, unmapped: [] })
    })

    it('and needs no account for the funding source of a row that is left out', () => {
      const { transactions, rowErrors } = readPart(csv(CONTRIBUTION, MATCH.replace('Salary Deferral', 'Employee Roth')), [TRAD])
      expect(transactions.map((tx) => tx.accountId)).toEqual(['trad'])
      expect(rowErrors).toHaveLength(1)
    })

    it('and gives the other rows the ids that they have without it', () => {
      const ids = (text: string) => readPart(text).transactions.map((tx) => tx.externalId)
      expect(ids(csv(CONTRIBUTION, MATCH, CONTRIBUTION, BUY))).toEqual(ids(csv(CONTRIBUTION, CONTRIBUTION, BUY)))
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
      ['a dividend with no ticker', DIVIDEND.replace('SMPLX', ''), 'Security Ticker is empty for Dividend'],
      ['a dividend with negative dollars', DIVIDEND.replace('$1.12', '-$1.12'), 'Dollars must be above 0 for Dividend'],
      ['a dividend with units', DIVIDEND.replace('$1.12,0,', '$1.12,0.075,'), 'Units must be 0 for Dividend'],
      ['a dividend with a unit price', DIVIDEND.replace('$1.12,0,', '$1.12,0,$15.00'), 'Unit Price must be empty for Dividend'],
      ['a reinvestment with no ticker', REINVESTMENT.replace('SMPLX', ''), 'Security Ticker is empty for Dividend Reinvestment'],
      ['a reinvestment with positive dollars', REINVESTMENT.replace('-$1.12', '$1.12'), 'Dollars must be below 0 for Dividend Reinvestment'],
      ['a reinvestment with negative units', REINVESTMENT.replace('0.075', '-0.075'), 'Units must be above 0 for Dividend Reinvestment'],
      ['a reinvestment with no unit price', REINVESTMENT.replace('$15.00', ''), 'Unit Price is empty'],
      ['an asset fee with positive dollars', 'Asset Fee,,,$1.50,0,,12/05/2026,12/05/2026,2026,Salary Deferral', 'Dollars'],
      ['an asset fee with units', 'Asset Fee,,,-$1.50,3,,12/05/2026,12/05/2026,2026,Salary Deferral', 'Units'],
    ])('on %s', (_label, row, field) => {
      const { transactions, rowErrors } = readPart(csv(CONTRIBUTION, row))
      expect(transactions).toHaveLength(1)
      expect(rowErrors).toHaveLength(1)
      expect(rowErrors[0]).toContain('Row 2')
      expect(rowErrors[0]).toContain(field)
    })
  })
})
