import {
  For,
  Show,
  createEffect,
  createMemo,
  createResource,
  createSignal,
  onCleanup,
  type JSX,
} from 'solid-js';
import { listActivity } from '../api';
import { describeError } from '../errors';
import { errorOf, isPending, valueOf } from '../resources';
import { activityTypes, filterActivity, sortActivityNewestFirst } from '../entities';
import { labelFromSlug } from '../guards';
import { pushToast, refreshTick, reportGlobalError } from '../state';
import { ActivityFeed } from '../components/ActivityFeed';
import { EmptyState, ErrorState, LoadingState } from '../components/Bits';

export default function Activity(): JSX.Element {
  const [activity, activityActions] = createResource(
    () => refreshTick(),
    () => listActivity(),
  );
  const [entityFilter, setEntityFilter] = createSignal('all');

  const fatal = createMemo(() => {
    const error = errorOf(activity);
    return error === undefined || error === null ? null : describeError(error);
  });
  const loading = createMemo(() => isPending(activity));
  const items = createMemo(() => sortActivityNewestFirst(valueOf(activity) ?? []));
  const types = createMemo(() => activityTypes(items()));
  const filtered = createMemo(() => filterActivity(items(), entityFilter()));

  createEffect(() => {
    reportGlobalError(fatal()?.message ?? null);
  });
  onCleanup(() => reportGlobalError(null));

  return (
    <section class="view" aria-labelledby="activity-heading">
      <header class="view__header">
        <div>
          <h2 class="view__title" id="activity-heading">
            Activity
          </h2>
          <p class="view__subtitle">
            Newest first — every session, target, member, and assignment change.
          </p>
        </div>
        <div class="view__actions">
          <button
            type="button"
            class="button button--ghost"
            onClick={() => {
              pushToast('Activity refreshed.');
              void activityActions.refetch();
            }}
          >
            Refresh activity
          </button>
        </div>
      </header>

      <Show when={fatal()}>
        {(failure) => (
          <ErrorState
            message={failure().message}
            details={failure().details}
            onRetry={() => void activityActions.refetch()}
            testId="activity-error"
          />
        )}
      </Show>

      <Show when={loading()}>
        <LoadingState label="Loading the activity log" />
      </Show>

      <Show when={!loading() && !fatal()}>
        <div class="chips" role="group" aria-label="Filter activity by record type">
          <button
            type="button"
            class="chip chip--button"
            aria-pressed={entityFilter() === 'all'}
            onClick={() => setEntityFilter('all')}
          >
            Everything ({items().length})
          </button>
          <For each={types()}>
            {(type) => (
              <button
                type="button"
                class="chip chip--button"
                aria-pressed={entityFilter() === type}
                onClick={() => setEntityFilter(type)}
              >
                {labelFromSlug(type)}
              </button>
            )}
          </For>
        </div>

        <Show
          when={filtered().length > 0}
          fallback={
            <EmptyState
              title={
                items().length === 0 ? 'No activity recorded yet' : 'Nothing matches that filter'
              }
              hint={
                items().length === 0
                  ? 'Planning a session or adding a target will show up here.'
                  : 'Choose another record type to see more history.'
              }
              testId="activity-empty"
            />
          }
        >
          <ActivityFeed items={filtered()} testId="activity-feed" />
        </Show>
      </Show>
    </section>
  );
}
