<script lang="ts">
  import { onDestroy, onMount } from 'svelte';

  import ActivityFeed from './lib/components/ActivityFeed.svelte';
  import HeaderBar from './lib/components/HeaderBar.svelte';
  import NewTripModal from './lib/components/NewTripModal.svelte';
  import PackingList from './lib/components/PackingList.svelte';
  import StatCard from './lib/components/StatCard.svelte';
  import StopTimeline from './lib/components/StopTimeline.svelte';
  import TripCard from './lib/components/TripCard.svelte';
  import TripDetail from './lib/components/TripDetail.svelte';

  import * as api from './lib/api';
  import { formatDateRange, statusLabel } from './lib/format';
  import type {
    Activity,
    CreatePackInput,
    CreateStopInput,
    CreateTripInput,
    DashboardResponse,
    PackItem,
    Stop,
    Trip,
    TripStatus
  } from './lib/types';

  type StatusFilter = 'all' | TripStatus;
  type NoticeKind = 'success' | 'error';

  interface Notice {
    kind: NoticeKind;
    text: string;
  }

  interface Totals {
    trips: number;
    activeTrips: number;
    stops: number;
    completedStops: number;
    packingItems: number;
    packedItems: number;
    packingReadiness: number;
    readiness: number;
  }

  const STATUS_FILTERS: ReadonlyArray<{ value: StatusFilter; label: string }> = [
    { value: 'all', label: 'All' },
    { value: 'planning', label: 'Planning' },
    { value: 'ready', label: 'Ready' },
    { value: 'on-the-road', label: 'On the road' },
    { value: 'complete', label: 'Complete' }
  ];

  const NOTICE_MS = 4500;

  let trips: Trip[] = [];
  let dashboard: DashboardResponse | null = null;
  let activity: Activity[] = [];

  let loading = true;
  let refreshing = false;
  let loadError = '';

  let selectedTripId = '';
  let search = '';
  let statusFilter: StatusFilter = 'all';

  let notice: Notice | null = null;
  let noticeTimer: ReturnType<typeof setTimeout> | null = null;

  let modalOpen = false;
  let submittingTrip = false;
  let createError = '';

  let selectedTrip: Trip | null = null;
  let visibleTrips: Trip[] = [];
  let query = '';
  let nextTrip: Trip | null = null;
  let nextStop: Stop | null = null;
  let totals: Totals = {
    trips: 0,
    activeTrips: 0,
    stops: 0,
    completedStops: 0,
    packingItems: 0,
    packedItems: 0,
    packingReadiness: 0,
    readiness: 0
  };

  $: selectedTrip = trips.find((trip) => trip.id === selectedTripId) ?? null;

  $: query = search.trim().toLowerCase();
  $: visibleTrips = trips.filter((trip) => matchesFilters(trip, query, statusFilter));
  $: totals = buildTotals(dashboard, trips);
  $: nextTrip = pickNextTrip(trips);
  $: nextStop =
    nextTrip?.stops.find((stop) => !stop.completed) ?? dashboard?.upcomingStops?.[0] ?? null;

  onMount(() => {
    void loadAll();
  });

  onDestroy(() => {
    if (noticeTimer !== null) clearTimeout(noticeTimer);
  });

  function matchesFilters(trip: Trip, value: string, filter: StatusFilter): boolean {
    if (filter !== 'all' && trip.status !== filter) return false;
    if (!value) return true;
    return [trip.name, trip.tagline, trip.origin, trip.destination].some((field) =>
      field.toLowerCase().includes(value)
    );
  }

  function percent(part: number, total: number): number {
    if (total <= 0) return 0;
    return Math.round((part / total) * 100);
  }

  /**
   * The dashboard payload is authoritative, but every tile falls back to a
   * number derived from the trips list so a partial payload still renders.
   */
  function buildTotals(payload: DashboardResponse | null, list: Trip[]): Totals {
    const stops = list.flatMap((trip) => trip.stops);
    const packing = list.flatMap((trip) => trip.packing);
    const packed = packing.filter((item) => item.packed).length;
    const completedStops = stops.filter((stop) => stop.completed).length;
    const local: Totals = {
      trips: list.length,
      activeTrips: list.filter((trip) => trip.status !== 'complete').length,
      stops: stops.length,
      completedStops,
      packingItems: packing.length,
      packedItems: packed,
      packingReadiness: percent(packed, packing.length),
      readiness: percent(completedStops + packed, stops.length + packing.length)
    };

    const stats = payload?.stats;
    if (!stats) return local;

    const packingItems = stats.totalPackingItems ?? local.packingItems;
    const packedItems = stats.packedItems ?? local.packedItems;
    const resolvedStops = stats.totalStops ?? local.stops;
    const resolvedCompletedStops = stats.completedStops ?? local.completedStops;

    return {
      trips: stats.totalTrips ?? local.trips,
      activeTrips: stats.activeTrips ?? local.activeTrips,
      stops: resolvedStops,
      completedStops: resolvedCompletedStops,
      packingItems,
      packedItems,
      packingReadiness: percent(packedItems, packingItems),
      readiness:
        stats.readiness ??
        percent(resolvedCompletedStops + packedItems, resolvedStops + packingItems)
    };
  }

  function pickNextTrip(list: Trip[]): Trip | null {
    return (
      list.find((trip) => trip.status === 'on-the-road') ??
      list.find((trip) => trip.status === 'ready') ??
      list.find((trip) => trip.status === 'planning') ??
      list[0] ??
      null
    );
  }

  function selectTrip(id: string): void {
    selectedTripId = id;
  }

  function syncSelection(preferredTripId?: string): void {
    const desired = preferredTripId ?? selectedTripId;
    if (desired && trips.some((trip) => trip.id === desired)) {
      selectedTripId = desired;
      return;
    }
    selectedTripId = trips[0]?.id ?? '';
  }

  async function loadAll(): Promise<void> {
    loading = true;
    loadError = '';
    try {
      const [tripList, dashboardPayload, activityList] = await Promise.all([
        api.listTrips(),
        api.getDashboard(),
        api.getActivity()
      ]);
      trips = tripList;
      dashboard = dashboardPayload;
      activity = activityList;
      syncSelection();
    } catch (error) {
      loadError = api.errorMessage(error, 'Waypoint could not load your trip data.');
    } finally {
      loading = false;
    }
  }

  async function refreshAll(preferredTripId?: string): Promise<boolean> {
    refreshing = true;
    try {
      const [tripList, dashboardPayload, activityList] = await Promise.all([
        api.listTrips(),
        api.getDashboard(),
        api.getActivity()
      ]);
      trips = tripList;
      dashboard = dashboardPayload;
      activity = activityList;
      syncSelection(preferredTripId);
      return true;
    } catch (error) {
      showNotice('error', api.errorMessage(error, 'Waypoint could not refresh your data.'));
      return false;
    } finally {
      refreshing = false;
    }
  }

  function showNotice(kind: NoticeKind, text: string): void {
    notice = { kind, text };
    if (noticeTimer !== null) clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => {
      notice = null;
      noticeTimer = null;
    }, NOTICE_MS);
  }

  async function runMutation(action: () => Promise<unknown>, successText: string): Promise<void> {
    try {
      await action();
    } catch (error) {
      showNotice('error', api.errorMessage(error, 'That change could not be saved.'));
      return;
    }
    const refreshed = await refreshAll();
    if (refreshed) showNotice('success', successText);
  }

  function openNewTripModal(): void {
    createError = '';
    modalOpen = true;
  }

  function closeNewTripModal(): void {
    if (submittingTrip) return;
    modalOpen = false;
    createError = '';
  }

  async function handleCreateTrip(input: CreateTripInput): Promise<void> {
    submittingTrip = true;
    createError = '';
    try {
      const trip = await api.createTrip(input);
      modalOpen = false;
      await refreshAll(trip.id);
      showNotice('success', `${trip.name} was added to your routes.`);
    } catch (error) {
      createError = api.errorMessage(error, 'Waypoint could not create that trip.');
    } finally {
      submittingTrip = false;
    }
  }

  async function handleStatusChange(status: TripStatus): Promise<void> {
    const trip = selectedTrip;
    if (!trip) return;
    await runMutation(
      () => api.updateTripStatus(trip.id, status),
      `${trip.name} is now ${statusLabel(status)}.`
    );
  }

  async function handleToggleStop(stop: Stop): Promise<void> {
    const trip = selectedTrip;
    if (!trip) return;
    const nextCompleted = !stop.completed;
    await runMutation(
      () => api.toggleStop(trip.id, stop.id, nextCompleted),
      nextCompleted ? `${stop.title} checked off.` : `${stop.title} is back on the plan.`
    );
  }

  async function handleAddStop(input: CreateStopInput): Promise<void> {
    const trip = selectedTrip;
    if (!trip) return;
    await runMutation(
      () => api.addStop(trip.id, input),
      `Stop “${input.title}” added to ${trip.name}.`
    );
  }

  async function handleTogglePacking(item: PackItem): Promise<void> {
    const trip = selectedTrip;
    if (!trip) return;
    const nextPacked = !item.packed;
    await runMutation(
      () => api.togglePackingItem(trip.id, item.id, nextPacked),
      nextPacked ? `${item.label} packed.` : `${item.label} unpacked.`
    );
  }

  async function handleAddPacking(input: CreatePackInput): Promise<void> {
    const trip = selectedTrip;
    if (!trip) return;
    await runMutation(
      () => api.addPackingItem(trip.id, input),
      `${input.label} added to the packing list.`
    );
  }
