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
import type { Session, SessionStatus } from '../../shared/contracts';
import { getSession, listMembers, listTargets, updateSessionStatus } from '../api';
import { describeError, failureFrom, type FormFailure } from '../errors';
import { errorOf, failed, isPending, valueOf } from '../resources';
import {
  assignmentCounts,
  entityIdOf,
  prioritiesOf,
  progressFromCounts,
  sessionActionAvailability,
  sessionEndOf,
  sessionNotesOf,
  sessionProgressOf,
  sessionSiteOf,
  sessionStartOf,
  sessionStatusLabel,
  sessionStatusOf,
  sessionTitleOf,
  sessionWindowLabel,
  type SessionStatusValue,
} from '../entities';
import { formatDateTime, formatDuration, formatPercent, relativeDayLabel } from '../format';
import { pushToast, refreshTick, reportGlobalError } from '../state';
import { AssignmentCard } from '../components/AssignmentCard';
import { AssignmentForm } from '../components/AssignmentForm';
import { EmptyState, ErrorState, LoadingState, ProgressBar, StatusBadge } from '../components/Bits';
import { ActivityFeed } from '../components/ActivityFeed';
import { SessionForm } from '../components/SessionForm';

export interface SessionDetailProps {
  id: number;
}

interface StatusAction {
  key: 'start' | 'complete' | 'cancel';
  label: string;
  status: SessionStatus;
  testId: string;
}

const STATUS_ACTIONS: readonly StatusAction[] = [
  { key: 'start', label: 'Start session', status: 'in_progress', testId: 'start-session' },
  { key: 'complete', label: 'Complete session', status: 'completed', testId: 'complete-session' },
  { key: 'cancel', label: 'Cancel session', status: 'cancelled', testId: 'cancel-session' },
];

type StatusActionKey = StatusAction['key'];

function disabledReason(key: StatusActionKey, status: SessionStatusValue): string {
  const verb = key === 'start' ? 'started' : key === 'complete' ? 'completed' : 'cancelled';
  return `${sessionStatusLabel(status)} sessions cannot be ${verb}.`;
}

