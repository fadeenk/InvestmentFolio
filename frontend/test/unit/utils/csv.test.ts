import { describe, it, expect } from 'vitest'
import { parseCsvText, toTransactionType, toAssetType, toNumber, toOptionalNumber, normalizeDate, CSV_SCHEMAS_BY_BANK } from '~/utils/csv'
import { TransactionType, AssetType, Bank } from '~/types/enums'

describe('parseCsvText', () => {
  it('parses a basic CSV with headers and rows', () => {
    const csv = 'date,symbol,amount\n2024-01-05,AAPL,10\n2024-01-06,GOOG,5'
    const rows = parseCsvText(csv)
    expect(rows).toHaveLength(2)
    expect(rows[0]).toEqual({ date: '2024-01-05', symbol: 'AAPL', amount: '10' })
    expect(rows[1]).toEqual({ date: '2024-01-06', symbol: 'GOOG', amount: '5' })
  })

  it('handles trailing newlines and empty lines', () => {
    const csv = 'a,b\n1,2\n\n3,4\n\n'
    const rows = parseCsvText(csv)
    expect(rows).toHaveLength(2)
    expect(rows[1]).toEqual({ a: '3', b: '4' })
  })

  it('handles CRLF line endings', () => {
    const csv = 'a,b\r\n1,2\r\n3,4\r\n'
    const rows = parseCsvText(csv)
    expect(rows).toHaveLength(2)
  })

  it('returns empty array for header-only CSV', () => {
    const rows = parseCsvText('a,b,c')
    expect(rows).toHaveLength(0)
  })

  it('returns empty array for single line', () => {
    const rows = parseCsvText('just a line')
    expect(rows).toHaveLength(0)
  })

  it('returns empty array for empty string', () => {
    const rows = parseCsvText('')
    expect(rows).toHaveLength(0)
  })

  it('handles quoted fields with commas inside', () => {
    const csv = 'a,b\n"hello, world",foo'
    const rows = parseCsvText(csv)
    expect(rows).toHaveLength(1)
    expect(rows[0].a).toBe('hello, world')
  })

  it('handles quoted fields with escaped quotes', () => {
    const csv = 'a\n"say ""hello"""'
    const rows = parseCsvText(csv)
    expect(rows).toHaveLength(1)
    expect(rows[0].a).toBe('say "hello"')
  })

  it('trims leading/trailing whitespace from headers and values', () => {
    const csv = '  date , symbol  \n  2024-01-05 , AAPL  '
    const rows = parseCsvText(csv)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toEqual({ date: '2024-01-05', symbol: 'AAPL' })
  })

  it('normalises header names to lowercase', () => {
    const csv = 'Date,Symbol,Amount\n2024-01-05,AAPL,100'
    const rows = parseCsvText(csv)
    expect(rows[0]).toHaveProperty('date')
    expect(rows[0]).toHaveProperty('symbol')
    expect(rows[0]).toHaveProperty('amount')
  })

  it('fills missing trailing columns as empty strings', () => {
    const csv = 'a,b,c\n1,2'
    const rows = parseCsvText(csv)
    expect(rows[0]).toEqual({ a: '1', b: '2', c: '' })
  })
})

