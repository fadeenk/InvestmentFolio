import { daysBetween } from '@/utils/netWorth'
import { formatGrowth, formatPart } from '@/utils/recap'
import type { Recap, RecapGroup, RecapPoint, RecapYear } from '@/utils/recap'

export interface ChartStop {
  x: number
  y: number
  title: string
  value: string
}

export interface ChartLayout {
  width: number
  height: number
  stops: ChartStop[]
  indexAt: (x: number, y: number) => number
}

export interface LabelStyle {
  size: number
  isRotated: boolean
}

export interface WorthBar {
  year: number
  label: string
  isChosen: boolean
  left: number
  center: number
  path: string | null
  color: string
  labelY: number
  isLabelBelow: boolean
}

export interface WorthLayout extends ChartLayout {
  baseline: number
  slot: number
  yearY: number
  valueStyle: LabelStyle
  yearStyle: LabelStyle
  bars: WorthBar[]
}

export interface LineLayout extends ChartLayout {
  baseline: number
  right: number
  path: string
  color: string
  end: { x: number; y: number; label: string } | null
  months: { x: number; label: string }[]
}

export interface OwnedRow {
  key: string
  label: string
  value: string
  color: string
  y: number
  path: string
}

export interface OwnedLayout extends ChartLayout {
  listLeft: number
  rows: OwnedRow[]
}

const GAIN_COLOR = 'var(--color-accent)'
const LOSS_COLOR = 'var(--color-signal-red)'
const OTHER_COLOR = 'var(--chart-others)'

const GROUP_COLORS: Record<string, string> = {
  investments: 'var(--chart-1)',
  'us-stocks': 'var(--chart-1)',
  'intl-stocks': 'var(--chart-4)',
  bonds: 'var(--recap-bonds)',
  cash: 'var(--chart-0)',
  'real-estate': 'var(--chart-6)',
  crypto: 'var(--recap-crypto)',
  'private-companies': 'var(--recap-private-companies)',
  commodities: 'var(--recap-commodities)',
  other: OTHER_COLOR,
  unclassified: 'color-mix(in srgb, var(--chart-others) 50%, var(--ui-bg-elevated))',
}

export function groupColor(key: string): string {
  return GROUP_COLORS[key] ?? OTHER_COLOR
}

const round = (value: number): number => Math.round(value * 100) / 100
const MONO_WIDTH = 0.6
const LABEL_STYLES: readonly LabelStyle[] = [
  { size: 13, isRotated: false },
  { size: 11, isRotated: false },
  { size: 10, isRotated: false },
  { size: 10, isRotated: true },
]

const monoWidth = (text: string, size: number): number => text.length * size * MONO_WIDTH

function labelStyle(labels: readonly string[], slot: number, gap: number): LabelStyle {
  const fits = ({ size, isRotated }: LabelStyle): boolean => isRotated || labels.every((label) => monoWidth(label, size) + gap <= slot)
  return LABEL_STYLES.find(fits)!
}

function labelHeight(labels: readonly string[], { size, isRotated }: LabelStyle): number {
  return isRotated ? Math.max(...labels.map((label) => monoWidth(label, size))) : size
}

const BAR_SHARE = 0.56
const MAX_BAR_WIDTH = 36
const LABEL_GAP = 6

function barPath(center: number, width: number, baseline: number, top: number): string {
  const r = Math.min(3, Math.abs(baseline - top), width / 2)
  const shoulder = round(top + (top < baseline ? r : -r))
  const [left, leftEnd, rightStart, right] = [0, r, width - r, width].map((x) => round(center - width / 2 + x))
  const [end, base] = [round(top), round(baseline)]
  return `M${left},${base}V${shoulder}Q${left},${end} ${leftEnd},${end}H${rightStart}Q${right},${end} ${right},${shoulder}V${base}Z`
}

