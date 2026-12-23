// Made-up bank files in each format that the app reads.
import { readBankFile } from '~/utils/bankFile'
import type { StagedFile } from '~/utils/importPlan'

export const SCHWAB_COLUMNS = 'Date,Action,Symbol,Description,Quantity,Price,Fees & Comm,Amount'
export const OPTUM_COLUMNS = 'Date,Transaction type,Requested action,Amount,Fund name,Shares,Share price'
export const GENERAL_COLUMNS = 'Date,type,action,symbol,amount,price,fees,total'
export const VESTWELL_HEADER =
  'Transaction Type,Security Ticker,Security Name,Dollars,Units,Unit Price,Trade Date,Settlement Date,Contribution Year,Funding Source'

export const schwab = (...rows: string[]): string => [SCHWAB_COLUMNS, ...rows].join('\n')
export const optum = (...rows: string[]): string => [OPTUM_COLUMNS, ...rows].join('\n')
export const general = (...rows: string[]): string => [GENERAL_COLUMNS, ...rows].join('\n')
export const vestwell = (...rows: string[]): string => [VESTWELL_HEADER, ...rows].join('\n')

export const csvFile = (name: string, text: string): File => new File([text], name, { type: 'text/csv' })

/** A file on the list of the Update page. */
export const staged = async (id: string, text: string, accountId: string | null = null): Promise<StagedFile> => ({
  id,
  name: `${id}.csv`,
  content: await readBankFile(csvFile(`${id}.csv`, text)),
  accountId,
})

/** A purchase in an Optum file. `date` is M/D/YYYY. */
export const optumBuy = (fund: string, date: string, shares: number, price: number): string =>
  `${date},PURCHASE OF SHARES,CONTRIBUTIONS,$${(shares * price).toFixed(2)},${fund},${shares},$${price.toFixed(2)}`

export const FUND = 'SAMPLE INDEX FUND - A'
export const SECOND_FUND = 'SAMPLE BOND FUND - B'
