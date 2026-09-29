<script lang="ts">
  import { formatRelativeDate } from '../format';
  import type { Activity } from '../types';

  export let activities: Activity[];
</script>

{#if activities.length === 0}
  <p class="empty-state">Nothing has happened yet. Create a trip to get started.</p>
{:else}
  <ol class="activity-feed">
    {#each activities as activity (activity.id)}
      <li class="activity-item">
        <time class="activity-time" datetime={activity.createdAt}>
          {formatRelativeDate(activity.createdAt)}
        </time>
        <p class="activity-text">{activity.message}</p>
      </li>
    {/each}
  </ol>
{/if}