describe('toTransactionType', () => {
  it('maps "Buy" variants to TransactionType.Buy', () => {
    expect(toTransactionType('Buy')).toBe(TransactionType.Buy)
    expect(toTransactionType('PURCHASE')).toBe(TransactionType.Buy)
    expect(toTransactionType('PURCHASE OF SHARES')).toBe(TransactionType.Buy)
  })

  it('maps "Sell" variants to TransactionType.Sell', () => {
    expect(toTransactionType('sell')).toBe(TransactionType.Sell)
    expect(toTransactionType('SALE')).toBe(TransactionType.Sell)
    expect(toTransactionType('SALE OF SHARES')).toBe(TransactionType.Sell)
  })

  it('maps "Dividend" variants correctly', () => {
    expect(toTransactionType('DIVIDEND')).toBe(TransactionType.Dividend)
    expect(toTransactionType('DIV')).toBe(TransactionType.Dividend)
    expect(toTransactionType('Cash Dividend')).toBe(TransactionType.Dividend)
    expect(toTransactionType('DIVIDEND RECEIVED')).toBe(TransactionType.Dividend)
    expect(toTransactionType('Dividends Received')).toBe(TransactionType.Dividend)
  })

  it('maps "Interest" variants correctly', () => {
    expect(toTransactionType('Interest')).toBe(TransactionType.Interest)
    expect(toTransactionType('Credit Interest')).toBe(TransactionType.Interest)
  })

  it('maps "Split" to TransactionType.Split', () => {
    expect(toTransactionType('Split')).toBe(TransactionType.Split)
  })

  it('maps deposit-related types', () => {
    expect(toTransactionType('DEPOSIT')).toBe(TransactionType.DEPOSIT)
    expect(toTransactionType('Funds Received')).toBe(TransactionType.DEPOSIT)
    expect(toTransactionType('Contribution')).toBe(TransactionType.DEPOSIT)
  })

  it('maps "Withdrawal" correctly', () => {
    expect(toTransactionType('Withdrawal')).toBe(TransactionType.WITHDRAWAL)
  })

  it('maps Transfer In/Out correctly', () => {
    expect(toTransactionType('Transfer In')).toBe(TransactionType.TRANSFER_IN)
    expect(toTransactionType('Transfer Out')).toBe(TransactionType.TRANSFER_OUT)
  })

  it('maps "Journal" to TransactionType.Journal', () => {
    expect(toTransactionType('Journal')).toBe(TransactionType.Journal)
  })

  it('handles extra whitespace and hyphens', () => {
    expect(toTransactionType('  TRANSFER-IN  ')).toBe(TransactionType.TRANSFER_IN)
    expect(toTransactionType('cash-dividend')).toBe(TransactionType.Dividend)
    expect(toTransactionType('transfer out')).toBe(TransactionType.TRANSFER_OUT)
  })

  it('throws on unsupported type', () => {
    expect(() => toTransactionType('UnknownType')).toThrow('Unsupported transaction type: UnknownType')
  })
})

describe('toAssetType', () => {
  it('maps "BOND" to AssetType.Bond', () => {
    expect(toAssetType('BOND', '')).toBe(AssetType.Bond)
  })

  it('maps "ETF" to AssetType.ETF', () => {
    expect(toAssetType('ETF', '')).toBe(AssetType.ETF)
  })

  it('maps "MUTUALFUND" and "MUTUAL_FUND" to AssetType.MutualFund', () => {
    expect(toAssetType('MUTUALFUND', '')).toBe(AssetType.MutualFund)
    expect(toAssetType('MUTUAL_FUND', '')).toBe(AssetType.MutualFund)
  })

  it('maps "CASH" to AssetType.Cash', () => {
    expect(toAssetType('CASH', '')).toBe(AssetType.Cash)
  })

  it('maps "CRYPTO" to AssetType.Crypto', () => {
    expect(toAssetType('CRYPTO', '')).toBe(AssetType.Crypto)
  })

  it('maps "STOCK" to AssetType.Stock', () => {
    expect(toAssetType('STOCK', '')).toBe(AssetType.Stock)
  })

  it('defaults unknown raw types to Stock', () => {
    expect(toAssetType('OPTION', '')).toBe(AssetType.Stock)
    expect(toAssetType(undefined, '')).toBe(AssetType.Stock)
    expect(toAssetType('', '')).toBe(AssetType.Stock)
  })

  it('detects US Treasury Bills from description regardless of raw type', () => {
    expect(toAssetType('STOCK', 'US TREASURY BILL 1.5% 2025-01-01')).toBe(AssetType.CashEquivalent)
    expect(toAssetType('BOND', 'US TREASURY BIL')).toBe(AssetType.CashEquivalent)
  })

  it('normalises case and whitespace in raw type', () => {
    expect(toAssetType('  etf  ', '')).toBe(AssetType.ETF)
    expect(toAssetType('MutualFund', '')).toBe(AssetType.MutualFund)
  })
})

