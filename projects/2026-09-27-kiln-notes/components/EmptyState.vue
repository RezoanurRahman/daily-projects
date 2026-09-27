<script setup lang="ts">
withDefaults(
  defineProps<{
    title: string
    message: string
    actionLabel?: string
    compact?: boolean
    tone?: 'neutral' | 'error'
  }>(),
  { actionLabel: '', compact: false, tone: 'neutral' }
)

const emit = defineEmits<{
  action: []
}>()
</script>

<template>
  <div
    :class="[
      'empty-state',
      { 'empty-state--compact': compact, 'empty-state--error': tone === 'error' }
    ]"
  >
    <span class="empty-state__mark" aria-hidden="true">
      <svg viewBox="0 0 32 32" width="28" height="28">
        <path
          d="M16 4.5c3.2 3.9 7.5 7.6 7.5 12.6a7.5 7.5 0 0 1-15 0c0-2.7 1.2-4.8 3-7 .7 1.7 1.6 2.8 3 3.3-.4-3.2-.3-6.1 1.5-8.9z"
        />
      </svg>
    </span>
    <h3 class="empty-state__title">{{ title }}</h3>
    <p class="empty-state__message">{{ message }}</p>
    <button
      v-if="actionLabel"
      type="button"
      class="btn btn--ghost btn--sm"
      :title="actionLabel"
      @click="emit('action')"
    >
      {{ actionLabel }}
    </button>
    <slot />
  </div>
</template>
