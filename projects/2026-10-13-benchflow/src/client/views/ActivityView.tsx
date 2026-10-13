/** @jsxImportSource preact */
import { useCallback, useEffect, useState } from 'preact/hooks';
import { isAbortError, listActivity, readErrorMessage } from '../api';
import type { Activity } from '../api';

export const ACTIVITY_LIMIT = 40;

export interface ActivityViewProps {
  refreshToken?: number;
}

const TIMESTAMP_FORMAT = new Intl.DateTimeFormat(undefined, {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

function formatTimestamp(value: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return TIMESTAMP_FORMAT.format(parsed);
}

function humanizeEventType(value: string): string {
  const words = value.replace(/[_-]+/g, ' ').trim();
  if (words === '') return 'Update';
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function ActivityView({ refreshToken = 0 }: ActivityViewProps) {
  const [entries, setEntries] = useState<readonly Activity[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    setLoading(true);
    setError(null);

    listActivity(ACTIVITY_LIMIT, controller.signal)
      .then((result) => {
        if (!active) return;
        setEntries(result);
        setLoading(false);
      })
      .catch((cause: unknown) => {
        if (!active || isAbortError(cause)) return;
        setError(readErrorMessage(cause));
        setLoading(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [refreshToken, attempt]);

  const retry = useCallback(() => {
    setAttempt((value) => value + 1);
  }, []);

  const showInitialLoading = loading && entries === null;

  return (
    <section class="view-stack" aria-labelledby="activity-heading">
      <div class="panel">
        <div class="panel-header">
          <div>
            <h2 id="activity-heading">Recent activity</h2>
            <p class="panel-meta">
              Newest first · latest {ACTIVITY_LIMIT} events from the local audit trail.
            </p>
          </div>
          <div class="panel-actions">
            <button
              type="button"
              class="button button-secondary button-small"
              data-testid="activity-refresh"
              onClick={retry}
              disabled={loading}
              aria-busy={loading ? 'true' : undefined}
            >
              {loading ? 'Refreshing…' : 'Refresh'}
            </button>
          </div>
        </div>
        <div class="panel-body">
          {showInitialLoading ? (
            <div class="loading-block" role="status" data-testid="activity-loading">
              <span class="spinner" aria-hidden="true"></span>
              Loading activity…
            </div>
          ) : null}

          {!showInitialLoading && error !== null && entries === null ? (
            <div class="alert alert-error" role="alert" data-testid="activity-error">
              <strong class="alert-title">Activity history unavailable</strong>
              <p>{error}</p>
              <div class="alert-actions">
                <button type="button" class="button button-secondary" onClick={retry}>
                  Try again
                </button>
              </div>
            </div>
          ) : null}

          {error !== null && entries !== null ? (
            <div class="alert alert-warning" role="alert" data-testid="activity-error">
              <strong class="alert-title">Showing the last loaded activity</strong>
              <p>{error}</p>
              <div class="alert-actions">
                <button type="button" class="button button-secondary" onClick={retry}>
                  Try again
                </button>
              </div>
            </div>
          ) : null}

          {entries !== null && entries.length === 0 ? (
            <div class="empty-state" data-testid="activity-empty">
              <h3>No activity recorded yet</h3>
              <p>
                Member, machine, booking, and inventory changes are written to the audit trail as
                the team works.
              </p>
            </div>
          ) : null}

          {entries !== null && entries.length > 0 ? (
            <ol class="timeline" data-testid="activity-timeline" aria-label="Activity timeline">
              {entries.map((entry) => (
                <li key={entry.id} class="timeline-item">
                  <div class="timeline-body">
                    <time class="timeline-time" dateTime={entry.createdAt}>
                      {formatTimestamp(entry.createdAt)}
                    </time>
                    <p class="timeline-title">{entry.detail}</p>
                    <p class="timeline-meta">
                      <span class="entity-tag">{entry.entityType}</span>
                      <span class="mono">{entry.entityId}</span>
                      <span>{humanizeEventType(entry.action)}</span>
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          ) : null}
        </div>
      </div>
    </section>
  );
}

export default ActivityView;
