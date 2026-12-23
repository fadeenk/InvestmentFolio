import { describe, expect, it } from 'vitest'
import { Bank, ImportSource } from '~/types/enums'
import type { Transaction, VaultPayload } from '~/types/vault'
import { parseTicker, planImport, savedFunds } from '~/utils/importPlan'
import type { FundTickers, ImportPlan } from '~/utils/importPlan'
import { FUND, SECOND_FUND, optum, optumBuy, staged } from '../../helpers/bankFiles'
import { buy, stockAccount, stockPayload } from '../../helpers/stock'

const TODAY = '2026-03-20'
const FILE = optum(optumBuy(FUND, '3/2/2026', 2, 50), optumBuy(FUND, '3/9/2026', 1, 52))

const hsa = (id = 'hsa') => stockAccount(id, { bank: Bank.OPTUM })

/** A record that an older import saved under the fund name. */
const saved = (day: string, shares: number, price: number, partial: Partial<Transaction> = {}) =>
  buy(shares, price, new Date(day).toISOString(), { accountId: 'hsa', symbol: FUND, description: FUND, ...partial })

const open = (partial: Partial<VaultPayload> = {}) => stockPayload([], { assets: [hsa()], ...partial })

async function plan(p: VaultPayload, answers: FundTickers, ...texts: string[]): Promise<ImportPlan> {
  const files = await Promise.all(texts.map((text, i) => staged(`f${i + 1}`, text)))
  return planImport(p, files, answers, TODAY)
}

describe('parseTicker', () => {
  it.each([
    ['smplx', 'SMPLX'],
    [' brk-b ', 'BRK-B'],
    ['0P0000ABCD.L', '0P0000ABCD.L'],
  ])('reads %s', (text, ticker) => {
    expect(parseTicker(text)).toEqual({ ticker })
  })

  it('has nothing for an empty text', () => {
    expect(parseTicker('  ')).toBeNull()
  })

  it.each([['SAMPLE FUND'], ['97184W251'], ['$SMPL'], ['A'.repeat(21)]])('refuses %s', (text) => {
    expect(parseTicker(text)).toHaveProperty('error')
  })
})

describe('the ticker of a fund name', () => {
  it('asks once for each new name of a file, with the newest share price', async () => {
    const { files } = await plan(
      open(),
      {},
      optum(optumBuy(FUND, '3/9/2026', 1, 52), optumBuy(SECOND_FUND, '3/3/2026', 4, 10), optumBuy(FUND, '3/2/2026', 2, 50)),
    )
    expect(files[0]!.state).toBe('needs-ticker')
    expect(files[0]!.questions).toEqual([
      { name: FUND, suggestion: '', sample: { date: '2026-03-09', price: 52 } },
      { name: SECOND_FUND, suggestion: '', sample: { date: '2026-03-03', price: 10 } },
    ])
    expect(files[0]!.unanswered).toEqual([FUND, SECOND_FUND])
  })

  it('sets the ticker as the symbol of the new records and keeps the name as description', async () => {
    const { files, tickers } = await plan(open(), { [FUND]: 'SMPLX' }, FILE)
    expect(files[0]!.state).toBe('ready')
    expect(files[0]!.added.map((t) => [t.symbol, t.description])).toEqual([
      ['SMPLX', FUND],
      ['SMPLX', FUND],
    ])
    expect(files[0]!.questions).toHaveLength(1)
    expect(tickers).toEqual({ [FUND]: 'SMPLX' })
  })

  it('does not ask for a name with a saved answer, also "no ticker"', async () => {
    const known = await plan(open({ fundTickers: { [FUND]: 'SMPLX' } }), {}, FILE)
    expect(known.files[0]).toMatchObject({ state: 'ready', questions: [] })
    expect(known.files[0]!.added[0]!.symbol).toBe('SMPLX')

    const none = await plan(open({ fundTickers: { [FUND]: null } }), {}, FILE)
    expect(none.files[0]).toMatchObject({ state: 'ready', questions: [] })
    expect(none.files[0]!.added[0]!.symbol).toBe(FUND)
  })

  it('keeps the name as symbol for a fund with no ticker', async () => {
    const { files, tickers, symbols } = await plan(open({ transactions: [saved('3/2/2026', 2, 50)] }), { [FUND]: null }, FILE)
    expect(files[0]!.added.map((t) => t.symbol)).toEqual([FUND])
    expect(files[0]!.inApp).toBe(1)
    expect(symbols.size).toBe(0)
    expect(tickers).toEqual({ [FUND]: null })
  })

  it('does not ask for a row with no fund, and not in a file of another bank', async () => {
    const { files } = await plan(open(), {}, optum('3/2/2026,CONTRIBUTIONS,CONTRIBUTIONS,$100.00,,,'))
    expect(files[0]).toMatchObject({ state: 'ready', questions: [] })
  })

  it('asks for a name that 2 files hold in the first one, and both wait', async () => {
    const { files } = await plan(open(), {}, FILE, optum(optumBuy(FUND, '3/16/2026', 1, 53)))
    expect(files.map((f) => f.state)).toEqual(['needs-ticker', 'needs-ticker'])
    expect(files.map((f) => f.questions.length)).toEqual([1, 0])
    expect(files[1]!.unanswered).toEqual([FUND])
  })

  it('counts a row of 2 files once, also when the answer comes later', async () => {
    const waiting = await plan(open(), {}, FILE, FILE)
    const answered = await plan(open(), { [FUND]: 'SMPLX' }, FILE, FILE)
    for (const { files } of [waiting, answered]) expect(files.map((f) => [f.added.length, f.inOtherFile])).toEqual([[2, 0], [0, 2]]) // prettier-ignore
  })

  it('suggests the ticker that the user already gave the records of the fund', async () => {
    const p = open({ transactions: [saved('3/2/2026', 2, 50, { symbol: 'SMPLX' })] })
    expect((await plan(p, {}, FILE)).files[0]!.questions[0]!.suggestion).toBe('SMPLX')
  })

  it('suggests the name itself when it looks like a ticker', async () => {
    const { files } = await plan(open(), {}, optum(optumBuy('SMPLX', '3/2/2026', 2, 50)))
    expect(files[0]).toMatchObject({ state: 'needs-ticker' })
    expect(files[0]!.questions[0]!.suggestion).toBe('SMPLX')
  })
})