export function layoutWorth(years: readonly RecapYear[], chosen: number, width: number, height = 184): WorthLayout {
  const slot = width / years.length
  const labels = years.map(({ growthPct }) => formatGrowth(growthPct))
  const valueStyle = labelStyle(labels, slot, 2)
  const yearStyle = labelStyle(['2000'], slot, 4)
  const valueRoom = labelHeight(labels, valueStyle) + LABEL_GAP
  const yearRoom = labelHeight(['2000'], yearStyle) + 8

  const highest = Math.max(0, ...years.map((year) => year.height))
  const lowest = Math.min(0, ...years.map((year) => year.height))
  const top = valueRoom
  const bottom = height - yearRoom - (lowest < 0 ? valueRoom : 0)
  const scale = highest === lowest ? 0 : (bottom - top) / (highest - lowest)
  const baseline = round(scale === 0 ? bottom : top + highest * scale)
  const barWidth = Math.min(MAX_BAR_WIDTH, slot * BAR_SHARE)

  const bars = years.map(({ year, height: worth }, i): WorthBar => {
    const end = baseline - worth * scale
    const center = slot * (i + 0.5)
    const isLabelBelow = worth < 0
    return {
      year,
      label: labels[i]!,
      isChosen: year === chosen,
      left: round(slot * i),
      center: round(center),
      path: worth === 0 ? null : barPath(center, barWidth, baseline, end),
      color: isLabelBelow ? LOSS_COLOR : GAIN_COLOR,
      labelY: round(isLabelBelow ? end + LABEL_GAP + (valueStyle.isRotated ? 0 : valueStyle.size * 0.75) : end - LABEL_GAP),
      isLabelBelow,
    }
  })

  return {
    width,
    height,
    baseline,
    slot,
    yearY: height - (yearStyle.isRotated ? yearRoom - 8 : 0) - 4,
    valueStyle,
    yearStyle,
    bars,
    stops: years.map(({ year, growthPct, height: worth }, i) => ({
      x: bars[i]!.center,
      y: baseline - Math.max(0, worth * scale),
      title: growthPct === null ? String(year) : `${year} against ${year - 1}`,
      value: growthPct === null ? 'No percentage' : bars[i]!.label,
    })),
    indexAt: (x) => Math.max(0, Math.min(years.length - 1, Math.floor(x / slot))),
  }
}

const dayFormat = new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' })
const dateFormat = new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const utc = (date: string): Date => new Date(`${date}T00:00:00Z`)

const MONTHS = [
  { month: '01', label: 'Jan' },
  { month: '04', label: 'Apr' },
  { month: '07', label: 'Jul' },
  { month: '10', label: 'Oct' },
]
const DOT_ROOM = 7
const END_LABEL_SIZE = 14
const AXIS_ROOM = 24

export function layoutLine({ year, line, growthPct }: Pick<Recap, 'year' | 'line' | 'growthPct'>, width: number, height = 120): LineLayout {
  const first = `${year - 1}-12-31`
  const days = daysBetween(first, `${year}-12-31`)
  const endLabel = formatGrowth(growthPct)
  const right = round(width - monoWidth(endLabel, END_LABEL_SIZE) - DOT_ROOM - 6)
  const xOf = (date: string): number => round((right * daysBetween(first, date)) / days)

  const highest = Math.max(0, ...line.map(({ pct }) => pct))
  const lowest = Math.min(0, ...line.map(({ pct }) => pct))
  const top = 10
  const bottom = height - AXIS_ROOM - 8
  const perPoint = highest === lowest ? 0 : (bottom - top) / (highest - lowest)
  const baseline = round(perPoint === 0 ? bottom : top + highest * perPoint)
  const points = line.map(({ date, pct }) => ({ x: xOf(date), y: round(baseline - pct * perPoint) }))
  const last = points.at(-1)

  return {
    width,
    height,
    baseline,
    right,
    path: points.map(({ x, y }, i) => `${i === 0 ? 'M' : 'L'}${x},${y}`).join(''),
    color: (growthPct ?? 0) < 0 ? LOSS_COLOR : GAIN_COLOR,
    end: last ? { ...last, label: endLabel } : null,
    months: MONTHS.map(({ month, label }) => ({ x: xOf(`${year}-${month}-01`), label })),
    stops: points.map((point, i) => ({ ...point, title: dayFormat.format(utc(line[i]!.date)), value: formatGrowth(line[i]!.pct) })),
    indexAt: (x) => points.reduce((best, point, i) => (Math.abs(point.x - x) < Math.abs(points[best]!.x - x) ? i : best), 0),
  }
}

const ROW_HEIGHT = 22
const HOLE = 0.62

