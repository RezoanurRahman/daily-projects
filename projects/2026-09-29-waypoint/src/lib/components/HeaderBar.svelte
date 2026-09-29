<script lang="ts">
  import { formatDate } from '../format';

  export let displayName: string;
  export let onNewTrip: () => void;

  const today = new Date();
  const weekday = new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    timeZone: 'UTC'
  }).format(today);
  const todayLabel = formatDate(today.toISOString());
</script>

<header class="topbar">
  <div class="topbar-copy">
    <p class="eyebrow">{weekday} · {todayLabel}</p>
    <h1 class="page-title">Welcome back, {displayName}</h1>
    <p class="panel-subtitle">
      Local-first planning — your routes, stops, and packing stay on this machine.
    </p>
  </div>

  <div class="topbar-actions">
    <button type="button" class="button button-primary" onclick={onNewTrip}>
      <svg viewBox="0 0 16 16" width="17" height="17" aria-hidden="true" focusable="false">
        <path
          d="M8 3v10M3 8h10"
          fill="none"
          stroke="currentColor"
          stroke-linecap="round"
          stroke-width="2"
        />
      </svg>
      New trip
    </button>
  </div>
</header>
