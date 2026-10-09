import { Show, type JSX } from 'solid-js';
import type { Session } from '../../shared/contracts';
import {
  entityIdOf,
  sessionEndOf,
  sessionNotesOf,
  sessionProgressOf,
  sessionSiteOf,
  sessionStartOf,
  sessionStatusLabel,
  sessionStatusOf,
  sessionTitleOf,
  sessionWindowLabel,
} from '../entities';
import { formatDuration, relativeDayLabel, truncate } from '../format';
import { ProgressBar, StatusBadge } from './Bits';

export interface SessionCardProps {
  session: Session;
  onEdit?: (session: Session) => void;
}

export function SessionCard(props: SessionCardProps): JSX.Element {
  const status = () => sessionStatusOf(props.session);
  const progress = () => sessionProgressOf(props.session);
  const notes = () => sessionNotesOf(props.session);

  return (
    <article class="card session-card" data-testid="session-card">
      <header class="session-card__header">
        <div class="session-card__heading">
          <h3 class="session-card__title">
            <a class="link-strong" href={`#/sessions/${entityIdOf(props.session)}`}>
              {sessionTitleOf(props.session)}
            </a>
          </h3>
          <p class="session-card__meta">
            <span class="session-card__site">{sessionSiteOf(props.session)}</span>
            <span class="session-card__dot" aria-hidden="true">
              ·
            </span>
            <span>{relativeDayLabel(sessionStartOf(props.session))}</span>
          </p>
        </div>
        <StatusBadge value={status()} label={sessionStatusLabel(status())} />
      </header>
      <dl class="session-card__facts">
        <div>
          <dt>Window</dt>
          <dd>{sessionWindowLabel(props.session)}</dd>
        </div>
        <div>
          <dt>Length</dt>
          <dd>
            {formatDuration(sessionStartOf(props.session), sessionEndOf(props.session)) || '—'}
          </dd>
        </div>
      </dl>
      <Show when={progress() !== null}>
        <ProgressBar value={progress() ?? 0} label={`${sessionTitleOf(props.session)} progress`} />
      </Show>
      <Show when={notes()}>
        {(text) => <p class="session-card__notes">{truncate(text(), 180)}</p>}
      </Show>
      <div class="card__actions">
        <a class="button button--ghost" href={`#/sessions/${entityIdOf(props.session)}`}>
          Open schedule
        </a>
        <Show when={props.onEdit}>
          {(onEdit) => (
            <button
              type="button"
              class="button button--ghost"
              data-testid="edit-session"
              onClick={() => onEdit()(props.session)}
            >
              Edit
            </button>
          )}
        </Show>
      </div>
    </article>
  );
}
