<script lang="ts">
  import { daysBetween, formatDateRange, statusLabel } from '../format';
  import { isTripStatus, TRIP_STATUSES } from '../types';
  import type { Trip, TripStatus } from '../types';

  export let trip: Trip;
  export let onStatusChange: (status: TripStatus) => void;

  const STATUS_OPTIONS: TripStatus[] = [...TRIP_STATUSES];

  const BADGE_STATUS: Record<TripStatus, string> = {
    planning: 'planning',
    ready: 'ready',
    'on-the-road': 'active',
    complete: 'completed'
  };

  function handleStatusChange(event: Event) {
    const select = event.currentTarget as HTMLSelectElement;
    if (isTripStatus(select.value)) onStatusChange(select.value);
  }

  $: badgeStatus = BADGE_STATUS[trip.status];
  $: stops = trip.stops ?? [];
  $: packing = trip.packing ?? [];
  $: stopsDone = stops.filter((stop) => stop.completed).length;
  $: packedCount = packing.filter((item) => item.packed).length;
  $: stopsProgress = stops.length === 0 ? 0 : Math.round((stopsDone / stops.length) * 100);
  $: packingProgress = packing.length === 0 ? 0 : Math.round((packedCount / packing.length) * 100);
  $: taskTotal = stops.length + packing.length;
  $: taskDone = stopsDone + packedCount;
  $: readiness = taskTotal === 0 ? 0 : Math.round((taskDone / taskTotal) * 100);
  $: nights = Math.max(0, Math.round(daysBetween(trip.departureDate, trip.returnDate)));
</script>

<section class="detail-card">
  <header class="detail-header">
    <div class="detail-header-copy">
      <p class="eyebrow">Focused route</p>
      <h2>{trip.name}</h2>
      {#if trip.tagline}
        <p class="panel-subtitle">{trip.tagline}</p>
      {/if}
    </div>
    <span class="status-badge status-{badgeStatus}" data-status={badgeStatus}>
      {statusLabel(trip.status)}
    </span>
  </header>

  <dl class="detail-grid">
    <div class="detail-item">
      <dt>Route</dt>
      <dd class="detail-value">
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
      </dd>
    </div>
    <div class="detail-item">
      <dt>Dates</dt>
      <dd class="detail-value">{formatDateRange(trip.departureDate, trip.returnDate)}</dd>
      <dd class="panel-subtitle">{nights} {nights === 1 ? 'night' : 'nights'} on the road</dd>
    </div>
    <div class="detail-item">
      <dt>Stops</dt>
      <dd class="detail-value">{stopsDone} of {stops.length} complete</dd>
      <dd class="panel-subtitle">{stopsProgress}% of the route mapped</dd>
    </div>
    <div class="detail-item">
      <dt>Packing</dt>
      <dd class="detail-value">{packedCount} of {packing.length} packed</dd>
      <dd class="panel-subtitle">{packingProgress}% of the gear ready</dd>
    </div>
  </dl>

  <div class="readiness">
    <p class="readiness-label">Readiness</p>
    <p class="readiness-value">{readiness}%</p>
    <div
      class="progress-track"
      role="progressbar"
      aria-label="Trip readiness"
      aria-valuemin="0"
      aria-valuemax="100"
      aria-valuenow={readiness}
    >
      <span class="progress-fill" style="width: {readiness}%"></span>
    </div>
    <p class="panel-subtitle">{taskDone} of {taskTotal} checklist items done</p>
  </div>

  <div class="field">
    <label class="field-label" for="trip-status-select">Trip status</label>
    <select id="trip-status-select" value={trip.status} onchange={handleStatusChange}>
      {#each STATUS_OPTIONS as option (option)}
        <option value={option}>{statusLabel(option)}</option>
      {/each}
    </select>
  </div>
</section>
