<script setup lang="ts">
import { computed, ref } from 'vue'
import UpdateFundTicker from '~/components/net-worth/UpdateFundTicker.vue'
import { useImportStore } from '~/stores/import.store'
import { moveText, plural } from '~/utils/importText'

/** The tickers that the user gave for the funds of Optum files, and the place to change one. */
const imports = useImportStore()

const isOpen = ref(false)
const moves = computed(() => new Map((imports.plan?.changes ?? []).map((move) => [move.name, move])))
</script>

<template>
  <!-- An open change waits for the save, so the list stays open with it. -->
  <details
    v-if="imports.funds.length > 0"
    class="mt-2 border-t border-(--ui-border)/60 py-2 text-xs"
    data-testid="fund-list"
    :open="isOpen || Object.keys(imports.entries).some((name) => imports.funds.some((fund) => fund.name === name))"
    @toggle="isOpen = ($event.target as HTMLDetailsElement).open"
  >
    <summary class="w-fit cursor-pointer text-(--ui-text-muted) hover:text-(--ui-text)">Tickers of {{ plural(imports.funds.length, 'Optum fund') }}</summary>
    <ul class="mt-1 divide-y divide-(--ui-border)/60">
      <li v-for="fund in imports.funds" :key="fund.name" class="space-y-1.5 py-2" data-testid="fund-row">
        <div v-if="!imports.entries[fund.name]" class="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <p class="min-w-0 flex-1 basis-56 break-words text-(--ui-text)">{{ fund.name }}</p>
          <p class="font-[var(--font-mono)] text-(--ui-text)">{{ fund.ticker ?? 'No ticker' }}</p>
          <p class="text-(--ui-text-muted)">{{ plural(fund.records, 'record') }}</p>
          <UButton
            label="Change"
            size="xs"
            color="neutral"
            variant="outline"
            :aria-label="`Change the ticker of ${fund.name}`"
            @click="imports.changeTicker(fund.name)"
          />
        </div>
        <template v-else>
          <UpdateFundTicker
            :name="fund.name"
            :entry="imports.entries[fund.name]"
            :check="imports.checks[fund.name]"
            :sample="fund.sample"
            @answer="imports.setTicker(fund.name, $event)"
            @check="imports.checkTicker(fund.name)"
          />
          <p v-if="moves.has(fund.name)" class="break-words text-(--ui-text)" data-testid="fund-move">
            {{ moveText(moves.get(fund.name)!, false) }} It goes in with Save update.
          </p>
          <UButton label="Keep it as it was" size="xs" color="neutral" variant="ghost" @click="imports.cancelTicker(fund.name)" />
        </template>
      </li>
    </ul>
  </details>
</template>
