<script setup lang="ts">
const navItems = [
  { label: 'Overview', to: '/', icon: 'overview', active: true },
  { label: 'Firing log', to: '#firing-log', icon: 'log', active: false },
  { label: 'Studio notes', to: '#studio-notes', icon: 'notes', active: false }
]
</script>

<template>
  <aside class="sidebar">
    <NuxtLink class="brand" to="/">
      <img class="brand__mark" src="/mark.svg" alt="" width="42" height="42" />
      <span class="brand__text">
        <span class="brand__name">Kiln Notes</span>
        <span class="brand__tag">Firing studio log</span>
      </span>
    </NuxtLink>

    <p class="kiln-live">
      <span class="kiln-live__dot" aria-hidden="true" />
      <span class="kiln-live__text"><strong>Kiln 2</strong> cooling overnight</span>
    </p>

    <nav class="sidebar__nav" aria-label="Primary">
      <ul class="nav-list" role="list">
        <li v-for="item in navItems" :key="item.label">
          <NuxtLink v-if="item.active" class="nav-link nav-link--active" to="/" aria-current="page">
            <svg
              class="nav-link__icon"
              viewBox="0 0 24 24"
              width="18"
              height="18"
              aria-hidden="true"
            >
              <rect x="3.5" y="3.5" width="7" height="7" rx="2" />
              <rect x="13.5" y="3.5" width="7" height="7" rx="2" />
              <rect x="3.5" y="13.5" width="7" height="7" rx="2" />
              <rect x="13.5" y="13.5" width="7" height="7" rx="2" />
            </svg>
            <span>{{ item.label }}</span>
          </NuxtLink>
          <a v-else class="nav-link" :href="item.to">
            <svg
              v-if="item.icon === 'log'"
              class="nav-link__icon"
              viewBox="0 0 24 24"
              width="18"
              height="18"
              aria-hidden="true"
            >
              <path d="M8 5.5h11M8 12h11M8 18.5h11M4.6 5.5h.01M4.6 12h.01M4.6 18.5h.01" />
            </svg>
            <svg
              v-else
              class="nav-link__icon"
              viewBox="0 0 24 24"
              width="18"
              height="18"
              aria-hidden="true"
            >
              <path d="M6 4.5h8.5L19 9v10.5H6z" />
              <path d="M14 4.5V9h5M9.2 13h5.6M9.2 16.4h4" />
            </svg>
            <span>{{ item.label }}</span>
          </a>
        </li>
      </ul>
    </nav>

    <div class="sidebar__spacer" />

    <div class="sidebar__note">
      <p class="sidebar__note-title">Local-first studio log</p>
      <p class="sidebar__note-body">
        Firings live in the in-memory store of this studio server and reset when it restarts.
      </p>
    </div>
  </aside>
</template>
