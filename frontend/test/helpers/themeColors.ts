import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

export type Theme = 'light' | 'dark'

const css = readFileSync(resolve('app/assets/css/main.css'), 'utf8')

function variablesOf(selector: string): Map<string, string> {
  const block = css.slice(css.indexOf(`${selector} {`)).split('}')[0]!
  return new Map([...block.matchAll(/(--[\w-]+):\s*(#[0-9a-f]{6});/g)].map(([, name, color]) => [name!, color!]))
}

const themes: Record<Theme, Map<string, string>> = { light: variablesOf(':root'), dark: variablesOf('.dark') }

const channels = (hex: string): number[] => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16))

export function themeColor(value: string, theme: Theme): string {
  const colors = [...value.matchAll(/var\((--[\w-]+)\)/g)].map(([, name]) => themes[theme].get(name === '--ui-bg-elevated' ? '--color-bg-elevated' : name!))
  if (colors.length === 0 || colors.includes(undefined)) throw new Error(`No ${theme} color for ${value}`)
  const [first, second = first] = colors as string[]
  const mixed = channels(first!).map((channel, i) => Math.round((channel + channels(second!)[i]!) / 2))
  return `#${mixed.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`
}

function oklab(hex: string): number[] {
  const [r, g, b] = channels(hex)
    .map((channel) => channel / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as [number, number, number]
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ]
}

export function colorDistance(a: string, b: string): number {
  const [first, second] = [oklab(a), oklab(b)]
  return 100 * Math.hypot(...first.map((value, i) => value - second[i]!))
}
