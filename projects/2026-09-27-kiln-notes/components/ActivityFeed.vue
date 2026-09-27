<script setup lang="ts">
import type { Activity } from '~/shared/types'

withDefaults(
  defineProps<{
    items: Activity[]
    loading?: boolean
  }>(),
  { loading: false }
)

const KIND_ICONS: Record<string, string> = {
  created: 'spark',
  added: 'spark',
  updated: 'pencil',
  edited: 'pencil',
  status: 'flow',
  advanced: 'flow',
  completed: 'check',
  complete: 'check',
  deleted: 'trash',
  removed: 'trash',
  note: 'note'
}

function iconFor(kind: unknown): string {
  if (typeof kind !== 'string') return 'note'
  return KIND_ICONS[kind.toLowerCase()] ?? 'note'
}

function formatAbsolute(value: string): string {
  const time = Date.parse(value)
  if (Number.isNaN(time)) return 'Time unknown'
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(time)
  )
}

function formatRelative(value: string): string {
  const time = Date.parse(value)
  if (Number.isNaN(time)) return '—'
  const minutes = Math.round((Date.now() - time) / 60_000)
  if (minutes <= 0) return 'Just now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.round(hours / 24)
  if (days < 7) return `${days}d ago`
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(
    new Date(time)
  )
}
</script>

<template>
  <ul class="activity" role="list">
    <template v-if="loading">
      <li
        v-for="row in 3"
        :key="'activity-skeleton-' + row"
        class="activity__item activity__item--skeleton"
      >
        <span class="skeleton skeleton--avatar" aria-hidden="true" />
        <span class="activity__body">
          <span class="skeleton skeleton--line" aria-hidden="true" />
          <span class="skeleton skeleton--line skeleton--short" aria-hidden="true" />
        </span>
      </li>
    </template>
    <li v-else-if="!items.length" class="activity__item activity__item--empty">
      No studio activity yet. Log a firing to start the record.
    </li>
    <template v-else>
      <li
        v-for="(item, index) in items"
        :key="item.createdAt + '-' + String(item.firingId) + '-' + index"
        class="activity__item"
      >
        <span
          :class="['activity__icon', 'activity__icon--' + iconFor(item.kind)]"
          aria-hidden="true"
        >
          <svg v-if="iconFor(item.kind) === 'spark'" viewBox="0 0 24 24" width="16" height="16">
            <path d="M12 4v16M4 12h16" />
          </svg>
          <svg
            v-else-if="iconFor(item.kind) === 'pencil'"
            viewBox="0 0 24 24"
            width="16"
            height="16"
          >
            <path d="M15.5 5.5l3 3-9 9H6.5v-3z" />
            <path d="M13.8 7.2l3 3" />
          </svg>
          <svg v-else-if="iconFor(item.kind) === 'flow'" viewBox="0 0 24 24" width="16" height="16">
            <path d="M5 8.5h11.5M14 5.5l3 3-3 3" />
            <path d="M19 15.5H7.5M10 12.5l-3 3 3 3" />
          </svg>
          <svg
            v-else-if="iconFor(item.kind) === 'check'"
            viewBox="0 0 24 24"
            width="16"
            height="16"
          >
            <circle cx="12" cy="12" r="8.5" />
            <path d="M8.2 12.4l2.6 2.5 5-5.4" />
          </svg>
          <svg
            v-else-if="iconFor(item.kind) === 'trash'"
            viewBox="0 0 24 24"
            width="16"
            height="16"
          >
            <path d="M5.5 7.5h13M9.5 7.5V5h5v2.5M7 7.5l.9 11h8.2l.9-11M10.5 11v5M13.5 11v5" />
          </svg>
          <svg v-else viewBox="0 0 24 24" width="16" height="16">
            <path d="M6 4.5h8.5L19 9v10.5H6z" />
            <path d="M14 4.5V9h5M9.2 13h5.6M9.2 16.4h4" />
          </svg>
        </span>
        <span class="activity__body">
          <span class="activity__message">{{ item.message }}</span>
          <time
            class="activity__time"
            :datetime="item.createdAt"
            :title="formatAbsolute(item.createdAt)"
          >
            {{ formatRelative(item.createdAt) }}
          </time>
        </span>
      </li>
    </template>
  </ul>
</template>
