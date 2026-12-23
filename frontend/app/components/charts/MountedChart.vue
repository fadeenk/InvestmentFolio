<script setup lang="ts">
import { onMounted, ref } from 'vue'
import VueApexCharts from 'vue3-apexcharts'

// The library also draws when its data changes before the page is in the document. That chart stays empty, and leaving
// the page then throws. A Sync can end at any moment, so the chart waits for the page.
const isMounted = ref(false)
onMounted(() => (isMounted.value = true))
</script>

<template>
  <VueApexCharts v-if="isMounted" />
  <div v-else />
</template>
