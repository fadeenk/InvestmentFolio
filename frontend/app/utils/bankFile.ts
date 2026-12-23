// ─────────────────────────────────────────────────────────────────────────────
// utils/bankFile.ts
//
// Reads a bank file that the user picked. The columns of the file give its
// format. The file stays in the browser, and nothing here changes the vault.
// ─────────────────────────────────────────────────────────────────────────────

import { Bank, ImportSource } from '@/types/enums'
import { CSV_SCHEMAS_BY_BANK, csvColumns, normalizeDate, parseCsvText, toAssetType, toTransactionType } from '@/utils/csv'
import type { CsvRow } from '@/utils/csv'
import type { NewTransaction } from '@/utils/importMatch'
import { VESTWELL_COLUMNS, readVestwellCsv } from '@/utils/vestwell'
import type { VestwellFile } from '@/utils/vestwell'

/** A record of a file that has no account yet. */
export type FileRow = Omit<NewTransaction, 'accountId'>

export type BankFile =
  | {
      /** All rows go to one account. */
      kind: 'account'
      bank: Exclude<Bank, Bank.VESTWELL>
      rows: FileRow[]
      rowErrors: string[]
      /** Rows that move nothing, or repeat another row of the file. */
      leftOut: number
    }
  /** The rows go to 2 accounts by their funding source. */
  | { kind: 'vestwell'; file: VestwellFile }
  /** `bank` is null when no format has these columns. */
  | { kind: 'rejected'; bank: Bank | null; reasons: string[] }

export const FORMAT_NAMES: Record<Bank, string> = {
  [Bank.SCHWAB]: 'Schwab',
  [Bank.OPTUM]: 'Optum',
  [Bank.VESTWELL]: 'Vestwell',
  [Bank.OTHER]: 'general',
}

/** The general format is last: a file that also has the columns of a bank is that bank's. */
const FORMATS: ReadonlyArray<{ bank: Bank; columns: readonly string[] }> = [
  { bank: Bank.VESTWELL, columns: VESTWELL_COLUMNS.map((column) => column.toLowerCase()) },
  { bank: Bank.SCHWAB, columns: CSV_SCHEMAS_BY_BANK[Bank.SCHWAB].requiredColumns },
  { bank: Bank.OPTUM, columns: CSV_SCHEMAS_BY_BANK[Bank.OPTUM].requiredColumns },
  { bank: Bank.OTHER, columns: CSV_SCHEMAS_BY_BANK[Bank.OTHER].requiredColumns },
]

/** Enough for the columns of any bank file. A photo or a backup that was dropped by mistake is not read further. */
const HEAD_BYTES = 65_536

const reject = (bank: Bank | null, ...reasons: string[]): BankFile => ({ kind: 'rejected', bank, reasons })

const titled = (column: string): string => column.charAt(0).toUpperCase() + column.slice(1)

export function bankOfColumns(columns: readonly string[]): Bank | null {
  const present = new Set(columns.map((column) => column.trim().toLowerCase()))
  return FORMATS.find((format) => format.columns.every((column) => present.has(column)))?.bank ?? null
}

/** Why no format fits. A file that has most columns of one bank gets the names of the missing ones. */
function unknownFile(columns: readonly string[]): BankFile {
  const present = new Set(columns)
  const closest = FORMATS.map((format) => ({ ...format, missing: format.columns.filter((column) => !present.has(column)) })).sort(
    (a, b) => a.missing.length / a.columns.length - b.missing.length / b.columns.length,
  )[0]!
  if (closest.missing.length > closest.columns.length / 2) {
    return reject(null, 'The app does not know this file. It reads CSV files from Schwab, Optum and Vestwell, and its own general format.')
  }
  const names = closest.missing.map(titled).join(', ')
  return reject(
    null,
    `It looks like a ${FORMAT_NAMES[closest.bank]} file, but ${closest.missing.length === 1 ? 'a column is' : 'columns are'} missing: ${names}.`,
  )
}

function readAccountRows(bank: Exclude<Bank, Bank.VESTWELL>, csvRows: readonly CsvRow[]): BankFile {
  const schema = CSV_SCHEMAS_BY_BANK[bank]
  const rows: FileRow[] = []
  const rowErrors: string[] = []
  let leftOut = 0
  for (const [index, row] of csvRows.entries()) {
    if (schema.filterRow && !schema.filterRow(row)) {
      leftOut++
      continue
    }
    try {
      const parsed = schema.mapRow(row)
      rows.push({
        externalId: parsed.externalId,
        type: toTransactionType(parsed.rawType),
        assetType: toAssetType(parsed.assetType, parsed.description),
        symbol: parsed.symbol,
        description: parsed.description,
        quantity: parsed.quantity,
        price: parsed.price,
        date: normalizeDate(parsed.date),
        fees: parsed.fees,
        importSource: ImportSource.CSV_IMPORT,
        notes: parsed.notes,
        matchedLotIds: [],
        ...(parsed.securityTransfer ? { securityTransfer: parsed.securityTransfer } : {}),
      })
    } catch (err) {
      rowErrors.push(`Row ${index + 1}: ${err instanceof Error ? err.message : 'could not be read'}`)
    }
  }
  return { kind: 'account', bank, rows, rowErrors, leftOut }
}

export async function readBankFile(file: Blob): Promise<BankFile> {
  const columns = csvColumns(await file.slice(0, HEAD_BYTES).text())
  if (columns.length === 0) return reject(null, 'The file is empty.')
  const bank = bankOfColumns(columns)
  if (bank === null) return unknownFile(columns)

  const text = await file.text()
  const csvRows = parseCsvText(text)
  if (csvRows.length === 0) return reject(bank, `The ${FORMAT_NAMES[bank]} file has no rows.`)
  if (bank !== Bank.VESTWELL) return readAccountRows(bank, csvRows)
  const vestwell = readVestwellCsv(text)
  return vestwell.ok ? { kind: 'vestwell', file: vestwell.file } : reject(bank, ...vestwell.errors)
}