function ringPart(cx: number, cy: number, radius: number, from: number, to: number): string {
  const inner = round(radius * HOLE)
  if (to - from > 0.9999) {
    const circle = (r: number, sweep: number): string => `M${cx - r},${cy}A${r},${r} 0 1 ${sweep} ${cx + r},${cy}A${r},${r} 0 1 ${sweep} ${cx - r},${cy}Z`
    return circle(radius, 1) + circle(inner, 0)
  }
  const at = (r: number, turn: number): string => `${round(cx + r * Math.sin(turn * 2 * Math.PI))},${round(cy - r * Math.cos(turn * 2 * Math.PI))}`
  const large = to - from > 0.5 ? 1 : 0
  return `M${at(radius, from)}A${radius},${radius} 0 ${large} 1 ${at(radius, to)}L${at(inner, to)}A${inner},${inner} 0 ${large} 0 ${at(inner, from)}Z`
}

export function layoutOwned(groups: readonly RecapGroup[], width: number, maxHeight = Infinity): OwnedLayout {
  const radius = round(Math.min(66, width * 0.165, maxHeight / 2))
  const rowHeight = Math.min(ROW_HEIGHT, maxHeight / Math.max(1, groups.length))
  const height = round(Math.max(rowHeight * groups.length, radius * 2))
  const cx = round(radius + Math.min(12, width * 0.02))
  const cy = round(height / 2)
  const listTop = (height - rowHeight * groups.length) / 2
  const listLeft = round(cx + radius + Math.min(32, width * 0.06))
  const total = groups.reduce((sum, { pct }) => sum + pct, 0)

  const shares = groups.map(({ pct }) => pct / total)
  const starts = shares.map((_, i) => shares.slice(0, i).reduce((sum, share) => sum + share, 0))
  const rows = groups.map(
    ({ key, label, pct }, i): OwnedRow => ({
      key,
      label,
      value: formatPart(pct),
      color: groupColor(key),
      y: round(listTop + rowHeight * (i + 0.5)),
      path: ringPart(cx, cy, radius, starts[i]!, starts[i]! + shares[i]!),
    }),
  )

  return {
    width,
    height,
    listLeft,
    rows,
    stops: rows.map(({ label, value }, i) => {
      const turn = (starts[i]! + shares[i]! / 2) * 2 * Math.PI
      const middle = radius * ((1 + HOLE) / 2)
      return { x: cx + middle * Math.sin(turn), y: cy - middle * Math.cos(turn), title: label, value }
    }),
    indexAt: (x, y) => {
      if (x >= listLeft - 6) return Math.max(0, Math.min(rows.length - 1, Math.floor((y - listTop) / rowHeight)))
      const distance = Math.hypot(x - cx, y - cy)
      if (distance > radius + 6 || distance < radius * HOLE - 6) return -1
      const turn = (Math.atan2(x - cx, cy - y) / (2 * Math.PI) + 1) % 1
      return Math.max(
        0,
        starts.findLastIndex((start) => start <= turn),
      )
    },
  }
}

export type RecapPart = 'worth' | 'year' | 'owned'

export function recapTitles({ year, endsOn }: Pick<Recap, 'year' | 'endsOn'>): Record<RecapPart, string> {
  const isWhole = endsOn === `${year}-12-31`
  return {
    worth: 'Net worth by year, and the change from the year before',
    year: `During ${year}, since January 1`,
    owned: isWhole ? `What I own, at the end of ${year}` : `What I own, on ${dateFormat.format(utc(endsOn))}`,
  }
}

function lastOfEachMonth(line: readonly RecapPoint[]): RecapPoint[] {
  return line.slice(1).filter(({ date }, i, all) => all[i + 1]?.date.slice(0, 7) !== date.slice(0, 7))
}

function worthSentence({ year, growthPct, height }: RecapYear): string {
  const change = growthPct === null ? 'no percentage' : `${formatGrowth(growthPct)} against ${year - 1}`
  const worth = height < 0 ? 'below 0' : height === 0 ? 'at 0' : `at ${formatPart(height * 100)} of the tallest bar`
  return `${year}: ${change}, Net worth ${worth}`
}

export function recapSentences({ years, line, owned }: Pick<Recap, 'years' | 'line' | 'owned'>): Record<RecapPart, string[]> {
  return {
    worth: years.map(worthSentence),
    year: lastOfEachMonth(line).map(({ date, pct }) => `${dayFormat.format(utc(date))}: ${formatGrowth(pct)}`),
    owned: owned.map(({ label, pct }) => `${label}: ${formatPart(pct)}`),
  }
}

const FILE_PARTS: Record<RecapPart | 'all', string> = { all: '', worth: '-net-worth', year: '-year', owned: '-owned' }

export function recapFileName(year: number, part: RecapPart | 'all'): string {
  return `ifolio-recap-${year}${FILE_PARTS[part]}.png`
}
