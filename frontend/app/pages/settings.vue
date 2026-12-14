<script setup lang="ts">
import { computed, ref } from 'vue'
import { useAccountFilter } from '~/composables/useAccountFilter'
import { maskAccountNumber } from '~/utils/accounts'
import { useDataStore } from '~/stores/data.store'
import { useMarketStore } from '~/stores/market.store'
import { useNetWorthStore } from '~/stores/netWorth.store'
import { useSyncStore } from '~/stores/sync.store'
import { useVaultStore } from '~/stores/vault.store'
import { AccountType, Bank, CostBasisMethod, Coverage, DateFormat, Theme, TimeRange } from '~/types/enums'
import { COVERAGE_LABELS, institutionName } from '~/utils/insurance'
import type { Account } from '~/types/vault'
import { downloadTextFile } from '~/utils/download'
import { buildItemsCsv, buildValuationsCsv } from '~/utils/exportCsv'
import { todayISO } from '~/utils/netWorth'

const vaultStore = useVaultStore()
const syncStore = useSyncStore()
const dataStore = useDataStore()
const marketStore = useMarketStore()
const netWorthStore = useNetWorthStore()

const editAccountId = ref<string | null>(null)

/** The Coverage select item that means "the default of the kind". */
const DEFAULT_COVERAGE = 'default'
type CoverageChoice = Coverage | typeof DEFAULT_COVERAGE

const editForm = ref({
  displayName: '',
  accountNumber: '',
  bank: Bank.OTHER,
  institution: '',
  coverage: DEFAULT_COVERAGE as CoverageChoice,
  type: AccountType.CASH,
  costBasisMethod: CostBasisMethod.FIFO,
  initialBalance: 0,
})

const passphraseForm = ref({
  current: '',
  next: '',
  confirm: '',
})
const passphraseError = ref<string | null>(null)
const passphraseSuccess = ref<string | null>(null)
const passphraseSaving = ref(false)
const importAccountId = ref<string | null>(null)
const importFile = ref<File | null>(null)
const importErrors = ref<string[]>([])
const importsVestwell = computed(() => dataStore.allAccounts.find((a) => a.id === importAccountId.value)?.bank === Bank.VESTWELL)

const themeOptions = [Theme.LIGHT, Theme.DARK, Theme.SYSTEM]
const currencyOptions = ['USD']
const dateFormatOptions = [DateFormat.MM_DD_YYYY, DateFormat.DD_MM_YYYY, DateFormat.YYYY_MM_DD]
const timeRangeOptions = [TimeRange.ONE_DAY, TimeRange.ONE_WEEK, TimeRange.ONE_MONTH, TimeRange.THREE_MONTHS, TimeRange.YTD, TimeRange.ONE_YEAR, TimeRange.ALL]
const bankOptions = Object.values(Bank)
const costBasisOptions = Object.values(CostBasisMethod)

const displayPreferences = computed(() => {
  return (
    vaultStore.payload?.metadata.displayPreferences ?? {
      theme: Theme.SYSTEM,
      currencyFormat: 'USD',
      dateFormat: DateFormat.MM_DD_YYYY,
      defaultAccountFilter: null,
      defaultCostBasisMethod: CostBasisMethod.FIFO,
      defaultTimeRange: TimeRange.YTD,
    }
  )
})

const importStatusLabel = computed(() => {
  if (syncStore.isSyncing) return 'Importing'
  if (syncStore.lastError) return 'Error'
  if (vaultStore.payload?.lastSyncSummary) return 'Ready'
  return 'Idle'
})

// The import list and the account list hide closed accounts like the account filters; the import choice resets when hidden.
const { accounts: orderedAccounts, showClosed, closedCount } = useAccountFilter(importAccountId)