describe('toNumber', () => {
  it('parses a plain number string', () => {
    expect(toNumber('123.45')).toBe(123.45)
  })

  it('removes dollar signs', () => {
    expect(toNumber('$1,234.56')).toBe(1234.56)
  })

  it('removes commas', () => {
    expect(toNumber('1,234,567.89')).toBe(1234567.89)
  })

  it('handles parenthesised negative numbers', () => {
    expect(toNumber('(100.00)')).toBe(-100)
  })

  it('handles trailing minus sign', () => {
    expect(toNumber('100.00-')).toBe(-100)
  })

  it('handles leading minus sign', () => {
    expect(toNumber('-100.00')).toBe(-100)
  })

  it('handles leading plus sign', () => {
    expect(toNumber('+100.00')).toBe(100)
  })

  it('treats empty string as default value', () => {
    expect(toNumber('', 42)).toBe(42)
  })

  it('treats whitespace-only string as default value', () => {
    expect(toNumber('   ', 42)).toBe(42)
  })

  it('returns default value of 0 when no default given for empty', () => {
    expect(toNumber('')).toBe(0)
  })

  it('throws on completely invalid input', () => {
    expect(() => toNumber('not-a-number')).toThrow('Invalid number: not-a-number')
  })
})

describe('toOptionalNumber', () => {
  it('returns null for empty string', () => {
    expect(toOptionalNumber('')).toBeNull()
  })

  it('returns null for undefined', () => {
    expect(toOptionalNumber(undefined)).toBeNull()
  })

  it('returns null for whitespace-only string', () => {
    expect(toOptionalNumber('   ')).toBeNull()
  })

  it('delegates to toNumber for valid input', () => {
    expect(toOptionalNumber('42.5')).toBe(42.5)
  })

  it('delegates to toNumber for negative values', () => {
    expect(toOptionalNumber('(50)')).toBe(-50)
  })
})

describe('normalizeDate', () => {
  it('returns ISO string for a valid date', () => {
    const result = normalizeDate('2024-01-05')
    expect(result).toBe('2024-01-05T00:00:00.000Z')
  })

  it('throws for invalid date strings', () => {
    expect(() => normalizeDate('not-a-date')).toThrow('Invalid date: not-a-date')
  })
})

