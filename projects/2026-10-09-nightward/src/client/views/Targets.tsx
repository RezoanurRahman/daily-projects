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
import type { Target } from '../../shared/contracts';
import { listTargets } from '../api';
import { describeError } from '../errors';
import { errorOf, isPending, valueOf } from '../resources';
import {
  filterTargets,
  targetKindsOf,
  targetMagnitudeOf,
  targetNameOf,
  targetNotesOf,
  targetSeasonOf,
  targetKindOf,
} from '../entities';
import { formatMagnitude, truncate } from '../format';
import { pushToast, refreshTick, reportGlobalError } from '../state';
import { labelFromSlug } from '../guards';
import { EmptyState, ErrorState, LoadingState } from '../components/Bits';
import { TargetForm } from '../components/TargetForm';

export default function Targets(): JSX.Element {
  const [targets, targetsActions] = createResource(
    () => refreshTick(),
    () => listTargets(),
  );
  const [search, setSearch] = createSignal('');
  const [kindFilter, setKindFilter] = createSignal('all');
  const [formOpen, setFormOpen] = createSignal(false);

  const fatal = createMemo(() => {
    const error = errorOf(targets);
    return error === undefined || error === null ? null : describeError(error);
  });
  const loading = createMemo(() => isPending(targets));
  const all = createMemo(() => valueOf(targets) ?? []);
  const kinds = createMemo(() => targetKindsOf(all()));
  const filtered = createMemo(() => filterTargets(all(), search(), kindFilter()));

  createEffect(() => {
    reportGlobalError(fatal()?.message ?? null);
  });
  onCleanup(() => reportGlobalError(null));

  function handleSaved(target: Target): void {
    setFormOpen(false);
    pushToast(`Target "${targetNameOf(target)}" added to the library.`);
    void targetsActions.refetch();
  }

  return (
    <section class="view" aria-labelledby="targets-heading">
      <header class="view__header">
        <div>
          <h2 class="view__title" id="targets-heading">
            Target library
          </h2>
          <p class="view__subtitle">Deep-sky objects, planets, and doubles the club tracks.</p>
        </div>
        <div class="view__actions">
          <button
            type="button"
            class="button button--primary"
            data-testid="new-target"
            onClick={() => setFormOpen(true)}
          >
            Add target
          </button>
        </div>
      </header>

      <form class="toolbar" role="search" onSubmit={(event) => event.preventDefault()}>
        <div class="field field--grow">
          <label class="field__label" for="targets-search">
            Search targets
          </label>
          <input
            id="targets-search"
            data-testid="search-targets"
            type="search"
            placeholder="Name, kind, season, or notes"
            value={search()}
            onInput={(event) => setSearch(event.currentTarget.value)}
          />
        </div>
        <div class="field">
          <label class="field__label" for="targets-kind">
            Kind
          </label>
          <select
            id="targets-kind"
            data-testid="kind-filter"
            value={kindFilter()}
            onChange={(event) => setKindFilter(event.currentTarget.value)}
          >
            <option value="all">All kinds</option>
            <For each={kinds()}>
              {(kind) => <option value={kind}>{labelFromSlug(kind)}</option>}
            </For>
          </select>
        </div>
      </form>

      <Show when={fatal()}>
        {(failure) => (
          <ErrorState
            message={failure().message}
            details={failure().details}
            onRetry={() => void targetsActions.refetch()}
            testId="targets-error"
          />
        )}
      </Show>

      <Show when={loading()}>
        <LoadingState label="Loading the target library" />
      </Show>

      <Show when={!loading() && !fatal()}>
        <p class="toolbar__summary" aria-live="polite">
          Showing {filtered().length} of {all().length} targets
        </p>
        <Show
          when={filtered().length > 0}
          fallback={
            <EmptyState
              title={all().length === 0 ? 'The library is empty' : 'No targets match those filters'}
              hint={
                all().length === 0
                  ? 'Add galaxies, nebulae, doubles, or planets your club likes to observe.'
                  : 'Try another search term or clear the kind filter.'
              }
              testId="targets-empty"
            >
              <Show when={all().length === 0}>
                <button
                  type="button"
                  class="button button--primary"
                  onClick={() => setFormOpen(true)}
                >
                  Add target
                </button>
              </Show>
            </EmptyState>
          }
        >
          <div class="table-wrap">
            <table class="table">
              <caption class="visually-hidden">Targets in the club library</caption>
              <thead>
                <tr>
                  <th scope="col">Target</th>
                  <th scope="col">Kind</th>
                  <th scope="col">Magnitude</th>
                  <th scope="col">Best season</th>
                  <th scope="col">Notes</th>
                </tr>
              </thead>
              <tbody>
                <For each={filtered()}>
                  {(target) => (
                    <tr data-testid="target-row">
                      <th scope="row" data-label="Target">
                        {targetNameOf(target)}
                      </th>
                      <td data-label="Kind">
                        <span class="chip">{labelFromSlug(targetKindOf(target))}</span>
                      </td>
                      <td data-label="Magnitude">{formatMagnitude(targetMagnitudeOf(target))}</td>
                      <td data-label="Best season">{targetSeasonOf(target) || '—'}</td>
                      <td data-label="Notes">
                        {targetNotesOf(target) ? truncate(targetNotesOf(target), 90) : '—'}
                      </td>
                    </tr>
                  )}
                </For>
              </tbody>
            </table>
          </div>
        </Show>
      </Show>

      <Show when={formOpen()}>
        <TargetForm
          kindOptions={kinds()}
          onCancel={() => setFormOpen(false)}
          onSaved={handleSaved}
        />
      </Show>
    </section>
  );
}
