import { defineNuxtPlugin } from '#app'
import MountedChart from '~/components/charts/MountedChart.vue'

export default defineNuxtPlugin((nuxtApp) => {
  nuxtApp.vueApp.component('apexchart', MountedChart)
})
