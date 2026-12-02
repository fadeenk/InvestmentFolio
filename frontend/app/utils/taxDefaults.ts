import type { AfterTaxSettings } from '@/types/vault'

/** The rates of a new file, in percent. The user sets their own once per file. */
export const DEFAULT_AFTER_TAX_SETTINGS: AfterTaxSettings = {
  longTermRatePct: 15,
  shortTermRatePct: 24,
  incomeRatePct: 22,
  propertySaleCostPct: 8,
}
