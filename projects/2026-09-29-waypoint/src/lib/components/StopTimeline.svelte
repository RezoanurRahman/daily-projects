<script lang="ts">
  import { formatDate, kindLabel, kindSymbol } from '../format';
  import { STOP_KINDS } from '../types';
  import type { CreateStopInput, Stop, StopKind } from '../types';

  export let stops: Stop[];
  export let onToggle: (stop: Stop) => void;
  export let onAdd: (input: CreateStopInput) => void;

  const KIND_OPTIONS: StopKind[] = [...STOP_KINDS];

  let showForm = false;
  let title = '';
  let location = '';
  let date = '';
  let kind: StopKind = 'stay';
  let note = '';
  let validationError = '';

  $: completedCount = stops.filter((stop) => stop.completed).length;
  $: nextStop = stops.find((stop) => !stop.completed);

  function openForm() {
    if (!date) date = new Date().toISOString().slice(0, 10);
    validationError = '';
    showForm = true;
  }

  function closeForm() {
    validationError = '';
    showForm = false;
  }

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault();
    if (!title.trim() || !location.trim() || !date) {
      validationError = 'Title, location and date are required.';
      return;
    }
    onAdd({
      title: title.trim(),
      location: location.trim(),
      date,
      kind,
      note: note.trim()
    });
    title = '';
    location = '';
    date = '';
    kind = 'stay';
    note = '';
    validationError = '';
    showForm = false;
  }
</script>

<div class="panel-header">
  <p class="panel-subtitle">
    {#if stops.length === 0}
      Add your first stop to shape this route.
    {:else if nextStop}
      Next up: {nextStop.title}
    {:else}
      Every stop is checked off — {completedCount} of {stops.length} done.
    {/if}
  </p>
  {#if !showForm}
    <div class="panel-actions">
      <button type="button" class="button button-quiet" onclick={openForm}>+ Add stop</button>
    </div>
  {/if}
</div>

{#if showForm}
  <form class="stop-form" onsubmit={handleSubmit} novalidate>
    <fieldset class="stop-form-group">
      <legend class="field-label">New stop</legend>
      <div class="form-grid">
        <label class="field">
          <span class="field-label">Stop title</span>
          <input
            type="text"
            bind:value={title}
            placeholder="Lighthouse overlook"
            required
            aria-invalid={Boolean(validationError) && !title.trim()}
          />
        </label>
        <label class="field">
          <span class="field-label">Location</span>
          <input
            type="text"
            bind:value={location}
            placeholder="Point Reyes, CA"
            required
            aria-invalid={Boolean(validationError) && !location.trim()}
          />
        </label>
        <label class="field">
          <span class="field-label">Date</span>
          <input
            type="date"
            bind:value={date}
            required
            aria-invalid={Boolean(validationError) && !date}
          />
        </label>
        <label class="field">
          <span class="field-label">Kind</span>
          <select bind:value={kind}>
            {#each KIND_OPTIONS as option (option)}
              <option value={option}>{kindLabel(option)}</option>
            {/each}
          </select>
        </label>
        <label class="field">
          <span class="field-label">Note (optional)</span>
          <textarea bind:value={note} rows="2" placeholder="Reserve a spot before sunset"
          ></textarea>
        </label>
      </div>
      {#if validationError}
        <p class="error-state" role="alert">{validationError}</p>
      {/if}
      <div class="panel-actions">
        <button type="button" class="button button-quiet" onclick={closeForm}>Cancel</button>
        <button type="submit" class="button button-primary">Add stop</button>
      </div>
    </fieldset>
  </form>
{/if}

{#if stops.length === 0}
  <p class="empty-state">
    No stops yet. Add the first one and Waypoint will keep the route in order.
  </p>
{:else}
  <ol class="timeline">
    {#each stops as stop (stop.id)}
      <li class="timeline-item" class:completed={stop.completed}>
        <span class="timeline-marker" aria-hidden="true">{kindSymbol(stop.kind)}</span>
        <div class="timeline-heading">
          <h3 class="timeline-title">{stop.title}</h3>
          <span class="status-badge">{kindLabel(stop.kind)}</span>
          <input
            type="checkbox"
            checked={stop.completed}
            aria-label={stop.completed
              ? `Mark ${stop.title} as not done`
              : `Mark ${stop.title} as done`}
            onchange={() => onToggle(stop)}
          />
        </div>
        <p class="timeline-meta">
          <span>{stop.location}</span>
          <span>{formatDate(stop.date)}</span>
        </p>
        {#if stop.note}
          <p class="timeline-note">{stop.note}</p>
        {/if}
      </li>
    {/each}
  </ol>
{/if}

<style>
  .timeline-heading {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .timeline-heading .timeline-title {
    flex: 1 1 auto;
    min-width: 0;
  }

  .timeline-item.completed .timeline-title {
    color: var(--text-subtle);
    text-decoration: line-through;
  }

  .stop-form-group {
    display: block;
    margin: 0;
    padding: 0;
    border: 0;
  }

  .stop-form-group .form-grid {
    margin-top: 10px;
  }

  .stop-form-group .panel-actions {
    margin-top: 12px;
  }
</style>
