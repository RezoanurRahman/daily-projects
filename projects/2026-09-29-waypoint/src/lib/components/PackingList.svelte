<script lang="ts">
  import { categoryLabel } from '../format';
  import { PACK_CATEGORIES } from '../types';
  import type { CreatePackInput, PackCategory, PackItem } from '../types';

  export let items: PackItem[];
  export let onToggle: (item: PackItem) => void;
  export let onAdd: (input: CreatePackInput) => void;

  const CATEGORY_OPTIONS: PackCategory[] = [...PACK_CATEGORIES];

  let label = '';
  let category: PackCategory = 'essentials';
  let validationError = '';

  $: packedCount = items.filter((item) => item.packed).length;
  $: progress = items.length === 0 ? 0 : Math.round((packedCount / items.length) * 100);
  $: groups = CATEGORY_OPTIONS.map((value) => ({
    value,
    label: categoryLabel(value),
    items: items.filter((item) => item.category === value)
  })).filter((group) => group.items.length > 0);

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault();
    if (!label.trim()) {
      validationError = 'Add a label before saving the item.';
      return;
    }
    onAdd({ label: label.trim(), category });
    label = '';
    category = 'essentials';
    validationError = '';
  }
</script>

<div
  class="progress-track"
  role="progressbar"
  aria-label="Packing progress"
  aria-valuemin="0"
  aria-valuemax="100"
  aria-valuenow={progress}
>
  <span class="progress-fill" style="width: {progress}%"></span>
</div>

<form class="packing-form" onsubmit={handleSubmit}>
  <fieldset class="packing-form-group">
    <legend class="field-label">Add an item</legend>
    <div class="packing-form-row">
      <label class="field">
        <span class="field-label">Item</span>
        <input
          type="text"
          bind:value={label}
          placeholder="Headlamp"
          aria-invalid={Boolean(validationError) && !label.trim()}
        />
      </label>
      <label class="field">
        <span class="field-label">Category</span>
        <select bind:value={category}>
          {#each CATEGORY_OPTIONS as option (option)}
            <option value={option}>{categoryLabel(option)}</option>
          {/each}
        </select>
      </label>
      <button type="submit" class="button button-primary">Add item</button>
    </div>
  </fieldset>
</form>
{#if validationError}
  <p class="error-state" role="alert">{validationError}</p>
{/if}

{#if items.length === 0}
  <p class="empty-state">
    Nothing on the packing list yet. Add the first item and Waypoint will track it.
  </p>
{:else}
  {#each groups as group (group.value)}
    <section class="packing-group">
      <h3 class="field-label">{group.label}</h3>
      <ul class="checklist packing-list">
        {#each group.items as item (item.id)}
          <li class="packing-item" class:packed={item.packed}>
            <label>
              <input type="checkbox" checked={item.packed} onchange={() => onToggle(item)} />
              <span>{item.label}</span>
            </label>
          </li>
        {/each}
      </ul>
    </section>
  {/each}
{/if}

<style>
  .packing-form-group {
    display: block;
    margin: 0;
    padding: 0;
    border: 0;
  }

  .packing-form-row {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: 10px;
    margin-top: 8px;
  }

  .packing-form-row .field {
    flex: 1 1 168px;
  }

  .packing-group {
    display: grid;
    gap: 8px;
  }
</style>
