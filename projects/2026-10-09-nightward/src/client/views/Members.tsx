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
import type { Member } from '../../shared/contracts';
import { listMembers, updateMember } from '../api';
import { describeError, failureFrom, type FormFailure } from '../errors';
import { errorOf, isPending, valueOf } from '../resources';
import {
  entityIdOf,
  filterMembers,
  memberActiveOf,
  memberCallsignOf,
  memberLoadOf,
  memberNameOf,
  memberRoleOf,
} from '../entities';
import { pushToast, refreshTick, reportGlobalError, requestRefresh } from '../state';
import { labelFromSlug } from '../guards';
import {
  EmptyState,
  ErrorState,
  FormErrorAlert,
  LoadingState,
  StatusBadge,
} from '../components/Bits';
import { MemberForm } from '../components/MemberForm';

type ActivityFilter = 'all' | 'active' | 'inactive';

export default function Members(): JSX.Element {
  const [members, membersActions] = createResource(
    () => refreshTick(),
    () => listMembers(),
  );
  const [search, setSearch] = createSignal('');
  const [activityFilter, setActivityFilter] = createSignal<ActivityFilter>('all');
  const [formOpen, setFormOpen] = createSignal(false);
  const [busyId, setBusyId] = createSignal<number | null>(null);
  const [actionFailure, setActionFailure] = createSignal<FormFailure | null>(null);

  const fatal = createMemo(() => {
    const error = errorOf(members);
    return error === undefined || error === null ? null : describeError(error);
  });
  const loading = createMemo(() => isPending(members));
  const all = createMemo(() => valueOf(members) ?? []);
  const filtered = createMemo(() => filterMembers(all(), search(), activityFilter()));
  const activeCount = createMemo(() => all().filter((member) => memberActiveOf(member)).length);

  createEffect(() => {
    reportGlobalError(fatal()?.message ?? null);
  });
  onCleanup(() => reportGlobalError(null));

  function handleSaved(member: Member): void {
    setFormOpen(false);
    pushToast(`${memberNameOf(member)} added to the club.`);
    void membersActions.refetch();
  }

  async function toggleActive(member: Member): Promise<void> {
    if (busyId() !== null) return;
    const id = entityIdOf(member);
    const nextActive = !memberActiveOf(member);
    setBusyId(id);
    setActionFailure(null);
    try {
      const updated = await updateMember(id, nextActive);
      pushToast(`${memberNameOf(updated)} ${nextActive ? 'restored' : 'retired'}.`);
      requestRefresh();
    } catch (error) {
      const failure = failureFrom(error);
      setActionFailure(failure);
      pushToast(failure.message, 'error');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section class="view" aria-labelledby="members-heading">
      <header class="view__header">
        <div>
          <h2 class="view__title" id="members-heading">
            Members
          </h2>
          <p class="view__subtitle">
            {all().length} on the roster · {activeCount()} active
          </p>
        </div>
        <div class="view__actions">
          <button
            type="button"
            class="button button--primary"
            data-testid="new-member"
            onClick={() => setFormOpen(true)}
          >
            Add member
          </button>
        </div>
      </header>

      <form class="toolbar" role="search" onSubmit={(event) => event.preventDefault()}>
        <div class="field field--grow">
          <label class="field__label" for="members-search">
            Search members
          </label>
          <input
            id="members-search"
            data-testid="search-members"
            type="search"
            placeholder="Name, callsign, or role"
            value={search()}
            onInput={(event) => setSearch(event.currentTarget.value)}
          />
        </div>
        <div class="field">
          <label class="field__label" for="members-activity">
            Status
          </label>
          <select
            id="members-activity"
            data-testid="member-filter"
            value={activityFilter()}
            onChange={(event) => setActivityFilter(toActivityFilter(event.currentTarget.value))}
          >
            <option value="all">All members</option>
            <option value="active">Active only</option>
            <option value="inactive">Inactive only</option>
          </select>
        </div>
      </form>

      <Show when={actionFailure()}>
        {(failure) => <FormErrorAlert failure={failure()} testId="members-action-error" />}
      </Show>

      <Show when={fatal()}>
        {(failure) => (
          <ErrorState
            message={failure().message}
            details={failure().details}
            onRetry={() => void membersActions.refetch()}
            testId="members-error"
          />
        )}
      </Show>

      <Show when={loading()}>
        <LoadingState label="Loading club members" />
      </Show>

      <Show when={!loading() && !fatal()}>
        <p class="toolbar__summary" aria-live="polite">
          Showing {filtered().length} of {all().length} members
        </p>
        <Show
          when={filtered().length > 0}
          fallback={
            <EmptyState
              title={all().length === 0 ? 'No members yet' : 'No members match those filters'}
              hint={
                all().length === 0
                  ? 'Add the observers who join club nights so they can be assigned targets.'
                  : 'Try another search term or status.'
              }
              testId="members-empty"
            >
              <Show when={all().length === 0}>
                <button
                  type="button"
                  class="button button--primary"
                  onClick={() => setFormOpen(true)}
                >
                  Add member
                </button>
              </Show>
            </EmptyState>
          }
        >
          <div class="table-wrap">
            <table class="table">
              <caption class="visually-hidden">Nightward club members</caption>
              <thead>
                <tr>
                  <th scope="col">Member</th>
                  <th scope="col">Callsign</th>
                  <th scope="col">Role</th>
                  <th scope="col">Status</th>
                  <th scope="col">Load</th>
                  <th scope="col">Actions</th>
                </tr>
              </thead>
              <tbody>
                <For each={filtered()}>
                  {(member) => {
                    const id = entityIdOf(member);
                    const busy = () => busyId() === id;
                    const active = () => memberActiveOf(member);
                    const action = () => (active() ? 'Retire' : 'Restore');
                    return (
                      <tr data-testid="member-row" aria-busy={busy()}>
                        <th scope="row" data-label="Member">
                          {memberNameOf(member)}
                        </th>
                        <td data-label="Callsign">{memberCallsignOf(member) || '—'}</td>
                        <td data-label="Role">{labelFromSlug(memberRoleOf(member))}</td>
                        <td data-label="Status">
                          <StatusBadge
                            value={active() ? 'active' : 'inactive'}
                            label={active() ? 'Active' : 'Inactive'}
                            testId="member-status"
                          />
                        </td>
                        <td data-label="Load">
                          {memberLoadOf(member).assignments} assigned ·{' '}
                          {memberLoadOf(member).observations} observed
                        </td>
                        <td data-label="Actions">
                          <button
                            type="button"
                            class="button button--small button--ghost"
                            data-testid="member-toggle"
                            aria-label={`${action()} ${memberNameOf(member)}`}
                            title={`${action()} ${memberNameOf(member)} — observing history is preserved.`}
                            disabled={busyId() !== null}
                            onClick={() => void toggleActive(member)}
                          >
                            {busy() ? (active() ? 'Retiring…' : 'Restoring…') : action()}
                          </button>
                        </td>
                      </tr>
                    );
                  }}
                </For>
              </tbody>
            </table>
          </div>
          <p class="panel__hint">
            Retiring a member keeps their observing history and past assignments in the club log;
            you can restore them at any time.
          </p>
        </Show>
      </Show>

      <Show when={formOpen()}>
        <MemberForm onCancel={() => setFormOpen(false)} onSaved={handleSaved} />
      </Show>
    </section>
  );
}

function toActivityFilter(value: string): ActivityFilter {
  if (value === 'active' || value === 'inactive') return value;
  return 'all';
}
