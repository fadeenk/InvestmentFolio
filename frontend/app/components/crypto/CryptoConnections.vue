<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { useCryptoStore } from '~/stores/crypto.store'
import { useUiStore } from '~/stores/ui'
import type { ExchangeConnection } from '~/types/vault'

const crypto = useCryptoStore()
const ui = useUiStore()

const newAccountName = ref('')
const provider = ref<ExchangeConnection['provider']>('coinbase')
const form = reactive({ accountId: '', keyName: '', privateKey: '', apiKey: '', address: '', startDate: '' })
const error = ref<string | null>(null)

const providerItems = [
  { label: 'Coinbase (API key)', value: 'coinbase' },
  { label: 'Ethereum address (Etherscan)', value: 'etherscan' },
]
const accountItems = computed(() => crypto.accounts.map((a) => ({ label: a.displayName, value: a.id })))

function run(action: () => void): boolean {
  error.value = null
  try {
    action()
    return true
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'Could not save.'
    return false
  }
}

function addAccount(): void {
  run(() => {
    form.accountId = crypto.addAccount(newAccountName.value)
    newAccountName.value = ''
  })
}

function addConnection(): void {
  run(() => {
    if (provider.value === 'coinbase') {
      crypto.addCoinbaseConnection({ accountId: form.accountId, keyName: form.keyName, privateKey: form.privateKey, startDate: form.startDate })
    } else {
      crypto.addEtherscanConnection({ accountId: form.accountId, apiKey: form.apiKey, address: form.address, startDate: form.startDate })
    }
    form.keyName = ''
    form.privateKey = ''
    form.apiKey = ''
    form.address = ''
    form.startDate = ''
  })
}

function remove(connection: ExchangeConnection): void {
  if (!window.confirm('Remove this connection? Its key is deleted from your file. Records already synced stay.')) return
  run(() => crypto.removeConnection(connection.id))
}

function describe(connection: ExchangeConnection): string {
  return connection.provider === 'coinbase'
    ? `Coinbase key ${connection.keyName.split('/').pop() ?? ''}`
    : `Ethereum address ${connection.address.slice(0, 8)}…${connection.address.slice(-4)}`
}

function syncedLabel(connection: ExchangeConnection): string {
  return connection.lastSyncedAt ? `Synced ${ui.formatDate(connection.lastSyncedAt.slice(0, 10))}` : 'Not synced yet'
}
</script>

<template>
  <section class="space-y-4">
    <h2 class="text-2xs font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Crypto accounts and connections</h2>
    <p class="text-xs text-(--ui-text-muted)">
      Each exchange or wallet is one crypto account. Keys are saved only inside your encrypted file. Use read-only keys: Coinbase "view" only.
    </p>

    <div class="space-y-2">
      <div
        v-for="account in crypto.accounts"
        :key="account.id"
        data-testid="crypto-account"
        class="rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated) px-3 py-2"
      >
        <p class="pr-3 text-sm font-medium text-(--ui-text)">
          {{ account.displayName
          }}<span v-if="account.closedOn" class="text-2xs text-(--ui-text-muted)"> &middot; closed {{ ui.formatDate(account.closedOn) }}</span
          ><ItemNote :name="account.displayName" :note="account.notes" />
        </p>
        <ul class="mt-1 space-y-1">
          <li
            v-for="connection in crypto.connections.filter((c) => c.accountId === account.id)"
            :key="connection.id"
            class="flex items-center justify-between gap-2 text-xs"
          >
            <span class="text-(--ui-text-muted)">{{ describe(connection) }} &middot; {{ syncedLabel(connection) }}</span>
            <UButton
              label="Remove"
              size="xs"
              color="neutral"
              variant="ghost"
              :aria-label="`Remove connection: ${describe(connection)}`"
              @click="remove(connection)"
            />
          </li>
        </ul>
      </div>
      <p v-if="crypto.accounts.length === 0" class="text-xs text-(--ui-text-muted)">No crypto accounts yet. Add one below.</p>
    </div>

    <div class="flex flex-wrap items-center gap-2">
      <UInput
        v-model="newAccountName"
        placeholder="New crypto account name"
        size="xs"
        variant="outline"
        color="neutral"
        aria-label="New crypto account name"
        @keydown.enter.prevent="addAccount"
      />
      <UButton label="Add account" size="xs" color="primary" :disabled="newAccountName.trim() === ''" @click="addAccount" />
    </div>

    <form v-if="crypto.accounts.length > 0" class="space-y-3 rounded-sm border border-(--ui-border) px-3 py-3" @submit.prevent="addConnection">
      <h3 class="text-xs font-medium text-(--ui-text)">Add a connection</h3>
      <div class="grid gap-3 sm:grid-cols-2">
        <UFormField label="Source">
          <USelect v-model="provider" :items="providerItems" aria-label="Connection source" class="w-full" />
        </UFormField>
        <UFormField label="Crypto account">
          <USelect v-model="form.accountId" :items="accountItems" placeholder="Choose an account" aria-label="Crypto account" class="w-full" />
        </UFormField>
      </div>

      <template v-if="provider === 'coinbase'">
        <UFormField label="API key name" help="Looks like organizations/…/apiKeys/…">
          <UInput v-model="form.keyName" aria-label="Coinbase API key name" class="w-full" autocomplete="off" spellcheck="false" />
        </UFormField>
        <UFormField label="Private key" help="The PEM text of the key. It stays in your encrypted file.">
          <UTextarea v-model="form.privateKey" :rows="4" aria-label="Coinbase private key" class="w-full" autocomplete="off" spellcheck="false" />
        </UFormField>
      </template>
      <template v-else>
        <UFormField label="Etherscan API key">
          <UInput v-model="form.apiKey" type="password" aria-label="Etherscan API key" class="w-full" autocomplete="off" spellcheck="false" />
        </UFormField>
        <UFormField label="Ethereum address" help="0x followed by 40 characters. Add one connection for each address.">
          <UInput v-model="form.address" aria-label="Ethereum address" class="w-full" autocomplete="off" spellcheck="false" />
        </UFormField>
      </template>

      <UFormField
        label="Start date (optional)"
        help="Sync ignores records before this date. After you load an older history from a file, set it to the day after the last loaded record."
      >
        <UInput v-model="form.startDate" type="date" aria-label="Start date" class="w-full" />
      </UFormField>

      <p v-if="error" role="alert" class="text-xs text-[var(--color-signal-red)]">{{ error }}</p>
      <UButton type="submit" label="Add connection" size="xs" color="primary" />
    </form>
    <p v-else-if="error" role="alert" class="text-xs text-[var(--color-signal-red)]">{{ error }}</p>
  </section>
</template>
