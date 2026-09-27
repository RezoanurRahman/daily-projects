<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { Firing, FiringStatus } from '~/shared/types'
import type { FiringDraft, Overview } from '~/composables/useKilnApi'
import {
  FIRING_STATUSES,
  STATUS_LABELS,
  describeApiError,
  nextFiringStatus,
  useKilnApi
} from '~/composables/useKilnApi'

const { getOverview, listFirings, createFiring, updateFiring, deleteFiring } = useKilnApi()

const overview = ref<Overview | null>(null)
const firings = ref<Firing[]>([])
const total = ref(0)

const search = ref('')
const statusFilter = ref<FiringStatus | ''>('')

const loading = ref(true)
const firingsLoading = ref(false)
const saving = ref(false)
const pendingId = ref<Firing['id'] | null>(null)
const overviewError = ref('')
const firingsError = ref('')

const modalOpen = ref(false)
const editing = ref<Firing | null>(null)
const toast = ref<{ tone: 'success' | 'error'; message: string } | null>(null)

let toastTimer: ReturnType<typeof setTimeout> | undefined
let searchTimer: ReturnType<typeof setTimeout> | undefined
let firingsRequest = 0

const errorMessage = computed(() => overviewError.value || firingsError.value)
const stats = computed(() => overview.value?.stats ?? null)
const upcoming = computed(() => overview.value?.upcoming ?? [])
const activity = computed(() => overview.value?.recentActivity ?? [])
const isInitialLoading = computed(() => loading.value && !overview.value)
const activeFilters = computed(() => Boolean(search.value.trim() || statusFilter.value))

const dateLabel = computed(() =>
  new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' }).format(
    new Date()
  )
)

const seasonLabel = computed(() => {
  const month = new Date().getMonth()
  if (month >= 2 && month <= 4) return 'spring firing season'
  if (month >= 5 && month <= 7) return 'summer firing season'
  if (month >= 8 && month <= 10) return 'autumn firing season'
  return 'winter firing season'
})

const completionRateLabel = computed(() => {
  const rate = stats.value?.completionRate
  if (typeof rate !== 'number' || !Number.isFinite(rate)) return '—'
  const percent = rate <= 1 ? rate * 100 : rate
  return `${Math.round(percent)}%`
})

const averagePeakLabel = computed(() => {
  const peak = stats.value?.averagePeakTemperature
  if (typeof peak !== 'number' || !Number.isFinite(peak) || peak <= 0) return '—'
  return `${Math.round(peak)}°F`
})

const resultLabel = computed(() => {
  if (firingsLoading.value && firings.value.length === 0) return 'Loading firings…'
  if (total.value === 0) return activeFilters.value ? 'No matches' : 'No firings yet'
  return total.value === 1 ? '1 firing' : `${total.value} firings`
})

function formatCount(value: number | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) ? value.toLocaleString() : '—'
}

function formatDay(value: string | null): string {
  if (!value) return 'Not scheduled'
  const time = Date.parse(value)
  if (Number.isNaN(time)) return 'Not scheduled'
  return new Intl.DateTimeFormat(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric'
  }).format(new Date(time))
}

function upcomingMeta(firing: Firing): string {
  const parts: string[] = [firing.kiln]
  if (firing.cone) parts.push(`cone ${firing.cone}`)
  if (typeof firing.pieces === 'number' && firing.pieces > 0) parts.push(`${firing.pieces} pieces`)
  return parts.filter(Boolean).join(' · ')
}

function showToast(tone: 'success' | 'error', message: string) {
  toast.value = { tone, message }
  if (toastTimer) clearTimeout(toastTimer)
  toastTimer = setTimeout(() => {
    toast.value = null
  }, 4200)
}

async function loadOverview() {
  try {
    overview.value = await getOverview()
    overviewError.value = ''
  } catch (error) {
    overviewError.value = describeApiError(error)
  }
}

async function loadFirings() {
  const requestId = ++firingsRequest
  firingsLoading.value = true
  try {
    const result = await listFirings({ status: statusFilter.value, search: search.value })
    if (requestId !== firingsRequest) return
    firings.value = Array.isArray(result?.firings) ? result.firings : []
    total.value = typeof result?.total === 'number' ? result.total : firings.value.length
    firingsError.value = ''
  } catch (error) {
    if (requestId !== firingsRequest) return
    firingsError.value = describeApiError(error)
  } finally {
    if (requestId === firingsRequest) firingsLoading.value = false
  }
}

async function loadDashboard(options: { silent?: boolean } = {}) {
  if (!options.silent) loading.value = true
  await Promise.all([loadOverview(), loadFirings()])
  loading.value = false
}

function reload() {
  void loadDashboard()
}

function clearFilters() {
  search.value = ''
  statusFilter.value = ''
}

function openCreate() {
  editing.value = null
  modalOpen.value = true
}

function openEdit(firing: Firing) {
  editing.value = firing
  modalOpen.value = true
}

