import { describe, expect, it } from 'vitest'
import { ImportSource } from '~/types/enums'
import { newRows } from '~/utils/importMatch'
import { buy, deposit } from '../../helpers/stock'

const row = () => buy(5, 10, '2026-03-02')

describe('newRows', () => {
  it('keeps every identical row of a file that the account does not have', () => {
    expect(newRows([], [row(), row()])).toHaveLength(2)
  })

  it('adds one row when the file holds it 2 times and the account has it once', () => {
    expect(newRows([row()], [row(), row()])).toHaveLength(1)
  })

  it('adds nothing when the account has as many of the row as the file', () => {
    expect(newRows([row(), row()], [row(), row()])).toEqual([])
  })

  it('adds nothing when the account has more of the row than the file', () => {
    expect(newRows([row(), row(), row()], [row(), row()])).toEqual([])
  })

  it('does not compare a row with a record that the user typed', () => {
    expect(newRows([buy(5, 10, '2026-03-02', { importSource: ImportSource.MANUAL })], [row()])).toHaveLength(1)
  })

  it('keeps the same row of another account', () => {
    expect(newRows([row()], [buy(5, 10, '2026-03-02', { accountId: 'acc2' })])).toHaveLength(1)
  })

  it('compares a row that has a source id by that id only', () => {
    const saved = buy(5, 10, '2026-03-02', { externalId: 'x1' })
    const incoming = [buy(5, 10, '2026-03-02', { externalId: 'x1' }), buy(5, 10, '2026-03-02', { externalId: 'x2' })]
    expect(newRows([saved], incoming).map((t) => t.externalId)).toEqual(['x2'])
  })

  it('keeps the order of the file', () => {
    const rows = [deposit(100, '2026-03-01'), row(), deposit(200, '2026-03-03')]
    expect(newRows([row()], rows).map((t) => t.price)).toEqual([100, 200])
  })
})
