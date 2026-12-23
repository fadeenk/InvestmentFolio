<script setup lang="ts">
import { computed, nextTick, ref, useId } from 'vue'
import UpdateFundTicker from '~/components/net-worth/UpdateFundTicker.vue'
import { useImportStore } from '~/stores/import.store'
import { useUiStore } from '~/stores/ui'
import { ValuationMode } from '~/types/enums'
import type { Account } from '~/types/vault'
import { maskAccountNumber } from '~/utils/accounts'
import { FORMAT_NAMES } from '~/utils/bankFile'
import type { FilePlan } from '~/utils/importPlan'
import { fileCounts, moveText, plural } from '~/utils/importText'

/** One bank file on the list, before the save. */
const props = defineProps<{ file: FilePlan }>()

const imports = useImportStore()
const ui = useUiStore()

/** More accounts than this are a list to open, not buttons. */
const MAX_BUTTONS = 4
const MAX_SHOWN = 50

const isOut = computed(() => props.file.state === 'rejected' || props.file.state === 'no-account')
const isWaiting = computed(() => props.file.state === 'needs-account' || props.file.state === 'needs-ticker')
const format = computed(() => (props.file.bank === null ? null : `${FORMAT_NAMES[props.file.bank]} file`))
const counts = computed(() => fileCounts(props.file))
const typedAccounts = computed(() => props.file.accounts.filter((account) => account.valuationMode === ValuationMode.Typed))

/** Two accounts can have one name, so the number tells them apart. */
function accountLabel(account: Account): string {
  const hasTwin = props.file.choices.some((other) => other.id !== account.id && other.displayName === account.displayName)
  return hasTwin && account.accountNumber ? `${account.displayName} ${maskAccountNumber(account.accountNumber)}` : account.displayName
}
const accountItems = computed(() => props.file.choices.map((account) => ({ label: accountLabel(account), value: account.id })))

const rowId = useId()
/** The picked button goes away, so the keyboard moves to what takes its place. */
async function pick(accountId: string | null): Promise<void> {
  imports.pickAccount(props.file.id, accountId)
  await nextTick()
  document.getElementById(`${rowId}-account`)?.querySelector<HTMLElement>('button')?.focus()
}

const isOpen = ref(false)
const shownRecords = computed(() => (isOpen.value ? props.file.added.slice(0, MAX_SHOWN) : []))
</script>

