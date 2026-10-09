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
import type { Session } from '../../shared/contracts';
import { listSessions } from '../api';
import { describeError } from '../errors';
import { errorOf, isPending, valueOf } from '../resources';
import {
  filterSessions,
  sessionStatusOptions,
  sortSessionsByStart,
  toStatusFilter,
  type SessionStatusValue,
} from '../entities';
import { pushToast, refreshTick, reportGlobalError } from '../state';
import { navigate } from '../routes';
import { EmptyState, ErrorState, LoadingState } from '../components/Bits';
import { SessionCard } from '../components/SessionCard';
import { SessionForm } from '../components/SessionForm';

interface FormState {
  open: boolean;
  session: Session | null;
}

export default function Sessions(): JSX.Element {
  const [sessions, sessionsActions] = createResource(
    () => refreshTick(),
    () => listSessions(),
  );
  const [search, setSearch] = createSignal('');
  const [statusFilter, setStatusFilter] = createSignal<SessionStatusValue | 'all'>('all');
  const [form, setForm] = createSignal<FormState>({ open: false, session: null });

  const fatal = createMemo(() => {
    const error = errorOf(sessions);
    return error === undefined || error === null ? null : describeError(error);
  });
  const loading = createMemo(() => isPending(sessions));
  const sessionList = createMemo(() => valueOf(sessions) ?? []);
  const filtered = createMemo(() => filterSessions(sessionList(), search(), statusFilter()));
  const ordered = createMemo(() => sortSessionsByStart(filtered(), 'desc'));
  const total = createMemo(() => sessionList().length);

  createEffect(() => {
    reportGlobalError(fatal()?.message ?? null);
  });
  onCleanup(() => reportGlobalError(null));

  function closeForm(): void {
    setForm({ open: false, session: null });
  }

  function handleSaved(session: Session, mode: 'created' | 'updated'): void {
    closeForm();
    void sessionsActions.refetch();
    if (mode === 'created') {
      pushToast('Session created. Add targets to the schedule.');
      navigate(`#/sessions/${session.id}`);
    } else {
      pushToast('Session details updated.');
    }
  }

  return (
    <section class="view" aria-labelledby="sessions-heading">
      <header class="view__header">
        <div>
          <h2 class="view__title" id="sessions-heading">
            Observing sessions
          </h2>
          <p class="view__subtitle">Every planned night, from setup to last light.</p>
        </div>
        <div class="view__actions">
          <button
            type="button"
            class="button button--primary"
            data-testid="new-session"
            onClick={() => setForm({ open: true, session: null })}
          >
            New session
          </button>
        </div>
      </header>

      <form class="toolbar" role="search" onSubmit={(event) => event.preventDefault()}>
        <div class="field field--grow">
          <label class="field__label" for="sessions-search">
            Search sessions
          </label>
          <input
            id="sessions-search"
            data-testid="search-sessions"
            type="search"
            placeholder="Title, site, or notes"
            value={search()}
            onInput={(event) => setSearch(event.currentTarget.value)}
          />
        </div>
        <div class="field">
          <label class="field__label" for="sessions-status">
            Status
          </label>
          <select
            id="sessions-status"
            data-testid="status-filter"
            value={statusFilter()}
            onChange={(event) => setStatusFilter(toStatusFilter(event.currentTarget.value))}
          >
            <For each={sessionStatusOptions()}>
              {(option) => <option value={option.value}>{option.label}</option>}
            </For>
          </select>
        </div>
      </form>

      <Show when={fatal()}>
        {(failure) => (
          <ErrorState
            message={failure().message}
            details={failure().details}
            onRetry={() => void sessionsActions.refetch()}
            testId="sessions-error"
          />
        )}
      </Show>

      <Show when={loading()}>
        <LoadingState label="Loading observing sessions" />
      </Show>

      <Show when={!loading() && !fatal()}>
        <p class="toolbar__summary" aria-live="polite">
          Showing {ordered().length} of {total()} sessions
        </p>
        <Show
          when={ordered().length > 0}
          fallback={
            <EmptyState
              title={
                total() === 0 ? 'No observing sessions yet' : 'No sessions match those filters'
              }
              hint={
                total() === 0
                  ? 'Create your first night, then assign targets from the library.'
                  : 'Try a different search term or status.'
              }
              testId="sessions-empty"
            >
              <Show when={total() === 0}>
                <button
                  type="button"
                  class="button button--primary"
                  onClick={() => setForm({ open: true, session: null })}
                >
                  New session
                </button>
              </Show>
            </EmptyState>
          }
        >
          <div class="card-grid">
            <For each={ordered()}>
              {(session) => (
                <SessionCard
                  session={session}
                  onEdit={(value) => setForm({ open: true, session: value })}
                />
              )}
            </For>
          </div>
        </Show>
      </Show>

      <Show when={form().open}>
        <SessionForm session={form().session} onCancel={closeForm} onSaved={handleSaved} />
      </Show>
    </section>
  );
}