describe('CSV_SCHEMAS_BY_BANK', () => {
  describe('Bank.OTHER schema', () => {
    const schema = CSV_SCHEMAS_BY_BANK[Bank.OTHER]

    it('has the correct required columns', () => {
      expect(schema.requiredColumns).toEqual(['date', 'type', 'action', 'symbol', 'amount', 'price', 'fees', 'total'])
    })

    it('mapRow extracts fields correctly', () => {
      const result = schema.mapRow({
        date: '2024-01-05',
        type: 'Buy',
        action: 'Buy',
        symbol: 'AAPL',
        amount: '10',
        price: '150.00',
        fees: '1.00',
        total: '1501.00',
      })
      expect(result.rawType).toBe('Buy')
      expect(result.symbol).toBe('AAPL')
      expect(result.quantity).toBe(10)
      expect(result.price).toBe(150)
      expect(result.date).toBe('2024-01-05')
      expect(result.fees).toBe(1)
    })

    it('uses action as fallback for rawType when type is missing', () => {
      const result = schema.mapRow({
        date: '2024-01-05',
        action: 'Sell',
        symbol: 'AAPL',
        amount: '',
        price: '',
        fees: '',
        total: '',
      })
      expect(result.rawType).toBe('Sell')
    })

    it('handles missing externalId and notes as null', () => {
      const result = schema.mapRow({
        date: '',
        type: '',
        action: '',
        symbol: '',
        amount: '',
        price: '',
        fees: '',
        total: '',
      })
      expect(result.externalId).toBeNull()
      expect(result.notes).toBeNull()
    })
  })

  describe('Bank.OPTUM schema', () => {
    const schema = CSV_SCHEMAS_BY_BANK[Bank.OPTUM]

    it('has the correct required columns', () => {
      expect(schema.requiredColumns).toEqual(['date', 'transaction type', 'requested action', 'amount', 'fund name', 'shares', 'share price'])
    })

    it('mapRow prefers transaction type over requested action', () => {
      const result = schema.mapRow({
        date: '2024-01-05',
        'transaction type': 'BUY',
        'requested action': 'Purchase',
        amount: '1000',
        'fund name': 'Vanguard Total Market',
        shares: '10.5',
        'share price': '95.24',
      })
      expect(result.rawType).toBe('BUY')
      expect(result.symbol).toBe('VANGUARD TOTAL MARKET')
      expect(result.quantity).toBe(10.5)
      expect(result.price).toBe(95.24)
    })

    it('mapRow maps a dividend-reinvestment purchase to its transaction type', () => {
      const result = schema.mapRow({
        date: '9/28/2026',
        'transaction type': 'PURCHASE OF SHARES',
        'requested action': 'DIVIDEND RECEIVED',
        amount: '$28.89',
        'fund name': 'Vanguard 500 Index - A',
        shares: '0.041',
        'share price': '$708.94',
      })
      expect(result.rawType).toBe('PURCHASE OF SHARES')
      expect(toTransactionType(result.rawType)).toBe(TransactionType.Buy)
      expect(result.quantity).toBe(0.041)
      expect(result.price).toBe(708.94)
    })

    it('mapRow values a zero-share cash receipt at amount, not share price', () => {
      const result = schema.mapRow({
        date: '9/28/2026',
        'transaction type': 'CASH RECEIPT',
        'requested action': 'DIVIDEND RECEIVED',
        amount: '$28.89',
        'fund name': 'Vanguard 500 Index - A',
        shares: '0.000',
        'share price': '$708.94',
      })
      expect(result.rawType).toBe('DIVIDEND RECEIVED')
      expect(toTransactionType(result.rawType)).toBe(TransactionType.Dividend)
      expect(result.price).toBe(28.89)
    })

    it('mapRow falls back to transaction type when no requested action', () => {
      const result = schema.mapRow({
        date: '2024-01-05',
        'transaction type': 'SELL',
        'requested action': '',
        amount: '500',
        'fund name': 'Fidelity Fund',
        shares: '',
        'share price': '',
      })
      expect(result.rawType).toBe('SELL')
    })

    it('mapRow uses amount as price when share price is unavailable', () => {
      const result = schema.mapRow({
        date: '',
        'transaction type': '',
        'requested action': '',
        amount: '500',
        'fund name': '',
        shares: '',
        'share price': '',
      })
      expect(result.price).toBe(500)
    })

    it('mapRow defaults fees to 0', () => {
      const result = schema.mapRow({
        date: '',
        'transaction type': '',
        'requested action': '',
        amount: '',
        'fund name': '',
        shares: '',
        'share price': '',
      })
      expect(result.fees).toBe(0)
    })
  })

  describe('Bank.SCHWAB schema', () => {
    const schema = CSV_SCHEMAS_BY_BANK[Bank.SCHWAB]

    it('has the correct required columns', () => {
      expect(schema.requiredColumns).toEqual(['date', 'action', 'symbol', 'description', 'quantity', 'price', 'fees & comm', 'amount'])
    })

    it('mapRow extracts standard fields', () => {
      const result = schema.mapRow({
        date: '2024-01-05',
        action: 'Buy',
        symbol: 'AAPL',
        description: 'APPLE INC',
        quantity: '10',
        price: '150.00',
        'fees & comm': '0.50',
        amount: '1500.50',
      })
      expect(result.symbol).toBe('AAPL')
      expect(result.description).toBe('APPLE INC')
      expect(result.fees).toBe(0.5)
    })

    it('mapRow maps "Full Redemption" action to Sell and negates quantity', () => {
      const result = schema.mapRow({
        date: '2024-01-05',
        action: 'Full Redemption',
        symbol: 'USFR',
        description: 'US TREASURY BILL',
        quantity: '100',
        price: '1.00',
        'fees & comm': '0',
        amount: '100',
      })
      expect(result.rawType).toBe(TransactionType.Sell)
      expect(result.quantity).toBe(-100)
      expect(result.price).toBe(1)
    })

    describe('"Security Transfer" rows', () => {
      const transfer = (quantity: string, amount = '', symbol = 'ABCD') =>
        schema.mapRow({
          date: '2024-01-05',
          action: 'Security Transfer',
          symbol,
          description: 'SAMPLE COMPANY',
          quantity,
          price: '',
          'fees & comm': '',
          amount,
        })
      const unanswered = { sameShares: null, costBasis: null, acquiredOn: null }

      it('moves shares in when the quantity is above 0', () => {
        expect(transfer('50')).toMatchObject({ rawType: TransactionType.TRANSFER_IN, quantity: 50, price: 0, securityTransfer: unanswered })
      })

      it.each([
        ['-1,250', -1250],
        ['1,250-', -1250],
        ['(1,250)', -1250],
      ])('moves shares out for the quantity %s', (quantity, expected) => {
        expect(transfer(quantity)).toMatchObject({ rawType: TransactionType.TRANSFER_OUT, quantity: expected, price: 0, securityTransfer: unanswered })
      })

      it('does not take the amount of a row with shares as a price', () => {
        expect(transfer('50', '$5,000.00')).toMatchObject({ rawType: TransactionType.TRANSFER_IN, quantity: 50, price: 0 })
      })

      it('moves only cash when the row has an amount and no quantity', () => {
        const cashIn = transfer('', '$500.00', '')
        expect(cashIn).toMatchObject({ rawType: TransactionType.TRANSFER_IN, quantity: null, price: 500 })
        expect(cashIn.securityTransfer).toBeUndefined()
        expect(transfer('0', '-$500.00', '')).toMatchObject({ rawType: TransactionType.TRANSFER_OUT, quantity: null, price: 500 })
      })

      it('skips a row with no quantity and no amount', () => {
        expect(schema.filterRow!({ action: 'Security Transfer', quantity: '', amount: '' })).toBe(false)
        expect(schema.filterRow!({ action: 'Security Transfer', quantity: '0', amount: '$0.00' })).toBe(false)
        expect(schema.filterRow!({ action: 'Security Transfer', quantity: '-3', amount: '' })).toBe(true)
        expect(schema.filterRow!({ action: 'Security Transfer', quantity: '', amount: '-$5.00' })).toBe(true)
      })

      it('refuses shares with no symbol', () => {
        expect(() => transfer('50', '', ' ')).toThrow('no symbol')
      })
    })

    describe.each(['Foreign Tax Paid', 'ADR Mgmt Fee'])('"%s" rows', (action) => {
      const charge = (amount: string, partial: Record<string, string> = {}) =>
        schema.mapRow({
          date: '12/14/2026',
          action,
          symbol: 'SMPL',
          description: 'SAMPLE HLDGS CORP F',
          quantity: '',
          price: '',
          'fees & comm': '',
          amount,
          ...partial,
        })

      it('takes the amount out of the cash, and names the charge in the description', () => {
        expect(charge('-$0.31')).toMatchObject({
          rawType: TransactionType.WITHDRAWAL,
          symbol: 'SMPL',
          description: `${action}: SAMPLE HLDGS CORP F`,
          quantity: null,
          price: 0.31,
          fees: 0,
        })
      })

      it('puts a refund into the cash', () => {
        expect(charge('$1,000.31')).toMatchObject({ rawType: TransactionType.DEPOSIT, quantity: null, price: 1000.31 })
      })

      it('uses the name of the charge alone when the row has no description', () => {
        expect(charge('-$0.31', { description: '' }).description).toBe(action)
      })

      it('refuses a row with no amount', () => {
        expect(() => charge('')).toThrow(`The ${action} row of 12/14/2026 has no amount`)
        expect(() => charge('$0.00')).toThrow('has no amount')
      })
    })

    describe('T-bill prices', () => {
      const bill = (action: string, price: string, amount: string, partial: Record<string, string> = {}) =>
        schema.mapRow({
          date: '2024-01-05',
          action,
          symbol: '912797ZZ9',
          description: 'US TREASURY BILL26 U S T BILL DUE 07/01/26',
          quantity: '10,000',
          price,
          'fees & comm': '',
          amount,
          ...partial,
        }).price

      it.each([
        ['Buy', '98.00', '-$9,800.00', 0.98],
        ['Buy', '0.98', '-$9,800.00', 0.98],
        ['Sell', '99.2', '$9,920.00', 0.992],
        ['Sell', '0.992', '$9,920.00', 0.992],
        ['Sell', '', '$9,920.00', 0.992],
        ['Sell', '55', '$9,920.00', 0.992],
        ['Buy', '98.00', '', 0.98],
        ['Sell', '0.992', '', 0.992],
      ])('reads a %s at "%s" for %s as %d per $1', (action, price, amount, expected) => {
        expect(bill(action, price, amount)).toBeCloseTo(expected, 8)
      })

      it('takes the fee out of the amount before it compares', () => {
        expect(bill('Buy', '', '-$9,825.00', { 'fees & comm': '$25.00' })).toBeCloseTo(0.98, 8)
        expect(bill('Sell', '', '$9,895.00', { 'fees & comm': '$25.00' })).toBeCloseTo(0.992, 8)
      })

      it('leaves the price of other securities alone', () => {
        expect(bill('Sell', '99.2', '$9,920.00', { description: 'SAMPLE COMPANY' })).toBe(99.2)
      })
    })

    it('mapRow maps "Journal" with TRANSFER FUNDS to DEPOSIT', () => {
      const result = schema.mapRow({
        date: '2024-01-05',
        action: 'Journal',
        symbol: '',
        description: 'TRANSFER FUNDS CASH',
        quantity: '',
        price: '',
        'fees & comm': '',
        amount: '5000',
      })
      expect(result.rawType).toBe(TransactionType.DEPOSIT)
    })

    describe('reinvested distributions', () => {
      const fund = { date: '03/16/2026', symbol: 'SMPLX', description: 'SAMPLE TARGET FUND', 'fees & comm': '' }

      it.each(['Reinvest Dividend', 'Short Term Cap Gain Reinvest', 'Long Term Cap Gain Reinvest'])('reads "%s" as a Dividend of the amount', (action) => {
        const result = schema.mapRow({ ...fund, action, quantity: '', price: '', amount: '$1,234.56' })
        expect(result).toMatchObject({ rawType: TransactionType.Dividend, symbol: 'SMPLX', quantity: null, price: 1234.56, fees: 0 })
      })

      it('reads "Reinvest Shares" as a Buy at the quantity and the price', () => {
        const result = schema.mapRow({ ...fund, action: 'Reinvest Shares', quantity: '3.125', price: '$16.00', amount: '-$50.00' })
        expect(result).toMatchObject({ rawType: TransactionType.Buy, symbol: 'SMPLX', quantity: 3.125, price: 16, fees: 0 })
      })
    })

    it('filterRow filters out "Full Redemption Adj" rows', () => {
      expect(schema.filterRow!({ action: 'Full Redemption Adj' })).toBe(false)
    })

    it('filterRow keeps normal rows', () => {
      expect(schema.filterRow!({ action: 'Buy' })).toBe(true)
    })

    it('mapRow for "Buy" with US TREASURY BIL divides price by 100', () => {
      const result = schema.mapRow({
        date: '2024-01-05',
        action: 'Buy',
        symbol: 'BIL',
        description: 'US TREASURY BIL 0% 2025-01-15',
        quantity: '10',
        price: '99.75',
        'fees & comm': '0',
        amount: '9.975',
      })
      expect(result.price).toBe(0.9975)
    })
  })
})