export default function SessionDetail(props: SessionDetailProps): JSX.Element {
  const [detail, detailActions] = createResource(
    () => ({ tick: refreshTick(), id: props.id }),
    (key) => getSession(key.id),
  );
  const [targets, targetsActions] = createResource(
    () => refreshTick(),
    () => listTargets(),
  );
  const [members, membersActions] = createResource(
    () => refreshTick(),
    () => listMembers(),
  );
  const [editOpen, setEditOpen] = createSignal(false);
  const [actionFailure, setActionFailure] = createSignal<FormFailure | null>(null);
  const [notesPanelId, setNotesPanelId] = createSignal<number | null>(null);
  const [busyAction, setBusyAction] = createSignal<string | null>(null);

  const fatal = createMemo(() => {
    const error = errorOf(detail);
    return error === undefined || error === null ? null : describeError(error);
  });
  const loading = createMemo(() => isPending(detail));
  const session = createMemo<Session | undefined>(() => valueOf(detail)?.session);
  const assignments = createMemo(() => valueOf(detail)?.assignments ?? []);
  const sessionActivity = createMemo(() => valueOf(detail)?.activity ?? []);
  const counts = createMemo(() => assignmentCounts(assignments()));
  const progress = createMemo(() => {
    if (counts().total > 0) return progressFromCounts(counts().observed, counts().total);
    return sessionProgressOf(session());
  });
  const availability = createMemo(() => sessionActionAvailability(sessionStatusOf(session())));
  const targetList = createMemo(() => valueOf(targets) ?? []);
  const memberList = createMemo(() => valueOf(members) ?? []);
  const targetsReady = createMemo(() => !failed(targets) && targetList().length > 0);
  const membersReady = createMemo(() => !failed(members) && memberList().length > 0);
  const prerequisitesFailed = createMemo(() => failed(targets) || failed(members));

  createEffect(() => {
    reportGlobalError(fatal()?.message ?? null);
  });
  onCleanup(() => reportGlobalError(null));

  function reload(): void {
    void detailActions.refetch();
  }

  function reloadAll(): void {
    void detailActions.refetch();
    void targetsActions.refetch();
    void membersActions.refetch();
  }

  async function applyStatus(action: StatusAction): Promise<void> {
    const current = session();
    if (!current || busyAction() !== null) return;
    setBusyAction(action.key);
    setActionFailure(null);
    try {
      await updateSessionStatus(entityIdOf(current), action.status);
      pushToast(`${action.label} · ${sessionTitleOf(current)}`);
      reload();
    } catch (error) {
      const failure = failureFrom(error);
      setActionFailure(failure);
      pushToast(failure.message, 'error');
    } finally {
      setBusyAction(null);
    }
  }

  function handleSaved(): void {
    setEditOpen(false);
    pushToast('Session details updated.');
    reload();
  }

  return (
    <section class="view" aria-labelledby="session-heading" data-testid="session-detail">
      <nav class="breadcrumb" aria-label="Breadcrumb">
        <a class="breadcrumb__link" href="#/sessions">
          ← All sessions
        </a>
      </nav>

      <Show when={fatal()}>
        {(failure) => (
          <ErrorState
            title="We could not load this session"
            message={failure().message}
            details={failure().details}
            onRetry={reload}
            testId="session-error"
          />
        )}
      </Show>

      <Show when={loading()}>
        <LoadingState label="Loading session schedule" />
      </Show>

      <Show when={session()}>
        {(current) => (
          <>
            <header class="view__header view__header--detail">
              <div>
                <h2 class="view__title" id="session-heading">
                  {sessionTitleOf(current())}
                </h2>
                <p class="view__subtitle">
                  {sessionSiteOf(current())} · {relativeDayLabel(sessionStartOf(current()))}
                </p>
              </div>
              <div class="view__actions">
                <button
                  type="button"
                  class="button button--ghost"
                  data-testid="edit-session"
                  onClick={() => setEditOpen(true)}
                >
                  Edit session
                </button>
              </div>
            </header>

            <section class="panel panel--session" aria-labelledby="session-facts-heading">
              <h3 class="visually-hidden" id="session-facts-heading">
                Session details
              </h3>
              <div class="session-facts">
                <StatusBadge
                  value={sessionStatusOf(current())}
                  label={sessionStatusLabel(sessionStatusOf(current()))}
                  testId="session-status"
                />
                <dl class="session-facts__list">
                  <div>
                    <dt>Window</dt>
                    <dd>{sessionWindowLabel(current())}</dd>
                  </div>
                  <div>
                    <dt>Length</dt>
                    <dd>
                      {formatDuration(sessionStartOf(current()), sessionEndOf(current())) || '—'}
                    </dd>
                  </div>
                  <div>
                    <dt>Starts</dt>
                    <dd>{formatDateTime(sessionStartOf(current()))}</dd>
                  </div>
                  <div>
                    <dt>Targets</dt>
                    <dd>
                      {counts().observed}/{counts().total} observed
                    </dd>
                  </div>
                </dl>
                <ProgressBar
                  value={progress() ?? 0}
                  label="Session progress"
                  testId="session-progress"
                />
              </div>
              <Show when={sessionNotesOf(current())}>
                {(notes) => <p class="session-facts__notes">{notes()}</p>}
              </Show>
            </section>

            <section class="panel" aria-labelledby="session-actions-heading">
              <div class="panel__header">
                <div>
                  <h3 class="panel__title" id="session-actions-heading">
                    Session status
                  </h3>
                  <p class="panel__hint">Nightward checks each transition before it is applied.</p>
                </div>
              </div>
              <Show when={actionFailure()}>
                {(failure) => (
                  <div class="alert alert--error" role="alert" data-testid="session-status-error">
                    <p class="alert__message">{failure().message}</p>
                    <Show when={failure().details.length > 0}>
                      <ul class="alert__details">
                        <For each={failure().details}>
                          {(value) => (
                            <li>
                              {value.field ? `${value.field}: ` : ''}
                              {value.message}
                            </li>
                          )}
                        </For>
                      </ul>
                    </Show>
                  </div>
                )}
              </Show>
              <div class="session-actions">
                <For each={STATUS_ACTIONS}>
                  {(action) => (
                    <button
                      type="button"
                      class="button"
                      classList={{
                        'button--primary': action.key === 'start',
                        'button--danger': action.key === 'cancel',
                      }}
                      data-testid={action.testId}
                      disabled={!availability()[action.key] || busyAction() !== null}
                      title={
                        availability()[action.key]
                          ? undefined
                          : disabledReason(action.key, sessionStatusOf(current()))
                      }
                      onClick={() => void applyStatus(action)}
                    >
                      {busyAction() === action.key ? 'Working…' : action.label}
                    </button>
                  )}
                </For>
              </div>
              <p class="panel__hint">
                {availability().start
                  ? 'This session is planned. Start it when the club sets up, or cancel it if the weather wins.'
                  : availability().complete
                    ? 'This session is in progress. Mark it complete once the club packs up.'
                    : 'This session is closed; status changes are disabled.'}
              </p>
            </section>

            <section class="panel" aria-labelledby="schedule-heading">
              <div class="panel__header">
                <div>
                  <h3 class="panel__title" id="schedule-heading">
                    Schedule
                  </h3>
                  <p class="panel__hint">
                    {counts().queued} queued · {counts().observed} observed · {counts().skipped}{' '}
                    skipped · {formatPercent(progress())} complete
                  </p>
                </div>
              </div>

              <Show
                when={assignments().length > 0}
                fallback={
                  <EmptyState
                    title="No targets assigned yet"
                    hint="Add the first target below to build tonight’s queue."
                    testId="schedule-empty"
                  />
                }
              >
                <div class="assignment-list">
                  <For each={assignments()}>
                    {(assignment) => (
                      <AssignmentCard
                        assignment={assignment}
                        notesOpen={notesPanelId() === assignment.id}
                        onNotesOpenChange={(open) => setNotesPanelId(open ? assignment.id : null)}
                        onChanged={(message) => {
                          pushToast(message);
                          reload();
                        }}
                        onError={(message) => pushToast(message, 'error')}
                      />
                    )}
                  </For>
                </div>
              </Show>

              <div class="panel__subheader">
                <h4 class="panel__subtitle">Add a target</h4>
                <p class="panel__hint">
                  Nightward blocks assignments that would double-book an observer slot.
                </p>
              </div>
              <Show
                when={targetsReady() && membersReady()}
                fallback={
                  <div
                    class="alert alert--info"
                    role="status"
                    data-testid="assignment-prerequisites"
                  >
                    <p class="alert__message">
                      Add at least one target and one member before building the schedule.
                    </p>
                    <p class="alert__details">
                      <a class="link" href="#/targets">
                        Open target library
                      </a>{' '}
                      ·{' '}
                      <a class="link" href="#/members">
                        Open members
                      </a>
                      {prerequisitesFailed() ? (
                        <>
                          {' '}
                          ·{' '}
                          <button type="button" class="link-button" onClick={() => reloadAll()}>
                            Retry loading targets and members
                          </button>
                        </>
                      ) : null}
                    </p>
                  </div>
                }
              >
                <AssignmentForm
                  sessionId={entityIdOf(current())}
                  sessionStart={sessionStartOf(current())}
                  sessionEnd={sessionEndOf(current())}
                  targets={targetList()}
                  members={memberList()}
                  priorityOptions={prioritiesOf(assignments())}
                  onAdded={(message) => {
                    pushToast(message);
                    reload();
                  }}
                />
              </Show>
            </section>

            <section class="panel" aria-labelledby="session-activity-heading">
              <div class="panel__header">
                <div>
                  <h3 class="panel__title" id="session-activity-heading">
                    Activity
                  </h3>
                  <p class="panel__hint">Changes recorded for this session.</p>
                </div>
              </div>
              <ActivityFeed
                items={sessionActivity()}
                emptyLabel="No activity recorded for this session yet."
                compact
              />
            </section>
          </>
        )}
      </Show>

      <Show when={editOpen() && session()}>
        {(current) => (
          <SessionForm
            session={current()}
            onCancel={() => setEditOpen(false)}
            onSaved={handleSaved}
          />
        )}
      </Show>
    </section>
  );
}
