<script lang="ts">
  import { formatDateRange, statusLabel } from '../format';
  import type { Trip, TripStatus } from '../types';

  export let trip: Trip;
  export let selected: boolean;
  export let onSelect: () => void;

  const BADGE_STATUS: Record<TripStatus, string> = {
    planning: 'planning',
    ready: 'ready',
    'on-the-road': 'active',
    complete: 'completed'
  };

  const COVER_COLORS: Record<string, string> = {
    coral: '#e2664e',
    amber: '#d99a2b',
    teal: '#2f8f83',
    sky: '#3d7fd6',
    ink: '#22303f',
    violet: '#7a6bd4',
    rose: '#d2537f'
  };

  function resolveCover(input: string): string {
    const trimmed = (input || '').trim();
    if (!trimmed) return COVER_COLORS.ink;
    if (/^(#|rgb|hsl|oklch|var\()/i.test(trimmed)) return trimmed;
    return COVER_COLORS[trimmed.toLowerCase()] ?? trimmed;
  }

  $: coverColor = resolveCover(trip.coverColor);
  $: badgeStatus = BADGE_STATUS[trip.status];
  $: stops = trip.stops ?? [];
  $: packing = trip.packing ?? [];
  $: stopsDone = stops.filter((stop) => stop.completed).length;
  $: packedCount = packing.filter((item) => item.packed).length;
  $: taskTotal = stops.length + packing.length;
  $: taskDone = stopsDone + packedCount;
  $: progress = taskTotal === 0 ? 0 : Math.round((taskDone / taskTotal) * 100);
</script>

<button
  type="button"
  class="trip-card"
  class:selected
  class:is-selected={selected}
  aria-pressed={selected}
  onclick={onSelect}
>
  <span class="trip-cover" style="background-color: {coverColor}" aria-hidden="true"></span>
  <span class="trip-card-head">
    <span class="eyebrow">{formatDateRange(trip.departureDate, trip.returnDate)}</span>
    <span class="status-badge status-{badgeStatus}" data-status={badgeStatus}>
      {statusLabel(trip.status)}
    </span>
  </span>
  <span class="trip-name">{trip.name}</span>
  <span class="route-line">
    <strong>{trip.origin}</strong>
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
      <path
        d="M2.5 8h10M9.2 4.6 12.6 8l-3.4 3.4"
        fill="none"
        stroke="currentColor"
        stroke-linecap="round"
        stroke-linejoin="round"
        stroke-width="1.6"
      />
    </svg>
    <strong>{trip.destination}</strong>
  </span>
  {#if trip.tagline}
    <span class="trip-summary">{trip.tagline}</span>
  {/if}
  <span class="trip-meta">
    <span>{stopsDone}/{stops.length} stops</span>
    <span>{packedCount}/{packing.length} packed</span>
    <span>{progress}% ready</span>
  </span>
  <span class="progress-track" aria-hidden="true">
    <span class="progress-fill" style="width: {progress}%"></span>
  </span>
</button>

<style>
  .trip-cover {
    display: block;
    height: 4px;
    border-radius: 999px;
  }
</style>
