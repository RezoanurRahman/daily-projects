<script setup lang="ts">
import type { FiringStatus } from '~/shared/types'
import { STATUS_LABELS, isFiringStatus } from '~/composables/useKilnApi'

const props = withDefaults(
  defineProps<{
    status: FiringStatus | string
    size?: 'sm' | 'md'
  }>(),
  { size: 'md' },
)

const tone = computed(() => (isFiringStatus(props.status) ? props.status : 'unknown'))

const label = computed(() => {
  if (isFiringStatus(props.status)) return STATUS_LABELS[props.status]
  const raw = typeof props.status === 'string' ? props.status.trim() : ''
  if (!raw) return 'Unknown'
  return raw.charAt(0).toUpperCase() + raw.slice(1)
})
</script>

<template>
  <span :class="['status-pill', 'status-pill--' + tone, 'status-pill--' + size]">
    <span class="status-pill__dot" aria-hidden="true" />
    <span class="sr-only">Status: </span>
    <span class="status-pill__label">{{ label }}</span>
  </span>
</template>
