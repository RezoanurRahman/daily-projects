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
import { listMembers } from '../api';
import { describeError } from '../errors';
import { errorOf, isPending, valueOf } from '../resources';
import {
  filterMembers,
  memberActiveOf,
  memberCallsignOf,
  memberLoadOf,
  memberNameOf,
  memberRoleOf,
} from '../entities';
import { pushToast, refreshTick, reportGlobalError } from '../state';
import { labelFromSlug } from '../guards';
import { EmptyState, ErrorState, LoadingState, StatusBadge } from '../components/Bits';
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
                </tr>
              </thead>
              <tbody>
                <For each={filtered()}>
                  {(member) => (
                    <tr data-testid="member-row">
                      <th scope="row" data-label="Member">
                        {memberNameOf(member)}
                      </th>
                      <td data-label="Callsign">{memberCallsignOf(member) || '—'}</td>
                      <td data-label="Role">{labelFromSlug(memberRoleOf(member))}</td>
                      <td data-label="Status">
                        <StatusBadge
                          value={memberActiveOf(member) ? 'active' : 'inactive'}
                          label={memberActiveOf(member) ? 'Active' : 'Inactive'}
                          testId="member-status"
                        />
                      </td>
                      <td data-label="Load">
                        {memberLoadOf(member).assignments} assigned ·{' '}
                        {memberLoadOf(member).observations} observed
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
        <MemberForm onCancel={() => setFormOpen(false)} onSaved={handleSaved} />
      </Show>
    </section>
  );
}

function toActivityFilter(value: string): ActivityFilter {
  if (value === 'active' || value === 'inactive') return value;
  return 'all';
}
