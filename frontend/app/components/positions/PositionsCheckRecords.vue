<script setup lang="ts">
import { computed } from 'vue'
import { useDataStore } from '~/stores/data.store'
import type { AnsweredTransfer } from '~/stores/data.store'
import { useUiStore } from '~/stores/ui'
import type { TransferCheck } from '~/utils/stockLedger'

const dataStore = useDataStore()
const ui = useUiStore()

const names = computed(() => new Map(dataStore.allAccounts.map((account) => [account.id, account.displayName])))

function shares(record: { quantity: number; symbol: string }): string {
  return `${formatNumber(record.quantity)} ${record.symbol}`
}

function accountName(record: { accountId: string }): string {
  return names.value.get(record.accountId) ?? 'Unknown account'
}

function facts(check: TransferCheck): string {
  if (check.kind === 'left-account') return `The file says that ${shares(check)} left ${accountName(check)}, but an older version counted them as arrived.`
  return `${shares(check)} arrived in ${accountName(check)}, which already held ${formatNumber(check.heldQuantity)} from earlier purchases.`
}

function question(check: TransferCheck): string {
  return check.kind === 'left-account' ? 'Did these shares leave the account?' : 'Are these the same shares?'
}

function answerYes(check: TransferCheck): void {
  if (check.kind === 'left-account') dataStore.confirmSharesLeft(check.transactionId)
  else dataStore.answerSameShares(check.transactionId, true)
}

const OUTCOMES: Record<AnsweredTransfer['answer'], string> = {
  'same-shares': 'the same shares, counted once',
  'new-shares': 'counted as new shares',
  'left-account': 'left the account',
}
</script>

<template>
  <div v-if="dataStore.transferChecks.length > 0 || dataStore.answeredTransfers.length > 0" class="space-y-3">
    <section v-if="dataStore.transferChecks.length > 0" data-testid="check-records">
      <h2 class="text-2xs mb-2 font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Check these records</h2>
      <p class="mb-2 text-xs text-(--ui-text-muted)">
        A broker can list shares again when it moves them, for example to a new account system. The shares count in your totals until you answer.
      </p>
      <ul class="divide-y divide-(--ui-border)/60 rounded-sm border border-(--ui-border) text-xs">
        <li
          v-for="check in dataStore.transferChecks"
          :key="check.transactionId"
          :data-testid="`check-${check.transactionId}`"
          class="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
        >
          <p class="min-w-0 text-(--ui-text)">
            <span class="text-(--ui-text-muted)">{{ ui.formatDate(check.date) }}</span>
            {{ facts(check) }}
            <span class="font-medium">{{ question(check) }}</span>
          </p>
          <div class="flex flex-wrap gap-1">
            <UButton
              label="Yes"
              size="xs"
              color="neutral"
              variant="outline"
              :aria-label="`Yes: ${question(check)} ${shares(check)} on ${check.date}`"
              @click="answerYes(check)"
            />
            <UButton
              label="No"
              size="xs"
              color="neutral"
              variant="outline"
              :aria-label="`No: ${question(check)} ${shares(check)} on ${check.date}`"
              @click="dataStore.answerSameShares(check.transactionId, false)"
            />
          </div>
        </li>
      </ul>
    </section>

    <details v-if="dataStore.answeredTransfers.length > 0" data-testid="answered-records" class="text-xs">
      <summary class="cursor-pointer text-(--ui-text-muted)">Answered records ({{ dataStore.answeredTransfers.length }})</summary>
      <ul class="mt-2 divide-y divide-(--ui-border)/60 rounded-sm border border-(--ui-border)">
        <li v-for="record in dataStore.answeredTransfers" :key="record.transactionId" class="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
          <p class="min-w-0 text-(--ui-text)">
            <span class="text-(--ui-text-muted)">{{ ui.formatDate(record.date) }}</span>
            {{ shares(record) }} in {{ accountName(record) }}: {{ OUTCOMES[record.answer] }}.
          </p>
          <UButton
            label="Change answer"
            size="xs"
            color="neutral"
            variant="ghost"
            :aria-label="`Change answer: ${shares(record)} on ${record.date}`"
            @click="dataStore.answerSameShares(record.transactionId, null)"
          />
        </li>
      </ul>
    </details>
  </div>
</template>
