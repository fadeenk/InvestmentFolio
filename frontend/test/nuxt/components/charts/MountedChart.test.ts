import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { Suspense, defineComponent, h, nextTick, ref } from 'vue'
import MountedChart from '~/components/charts/MountedChart.vue'

const drawn: Array<{ isConnected: boolean; series: unknown }> = []

// Like the library: it draws when it is mounted, and also when its data changes before that.
vi.mock('vue3-apexcharts', async () => {
  const vue = await import('vue')
  return {
    default: vue.defineComponent({
      props: ['type', 'series', 'options', 'height'],
      setup(props) {
        const el = vue.ref<HTMLElement | null>(null)
        const draw = () => drawn.push({ isConnected: el.value?.isConnected ?? false, series: props.series })
        vue.onMounted(draw)
        vue.watch(() => props.series, draw)
        return () => vue.h('div', { ref: el, 'data-testid': 'chart' })
      },
    }),
  }
})

describe('MountedChart', () => {
  it('draws only when the page is in the document, with the newest data', async () => {
    drawn.length = 0
    let load = (): void => {}
    const loaded = new Promise<void>((resolve) => (load = resolve))
    const Slow = defineComponent({
      async setup() {
        await loaded
        return () => h('p', 'loaded')
      },
    })
    const series = ref([1])
    const Page = defineComponent({
      setup: () => () =>
        h(Suspense, null, { default: () => h('div', [h(MountedChart, { type: 'area', series: series.value, options: {}, height: 260 }), h(Slow)]) }),
    })
    const wrapper = mount(Page, { attachTo: document.body })

    // A Sync ends while the page still loads.
    series.value = [2]
    await nextTick()
    expect(drawn).toEqual([])

    load()
    await vi.waitFor(() => expect(wrapper.find('[data-testid="chart"]').exists()).toBe(true))
    expect(drawn).toEqual([{ isConnected: true, series: [2] }])

    series.value = [3]
    await nextTick()
    expect(drawn.at(-1)).toEqual({ isConnected: true, series: [3] })
    wrapper.unmount()
  })
})