function closeModal() {
  modalOpen.value = false
  editing.value = null
}

async function handleSave(draft: FiringDraft) {
  if (saving.value) return
  saving.value = true
  const current = editing.value
  try {
    if (current) {
      await updateFiring(current.id, draft)
      showToast('success', `${draft.name} updated.`)
    } else {
      await createFiring(draft)
      showToast('success', `${draft.name} added to the log.`)
    }
    closeModal()
    await loadDashboard({ silent: true })
  } catch (error) {
    showToast('error', describeApiError(error))
  } finally {
    saving.value = false
  }
}

async function handleAdvance(firing: Firing) {
  const next = nextFiringStatus(firing.status)
  if (!next || pendingId.value !== null) return
  pendingId.value = firing.id
  try {
    await updateFiring(
      firing.id,
      next === 'complete'
        ? { status: next, completedAt: new Date().toISOString() }
        : { status: next }
    )
    showToast('success', `${firing.name} moved to ${STATUS_LABELS[next].toLowerCase()}.`)
    await loadDashboard({ silent: true })
  } catch (error) {
    showToast('error', describeApiError(error))
  } finally {
    pendingId.value = null
  }
}

function requestRemove(firing: Firing) {
  const confirmed = window.confirm(`Delete “${firing.name}” from the log? This cannot be undone.`)
  if (!confirmed) return
  void removeFiring(firing)
}

async function removeFiring(firing: Firing) {
  pendingId.value = firing.id
  try {
    await deleteFiring(firing.id)
    showToast('success', `${firing.name} deleted.`)
    await loadDashboard({ silent: true })
  } catch (error) {
    showToast('error', describeApiError(error))
  } finally {
    pendingId.value = null
  }
}

watch(statusFilter, () => {
  void loadFirings()
})

watch(search, () => {
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    void loadFirings()
  }, 260)
})

onMounted(() => {
  void loadDashboard()
})

onBeforeUnmount(() => {
  if (searchTimer) clearTimeout(searchTimer)
  if (toastTimer) clearTimeout(toastTimer)
})
</script>

