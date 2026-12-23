// A chart with one stacked bar for each year: its data, and where each part of it goes.

import { formatCurrency } from '@/utils/format'

/** One line in the box of a year. A line with no color has no mark. */
export interface BarLine {
  label: string
  amount: number
  color: string | null
}

export interface BarYear {
  year: number
  total: number
  /** The amount of each series, in the order of the series. */
  parts: number[]
  /** The lines of the box, in groups. */
  box: BarLine[][]
}

export interface YearBars {
  /** False when the page already names the only account of the chart. */
  hasLegend: boolean
  /** From the bottom of a bar to its top. */
  series: { label: string; color: string }[]
  years: BarYear[]
}

export interface DrawnYear extends BarYear {
  left: number
  center: number
  shapes: { color: string; path: string }[]
  /** The total above the bar, or null when the totals do not fit. */
  totalLabel: { text: string; y: number } | null
  hasYearLabel: boolean
}

export interface YearBarsLayout {
  /** The width of one year. */
  slot: number
  /** Where the first year starts. */
  left: number
  right: number
  ticks: { y: number; label: string }[]
  years: DrawnYear[]
}

export const CHART_HEIGHT = 240
export const BASELINE = 216
const PLOT_TOP = 24
const RIGHT_MARGIN = 12
const MAX_BAR_WIDTH = 24
const PART_GAP = 2
const LABEL_GAP = 6

const compactFormat = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumSignificantDigits: 3 })

/** An amount with 3 digits at most: $316, $1.23K, $12.3K. An amount below $10 keeps its cents. */
export function shortCurrency(value: number): string {
  if (value < 10 && !Number.isInteger(value)) return formatCurrency(value)
  return compactFormat.format(value < 1000 ? Math.round(value) : value)
}

/** The width of an 11 px label, a little more than it needs. */
const textWidth = (text: string): number => [...text].reduce((width, char) => width + (char === '.' ? 3.5 : 7.5), 0)

/** The size of a step on the amount axis, for 5 lines or less. */
function tickStep(max: number): number {
  const rough = max / 4
  const power = 10 ** Math.floor(Math.log10(rough))
  return [1, 2, 2.5, 5].map((n) => n * power).find((step) => step >= rough) ?? 10 * power
}

/** A part of a bar. The top part has round corners at its top. */
function partPath(x: number, y: number, width: number, height: number, isTop: boolean): string {
  const r = isTop ? Math.min(4, height, width / 2) : 0
  return `M${x},${y + height}v${r - height}q0,${-r} ${r},${-r}h${width - 2 * r}q${r},0 ${r},${r}v${height - r}z`
}

/** Every year stays on the chart. With less space the bars get thinner, and labels that would touch are left out. */
export function layoutYearBars({ series, years }: YearBars, width: number): YearBarsLayout {
  const max = Math.max(0, ...years.map((year) => year.total))
  if (max === 0 || width <= 0) return { slot: 0, left: 0, right: 0, ticks: [], years: [] }

  const step = tickStep(max)
  const steps = Math.ceil(max / step - 1e-9)
  const yOf = (amount: number): number => BASELINE - ((BASELINE - PLOT_TOP) * amount) / (steps * step)
  const ticks = Array.from({ length: steps + 1 }, (_, i) => ({ y: yOf(i * step), label: shortCurrency(i * step) }))

  const left = Math.max(...ticks.map((tick) => textWidth(tick.label))) + LABEL_GAP
  const right = width - RIGHT_MARGIN
  const slot = (right - left) / years.length
  const barWidth = Math.min(MAX_BAR_WIDTH, slot * 0.62)
  const totals = years.map((year) => shortCurrency(year.total))
  const hasTotals = Math.max(...totals.map(textWidth)) + LABEL_GAP <= slot
  const labelEvery = Math.ceil((textWidth('2000') + LABEL_GAP) / slot)

  return {
    slot,
    left,
    right,
    ticks,
    years: years.map((year, i) => {
      const center = left + slot * (i + 0.5)
      const largest = Math.max(...year.parts)
      let below = 0
      const drawn = year.parts.flatMap((amount, k) => {
        const [top, bottom] = [yOf(below + amount), yOf(below)]
        below += amount
        // A part too thin to see is left out, so it does not hide the part below it. The largest one always shows.
        const isVisible = amount > 0 && (bottom - top >= 0.5 || amount === largest)
        return isVisible ? [{ top, height: Math.max(1, bottom - top), color: series[k]!.color }] : []
      })
      const shapes = drawn.map(({ top, height, color }, k) => {
        const gap = k > 0 && height > 2 * PART_GAP ? PART_GAP : 0
        return { color, path: partPath(center - barWidth / 2, top, barWidth, height - gap, k === drawn.length - 1) }
      })
      return {
        ...year,
        left: left + slot * i,
        center,
        shapes,
        totalLabel: hasTotals && year.total > 0 ? { text: totals[i]!, y: yOf(year.total) - 6 } : null,
        // Counted from the last year, so the newest year always has its label.
        hasYearLabel: (years.length - 1 - i) % labelEvery === 0,
      }
    }),
  }
}
