import { For, Show, createEffect, createMemo, createResource, onCleanup, type JSX } from 'solid-js';
import { getAnalytics, getDashboard } from '../api';
import { describeError } from '../errors';
import { combineMetrics, kindTotal, pickKindBreakdown, pickMemberLoad } from '../summaries';
import { errorOf, isPending, valueOf } from '../resources';
import {
  entityIdOf,
  sessionSiteOf,
  sessionStartOf,
  sessionStatusLabel,
  sessionStatusOf,
  sessionTitleOf,
  sessionWindowLabel,
} from '../entities';
import { formatDateTime, formatPercent, relativeDayLabel } from '../format';
import { refreshTick, reportGlobalError } from '../state';
import { ActivityFeed } from '../components/ActivityFeed';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  MetricCard,
  ProgressBar,
  StatusBadge,
} from '../components/Bits';
import { SessionCard } from '../components/SessionCard';

export default function Overview(): JSX.Element {
  const [dashboard, dashboardActions] = createResource(
    () => refreshTick(),
    () => getDashboard(),
  );
  const [analytics, analyticsActions] = createResource(
    () => refreshTick(),
    () => getAnalytics(),
  );

  const fatal = createMemo(() => {
    const error = errorOf(dashboard) ?? errorOf(analytics);
    return error === undefined || error === null ? null : describeError(error);
  });
  const loading = createMemo(() => isPending(dashboard) || isPending(analytics));
  const dashboardData = createMemo(() => valueOf(dashboard));
  const analyticsData = createMemo(() => valueOf(analytics));
  const metrics = createMemo(() => combineMetrics(dashboardData(), analyticsData()));
  const kinds = createMemo(() => pickKindBreakdown(dashboardData(), analyticsData()));
  const load = createMemo(() => pickMemberLoad(dashboardData(), analyticsData()));
  const kindCount = createMemo(() => Math.max(1, kindTotal(kinds())));
  const nextSession = createMemo(() => dashboardData()?.nextSession);
  const nextSessionStart = createMemo(() => {
    const session = nextSession();
    return session ? sessionStartOf(session) : '';
  });

  createEffect(() => {
    reportGlobalError(fatal()?.message ?? null);
  });
  onCleanup(() => reportGlobalError(null));

  function reload(): void {
    void dashboardActions.refetch();
    void analyticsActions.refetch();
  }

  return (
    <section class="view" aria-labelledby="overview-heading">
      <header class="view__header">
        <div>
          <h2 class="view__title" id="overview-heading">
            Overview
          </h2>
          <p class="view__subtitle">Where the club stands on the next dark-sky window.</p>
        </div>
      </header>

      <Show when={fatal()}>
        {(failure) => (
          <ErrorState
            message={failure().message}
            details={failure().details}
            onRetry={reload}
            testId="overview-error"
          />
        )}
      </Show>

      <Show when={loading()}>
        <LoadingState label="Loading the observing dashboard" />
      </Show>

      <Show when={!loading() && !fatal()}>
        <div class="metric-grid">
          <MetricCard
            testId="metric-upcoming"
            label="Upcoming sessions"
            value={String(metrics().upcomingSessions)}
            hint="Planned nights still ahead"
          />
          <MetricCard
            testId="metric-targets"
            label="Active targets"
            value={String(metrics().activeTargets)}
            hint="Targets in the library"
          />
          <MetricCard
            testId="metric-observations"
            label="Observations logged"
            value={String(metrics().observationsLogged)}
            hint="Assignments marked observed"
          />
          <MetricCard
            testId="metric-completion"
            label="Completion"
            value={formatPercent(metrics().completionPercentage)}
            progress={metrics().completionPercentage}
            hint="Observed share of planned targets"
          />
        </div>

        <section class="panel panel--next" aria-labelledby="next-session-heading">
          <div class="panel__header">
            <div>
              <h3 class="panel__title" id="next-session-heading">
                Next clear night
              </h3>
              <p class="panel__hint">The soonest session on the calendar.</p>
            </div>
          </div>
          <Show
            when={nextSession()}
            fallback={
              <EmptyState
                title="No session is on the calendar yet"
                hint="Plan a night, add targets from the library, and Nightward will track the queue."
                testId="next-session-empty"
              >
                <a class="button button--primary" href="#/sessions">
                  Plan a session
                </a>
              </EmptyState>
            }
          >
            {(session) => (
              <div class="next-session" data-testid="next-session">
                <div class="next-session__body">
                  <p class="next-session__eyebrow">{relativeDayLabel(sessionStartOf(session()))}</p>
                  <h4 class="next-session__title">{sessionTitleOf(session())}</h4>
                  <dl class="next-session__facts">
                    <div>
                      <dt>Site</dt>
                      <dd>{sessionSiteOf(session())}</dd>
                    </div>
                    <div>
                      <dt>Window</dt>
                      <dd>{sessionWindowLabel(session())}</dd>
                    </div>
                  </dl>
                  <StatusBadge
                    value={sessionStatusOf(session())}
                    label={sessionStatusLabel(sessionStatusOf(session()))}
                  />
                </div>
                <a
                  class="button button--primary"
                  data-testid="open-next-session"
                  href={`#/sessions/${entityIdOf(session())}`}
                >
                  Open session
                </a>
              </div>
            )}
          </Show>
        </section>

        <section class="panel" aria-labelledby="upcoming-heading">
          <div class="panel__header">
            <div>
              <h3 class="panel__title" id="upcoming-heading">
                Upcoming sessions
              </h3>
              <p class="panel__hint">
                Progress reflects how much of each schedule has been observed.
              </p>
            </div>
            <a class="button button--ghost" href="#/sessions">
              All sessions
            </a>
          </div>
          <Show
            when={(dashboardData()?.upcomingSessions.length ?? 0) > 0}
            fallback={
              <EmptyState
                title="Nothing scheduled yet"
                hint="Create a session to start assigning targets to observers."
                testId="upcoming-empty"
              >
                <a class="button button--primary" href="#/sessions">
                  New session
                </a>
              </EmptyState>
            }
          >
            <div class="card-grid">
              <For each={dashboardData()?.upcomingSessions ?? []}>
                {(session) => <SessionCard session={session} />}
              </For>
            </div>
          </Show>
        </section>

        <div class="panel-grid">
          <section class="panel" aria-labelledby="kinds-heading">
            <div class="panel__header">
              <div>
                <h3 class="panel__title" id="kinds-heading">
                  Target kinds
                </h3>
                <p class="panel__hint">What the library is made of.</p>
              </div>
            </div>
            <Show
              when={kinds().length > 0}
              fallback={<p class="muted">No targets in the library yet.</p>}
            >
              <ul class="kind-list">
                <For each={kinds()}>
                  {(row) => (
                    <li class="kind-list__item" data-testid="kind-row">
                      <span class="kind-list__label">{row.kind.replace(/-/g, ' ')}</span>
                      <span class="kind-list__bar">
                        <span
                          class="kind-list__fill"
                          style={{ width: `${Math.round((row.count / kindCount()) * 100)}%` }}
                        />
                      </span>
                      <span class="kind-list__count">{row.count}</span>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
          </section>

          <section class="panel" aria-labelledby="load-heading">
            <div class="panel__header">
              <div>
                <h3 class="panel__title" id="load-heading">
                  Member load
                </h3>
                <p class="panel__hint">Assignments per member, with observations logged.</p>
              </div>
            </div>
            <Show
              when={load().length > 0}
              fallback={<p class="muted">No assignments recorded yet.</p>}
            >
              <ul class="load-list">
                <For each={load()}>
                  {(row) => (
                    <li class="load-list__item" data-testid="load-row">
                      <span class="load-list__name">
                        {row.name}
                        <Show when={row.callsign}>
                          {(callsign) => <span class="load-list__callsign">{callsign()}</span>}
                        </Show>
                      </span>
                      <span class="load-list__counts">
                        {row.assignments} assigned · {row.observations} observed
                      </span>
                      <ProgressBar
                        value={
                          row.assignments === 0
                            ? 0
                            : Math.round((row.observations / row.assignments) * 100)
                        }
                        label={`${row.name} observations`}
                      />
                    </li>
                  )}
                </For>
              </ul>
            </Show>
          </section>
        </div>

        <section class="panel" aria-labelledby="recent-heading">
          <div class="panel__header">
            <div>
              <h3 class="panel__title" id="recent-heading">
                Recent activity
              </h3>
              <p class="panel__hint">Latest changes across sessions, targets, and members.</p>
            </div>
            <a class="button button--ghost" href="#/activity">
              Full activity
            </a>
          </div>
          <ActivityFeed
            items={dashboardData()?.recentActivity ?? []}
            emptyLabel="Nothing has happened yet. Create a session to start the log."
            compact
          />
        </section>

        <Show when={nextSessionStart()}>
          {(start) => <p class="view__footnote">Next session starts {formatDateTime(start())}.</p>}
        </Show>
      </Show>
    </section>
  );
}