describe('the saved records of a fund', () => {
  const records = () => [saved('3/2/2026', 2, 50), saved('2/2/2026', 3, 49), saved('2/3/2026', 1, 49, { importSource: ImportSource.MANUAL, description: '' })]

  it('match the rows and move to the ticker in the account of the file', async () => {
    const other = saved('2/2/2026', 3, 49, { accountId: 'hsa2' })
    const p = open({ assets: [hsa(), stockAccount('hsa2', { bank: Bank.OPTUM, closedOn: '2026-01-01' })], transactions: [...records(), other] })
    const { files, symbols } = await plan(p, { [FUND]: 'SMPLX' }, FILE)
    expect(files[0]).toMatchObject({ inApp: 1, moves: [{ name: FUND, ticker: 'SMPLX', count: 3 }] })
    expect(files[0]!.added).toHaveLength(1)
    expect([...symbols.keys()]).toEqual(p.transactions.slice(0, 3).map((t) => t.id))
    expect(new Set(symbols.values())).toEqual(new Set(['SMPLX']))
  })

  it('match the rows after they moved, and nothing moves again', async () => {
    const moved = records().map((t) => ({ ...t, symbol: 'SMPLX' }))
    const { files, symbols } = await plan(open({ transactions: moved, fundTickers: { [FUND]: 'SMPLX' } }), {}, FILE)
    expect(files[0]).toMatchObject({ inApp: 1, moves: [] })
    expect(symbols.size).toBe(0)
  })

  it('match the rows after the user changed their description', async () => {
    const edited = saved('3/2/2026', 2, 50, { symbol: 'SMPLX', description: 'my first purchase' })
    const p = open({ transactions: [edited], fundTickers: { [FUND]: 'SMPLX' } })
    expect((await plan(p, {}, FILE)).files[0]).toMatchObject({ inApp: 1, moves: [] })

    // Also in the save that changes the ticker.
    const changed = await plan(p, { [FUND]: 'OTHR' }, FILE)
    expect(changed.files[0]).toMatchObject({ inApp: 1, moves: [] })
    expect(changed.changes).toEqual([{ name: FUND, ticker: 'OTHR', count: 1 }])
  })

  it('match the rows after such a change, also when their old ticker goes to another fund in the same save', async () => {
    const edited = saved('3/2/2026', 2, 50, { symbol: 'OTHR', description: 'my first purchase' })
    const p = open({ transactions: [edited], fundTickers: { [SECOND_FUND]: 'OLDX', [FUND]: 'OTHR' } })
    const { files, symbols } = await plan(p, { [SECOND_FUND]: 'OTHR', [FUND]: 'SMPLX' }, FILE)
    expect(files[0]).toMatchObject({ inApp: 1, moves: [] })
    expect(files[0]!.added).toHaveLength(1)
    expect([...symbols]).toEqual([[edited.id, 'SMPLX']])
  })

  it('stay with their fund when a new fund gets the same ticker', async () => {
    const edited = saved('3/2/2026', 2, 50, { symbol: 'SMPLX', description: 'my first purchase' })
    const p = open({ transactions: [edited], fundTickers: { [FUND]: 'SMPLX' } })
    const both = optum(optumBuy(FUND, '3/2/2026', 2, 50), optumBuy(SECOND_FUND, '3/2/2026', 2, 50))
    const { files } = await plan(p, { [SECOND_FUND]: 'SMPLX' }, both)
    expect(files[0]).toMatchObject({ inApp: 1, moves: [] })
    expect(files[0]!.added.map((t) => t.description)).toEqual([SECOND_FUND])
  })

  it('match the rows after such a change, also when 2 funds have the ticker', async () => {
    const edited = saved('3/2/2026', 2, 50, { symbol: 'SMPLX', description: 'my first purchase' })
    const p = open({ transactions: [edited], fundTickers: { [FUND]: 'SMPLX', [SECOND_FUND]: 'SMPLX' } })
    expect((await plan(p, {}, FILE)).files[0]).toMatchObject({ inApp: 1 })
    expect((await plan(p, {}, FILE, FILE)).files.map((f) => [f.added.length, f.inApp, f.inOtherFile])).toEqual([[1, 1, 0], [0, 1, 1]]) // prettier-ignore
  })

  it('cover one row each, by the name or by the ticker', async () => {
    const twice = optum(optumBuy(FUND, '3/2/2026', 2, 50), optumBuy(FUND, '3/2/2026', 2, 50), optumBuy(FUND, '3/2/2026', 2, 50))
    const byName = saved('3/2/2026', 2, 50, { symbol: 'SMPLX' })
    const byTicker = saved('3/2/2026', 2, 50, { symbol: 'SMPLX', description: 'my first purchase' })
    for (const [transactions, inApp] of [[[byName], 1], [[byTicker], 1], [[byName, byTicker], 2]] as const) // prettier-ignore
      expect((await plan(open({ transactions: [...transactions], fundTickers: { [FUND]: 'SMPLX' } }), {}, twice)).files[0]).toMatchObject({ inApp })

    // Rows with no fund, and a fund whose ticker is its name, have only one way to match.
    const cash = '3/2/2026,CONTRIBUTIONS,CONTRIBUTIONS,$100.00,,,'
    const own = optumBuy('SMPLX', '3/2/2026', 2, 50)
    const p = open({ fundTickers: { SMPLX: 'SMPLX' } })
    p.transactions = (await plan(p, {}, optum(cash, own))).files[0]!.added.map((row, i) => ({ ...row, id: `t${i}`, importedAt: '' }))
    expect((await plan(p, {}, optum(cash, cash, own, own))).files[0]).toMatchObject({ inApp: 2 })
  })

  it('do not cover the row of a new fund that gets the same ticker, in any order of the rows', async () => {
    const edited = saved('3/2/2026', 2, 50, { symbol: 'SMPLX', description: 'my first purchase' })
    const p = open({ transactions: [edited], fundTickers: { [FUND]: 'SMPLX' } })
    const [mine, other] = [optumBuy(FUND, '3/2/2026', 2, 50), optumBuy(SECOND_FUND, '3/2/2026', 2, 50)]
    // The fund of the record keeps its ticker, or gives it up in the same save.
    for (const answers of [{ [SECOND_FUND]: 'SMPLX' }, { [SECOND_FUND]: 'SMPLX', [FUND]: 'OTHR' }]) {
      for (const [text, inApp] of [
        [optum(other), 0],
        [optum(other, mine), 1],
        [optum(mine, other), 1],
      ] as const) {
        const file = (await plan(p, answers, text)).files[0]!
        expect(file.inApp).toBe(inApp)
        expect(file.added.map((t) => [t.symbol, t.description])).toEqual([['SMPLX', SECOND_FUND]])
      }
    }
  })

  it('do not match the rows of another fund that has the same ticker', async () => {
    const other = saved('3/2/2026', 2, 50, { symbol: 'SMPLX', description: SECOND_FUND })
    const p = open({ transactions: [other], fundTickers: { [FUND]: 'SMPLX', [SECOND_FUND]: 'SMPLX' } })
    expect((await plan(p, {}, FILE)).files[0]).toMatchObject({ inApp: 0 })
  })

  it('match the rows when the user gave them another symbol by hand', async () => {
    const p = open({ transactions: [saved('3/2/2026', 2, 50, { symbol: 'OTHR' })] })
    expect((await plan(p, { [FUND]: null }, FILE)).files[0]).toMatchObject({ inApp: 1 })
    expect((await plan(p, { [FUND]: 'SMPLX' }, FILE)).files[0]).toMatchObject({ inApp: 1, moves: [{ count: 1 }] })
  })

  it('are counted in one file when 2 files hold the name', async () => {
    const { files } = await plan(open({ transactions: records() }), { [FUND]: 'SMPLX' }, FILE, optum(optumBuy(FUND, '3/16/2026', 1, 53)))
    expect(files.map((f) => f.moves.length)).toEqual([1, 0])
  })
})