<template>
  <div class="page">
    <header class="page-header">
      <div class="page-header__text">
        <p class="eyebrow">Studio pulse</p>
        <h1 class="page-header__title">Good morning, maker.</h1>
        <p class="page-header__meta">
          <span>{{ dateLabel }}</span>
          <span class="page-header__dot" aria-hidden="true">·</span>
          <span>{{ seasonLabel }}</span>
        </p>
      </div>
      <button
        type="button"
        class="btn btn--primary btn--lg"
        title="Log a firing"
        @click="openCreate"
      >
        <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true">
          <path d="M12 5v14M5 12h14" />
        </svg>
        Log a firing
      </button>
    </header>

    <div v-if="errorMessage" class="banner banner--error" role="alert">
      <span class="banner__icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="18" height="18">
          <path d="M12 4.5l8.5 15h-17z" />
          <path d="M12 10v4.2M12 17h.01" />
        </svg>
      </span>
      <div class="banner__body">
        <p class="banner__title">Studio server unavailable</p>
        <p class="banner__message">{{ errorMessage }}</p>
      </div>
      <button
        type="button"
        class="btn btn--ghost btn--sm"
        title="Retry loading studio data"
        @click="reload"
      >
        Retry
      </button>
    </div>

    <section class="stats" aria-label="Studio totals">
      <template v-if="isInitialLoading">
        <div v-for="row in 4" :key="'stat-skeleton-' + row" class="stat-card stat-card--skeleton">
          <span class="skeleton skeleton--line skeleton--short" aria-hidden="true" />
          <span class="skeleton skeleton--value" aria-hidden="true" />
          <span class="skeleton skeleton--line" aria-hidden="true" />
        </div>
      </template>
      <template v-else>
        <StatCard
          label="Firings this month"
          :value="formatCount(stats?.monthFirings)"
          detail="Planned, running, and complete"
          icon="calendar"
          tone="ink"
        />
        <StatCard
          label="Completion rate"
          :value="completionRateLabel"
          detail="Firings that reached complete"
          icon="check"
          tone="sage"
        />
        <StatCard
          label="Pieces through kiln"
          :value="formatCount(stats?.piecesFired)"
          detail="Counted across this month"
          icon="layers"
          tone="terracotta"
        />
        <StatCard
          label="Average peak temp"
          :value="averagePeakLabel"
          detail="Across completed firings"
          icon="thermometer"
          tone="sand"
        />
      </template>
    </section>

    <div class="layout">
      <section id="firing-log" class="panel panel--log" aria-labelledby="firing-log-heading">
        <header class="panel__header">
          <div class="panel__heading">
            <p class="eyebrow">Firing log</p>
            <h2 id="firing-log-heading" class="panel__title">Every batch, one calm list</h2>
          </div>
          <p class="panel__count">{{ resultLabel }}</p>
        </header>

        <div class="toolbar">
          <div class="field field--grow">
            <label class="field__label" for="firing-search">Search firings</label>
            <div class="search">
              <svg
                class="search__icon"
                viewBox="0 0 24 24"
                width="16"
                height="16"
                aria-hidden="true"
              >
                <circle cx="11" cy="11" r="6.2" />
                <path d="M15.6 15.6L20 20" />
              </svg>
              <input
                id="firing-search"
                v-model="search"
                class="input search__input"
                type="search"
                autocomplete="off"
                placeholder="Name, kiln, clay body…"
              />
            </div>
          </div>
          <div class="field field--filter">
            <label class="field__label" for="firing-status-filter">Status</label>
            <select id="firing-status-filter" v-model="statusFilter" class="input select">
              <option value="">All statuses</option>
              <option v-for="status in FIRING_STATUSES" :key="status" :value="status">
                {{ STATUS_LABELS[status] }}
              </option>
            </select>
          </div>
          <button
            v-if="activeFilters"
            type="button"
            class="btn btn--ghost btn--sm toolbar__clear"
            title="Clear search and status filter"
            @click="clearFilters"
          >
            Clear
          </button>
        </div>

        <FiringTable
          v-if="firingsLoading || firings.length"
          :firings="firings"
          :loading="firingsLoading"
          :pending-id="pendingId"
          @edit="openEdit"
          @advance="handleAdvance"
          @remove="requestRemove"
        />
        <EmptyState
          v-else-if="activeFilters"
          title="No firings match"
          message="Nothing in the log matches that search and status. Try a different kiln, cone, or clear the filters."
          action-label="Clear filters"
          @action="clearFilters"
        />
        <EmptyState
          v-else
          title="The log is still blank"
          message="Start the studio record with clay body, cone, peak temperature, and what you noticed coming out of the kiln."
          action-label="Log a firing"
          @action="openCreate"
        />
      </section>

      <aside class="layout__aside" aria-label="Studio schedule and notes">
        <section class="panel" aria-labelledby="next-up-heading">
          <header class="panel__header">
            <div class="panel__heading">
              <p class="eyebrow">Next up</p>
              <h2 id="next-up-heading" class="panel__title">On the schedule</h2>
            </div>
          </header>

          <div v-if="isInitialLoading" class="upcoming upcoming--skeleton">
            <div v-for="row in 2" :key="'upcoming-skeleton-' + row" class="upcoming__item">
              <span class="skeleton skeleton--line skeleton--short" aria-hidden="true" />
              <span class="skeleton skeleton--line" aria-hidden="true" />
              <span class="skeleton skeleton--line skeleton--short" aria-hidden="true" />
            </div>
          </div>
          <ul v-else-if="upcoming.length" class="upcoming" role="list">
            <li
              v-for="firing in upcoming"
              :key="'upcoming-' + String(firing.id)"
              class="upcoming__item"
            >
              <div class="upcoming__top">
                <StatusPill :status="firing.status" size="sm" />
                <span class="upcoming__date">{{ formatDay(firing.startedAt) }}</span>
              </div>
              <p class="upcoming__name">{{ firing.name }}</p>
              <p class="upcoming__meta">{{ upcomingMeta(firing) }}</p>
              <button
                type="button"
                class="btn btn--ghost btn--sm"
                :title="'Edit ' + firing.name"
                @click="openEdit(firing)"
              >
                Open
              </button>
            </li>
          </ul>
          <EmptyState
            v-else
            compact
            title="Nothing queued"
            message="Planned firings land here so the next batch is never a surprise."
          />
        </section>

        <section id="studio-notes" class="panel" aria-labelledby="activity-heading">
          <header class="panel__header">
            <div class="panel__heading">
              <p class="eyebrow">Studio notes</p>
              <h2 id="activity-heading" class="panel__title">Recent activity</h2>
            </div>
          </header>
          <ActivityFeed :items="activity" :loading="isInitialLoading" />
        </section>
      </aside>
    </div>

    <div class="toast-region" aria-live="polite" aria-atomic="true">
      <Transition name="toast">
        <p
          v-if="toast"
          :class="['toast', 'toast--' + toast.tone]"
          :role="toast.tone === 'error' ? 'alert' : 'status'"
        >
          <span class="toast__icon" aria-hidden="true">
            <svg v-if="toast.tone === 'error'" viewBox="0 0 24 24" width="15" height="15">
              <path d="M12 4.5l8.5 15h-17z" />
              <path d="M12 10v4.2M12 17h.01" />
            </svg>
            <svg v-else viewBox="0 0 24 24" width="15" height="15">
              <circle cx="12" cy="12" r="8.5" />
              <path d="M8.2 12.4l2.6 2.5 5-5.4" />
            </svg>
          </span>
          {{ toast.message }}
        </p>
      </Transition>
    </div>

    <FiringFormModal
      v-if="modalOpen"
      :firing="editing"
      :saving="saving"
      @close="closeModal"
      @save="handleSave"
    />
  </div>
</template>
