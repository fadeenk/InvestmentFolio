import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import DashboardIncomeChart from '~/components/dashboard/DashboardIncomeChart.vue'
import type { YearBars } from '~/utils/yearBars'

const HOSTILE = '<img src=x onerror="window.hacked = true">'

const data: YearBars = {
  hasLegend: true,
  series: [
    { label: HOSTILE, color: 'red' },
    { label: '2 other accounts', color: 'gray' },
  ],
  years: [2025, 2026].map((year) => ({
    year,
    total: year,
    parts: [year - 500, 500],
    box: [[{ label: HOSTILE, amount: year - 500, color: 'red' }], []],
  })),
}

describe('DashboardIncomeChart', () => {
  let wrapper: ReturnType<typeof open>
  const open = (chart: YearBars) => mount(DashboardIncomeChart, { props: { title: 'Income by year', data: chart }, attachTo: document.body })
  const plot = () => wrapper.get('[role="group"]')
  const box = () => wrapper.find('[data-testid="year-box"]')

  beforeEach(() => {
    // happy-dom measures nothing, so the observer reports a width of 600 px.
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(private report: (entries: unknown[]) => void) {}
        observe = () => this.report([{ contentRect: { width: 600, height: 240 } }])
        disconnect = () => {}
      },
    )
  })
  afterEach(() => {
    wrapper.unmount()
    vi.unstubAllGlobals()
  })

  it('draws a bar for each year and names the series below the chart', async () => {
    wrapper = open(data)
    await nextTick()
    expect(wrapper.text()).toContain('Income by year')
    expect(wrapper.findAll('[data-testid="year"]').map((year) => year.findAll('path').length)).toEqual([2, 2])
    expect(wrapper.findAll('[data-testid="year-bars-legend"] li').map((line) => line.text())).toEqual([HOSTILE, '2 other accounts'])
    expect(box().exists()).toBe(false)
  })

  it('shows the legend of one series only when the data asks for it', async () => {
    const single = { ...data, series: data.series.slice(0, 1), years: data.years.map((year) => ({ ...year, parts: [year.total] })) }
    wrapper = open(single)
    expect(wrapper.findAll('[data-testid="year-bars-legend"] li').map((line) => line.text())).toEqual([HOSTILE])
    await wrapper.setProps({ data: { ...single, hasLegend: false } })
    expect(wrapper.find('[data-testid="year-bars-legend"]').exists()).toBe(false)
  })

  it('opens the box of a year with the keyboard, and closes it with Escape', async () => {
    wrapper = open(data)
    await plot().trigger('keydown', { key: 'ArrowLeft' })
    expect(box().text()).toContain('2026')
    expect(box().text()).toContain('$2,026.00')
    await plot().trigger('keydown', { key: 'ArrowLeft' })
    await plot().trigger('keydown', { key: 'ArrowLeft' })
    expect(box().text()).toContain('2025')
    await plot().trigger('keydown', { key: 'Escape' })
    expect(box().exists()).toBe(false)
  })

  it('closes the box when the data changes', async () => {
    wrapper = open(data)
    await plot().trigger('keydown', { key: 'End' })
    expect(box().exists()).toBe(true)
    await wrapper.setProps({ data: { ...data } })
    expect(box().exists()).toBe(false)
  })

  it('shows an account name as text, never as HTML', async () => {
    wrapper = open(data)
    await plot().trigger('keydown', { key: 'End' })
    expect(box().text()).toContain(HOSTILE)
    expect(wrapper.find('img').exists()).toBe(false)
  })

  it('says so when it has no data', () => {
    wrapper = open({ hasLegend: false, series: [], years: [] })
    expect(wrapper.text()).toContain('No data available')
    wrapper.unmount()
    wrapper = open({ hasLegend: false, series: [], years: [{ year: 2026, total: 0, parts: [], box: [[]] }] })
    expect(wrapper.text()).toContain('No data available')
    expect(wrapper.find('svg').exists()).toBe(false)
  })
})