<template>
  <li class="space-y-2 py-2.5 text-xs" data-testid="file-row">
    <div class="flex flex-wrap items-start gap-x-4 gap-y-1.5 sm:flex-nowrap">
      <p class="min-w-0 flex-1 font-medium break-all text-(--ui-text) sm:max-w-56 sm:flex-initial sm:basis-56">{{ file.name }}</p>

      <UButton
        icon="i-lucide-x"
        size="xs"
        color="neutral"
        variant="ghost"
        class="-my-1 shrink-0 sm:order-last"
        :aria-label="`Take ${file.name} off the list`"
        @click="imports.removeFile(file.id)"
      />

      <div :id="`${rowId}-account`" class="min-w-0 basis-full sm:flex-1 sm:basis-0">
        <ul v-if="isOut" class="text-[var(--color-signal-red)]" data-testid="file-reasons">
          <li v-for="reason in file.reasons" :key="reason" class="break-words">{{ reason }}</li>
        </ul>
        <div v-else-if="file.state === 'needs-account'" role="group" :aria-label="`The account of ${file.name}`" class="space-y-1.5">
          <p class="text-[var(--color-signal-amber)]">{{ format }}. Which account?</p>
          <div v-if="file.choices.length <= MAX_BUTTONS" class="flex flex-wrap gap-2">
            <UButton
              v-for="account in file.choices"
              :key="account.id"
              :label="accountLabel(account)"
              size="xs"
              color="neutral"
              variant="outline"
              @click="pick(account.id)"
            />
          </div>
          <USelect
            v-else
            :model-value="undefined"
            :items="accountItems"
            placeholder="Choose an account"
            size="xs"
            class="w-full max-w-64"
            :aria-label="`The account of ${file.name}`"
            @update:model-value="pick(String($event))"
          />
        </div>
        <p v-else class="text-(--ui-text-muted)">
          {{ format }} for <span class="text-(--ui-text)">{{ file.accounts.map(accountLabel).join(' and ') }}</span>
          <UButton v-if="file.choices.length > 1" label="Change" size="xs" color="neutral" variant="link" class="ml-1 p-0" @click="pick(null)" />
        </p>
      </div>

      <p v-if="isOut" class="shrink-0 font-medium text-[var(--color-signal-red)] sm:text-right">Not saved</p>
      <p v-else-if="file.state === 'needs-account'" class="shrink-0 text-(--ui-text-muted) sm:text-right">{{ plural(file.rows, 'record') }}</p>
      <div v-else class="shrink-0 sm:text-right" data-testid="file-counts">
        <p v-for="(part, i) in counts" :key="part" :class="i === 0 && file.added.length > 0 ? 'font-medium text-(--ui-text)' : 'text-(--ui-text-muted)'">
          {{ part }}
        </p>
      </div>
    </div>

    <div v-if="file.questions.length > 0" class="space-y-3 rounded-sm border border-(--ui-border) bg-(--ui-bg) p-2.5">
      <p class="text-(--ui-text-muted)">This file names a fund and gives no ticker. A Sync needs the ticker to read the price. The app asks once.</p>
      <UpdateFundTicker
        v-for="question in file.questions"
        :key="question.name"
        :name="question.name"
        :entry="imports.entries[question.name]"
        :check="imports.checks[question.name]"
        :suggestion="question.suggestion"
        :sample="question.sample"
        @answer="imports.setTicker(question.name, $event)"
        @check="imports.checkTicker(question.name)"
      />
    </div>
    <p v-else-if="file.state === 'needs-ticker'" class="text-[var(--color-signal-amber)]">This file waits for the tickers above.</p>

    <template v-if="!isOut">
      <p v-for="move in file.moves" :key="move.name" class="break-words text-(--ui-text)" data-testid="file-move">{{ moveText(move, false) }}</p>
      <p v-for="account in typedAccounts" :key="account.id" class="text-[var(--color-signal-amber)]">
        {{ accountLabel(account) }} has a typed balance. The records go in, and the balance stays as you typed it.
      </p>
      <p v-if="file.needStandIn.length > 0" class="text-[var(--color-signal-amber)]">
        No stand-in fund is known for {{ file.needStandIn.join(', ') }}. After the save, set one on the Allocation page.
      </p>
      <div v-if="file.rowErrors.length > 0" class="text-[var(--color-signal-red)]" data-testid="row-errors">
        <p>These rows are not imported:</p>
        <ul>
          <li v-for="error in file.rowErrors.slice(0, 5)" :key="error" class="break-words">{{ error }}</li>
          <li v-if="file.rowErrors.length > 5">and {{ file.rowErrors.length - 5 }} more</li>
        </ul>
      </div>
      <p v-if="file.leftOut > 0" class="text-(--ui-text-muted)">
        {{ plural(file.leftOut, 'row') }} left out. Such a row moves no shares and no money, or it repeats the row of a bill that matured.
      </p>
    </template>

    <details v-if="!isOut && !isWaiting && file.added.length > 0" @toggle="isOpen = ($event.target as HTMLDetailsElement).open">
      <summary class="w-fit cursor-pointer text-(--ui-text-muted) hover:text-(--ui-text)">Show new records</summary>
      <div class="mt-1.5 max-h-64 overflow-auto rounded-sm border border-(--ui-border)">
        <table class="min-w-full text-left">
          <thead class="text-(--ui-text-muted)">
            <tr>
              <th scope="col" class="px-2 py-1 font-normal">Date</th>
              <th scope="col" class="px-2 py-1 font-normal">Type</th>
              <th scope="col" class="px-2 py-1 font-normal">Symbol</th>
              <th scope="col" class="px-2 py-1 text-right font-normal">Quantity</th>
              <th scope="col" class="px-2 py-1 text-right font-normal">Price or amount</th>
            </tr>
          </thead>
          <tbody class="font-[var(--font-mono)]">
            <tr v-for="(record, i) in shownRecords" :key="i" class="border-t border-(--ui-border)/60">
              <td class="px-2 py-1 whitespace-nowrap">{{ ui.formatDate(record.date) }}</td>
              <td class="px-2 py-1 whitespace-nowrap">{{ record.type }}</td>
              <td class="px-2 py-1">{{ record.symbol }}</td>
              <td class="px-2 py-1 text-right">{{ record.quantity ? formatQuantity(record.quantity) : '' }}</td>
              <td class="px-2 py-1 text-right">{{ formatCurrency(record.price) }}</td>
            </tr>
          </tbody>
        </table>
        <p v-if="file.added.length > MAX_SHOWN" class="px-2 py-1 text-(--ui-text-muted)">and {{ plural(file.added.length - MAX_SHOWN, 'more record') }}</p>
      </div>
    </details>
  </li>
</template>