describe('a change of a saved ticker', () => {
  const p = () =>
    open({
      assets: [hsa(), hsa('hsa2'), stockAccount('broker')],
      fundTickers: { [FUND]: 'WRNG', [SECOND_FUND]: 'BNDX' },
      transactions: [
        saved('3/2/2026', 2, 50, { symbol: 'WRNG' }),
        saved('3/2/2026', 2, 50, { symbol: 'WRNG', accountId: 'hsa2' }),
        saved('3/3/2026', -1, 50, { symbol: 'WRNG', importSource: ImportSource.MANUAL, description: 'typed by hand' }),
        buy(4, 9, '2026-03-02', { accountId: 'broker', symbol: 'WRNG' }),
      ],
    })

  it('moves the records of every Optum account, with no file', async () => {
    const before = p()
    const { changes, symbols, tickers } = await plan(before, { [FUND]: 'SMPLX' })
    expect(changes).toEqual([{ name: FUND, ticker: 'SMPLX', count: 3 }])
    expect([...symbols.keys()]).toEqual(before.transactions.slice(0, 3).map((t) => t.id))
    expect(tickers).toEqual({ [FUND]: 'SMPLX', [SECOND_FUND]: 'BNDX' })
  })

  it('moves the records back to the name for "no ticker"', async () => {
    const { changes, symbols } = await plan(p(), { [FUND]: null })
    expect(changes).toEqual([{ name: FUND, ticker: null, count: 3 }])
    expect(new Set(symbols.values())).toEqual(new Set([FUND]))
  })

  it('keeps a typed record under the old ticker when another fund has it too', async () => {
    const before = { ...p(), fundTickers: { [FUND]: 'WRNG', [SECOND_FUND]: 'WRNG' } }
    expect((await plan(before, { [FUND]: 'SMPLX' })).changes[0]!.count).toBe(2)
  })

  it('is no change when the answer is the same', async () => {
    const { changes, symbols } = await plan(p(), { [FUND]: 'WRNG' })
    expect(changes).toEqual([])
    expect(symbols.size).toBe(0)
  })

  it('counts for a file on the list too', async () => {
    const { files, changes } = await plan({ ...p(), assets: [hsa()] }, { [FUND]: 'SMPLX' }, FILE)
    expect(changes[0]!.count).toBe(2)
    expect(files[0]).toMatchObject({ state: 'ready', inApp: 1, moves: [] })
    expect(files[0]!.added[0]!.symbol).toBe('SMPLX')
  })
})

it('lists the saved tickers with their records and the newest share price', () => {
  const p = open({
    fundTickers: { [FUND]: 'SMPLX', [SECOND_FUND]: null },
    transactions: [
      saved('3/9/2026', 1, 52, { symbol: 'SMPLX' }),
      saved('3/2/2026', 2, 50, { symbol: 'SMPLX' }),
      saved('3/2/2026', 2, 50, { accountId: 'other' }),
    ],
  })
  expect(savedFunds(p)).toEqual([
    { name: FUND, ticker: 'SMPLX', records: 2, sample: { date: '2026-03-09', price: 52 } },
    { name: SECOND_FUND, ticker: null, records: 0, sample: null },
  ])
  expect(savedFunds(open())).toEqual([])
})

it('drops an answer whose file was taken off the list', async () => {
  expect((await plan(open(), { [FUND]: 'SMPLX' })).tickers).toEqual({})
})
