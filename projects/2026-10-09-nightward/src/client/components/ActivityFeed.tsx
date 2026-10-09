import { For, Show, type JSX } from 'solid-js';
import { labelFromSlug } from '../guards';
import { formatDateTime, formatRelative } from '../format';
import type { ActivityItem } from '../entities';

export interface ActivityFeedProps {
  items: readonly ActivityItem[];
  testId?: string;
  emptyLabel?: string;
  compact?: boolean;
}

export function ActivityFeed(props: ActivityFeedProps): JSX.Element {
  return (
    <Show
      when={props.items.length > 0}
      fallback={<p class="feed__empty">{props.emptyLabel ?? 'No activity recorded yet.'}</p>}
    >
      <ol
        class="feed"
        data-testid={props.testId}
        classList={{ 'feed--compact': Boolean(props.compact) }}
      >
        <For each={props.items}>
          {(item) => (
            <li class="feed__item" data-testid="activity-item">
              <span class="feed__dot" aria-hidden="true" />
              <div class="feed__body">
                <p class="feed__message">{item.message}</p>
                <p class="feed__meta">
                  <span class="feed__entity">{item.entityLabel}</span>
                  <span class="feed__action">{labelFromSlug(item.action)}</span>
                  <time
                    class="feed__time"
                    datetime={item.createdAt}
                    title={formatDateTime(item.createdAt)}
                  >
                    {formatRelative(item.createdAt)}
                  </time>
                </p>
              </div>
            </li>
          )}
        </For>
      </ol>
    </Show>
  );
}