const accountOptions = computed(() => {
  // A saved default that is now hidden stays in the list, so the menu does not go blank.
  const saved = displayPreferences.value.defaultAccountFilter
  const shownIds = new Set(orderedAccounts.value.map((a) => a.id))
  const listed = dataStore.allAccounts.filter((a) => a.id === saved || shownIds.has(a.id))
  return [
    {
      id: 'ALL',
      label: 'All accounts',
    },
    ...listed.map((account) => ({
      id: account.id,
      label: account.displayName,
    })),
  ]
})

function updateDisplayPreference<K extends keyof typeof displayPreferences.value>(key: K, value: (typeof displayPreferences.value)[K]): void {
  vaultStore.mutatePayload((payload) => {
    payload.metadata.displayPreferences[key] = value
  })
}

function resetForm(): void {
  editAccountId.value = null
  editForm.value = {
    displayName: '',
    accountNumber: '',
    bank: Bank.OTHER,
    institution: '',
    coverage: DEFAULT_COVERAGE,
    type: AccountType.CASH,
    costBasisMethod: CostBasisMethod.FIFO,
    initialBalance: 0,
  }
}

const coverageItems = [
  { label: 'Coverage: default for the kind', value: DEFAULT_COVERAGE },
  ...Object.values(Coverage).map((c) => ({ label: `Coverage: ${COVERAGE_LABELS[c]}`, value: c })),
]

/** The coverage to save: undefined for the default of the kind. */
function chosenCoverage(): Coverage | undefined {
  const c = editForm.value.coverage
  return c === DEFAULT_COVERAGE ? undefined : c
}

function startEdit(account: Account): void {
  editAccountId.value = account.id
  const payload = vaultStore.payload
  const costBasisMethod =
    payload?.metadata.costBasisMethodByAccount[account.id] ?? payload?.metadata.displayPreferences.defaultCostBasisMethod ?? CostBasisMethod.FIFO
  editForm.value = {
    displayName: account.displayName,
    accountNumber: account.accountNumber,
    bank: account.bank,
    institution: account.institution ?? '',
    coverage: account.coverage ?? DEFAULT_COVERAGE,
    type: account.type,
    costBasisMethod,
    initialBalance: 0,
  }
}

function saveEdit(): void {
  if (!editAccountId.value) return
  if (!editForm.value.displayName || !editForm.value.accountNumber) return

  dataStore.updateAccount(editAccountId.value, {
    displayName: editForm.value.displayName,
    accountNumber: editForm.value.accountNumber,
    bank: editForm.value.bank,
    institution: editForm.value.institution,
    coverage: chosenCoverage(),
    type: editForm.value.type,
  })
  vaultStore.mutatePayload((p) => {
    if (editAccountId.value) {
      p.metadata.costBasisMethodByAccount[editAccountId.value] = editForm.value.costBasisMethod
    }
  })
  resetForm()
}

function addAccount(): void {
  if (!editForm.value.displayName || !editForm.value.accountNumber) return

  const accountId = dataStore.addAccount({
    bank: editForm.value.bank,
    institution: editForm.value.institution,
    coverage: chosenCoverage(),
    type: editForm.value.type,
    displayName: editForm.value.displayName,
    accountNumber: editForm.value.accountNumber,
    initialBalance: Number(editForm.value.initialBalance) || 0,
  })

  vaultStore.mutatePayload((p) => {
    p.metadata.costBasisMethodByAccount[accountId] = editForm.value.costBasisMethod
  })

  resetForm()
}

/** Swap the account with its shown neighbour. The order covers every account, so a hidden closed account keeps its place. */
function moveAccount(accountId: string, direction: -1 | 1): void {
  const shownIds = orderedAccounts.value.map((a) => a.id)
  const neighbourId = shownIds[shownIds.indexOf(accountId) + direction]
  if (!shownIds.includes(accountId) || neighbourId === undefined) return

  const accountIds = dataStore.allAccounts.map((a) => a.id)
  const index = accountIds.indexOf(accountId)
  const target = accountIds.indexOf(neighbourId)
  if (index === -1 || target === -1) return

  accountIds[index] = neighbourId
  accountIds[target] = accountId

  dataStore.reorderAccounts(accountIds)
}

