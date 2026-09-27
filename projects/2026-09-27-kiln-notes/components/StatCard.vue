<script setup lang="ts">
withDefaults(
  defineProps<{
    label: string
    value: string
    detail?: string
    icon?: 'calendar' | 'check' | 'layers' | 'thermometer' | 'flame'
    tone?: 'ink' | 'terracotta' | 'sage' | 'sand'
  }>(),
  { detail: '', icon: 'flame', tone: 'ink' },
)
</script>

<template>
  <article :class="['stat-card', 'stat-card--' + tone]">
    <div class="stat-card__head">
      <span class="stat-card__icon" aria-hidden="true">
        <svg v-if="icon === 'calendar'" viewBox="0 0 24 24" width="18" height="18">
          <rect x="3.5" y="5" width="17" height="15" rx="3" />
          <path d="M3.5 10h17M8 3.5v3M16 3.5v3" />
        </svg>
        <svg v-else-if="icon === 'check'" viewBox="0 0 24 24" width="18" height="18">
          <circle cx="12" cy="12" r="8.5" />
          <path d="M8.2 12.4l2.6 2.5 5-5.4" />
        </svg>
        <svg v-else-if="icon === 'layers'" viewBox="0 0 24 24" width="18" height="18">
          <path d="M12 3.5l8 4.2-8 4.2-8-4.2 8-4.2z" />
          <path d="M4.4 12.4l7.6 4 7.6-4M4.4 16.2l7.6 4 7.6-4" />
        </svg>
        <svg v-else-if="icon === 'thermometer'" viewBox="0 0 24 24" width="18" height="18">
          <path d="M12 14.6V5.4a2.3 2.3 0 1 1 4.6 0v9.2a4.4 4.4 0 1 1-4.6 0z" />
          <path d="M14.3 8.6v6.2" />
        </svg>
        <svg v-else viewBox="0 0 24 24" width="18" height="18">
          <path
            d="M12 3.5c2.4 2.9 5.6 5.7 5.6 9.4a5.6 5.6 0 0 1-11.2 0c0-2 .9-3.6 2.2-5.2.5 1.3 1.2 2.1 2.2 2.5-.3-2.4-.2-4.6 1.2-6.7z"
          />
        </svg>
      </span>
      <p class="stat-card__label">{{ label }}</p>
    </div>
    <p class="stat-card__value">{{ value }}</p>
    <p v-if="detail" class="stat-card__detail">{{ detail }}</p>
  </article>
</template>
