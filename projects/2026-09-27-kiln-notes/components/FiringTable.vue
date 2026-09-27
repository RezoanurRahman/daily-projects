<script setup lang="ts">
import type { Firing } from '~/shared/types'
import { STATUS_LABELS, nextFiringStatus } from '~/composables/useKilnApi'

withDefaults(
  defineProps<{
    firings: Firing[]
    loading?: boolean
    pendingId?: Firing['id'] | null
  }>(),
  { loading: false, pendingId: null }
)

const emit = defineEmits<{
  edit: [firing: Firing]
  advance: [firing: Firing]
  remove: [firing: Firing]
}>()

function nextStatus(firing: Firing) {
  return nextFiringStatus(firing.status)
}

function advanceTitle(firing: Firing): string {
  const next = nextStatus(firing)
  if (!next) return `${firing.name} has no next status`
  if (next === 'complete') return `Mark ${firing.name} complete`
  return `Move ${firing.name} to ${STATUS_LABELS[next].toLowerCase()}`
}

function advanceLabel(firing: Firing): string {
  const next = nextStatus(firing)
  if (!next) return 'Closed'
  if (next === 'complete') return 'Complete'
  return STATUS_LABELS[next]
}

function metaLine(firing: Firing): string {
  const parts = [firing.kiln, firing.clayBody]
  const glazeCount = Array.isArray(firing.glazes) ? firing.glazes.length : 0
  if (glazeCount > 0) parts.push(glazeCount === 1 ? '1 glaze' : `${glazeCount} glazes`)
  return parts.filter((part) => typeof part === 'string' && part.trim()).join(' · ')
}

function formatDay(value: string | null): string {
  if (!value) return '—'
  const time = Date.parse(value)
  if (Number.isNaN(time)) return '—'
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(
    new Date(time)
  )
}

function formatTemperature(value: number): string {
  return Number.isFinite(value) && value > 0 ? `${Math.round(value)}°F` : '—'
}

function formatPieces(value: number): string {
  return Number.isFinite(value) && value > 0 ? String(value) : '—'
}
</script>

<template>
  <div class="firing-table" :aria-busy="loading">
    <table class="table">
      <caption class="sr-only">
        Firing log
      </caption>
      <thead>
        <tr>
          <th scope="col">Firing</th>
          <th scope="col">Status</th>
          <th scope="col">Cone</th>
          <th scope="col" class="table__num">Peak</th>
          <th scope="col" class="table__num">Pieces</th>
          <th scope="col" class="table__col--started">Started</th>
          <th scope="col" class="table__actions-head"><span class="sr-only">Actions</span></th>
        </tr>
      </thead>
      <tbody v-if="loading">
        <tr v-for="row in 4" :key="'table-skeleton-' + row">
          <td :colspan="7">
            <span class="skeleton skeleton--row" />
          </td>
        </tr>
      </tbody>
      <tbody v-else>
        <tr
          v-for="firing in firings"
          :key="firing.id"
          :class="{ 'table__row--pending': pendingId === firing.id }"
        >
          <th scope="row" class="table__name">
            <span class="table__name-main">{{ firing.name }}</span>
            <span class="table__name-meta">{{ metaLine(firing) }}</span>
          </th>
          <td>
            <StatusPill :status="firing.status" size="sm" />
          </td>
          <td>{{ firing.cone || '—' }}</td>
          <td class="table__num">{{ formatTemperature(firing.peakTemperature) }}</td>
          <td class="table__num">{{ formatPieces(firing.pieces) }}</td>
          <td class="table__day table__col--started">{{ formatDay(firing.startedAt) }}</td>
          <td class="table__actions-cell">
            <div class="table__actions">
              <button
                type="button"
                class="icon-btn"
                :title="'Edit ' + firing.name"
                :aria-label="'Edit ' + firing.name"
                @click="emit('edit', firing)"
              >
                <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                  <path d="M15.5 5.5l3 3-9 9H6.5v-3z" />
                  <path d="M13.8 7.2l3 3" />
                </svg>
              </button>
              <button
                type="button"
                class="icon-btn icon-btn--accent"
                :title="advanceTitle(firing)"
                :aria-label="advanceTitle(firing)"
                :disabled="!nextStatus(firing) || pendingId === firing.id"
                @click="emit('advance', firing)"
              >
                <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                  <path d="M5 12h13M13 6.5l5.5 5.5-5.5 5.5" />
                </svg>
              </button>
              <button
                type="button"
                class="icon-btn icon-btn--danger"
                :title="'Delete ' + firing.name"
                :aria-label="'Delete ' + firing.name"
                :disabled="pendingId === firing.id"
                @click="emit('remove', firing)"
              >
                <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
                  <path d="M5.5 7.5h13M9.5 7.5V5h5v2.5M7 7.5l.9 11h8.2l.9-11M10.5 11v5M13.5 11v5" />
                </svg>
              </button>
            </div>
          </td>
        </tr>
      </tbody>
    </table>

    <ul class="firing-cards" role="list">
      <template v-if="loading">
        <li
          v-for="row in 3"
          :key="'card-skeleton-' + row"
          class="firing-card firing-card--skeleton"
        >
          <span class="skeleton skeleton--line" />
          <span class="skeleton skeleton--line skeleton--short" />
          <span class="skeleton skeleton--block" />
        </li>
      </template>
      <template v-else>
        <li v-for="firing in firings" :key="'card-' + String(firing.id)" class="firing-card">
          <div class="firing-card__head">
            <div class="firing-card__titles">
              <p class="firing-card__name">{{ firing.name }}</p>
              <p class="firing-card__meta">{{ metaLine(firing) }}</p>
            </div>
            <StatusPill :status="firing.status" size="sm" />
          </div>
          <dl class="firing-card__stats">
            <div class="firing-card__stat">
              <dt>Cone</dt>
              <dd>{{ firing.cone || '—' }}</dd>
            </div>
            <div class="firing-card__stat">
              <dt>Peak</dt>
              <dd>{{ formatTemperature(firing.peakTemperature) }}</dd>
            </div>
            <div class="firing-card__stat">
              <dt>Pieces</dt>
              <dd>{{ formatPieces(firing.pieces) }}</dd>
            </div>
            <div class="firing-card__stat">
              <dt>Started</dt>
              <dd>{{ formatDay(firing.startedAt) }}</dd>
            </div>
          </dl>
          <div class="firing-card__actions">
            <button
              type="button"
              class="btn btn--ghost btn--sm"
              :title="'Edit ' + firing.name"
              @click="emit('edit', firing)"
            >
              Edit
            </button>
            <button
              type="button"
              class="btn btn--soft btn--sm"
              :title="advanceTitle(firing)"
              :disabled="!nextStatus(firing) || pendingId === firing.id"
              @click="emit('advance', firing)"
            >
              {{ advanceLabel(firing) }}
            </button>
            <button
              type="button"
              class="btn btn--ghost btn--sm btn--danger"
              :title="'Delete ' + firing.name"
              :disabled="pendingId === firing.id"
              @click="emit('remove', firing)"
            >
              Delete
            </button>
          </div>
        </li>
      </template>
    </ul>
  </div>
</template>