function exportVaultJson(): void {
  if (!vaultStore.payload) return

  // The export is a plain file, so the exchange keys stay out of it (ADR 0002: keys live only in the encrypted file).
  const exportable = { ...vaultStore.payload, exchangeConnections: [] }
  const blob = new Blob([JSON.stringify(exportable, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `ifolio-vault-${new Date().toISOString().slice(0, 10)}.json`
  anchor.click()
  URL.revokeObjectURL(url)
}

function exportItemsCsv(): void {
  if (!vaultStore.payload) return
  const csv = buildItemsCsv(netWorthStore.snapshot, netWorthStore.afterTax)
  downloadTextFile(`ifolio-net-worth-${todayISO()}.csv`, csv, 'text/csv')
}

function exportValuationsCsv(): void {
  if (!vaultStore.payload) return
  downloadTextFile(`ifolio-valuations-${todayISO()}.csv`, buildValuationsCsv(vaultStore.payload), 'text/csv')
}

function onImportFileChange(event: Event): void {
  const target = event.target as HTMLInputElement
  importFile.value = target.files?.[0] ?? null
}

async function importTransactions(): Promise<void> {
  importErrors.value = []

  if (!importAccountId.value) {
    importErrors.value = ['Select an account for the import.']
    return
  }

  if (!importFile.value) {
    importErrors.value = ['Select a CSV file to import.']
    return
  }

  const result = await syncStore.importCsv(importFile.value, importAccountId.value)
  importErrors.value = result.errors
}

function clearVaultData(): void {
  const shouldDelete = window.confirm('Delete all vault data from memory? This cannot be undone.')
  if (!shouldDelete) return

  vaultStore.mutatePayload((payload) => {
    payload.assets = []
    payload.debts = []
    payload.valuations = []
    payload.positions = []
    payload.transactions = []
    payload.taxLots = []
    payload.dividends = []
    payload.closedLots = []
    payload.priceHistory = {}
    payload.exchangeConnections = []
    payload.worthlessCoins = []
    payload.fundData = {}
    payload.fundOverrides = {}
    payload.lastSyncSummary = null
    payload.lastSyncedAt = null
  })
}

const isRebuilding = ref(false)

async function confirmRebuildLedger(): Promise<void> {
  const shouldRebuild = window.confirm(
    'Rebuild ledger from transactions? This will recalculate all positions and balance history based on your transaction history.',
  )
  if (!shouldRebuild) return

  isRebuilding.value = true
  try {
    await dataStore.rebuildLedger()
  } finally {
    isRebuilding.value = false
  }
}

async function changePassphrase(): Promise<void> {
  passphraseError.value = null
  passphraseSuccess.value = null

  if (!passphraseForm.value.current || !passphraseForm.value.next || !passphraseForm.value.confirm) {
    passphraseError.value = 'All passphrase fields are required.'
    return
  }

  if (passphraseForm.value.next.length < 8) {
    passphraseError.value = 'New passphrase must be at least 8 characters.'
    return
  }

  if (passphraseForm.value.next !== passphraseForm.value.confirm) {
    passphraseError.value = 'New passphrase and confirmation do not match.'
    return
  }

  if (passphraseForm.value.current === passphraseForm.value.next) {
    passphraseError.value = 'New passphrase must be different from current passphrase.'
    return
  }

  passphraseSaving.value = true

  try {
    await vaultStore.changePassphrase(passphraseForm.value.current, passphraseForm.value.next)
    passphraseForm.value = {
      current: '',
      next: '',
      confirm: '',
    }
    passphraseSuccess.value = 'Passphrase updated successfully.'
  } catch (error) {
    passphraseError.value = error instanceof Error ? error.message : 'Passphrase update failed.'
  } finally {
    passphraseSaving.value = false
  }
}
</script>

<template>
  <div class="mx-auto w-full max-w-7xl space-y-6 px-4 py-4">
    <h1 class="sr-only">Settings</h1>
    <div class="flex items-center justify-between">
      <UButton label="Investments" to="/dashboard" color="neutral" variant="ghost" size="xs" />
    </div>

    <!-- Transaction import section -->
    <section>
      <h2 class="text-2xs mb-3 font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Transaction import</h2>
      <div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div class="rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated) p-3">
          <p class="text-2xs tracking-wide text-(--ui-text-muted) uppercase">Status</p>
          <p class="text-sm font-[var(--font-mono)] font-semibold text-(--ui-text)">{{ importStatusLabel }}</p>
        </div>
        <div class="rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated) p-3">
          <p class="text-2xs tracking-wide text-(--ui-text-muted) uppercase">Last import</p>
          <p class="text-sm font-[var(--font-mono)] font-semibold text-(--ui-text)">
            {{ vaultStore.payload?.lastSyncSummary?.completedAt ? new Date(vaultStore.payload.lastSyncSummary.completedAt).toLocaleString() : 'Never' }}
          </p>
        </div>
        <div class="rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated) p-3">
          <p class="text-2xs tracking-wide text-(--ui-text-muted) uppercase">Imported rows</p>
          <p class="text-sm font-[var(--font-mono)] font-semibold text-(--ui-text)">{{ vaultStore.payload?.lastSyncSummary?.transactionsAdded ?? 0 }}</p>
        </div>
        <div class="rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated) p-3">
          <p class="text-2xs tracking-wide text-(--ui-text-muted) uppercase">Deduplicated</p>
          <p class="text-sm font-[var(--font-mono)] font-semibold text-(--ui-text)">{{ vaultStore.payload?.lastSyncSummary?.deduplicatedCount ?? 0 }}</p>
        </div>
      </div>
      <div class="mt-3 grid gap-3 md:grid-cols-2">
        <USelect
          v-model="importAccountId"
          :items="[{ label: 'Select account', value: null }, ...orderedAccounts.map((a) => ({ label: a.displayName, value: a.id }))]"
          aria-label="Select account for import"
          size="xs"
          variant="outline"
          color="neutral"
        />
        <!-- File input needs native <input> -- UInput doesn't support file type -->
        <input
          type="file"
          accept=".csv,text/csv"
          aria-label="Select CSV file to import"
          :class="
            'rounded-sm border border-(--ui-border) bg-(--ui-bg) px-3 py-2 text-xs ' +
            'file:mr-3 file:rounded-sm file:border-0 file:bg-(--ui-bg-elevated) file:px-2 file:py-1 file:text-xs file:text-(--ui-text)'
          "
          @change="onImportFileChange"
        />
      </div>
      <p v-if="importsVestwell" class="mt-3 text-xs text-(--ui-text-muted)">
        A Vestwell file fills both of your Vestwell accounts: each row goes to the Traditional or the Roth 401(k) by its Funding Source. The whole file is
        rejected if any column or row is wrong.
      </p>
      <div
        v-if="importErrors.length > 0"
        role="alert"
        :class="
          'mt-3 rounded-sm border ' +
          'border-[var(--color-signal-red)]/30 bg-[var(--color-signal-red)]/10 px-3 py-2 text-xs font-[var(--font-mono)] text-[var(--color-signal-red)]'
        "
      >
        {{ importErrors.join(' ') }}
      </div>
      <div class="mt-3 flex flex-wrap gap-2">
        <UButton label="Import CSV" size="xs" color="primary" :loading="syncStore.isSyncing" @click="importTransactions" />
      </div>
    </section>

    <!-- Market data section -->
    <section>
      <h2 class="text-2xs mb-3 font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Market data</h2>
      <div class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <div class="rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated) p-3">
          <p class="text-2xs tracking-wide text-(--ui-text-muted) uppercase">Status</p>
          <p class="text-sm font-[var(--font-mono)] font-semibold text-(--ui-text)">{{ marketStore.syncStatus }}</p>
        </div>
        <div class="rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated) p-3">
          <p class="text-2xs tracking-wide text-(--ui-text-muted) uppercase">Symbols cached</p>
          <p class="text-sm font-[var(--font-mono)] font-semibold text-(--ui-text)">{{ Object.keys(vaultStore.payload?.priceHistory ?? {}).length }}</p>
        </div>
        <div class="rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated) p-3">
          <p class="text-2xs tracking-wide text-(--ui-text-muted) uppercase">
            {{ marketStore.progress ? `Fetching ${marketStore.progress.current} / ${marketStore.progress.total}` : 'Progress' }}
          </p>
        </div>
      </div>
      <div
        v-if="marketStore.lastError"
        role="alert"
        :class="
          'mt-3 rounded-sm border ' +
          'border-[var(--color-signal-red)]/30 bg-[var(--color-signal-red)]/10 px-3 py-2 text-xs font-[var(--font-mono)] text-[var(--color-signal-red)]'
        "
      >
        {{ marketStore.lastError }}
      </div>
      <div class="mt-3 flex flex-wrap gap-2">
        <UButton
          label="Refresh Prices"
          size="xs"
          color="primary"
          :loading="marketStore.isSyncing"
          :disabled="marketStore.isSyncing"
          @click="marketStore.refreshMarketData()"
        />
      </div>
    </section>

    <!-- Account management section -->
    <section>
      <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 class="text-2xs font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Account management</h2>
        <USwitch v-if="closedCount > 0" v-model="showClosed" size="xs" :label="`Show closed accounts (${closedCount})`" aria-label="Show closed accounts" />
      </div>
      <div class="space-y-2">
        <div
          v-for="(account, index) in orderedAccounts"
          :key="account.id"
          class="rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated) px-3 py-2"
          data-testid="managed-account"
        >
          <div class="flex items-center justify-between gap-2">
            <div>
              <p class="text-sm font-medium text-(--ui-text)">{{ account.displayName }}</p>
              <p class="text-2xs text-(--ui-text-muted)">
                {{ institutionName(account) || account.bank }} &middot; {{ account.type }} &middot; {{ maskAccountNumber(account.accountNumber) }}
              </p>
            </div>
            <div class="flex gap-1">
              <UButton label="Edit" size="xs" color="neutral" variant="ghost" :aria-label="`Edit ${account.displayName}`" @click="startEdit(account)" />
              <UButton
                icon="i-lucide-chevron-up"
                size="xs"
                color="neutral"
                variant="ghost"
                aria-label="Move account up"
                :disabled="index === 0"
                @click="moveAccount(account.id, -1)"
              />
              <UButton
                icon="i-lucide-chevron-down"
                size="xs"
                color="neutral"
                variant="ghost"
                aria-label="Move account down"
                :disabled="index === orderedAccounts.length - 1"
                @click="moveAccount(account.id, 1)"
              />
            </div>
          </div>
        </div>
      </div>
      <!-- Add/edit form -->
      <div class="mt-3 rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated) p-3">
        <p class="mb-3 text-xs font-medium text-(--ui-text)">{{ editAccountId ? 'Edit account' : 'Add account' }}</p>
        <div class="grid gap-3 md:grid-cols-2">
          <UInput v-model="editForm.displayName" placeholder="Display name" aria-label="Account display name" size="xs" variant="outline" color="neutral" />
          <UInput v-model="editForm.accountNumber" placeholder="Account number" aria-label="Account number" size="xs" variant="outline" color="neutral" />
          <USelect
            v-model="editForm.bank"
            :items="bankOptions.map((b) => ({ label: b, value: b }))"
            aria-label="Bank"
            size="xs"
            variant="outline"
            color="neutral"
          />
          <UInput
            v-model="editForm.institution"
            placeholder="Institution (bank or broker name)"
            aria-label="Institution"
            size="xs"
            variant="outline"
            color="neutral"
          />
          <USelect v-model="editForm.coverage" :items="coverageItems" aria-label="Coverage" size="xs" variant="outline" color="neutral" />
          <USelect
            v-model="editForm.type"
            :items="Object.values(AccountType).map((t) => ({ label: t, value: t }))"
            aria-label="Account type"
            size="xs"
            variant="outline"
            color="neutral"
          />
          <USelect
            v-model="editForm.costBasisMethod"
            :items="costBasisOptions.map((c) => ({ label: c, value: c }))"
            aria-label="Cost basis method"
            size="xs"
            variant="outline"
            color="neutral"
          />
          <UInput
            v-if="!editAccountId"
            :model-value="editForm.initialBalance"
            placeholder="Initial balance"
            type="number"
            step="0.01"
            size="xs"
            variant="outline"
            color="neutral"
            @update:model-value="editForm.initialBalance = Number($event)"
          />
        </div>
        <div class="mt-3 flex flex-wrap gap-2">
          <UButton :label="editAccountId ? 'Save changes' : 'Add account'" size="xs" color="primary" @click="editAccountId ? saveEdit() : addAccount()" />
          <UButton v-if="editAccountId" label="Cancel" size="xs" color="neutral" variant="outline" @click="resetForm" />
        </div>
      </div>
    </section>

    <SettingsOwners />

    <SettingsAfterTax />

    <!-- Vault management section -->
    <section>
      <h2 class="text-2xs mb-3 font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Vault management</h2>
      <!-- Change passphrase -->
      <div class="mb-3 rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated) p-3">
        <p class="mb-3 text-xs font-medium text-(--ui-text)">Change passphrase</p>
        <div class="grid gap-3 md:grid-cols-3">
          <UInput
            v-model="passphraseForm.current"
            placeholder="Current passphrase"
            type="password"
            aria-label="Current passphrase"
            size="xs"
            variant="outline"
            color="neutral"
          />
          <UInput
            v-model="passphraseForm.next"
            placeholder="New passphrase"
            type="password"
            aria-label="New passphrase"
            size="xs"
            variant="outline"
            color="neutral"
          />
          <UInput
            v-model="passphraseForm.confirm"
            placeholder="Confirm new passphrase"
            type="password"
            aria-label="Confirm new passphrase"
            size="xs"
            variant="outline"
            color="neutral"
          />
        </div>
        <div
          v-if="passphraseError"
          role="alert"
          :class="
            'mt-3 rounded-sm border ' +
            'border-[var(--color-signal-red)]/30 bg-[var(--color-signal-red)]/10 px-3 py-2 text-xs font-[var(--font-mono)] text-[var(--color-signal-red)]'
          "
        >
          {{ passphraseError }}
        </div>
        <div
          v-if="passphraseSuccess"
          :class="
            'mt-3 rounded-sm border ' +
            'border-[var(--color-accent)]/30 bg-[var(--color-accent)]/10 px-3 py-2 text-xs font-[var(--font-mono)] text-[var(--color-accent-text)]'
          "
        >
          {{ passphraseSuccess }}
        </div>
        <div class="mt-3">
          <UButton
            :label="passphraseSaving ? 'Updating...' : 'Change passphrase'"
            size="xs"
            color="primary"
            :disabled="passphraseSaving"
            @click="changePassphrase"
          />
        </div>
      </div>
      <!-- Remembered vault -->
      <div v-if="vaultStore.isRemembered" class="mb-3 rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated) px-3 py-2">
        <p class="mb-1 text-xs font-medium text-(--ui-text)">Remembered vault</p>
        <p class="text-xs text-(--ui-text-muted)">
          Last used: <strong>{{ vaultStore.rememberedFileName }}</strong>
        </p>
        <UButton label="Forget this vault" size="xs" color="neutral" variant="outline" class="mt-2" @click="vaultStore.forgetHandle()" />
      </div>
      <!-- Export / Delete / Rebuild -->
      <div class="flex flex-wrap gap-2">
        <UButton
          :label="isRebuilding ? 'Rebuilding...' : 'Rebuild ledger'"
          size="xs"
          color="warning"
          variant="outline"
          :disabled="isRebuilding"
          @click="confirmRebuildLedger"
        />
        <UButton label="Export vault JSON" size="xs" color="neutral" variant="outline" @click="exportVaultJson" />
        <UButton label="Export net worth CSV" size="xs" color="neutral" variant="outline" @click="exportItemsCsv" />
        <UButton label="Export valuations CSV" size="xs" color="neutral" variant="outline" @click="exportValuationsCsv" />
        <UButton label="Delete vault data" size="xs" color="error" variant="outline" @click="clearVaultData" />
      </div>
    </section>

    <!-- Display preferences section -->
    <section>
      <h2 class="text-2xs mb-3 font-[var(--font-mono)] tracking-wide text-(--ui-text-muted) uppercase">Display preferences</h2>
      <div class="grid gap-3 rounded-sm border border-(--ui-border) bg-(--ui-bg-elevated) p-3 md:grid-cols-2 xl:grid-cols-3">
        <div>
          <p class="mb-1 text-xs text-(--ui-text-muted)">Theme</p>
          <USelect
            :model-value="displayPreferences.theme"
            :items="themeOptions.map((t) => ({ label: t, value: t }))"
            aria-label="Theme"
            size="sm"
            variant="outline"
            color="neutral"
            class="w-full"
            @update:model-value="updateDisplayPreference('theme', $event as Theme)"
          />
        </div>
        <div>
          <p class="mb-1 text-xs text-(--ui-text-muted)">Currency format</p>
          <USelect
            :model-value="displayPreferences.currencyFormat"
            :items="currencyOptions.map((c) => ({ label: c, value: c }))"
            aria-label="Currency format"
            size="sm"
            variant="outline"
            color="neutral"
            class="w-full"
            @update:model-value="updateDisplayPreference('currencyFormat', $event)"
          />
        </div>
        <div>
          <p class="mb-1 text-xs text-(--ui-text-muted)">Date format</p>
          <USelect
            :model-value="displayPreferences.dateFormat"
            :items="dateFormatOptions.map((d) => ({ label: d, value: d }))"
            aria-label="Date format"
            size="sm"
            variant="outline"
            color="neutral"
            class="w-full"
            @update:model-value="updateDisplayPreference('dateFormat', $event as DateFormat)"
          />
        </div>
        <div>
          <p class="mb-1 text-xs text-(--ui-text-muted)">Default account filter</p>
          <USelect
            :model-value="displayPreferences.defaultAccountFilter ?? 'ALL'"
            :items="accountOptions.map((a) => ({ label: a.label, value: a.id }))"
            aria-label="Default account filter"
            size="sm"
            variant="outline"
            color="neutral"
            class="w-full"
            @update:model-value="updateDisplayPreference('defaultAccountFilter', $event === 'ALL' ? null : $event)"
          />
        </div>
        <div>
          <p class="mb-1 text-xs text-(--ui-text-muted)">Default cost basis</p>
          <USelect
            :model-value="displayPreferences.defaultCostBasisMethod"
            :items="costBasisOptions.map((c) => ({ label: c, value: c }))"
            aria-label="Default cost basis method"
            size="sm"
            variant="outline"
            color="neutral"
            class="w-full"
            @update:model-value="updateDisplayPreference('defaultCostBasisMethod', $event as CostBasisMethod)"
          />
        </div>
        <div>
          <p class="mb-1 text-xs text-(--ui-text-muted)">Default time range</p>
          <USelect
            :model-value="displayPreferences.defaultTimeRange"
            :items="timeRangeOptions.map((r) => ({ label: r, value: r }))"
            aria-label="Default time range"
            size="sm"
            variant="outline"
            color="neutral"
            class="w-full"
            @update:model-value="updateDisplayPreference('defaultTimeRange', $event as TimeRange)"
          />
        </div>
      </div>
    </section>
  </div>
</template>
