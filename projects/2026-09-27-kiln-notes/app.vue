<script setup lang="ts">
import './assets/main.css'

const navItems = [
  { label: 'Overview', to: '/', active: true },
  { label: 'Firing log', to: '#firing-log', active: false },
  { label: 'Studio notes', to: '#studio-notes', active: false }
]
</script>

<template>
  <div class="app-shell">
    <a class="skip-link" href="#studio-main">Skip to studio content</a>

    <div class="app-shell__sidebar">
      <AppSidebar />
    </div>

    <div class="app-shell__body">
      <header class="topbar">
        <NuxtLink class="topbar__brand" to="/">
          <img class="topbar__mark" src="/mark.svg" alt="" width="30" height="30" />
          <span class="topbar__name">Kiln Notes</span>
        </NuxtLink>
        <nav class="topbar__nav" aria-label="Primary">
          <template v-for="item in navItems" :key="'mobile-' + item.label">
            <NuxtLink
              v-if="item.active"
              class="topbar__link topbar__link--active"
              :to="item.to"
              aria-current="page"
            >
              {{ item.label }}
            </NuxtLink>
            <a v-else class="topbar__link" :href="item.to">{{ item.label }}</a>
          </template>
        </nav>
      </header>

      <main id="studio-main" class="app-main" tabindex="-1">
        <NuxtPage />
      </main>

      <footer class="app-footer">
        <p>Kiln Notes · a calm, local-first log for ceramics firings.</p>
      </footer>
    </div>
  </div>
</template>
