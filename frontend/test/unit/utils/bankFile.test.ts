import { describe, expect, it, vi } from 'vitest'
import { Bank, TransactionType } from '~/types/enums'
import { bankOfColumns, readBankFile } from '~/utils/bankFile'
import { GENERAL_COLUMNS, OPTUM_COLUMNS, SCHWAB_COLUMNS, VESTWELL_HEADER, csvFile, general, optum, schwab, vestwell } from '../../helpers/bankFiles'

const read = (text: string) => readBankFile(csvFile('sample.csv', text))

describe('bankOfColumns', () => {
  it.each([
    ['Schwab', SCHWAB_COLUMNS, Bank.SCHWAB],
    ['Optum', OPTUM_COLUMNS, Bank.OPTUM],
    ['Vestwell', VESTWELL_HEADER, Bank.VESTWELL],
    ['general', GENERAL_COLUMNS, Bank.OTHER],
  ])('finds the %s format in any column order and case', (_name, header, bank) => {
    const columns = header.split(',')
    expect(bankOfColumns(columns)).toBe(bank)
    expect(bankOfColumns([...columns].reverse().map((column) => column.toUpperCase()))).toBe(bank)
  })

  it('takes a bank before the general format when a file has the columns of both', () => {
    expect(bankOfColumns([...GENERAL_COLUMNS.split(','), ...SCHWAB_COLUMNS.split(',')])).toBe(Bank.SCHWAB)
  })

  it('knows no format for other columns', () => {
    expect(bankOfColumns(['Name', 'Phone'])).toBeNull()
  })
})

describe('readBankFile', () => {
  it('reads the rows of a file for one account', async () => {
    const file = await read(schwab('03/02/2026,Buy,ABCD,SAMPLE COMPANY,5,$10.00,,-$50.00'))
    expect(file).toMatchObject({ kind: 'account', bank: Bank.SCHWAB, rowErrors: [], leftOut: 0 })
    if (file.kind !== 'account') throw new Error('expected rows')
    expect(file.rows).toHaveLength(1)
    expect(file.rows[0]).toMatchObject({ type: TransactionType.Buy, symbol: 'ABCD', quantity: 5, price: 10 })
    expect(file.rows[0]).not.toHaveProperty('accountId')
  })

  it('names the row of an error and keeps the other rows', async () => {
    const file = await read(general('2026-03-02,Buy,Buy,ABCD,5,10,0,50', '2026-03-03,Gift,Gift,ABCD,1,10,0,10', '2026-03-04,Sell,Sell,ABCD,1,10,0,10'))
    if (file.kind !== 'account') throw new Error('expected rows')
    expect(file.rows).toHaveLength(2)
    expect(file.rowErrors).toEqual(['Row 2: Unsupported transaction type: Gift'])
  })

  it('counts the rows that the format leaves out, and an error after one keeps its row number', async () => {
    const file = await read(
      schwab(
        '03/02/2026,Full Redemption Adj,ABCD,SAMPLE BILL,,,,$100.00',
        '03/02/2026,Security Transfer,,SAMPLE NOTE,,,,',
        '03/02/2026,Buy,ABCD,SAMPLE COMPANY,5,ten,,-$50.00',
      ),
    )
    if (file.kind !== 'account') throw new Error('expected rows')
    expect(file.leftOut).toBe(2)
    expect(file.rowErrors).toEqual(['Row 3: Invalid number: ten'])
  })

  it('reads a Vestwell file for its 2 accounts', async () => {
    const file = await read(vestwell('Employee Contribution,,,$100.00,0,,12/05/2026,12/05/2026,2026,Salary Deferral'))
    expect(file.kind).toBe('vestwell')
  })

  it('rejects a Vestwell file with no row that it can read, with the reason', async () => {
    const file = await read(vestwell('Employer Match,,,$5.00,0,,12/07/2026,12/07/2026,2026,Salary Deferral'))
    if (file.kind !== 'rejected') throw new Error('expected a rejected file')
    expect(file.bank).toBe(Bank.VESTWELL)
    expect(file.reasons[0]).toContain('Row 1')
  })

  it('rejects a file that it does not know', async () => {
    const file = await read('Name,Phone\nSample,1')
    if (file.kind !== 'rejected') throw new Error('expected a rejected file')
    expect(file.bank).toBeNull()
    expect(file.reasons.join(' ')).toContain('does not know this file')
  })

  it('names the missing column of a file that is almost a bank file', async () => {
    const file = await read(schwab('x').replace(',Amount', ',Total'))
    if (file.kind !== 'rejected') throw new Error('expected a rejected file')
    expect(file.bank).toBeNull()
    expect(file.reasons.join(' ')).toContain('Schwab')
    expect(file.reasons.join(' ')).toContain('Amount')
    expect(file.reasons.join(' ')).not.toContain('Symbol')
  })

  it.each([
    ['an empty file', '', 'empty'],
    ['a file with blank lines only', '\n \n', 'empty'],
    ['a file with columns and no rows', SCHWAB_COLUMNS, 'no rows'],
  ])('rejects %s', async (_name, text, reason) => {
    const file = await read(text)
    if (file.kind !== 'rejected') throw new Error('expected a rejected file')
    expect(file.reasons.join(' ')).toContain(reason)
  })

  it('reads a file that starts with a byte order mark', async () => {
    const mark = String.fromCharCode(0xfeff)
    expect(await read(mark + optum('9/28/2026,CASH RECEIPT,DIVIDEND RECEIVED,$28.89,Sample Fund - A,0.000,$708.94'))).toMatchObject({ kind: 'account' })
  })

  it('does not read an unknown file past its start', async () => {
    const file = csvFile('photo.jpg', 'x'.repeat(200_000))
    const whole = vi.spyOn(file, 'text')
    const slice = vi.spyOn(file, 'slice')
    expect((await readBankFile(file)).kind).toBe('rejected')
    expect(whole).not.toHaveBeenCalled()
    expect(slice).toHaveBeenCalledWith(0, 65_536)
  })
})