</script>

<svelte:head>
  <title>Waypoint — local-first road-trip planner</title>
  <meta
    name="description"
    content="Plan routes, track stops, and check trip readiness in Waypoint."
  />
</svelte:head>

<div class="app-shell">
  <aside class="sidebar">
    <div class="brand">
      <span class="brand-mark" aria-hidden="true">◈</span>
      <span class="brand-name">Waypoint</span>
    </div>
    <p class="brand-tagline">Local-first road trips</p>

    <nav class="sidebar-nav" aria-label="Waypoint sections">
      <a class="nav-item" href="#overview">Overview</a>
      <a class="nav-item" href="#routes">Your routes</a>
      <a class="nav-item" href="#stops">Stops</a>
      <a class="nav-item" href="#packing">Packing</a>
      <a class="nav-item" href="#activity">Activity</a>
    </nav>

    <button type="button" class="button button-primary" onclick={openNewTripModal}>
      New trip
    </button>

    <div class="sidebar-footer">
      <p>Everything lives in this browser session — no accounts, no cloud.</p>
      {#if refreshing}
        <p role="status">Syncing your latest changes…</p>
      {/if}
    </div>
  </aside>

  <main class="main-content">
    <HeaderBar displayName="Traveler" onNewTrip={openNewTripModal} />

    {#if loading}
      <section class="loading-state" aria-busy="true">
        <h1 class="page-title">Loading your routes…</h1>
        <p>Setting the table with trips, stops, and packing lists.</p>
        <div class="stats-grid">
          {#each [0, 1, 2, 3] as tile (tile)}
            <div class="panel stat-card" aria-hidden="true"></div>
          {/each}
        </div>
        <div class="content-grid">
          <div class="panel" aria-hidden="true" style:min-height="240px"></div>
          <div class="panel" aria-hidden="true" style:min-height="240px"></div>
        </div>
      </section>
    {:else if loadError}
      <section class="error-state" role="alert">
        <h1 class="page-title">Waypoint could not start</h1>
        <p>{loadError}</p>
        <button type="button" class="button button-primary" onclick={loadAll}>Try again</button>
      </section>
    {:else}
      <section class="hero" id="overview" aria-labelledby="hero-heading">
        <div class="hero-copy">
          <p class="eyebrow">Trip readiness</p>
          <h1 class="page-title" id="hero-heading">
            {nextTrip ? `Next up: ${nextTrip.name}` : 'Where to next?'}
          </h1>
          {#if nextTrip}
            <p>{nextTrip.tagline}</p>
            <p class="route-pill">
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path
                  d="M4 12h13m-5-6 6 6-6 6"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                />
              </svg>
              <span>{nextTrip.origin} to {nextTrip.destination}</span>
            </p>
            <p>
              {formatDateRange(nextTrip.departureDate, nextTrip.returnDate)}
              {#if nextStop}
                · Next stop: {nextStop.title} in {nextStop.location}
              {/if}
            </p>
          {:else}
            <p>Sketch out a route, add a few stops, and Waypoint will track the rest.</p>
          {/if}
          <button type="button" class="button button-primary" onclick={openNewTripModal}>
            Plan a new trip
          </button>
        </div>

        <div class="hero-aside">
          <div class="readiness">
            <p class="eyebrow">Packing readiness</p>
            <p class="readiness-value">{totals.packingReadiness}%</p>
            <div
              class="progress-track"
              role="progressbar"
              aria-label="Packing readiness"
              aria-valuemin="0"
              aria-valuemax="100"
              aria-valuenow={totals.packingReadiness}
            >
              <span class="progress-track-fill" style:width={`${totals.packingReadiness}%`}></span>
            </div>
            <p class="panel-subtitle">
              {totals.packedItems} of {totals.packingItems} items packed across all trips
            </p>
          </div>
        </div>
      </section>

      <section class="stats-grid" aria-label="Trip overview">
        <StatCard
          label="Routes planned"
          value={`${totals.trips}`}
          meta={`${totals.activeTrips} still open`}
          accent="coral"
        />
        <StatCard
          label="Stops mapped"
          value={`${totals.stops}`}
          meta={`${totals.completedStops} checked off`}
          accent="amber"
        />
        <StatCard
          label="Items packed"
          value={`${totals.packedItems}`}
          meta={`of ${totals.packingItems} on the lists`}
          accent="teal"
        />
        <StatCard
          label="Readiness"
          value={`${totals.readiness}%`}
          meta="across every route"
          accent="sky"
        />
      </section>

      <div class="content-grid">
        <section class="panel" id="routes" aria-labelledby="routes-heading">
          <header class="panel-header">
            <div>
              <h2 class="panel-title" id="routes-heading">Your routes</h2>
              <p class="panel-subtitle">
                {visibleTrips.length} of {trips.length} trips
              </p>
            </div>
          </header>

          <label class="search-control">
            <span>Search trips</span>
            <input
              type="search"
              placeholder="Name, place, or vibe"
              autocomplete="off"
              bind:value={search}
            />
          </label>

          <div class="filter-row" role="group" aria-label="Filter trips by status">
            {#each STATUS_FILTERS as filter (filter.value)}
              <button
                type="button"
                class="button button-quiet"
                class:is-active={statusFilter === filter.value}
                aria-pressed={statusFilter === filter.value}
                onclick={() => (statusFilter = filter.value)}
              >
                {filter.label}
              </button>
            {/each}
          </div>

          {#if visibleTrips.length > 0}
            <div class="trip-list">
              {#each visibleTrips as trip (trip.id)}
                <TripCard
                  {trip}
                  selected={trip.id === selectedTripId}
                  onSelect={() => selectTrip(trip.id)}
                />
              {/each}
            </div>
          {:else if trips.length === 0}
            <p class="empty-state">
              No trips yet. Create your first route and Waypoint will track stops and packing.
            </p>
          {:else}
            <p class="empty-state">No trips match that search and filter. Try loosening it.</p>
          {/if}
        </section>

        <section class="panel" id="trip-detail" aria-labelledby="trip-detail-heading">
          <header class="panel-header">
            <div>
              <h2 class="panel-title" id="trip-detail-heading">Trip detail</h2>
              <p class="panel-subtitle">
                {selectedTrip ? selectedTrip.name : 'Nothing selected yet'}
              </p>
            </div>
          </header>

          {#if selectedTrip}
            <TripDetail trip={selectedTrip} onStatusChange={handleStatusChange} />
          {:else}
            <p class="empty-state">Select a trip to see its route, dates, and status.</p>
          {/if}
        </section>
      </div>

      <div class="content-grid">
        <section class="panel" id="stops" aria-labelledby="stops-heading">
          <header class="panel-header">
            <div>
              <h2 class="panel-title" id="stops-heading">Stops</h2>
              <p class="panel-subtitle">
                {selectedTrip
                  ? `${selectedTrip.stops.filter((stop) => stop.completed).length} of ${selectedTrip.stops.length} done`
                  : 'Pick a trip first'}
              </p>
            </div>
          </header>

          {#if selectedTrip}
            <StopTimeline
              stops={selectedTrip.stops}
              onToggle={handleToggleStop}
              onAdd={handleAddStop}
            />
          {:else}
            <p class="empty-state">Choose a route to map its stops and check them off.</p>
          {/if}
        </section>

        <section class="panel" id="packing" aria-labelledby="packing-heading">
          <header class="panel-header">
            <div>
              <h2 class="panel-title" id="packing-heading">Packing</h2>
              <p class="panel-subtitle">
                {selectedTrip
                  ? `${selectedTrip.packing.filter((item) => item.packed).length} of ${selectedTrip.packing.length} packed`
                  : 'Pick a trip first'}
              </p>
            </div>
          </header>

          {#if selectedTrip}
            <PackingList
              items={selectedTrip.packing}
              onToggle={handleTogglePacking}
              onAdd={handleAddPacking}
            />
          {:else}
            <p class="empty-state">Choose a route to build its packing checklist.</p>
          {/if}
        </section>
      </div>

      <section class="panel" id="activity" aria-labelledby="activity-heading">
        <header class="panel-header">
          <div>
            <h2 class="panel-title" id="activity-heading">Activity</h2>
            <p class="panel-subtitle">Everything that changed on your trips</p>
          </div>
        </header>

        {#if activity.length > 0}
          <ActivityFeed activities={activity} />
        {:else}
          <p class="empty-state">No activity yet. Your next change will show up here.</p>
        {/if}
      </section>
    {/if}
  </main>
</div>

{#if modalOpen}
  <NewTripModal
    onClose={closeNewTripModal}
    onSubmit={handleCreateTrip}
    submitting={submittingTrip}
    error={createError}
  />
{/if}

{#if notice}
  <div
    class="toast"
    data-tone={notice.kind}
    class:is-success={notice.kind === 'success'}
    class:is-error={notice.kind === 'error'}
    role="status"
    aria-live="polite"
  >
    {notice.text}
  </div>
{/if}
