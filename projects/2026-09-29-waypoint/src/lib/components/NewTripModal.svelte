<script lang="ts">
  import type { CreateTripInput } from '../types';

  export let onClose: () => void;
  export let onSubmit: (input: CreateTripInput) => void;
  export let submitting: boolean;
  export let error: string;

  type FieldName = 'name' | 'tagline' | 'origin' | 'destination' | 'departureDate' | 'returnDate';

  let name = '';
  let tagline = '';
  let origin = '';
  let destination = '';
  let departureDate = '';
  let returnDate = '';
  let validationError = '';
  let invalidField: FieldName | null = null;

  function fail(field: FieldName, message: string) {
    invalidField = field;
    validationError = message;
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape' && !submitting) onClose();
  }

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault();
    if (!name.trim()) {
      fail('name', 'Give this trip a name.');
      return;
    }
    if (!tagline.trim()) {
      fail('tagline', 'Add a short tagline for the trip.');
      return;
    }
    if (!origin.trim()) {
      fail('origin', 'Add a starting point.');
      return;
    }
    if (!destination.trim()) {
      fail('destination', 'Add a destination.');
      return;
    }
    if (!departureDate) {
      fail('departureDate', 'Choose a departure date.');
      return;
    }
    if (!returnDate) {
      fail('returnDate', 'Choose a return date.');
      return;
    }
    if (returnDate < departureDate) {
      fail('returnDate', 'The return date must be on or after the departure date.');
      return;
    }
    invalidField = null;
    validationError = '';
    onSubmit({
      name: name.trim(),
      tagline: tagline.trim(),
      origin: origin.trim(),
      destination: destination.trim(),
      departureDate,
      returnDate
    });
  }
</script>

<svelte:window onkeydown={handleKeydown} />

<div class="modal-backdrop">
  <div
    class="modal-card"
    role="dialog"
    aria-modal="true"
    aria-labelledby="new-trip-heading"
    aria-busy={submitting}
  >
    <button
      type="button"
      class="close-button"
      aria-label="Close the new trip dialog"
      disabled={submitting}
      onclick={onClose}
    >
      ✕
    </button>

    <header class="modal-header">
      <p class="eyebrow">New route</p>
      <h2 id="new-trip-heading">Plan a new trip</h2>
      <p class="panel-subtitle">Name the route and set the dates — Waypoint tracks the rest.</p>
    </header>

    <form onsubmit={handleSubmit} novalidate>
      <fieldset class="trip-form-group">
        <legend class="field-label">Trip details</legend>
        <div class="form-grid">
          <label class="field">
            <span class="field-label">Trip name</span>
            <input
              type="text"
              bind:value={name}
              placeholder="Pacific coast run"
              required
              aria-invalid={invalidField === 'name'}
            />
          </label>
          <label class="field">
            <span class="field-label">Tagline</span>
            <input
              type="text"
              bind:value={tagline}
              placeholder="Slow mornings and salt air"
              required
              aria-invalid={invalidField === 'tagline'}
            />
          </label>
          <label class="field">
            <span class="field-label">Origin</span>
            <input
              type="text"
              bind:value={origin}
              placeholder="Seattle, WA"
              required
              aria-invalid={invalidField === 'origin'}
            />
          </label>
          <label class="field">
            <span class="field-label">Destination</span>
            <input
              type="text"
              bind:value={destination}
              placeholder="San Diego, CA"
              required
              aria-invalid={invalidField === 'destination'}
            />
          </label>
          <label class="field">
            <span class="field-label">Departure date</span>
            <input
              type="date"
              bind:value={departureDate}
              required
              aria-invalid={invalidField === 'departureDate'}
            />
          </label>
          <label class="field">
            <span class="field-label">Return date</span>
            <input
              type="date"
              bind:value={returnDate}
              min={departureDate || undefined}
              required
              aria-invalid={invalidField === 'returnDate'}
            />
          </label>
        </div>
      </fieldset>

      {#if validationError || error}
        <p class="error-state" role="alert">{validationError || error}</p>
      {/if}

      <div class="modal-actions">
        <button type="button" class="button button-quiet" disabled={submitting} onclick={onClose}>
          Cancel
        </button>
        <button type="submit" class="button button-primary" disabled={submitting}>
          {submitting ? 'Creating…' : 'Create trip'}
        </button>
      </div>
    </form>
  </div>
</div>

<style>
  .trip-form-group {
    display: block;
    margin: 0;
    padding: 0;
    border: 0;
  }

  .trip-form-group .form-grid {
    margin-top: 10px;
  }
</style>
