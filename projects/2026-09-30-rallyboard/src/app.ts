import type {
  ActivityItem,
  AddParticipantInput,
  ApiError,
  CreateEventInput,
  DashboardResponse,
  EventDetail,
  MatchStatus,
  MatchView,
  Participant,
  TournamentEvent,
  UpdateMatchInput,
} from './shared/types';
import './styles.css';

type MatchFilter = MatchStatus | 'all';
type ToastKind = 'success' | 'error' | 'info';

interface ToastItem {
  id: string;
  kind: ToastKind;
  message: string;
  timer: number;
}

interface AppState {
  view: 'loading' | 'ready' | 'error';
  dashboard: DashboardResponse | null;
  detail: EventDetail | null;
  selectedEventId: string | null;
  detailLoading: boolean;
  detailError: string | null;
  loadError: string | null;
  matchFilter: MatchFilter;
  refreshing: boolean;
  serverOnline: boolean | null;
  lastUpdated: number | null;
}

interface AppElements {
  view: HTMLElement;
  dialogs: HTMLElement;
  toasts: HTMLElement;
  announcer: HTMLElement;
}

const MATCH_FILTERS: ReadonlyArray<{ id: MatchFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'live', label: 'Live' },
  { id: 'scheduled', label: 'Scheduled' },
  { id: 'complete', label: 'Completed' },
];

const TONE_ACCENTS: Record<string, string> = {
  blue: '#3b6fd4',
  green: '#2f8f6b',
  orange: '#df942c',
  purple: '#7a5bc9',
};

const ACTIVITY_ICONS: Record<string, string> = {
  event: '🏆',
  participant: '🙋',
  match: '🏸',
};

const TOAST_ICONS: Record<ToastKind, string> = {
  success: '✓',
  error: '⚠',
  info: 'i',
};

const DATE_FORMAT = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

const LONG_DATE_FORMAT = new Intl.DateTimeFormat(undefined, {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

const TIME_FORMAT = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });

const RELATIVE_TIME_FORMAT = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });

const POLL_INTERVAL_MS = 60_000;
const TOAST_DURATION_MS = 4_800;
const MAX_TOASTS = 4;

let state: AppState = createInitialState();
let elements: AppElements | null = null;
let toasts: ToastItem[] = [];
let toastSequence = 0;
let detailRequestToken = 0;
let pendingFocusSelector: string | null = null;

function createInitialState(): AppState {
  return {
    view: 'loading',
    dashboard: null,
    detail: null,
    selectedEventId: null,
    detailLoading: false,
    detailError: null,
    loadError: null,
    matchFilter: 'all',
    refreshing: false,
    serverOnline: null,
    lastUpdated: null,
  };
}

function shell(): AppElements {
  if (!elements) {
    throw new Error('Rallyboard: mountApp() must run before the board is used.');
  }
  return elements;
}

function asElement(target: EventTarget | null): HTMLElement | null {
  return target instanceof HTMLElement ? target : null;
}

function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function titleCase(value: string): string {
  return value.length === 0 ? 'Unknown' : value.charAt(0).toUpperCase() + value.slice(1);
}

function messageOf(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }
  return 'Something went wrong while talking to the local board.';
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

function parseDateOnly(value: string): Date {
  const [year, month, day] = value.split('-').map(Number);
  if (year && month && day) {
    return new Date(year, month - 1, day, 12);
  }
  const fallback = new Date(value);
  return Number.isNaN(fallback.getTime()) ? new Date() : fallback;
}

function formatEventDate(value: string): string {
  return DATE_FORMAT.format(parseDateOnly(value));
}

function formatMatchWhen(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return 'Time to be confirmed';
  }
  const today = new Date();
  const sameDay = date.toDateString() === today.toDateString();
  const time = TIME_FORMAT.format(date);
  return sameDay ? time : `${DATE_FORMAT.format(date)} · ${time}`;
}

function formatRelativeTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return 'just now';
  }
  const seconds = Math.round((date.getTime() - Date.now()) / 1000);
  const absolute = Math.abs(seconds);
  if (absolute < 45) {
    return 'just now';
  }
  if (absolute < 3_600) {
    return RELATIVE_TIME_FORMAT.format(Math.round(seconds / 60), 'minute');
  }
  if (absolute < 86_400) {
    return RELATIVE_TIME_FORMAT.format(Math.round(seconds / 3_600), 'hour');
  }
  if (absolute < 604_800) {
    return RELATIVE_TIME_FORMAT.format(Math.round(seconds / 86_400), 'day');
  }
  return DATE_FORMAT.format(date);
}

function accentColor(accent: string): string {
  return TONE_ACCENTS[accent] ?? 'var(--accent)';
}

function statusModifier(status: string): string {
  switch (status) {
    case 'active':
    case 'draft':
    case 'complete':
    case 'live':
    case 'scheduled':
      return status;
    default:
      return 'draft';
  }
}

function eventStatusLabel(status: string): string {
  switch (status) {
    case 'active':
      return 'In progress';
    case 'draft':
      return 'Draft';
    case 'complete':
      return 'Completed';
    default:
      return titleCase(status);
  }
}

function matchStatusLabel(status: string): string {
  switch (status) {
    case 'live':
      return 'Live';
    case 'scheduled':
      return 'Scheduled';
    case 'complete':
      return 'Completed';
    default:
      return titleCase(status);
  }
}

function heroEyebrow(status: string): string {
  switch (status) {
    case 'active':
      return 'Active event';
    case 'draft':
      return 'Draft event';
    case 'complete':
      return 'Completed event';
    default:
      return 'Event';
  }
}

function playerLabel(player: Participant | null): string {
  return player ? player.name : 'To be decided';
}

function isMatchFilter(value: string | undefined): value is MatchFilter {
  return value === 'all' || value === 'live' || value === 'scheduled' || value === 'complete';
}

/* ------------------------------- API helpers ------------------------------ */

class ApiRequestError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
  }
}

function isApiError(payload: unknown): payload is ApiError {
  if (typeof payload !== 'object' || payload === null) {
    return false;
  }
  return typeof (payload as { error?: unknown }).error === 'string';
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const request: RequestInit = {
    ...init,
    headers: { Accept: 'application/json', ...(init?.headers ?? {}) },
  };
  let response: Response;
  try {
    response = await fetch(path, request);
  } catch {
    throw new ApiRequestError(
      'The local board API is unreachable. Start it with `npm run dev` and try again.',
      0,
    );
  }
  const raw = await response.text();
  let payload: unknown = null;
  if (raw.length > 0) {
    try {
      payload = JSON.parse(raw) as unknown;
    } catch {
      payload = null;
    }
  }
  if (!response.ok) {
    const message = isApiError(payload)
      ? payload.error
      : `The board API answered with status ${response.status}.`;
    throw new ApiRequestError(message, response.status);
  }
  return payload as T;
}

function jsonRequest(method: 'POST' | 'PATCH', body: unknown): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
}

const api = {
  dashboard: () => requestJson<DashboardResponse>('/api/dashboard'),
  eventDetail: (eventId: string) =>
    requestJson<EventDetail>(`/api/events/${encodeURIComponent(eventId)}`),
  health: () => requestJson<{ status?: string }>('/api/health'),
  createEvent: (input: CreateEventInput) =>
    requestJson<TournamentEvent>('/api/events', jsonRequest('POST', input)),
  addParticipant: (eventId: string, input: AddParticipantInput) =>
    requestJson<Participant>(
      `/api/events/${encodeURIComponent(eventId)}/participants`,
      jsonRequest('POST', input),
    ),
  updateMatch: (matchId: string, input: UpdateMatchInput) =>
    requestJson<MatchView>(
      `/api/matches/${encodeURIComponent(matchId)}`,
      jsonRequest('PATCH', input),
    ),
};

/* ------------------------------ state readers ----------------------------- */

function currentDetail(): EventDetail | null {
  if (state.detail && state.detail.event.id === state.selectedEventId) {
    return state.detail;
  }
  return null;
}

function selectedEvent(): TournamentEvent | null {
  const events = state.dashboard?.events ?? [];
  return events.find((event) => event.id === state.selectedEventId) ?? null;
}

function matchesForEvent(eventId: string): MatchView[] {
  return (state.dashboard?.matches ?? []).filter((match) => match.eventId === eventId);
}

function activeMatchList(): MatchView[] {
  const detail = currentDetail();
  if (detail) {
    return detail.matches;
  }
  return state.selectedEventId ? matchesForEvent(state.selectedEventId) : [];
}

function orderMatches(matches: MatchView[]): MatchView[] {
  const rank: Record<string, number> = { live: 0, scheduled: 1, complete: 2 };
  return [...matches].sort((a, b) => {
    const byStatus = (rank[a.status] ?? 3) - (rank[b.status] ?? 3);
    if (byStatus !== 0) {
      return byStatus;
    }
    if (a.status === 'complete' && b.status === 'complete') {
      return b.scheduledAt.localeCompare(a.scheduledAt);
    }
    return a.scheduledAt.localeCompare(b.scheduledAt);
  });
}

function filteredMatches(): MatchView[] {
  const matches = orderMatches(activeMatchList());
  if (state.matchFilter === 'all') {
    return matches;
  }
  return matches.filter((match) => match.status === state.matchFilter);
}

function findMatch(matchId: string): MatchView | null {
  const sources = [currentDetail()?.matches ?? [], state.dashboard?.matches ?? []];
  for (const matches of sources) {
    const match = matches.find((candidate) => candidate.id === matchId);
    if (match) {
      return match;
    }
  }
  return null;
}

function winnerOf(match: MatchView): Participant | null {
  if (match.winnerId === null) {
    return null;
  }
  if (match.winnerId === match.playerAId) {
    return match.playerA;
  }
  if (match.winnerId === match.playerBId) {
    return match.playerB;
  }
  return null;
}

function playerPair(match: MatchView): string {
  return `${playerLabel(match.playerA)} vs ${playerLabel(match.playerB)}`;
}

/* --------------------------------- render -------------------------------- */

function render(): void {
  renderView();
  renderToasts();
}

function renderView(): void {
  const ui = shell();
  const focusSelector = pendingFocusSelector ?? captureFocusSelector();
  pendingFocusSelector = null;
  ui.view.innerHTML = renderHeader() + renderBody();
  restoreFocus(focusSelector);
}

function renderBody(): string {
  if (state.view === 'loading') {
    return renderLoadingBoard();
  }
  if (state.view === 'error') {
    return renderErrorBoard();
  }
  return renderReadyBoard();
}

function captureFocusSelector(): string | null {
  const ui = shell();
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !ui.view.contains(active)) {
    return null;
  }
  const action = active.dataset.action;
  if (action) {
    let selector = `[data-action="${action}"]`;
    if (active.dataset.matchId) {
      selector += `[data-match-id="${active.dataset.matchId}"]`;
    }
    if (active.dataset.filter) {
      selector += `[data-filter="${active.dataset.filter}"]`;
    }
    return selector;
  }
  return active.id ? `#${CSS.escape(active.id)}` : null;
}

function restoreFocus(selector: string | null): void {
  if (!selector) {
    return;
  }
  const ui = shell();
  const next = ui.view.querySelector<HTMLElement>(selector);
  next?.focus();
}

function renderHeader(): string {
  const events = state.dashboard?.events ?? [];
  const online = state.serverOnline;
  const chipState = online === null ? 'checking' : online ? 'online' : 'offline';
  const chipValue = online === null ? 'checking…' : online ? 'online' : 'offline';
  const updated = state.lastUpdated
    ? `Updated ${TIME_FORMAT.format(new Date(state.lastUpdated))}`
    : 'Not synced yet';
  return `
    <header class="site-header">
      <div class="site-header__inner">
        <div class="brand">
          <span class="brand-mark" aria-hidden="true"></span>
          <span class="brand-copy">
            <span class="brand-name">Rallyboard</span>
            <span class="brand-tagline">Community tournament desk</span>
          </span>
        </div>
        <div class="header-context">
          <span class="board-chip board-chip--${chipState}">
            <span class="board-chip__dot" aria-hidden="true"></span>
            <span class="visually-hidden">Local board status:</span>
            <span class="board-chip__label">Local board</span>
            <span class="board-chip__value">${esc(chipValue)}</span>
          </span>
          <span class="header-context__meta">
            <time datetime="${esc(new Date().toISOString())}">${esc(LONG_DATE_FORMAT.format(new Date()))}</time>
            <span class="header-context__sep" aria-hidden="true">·</span>
            <span>${plural(events.length, 'event')} on the board</span>
            <span class="header-context__sep" aria-hidden="true">·</span>
            <span>${esc(updated)}</span>
          </span>
        </div>
        <div class="header-actions">
          <button type="button" class="btn btn--ghost" data-action="refresh" ${state.refreshing ? 'disabled' : ''}>
            <span aria-hidden="true">↻</span> ${state.refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
          <button type="button" class="btn btn--primary" data-action="new-event">
            <span aria-hidden="true">＋</span> New event
          </button>
        </div>
      </div>
      ${state.refreshing ? '<div class="refresh-bar" aria-hidden="true"></div>' : ''}
    </header>`;
}

function renderLoadingBoard(): string {
  const skeletonCard = `
    <div class="metric-card metric-card--skeleton">
      <span class="skeleton skeleton--icon"></span>
      <span class="skeleton skeleton--value"></span>
      <span class="skeleton skeleton--line"></span>
    </div>`;
  return `
    <main id="board-main" class="board" tabindex="-1" aria-busy="true">
      <section class="hero card" aria-label="Loading the active event">
        <div class="hero__main">
          <span class="skeleton skeleton--eyebrow"></span>
          <span class="skeleton skeleton--title"></span>
          <span class="skeleton skeleton--line"></span>
          <span class="skeleton skeleton--bar"></span>
        </div>
        <div class="hero__aside">
          <span class="skeleton skeleton--stat"></span>
          <span class="skeleton skeleton--stat"></span>
        </div>
      </section>
      <section class="metrics" aria-label="Loading board metrics">
        ${skeletonCard.repeat(4)}
      </section>
      <div class="board__grid">
        <div class="board__main">
          <section class="panel">
            <span class="skeleton skeleton--heading"></span>
            <span class="skeleton skeleton--row"></span>
            <span class="skeleton skeleton--row"></span>
            <span class="skeleton skeleton--row"></span>
          </section>
        </div>
        <aside class="board__side">
          <section class="panel">
            <span class="skeleton skeleton--heading"></span>
            <span class="skeleton skeleton--row"></span>
            <span class="skeleton skeleton--row"></span>
          </section>
        </aside>
      </div>
      <p class="board-note" role="status">Loading the local board…</p>
    </main>`;
}

function renderErrorBoard(): string {
  const message = state.loadError ?? 'The dashboard could not be loaded.';
  return `
    <main id="board-main" class="board" tabindex="-1">
      <section class="error-panel card" role="alert">
        <span class="error-panel__icon" aria-hidden="true">⚠</span>
        <div class="error-panel__body">
          <p class="eyebrow">Connection lost</p>
          <h1>Can’t reach the local board</h1>
          <p>${esc(message)}</p>
          <p class="muted">
            Run <code>npm run dev</code> so the API listens on port <code>4173</code>; the Vite dev
            server proxies <code>/api</code> requests to it.
          </p>
          <div class="error-panel__actions">
            <button type="button" class="btn btn--primary" data-action="retry">Try again</button>
            <button type="button" class="btn btn--ghost" data-action="new-event">New event</button>
          </div>
        </div>
      </section>
    </main>`;
}

function renderReadyBoard(): string {
  return `
    <main id="board-main" class="board" tabindex="-1" aria-busy="${state.refreshing || state.detailLoading}">
      ${renderHero()}
      ${renderMetrics()}
      <div class="board__grid">
        <div class="board__main">
          ${renderMatchSection()}
          ${renderRosterSection()}
        </div>
        <aside class="board__side" aria-label="Event desk and recent activity">
          ${renderEventDesk()}
          ${renderActivityPanel()}
        </aside>
      </div>
      <p class="board-note">
        Rallyboard runs on this machine — the board lives in the API process memory and resets when
        the server restarts.
      </p>
    </main>`;
}

function renderHero(): string {
  const event = selectedEvent();
  if (!event) {
    return `
      <section class="hero hero--empty card" aria-labelledby="hero-heading">
        <p class="eyebrow">Board is empty</p>
        <h1 id="hero-heading">Set up the first tournament</h1>
        <p class="hero__lede">
          Create an event, register the players, and the match control board fills itself in as
          results come off the courts.
        </p>
        <button type="button" class="btn btn--primary btn--lg" data-action="new-event">
          <span aria-hidden="true">＋</span> New event
        </button>
      </section>`;
  }
  const total = Math.max(event.matchCount, 0);
  const completed = Math.min(Math.max(event.completedMatchCount, 0), total);
  const percent = total > 0 ? Math.round((completed / total) * 100) : 0;
  const matches = currentDetail()?.matches ?? matchesForEvent(event.id);
  const liveCount = matches.filter((match) => match.status === 'live').length;
  const scheduled = matches
    .filter((match) => match.status === 'scheduled')
    .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
  const nextMatch = scheduled.length > 0 ? scheduled[0] : null;
  return `
    <section class="hero card" aria-labelledby="hero-heading" style="--event-accent:${accentColor(event.accent)}">
      <div class="hero__main">
        <p class="eyebrow">${esc(heroEyebrow(event.status))} · ${esc(event.roundLabel)}</p>
        <h1 id="hero-heading" class="hero__title">${esc(event.name)}</h1>
        <ul class="hero__meta">
          <li><span aria-hidden="true">📍</span> ${esc(event.venue)}</li>
          <li><span aria-hidden="true">🗓</span> ${esc(formatEventDate(event.date))}</li>
          <li><span aria-hidden="true">🏸</span> ${esc(event.format)}</li>
          <li><span aria-hidden="true">👥</span> ${plural(event.participantCount, 'player')} registered</li>
        </ul>
        <div class="hero__progress">
          <div
            class="progress"
            role="progressbar"
            aria-valuemin="0"
            aria-valuemax="100"
            aria-valuenow="${percent}"
            aria-label="Bracket progress for ${esc(event.name)}"
          >
            <span class="progress__fill" style="width:${percent}%"></span>
          </div>
          <p class="hero__progress-text">
            <strong>${percent}%</strong> complete — ${completed} of ${total} matches final
          </p>
        </div>
      </div>
      <div class="hero__aside">
        <div class="hero-stat ${liveCount > 0 ? 'hero-stat--live' : ''}">
          <span class="hero-stat__value">${liveCount}</span>
          <span class="hero-stat__label">live now</span>
        </div>
        <div class="hero-stat">
          <span class="hero-stat__value">${scheduled.length}</span>
          <span class="hero-stat__label">waiting to start</span>
        </div>
        <div class="hero__next">
          <p class="hero__next-label">Next on court</p>
          ${
            nextMatch
              ? `<p class="hero__next-match"><strong>${esc(playerLabel(nextMatch.playerA))}</strong> vs <strong>${esc(playerLabel(nextMatch.playerB))}</strong></p>
                 <p class="hero__next-meta">${esc(nextMatch.court)} · ${esc(formatMatchWhen(nextMatch.scheduledAt))} · ${esc(nextMatch.label)}</p>`
              : '<p class="hero__next-match muted">No matches scheduled yet</p>'
          }
        </div>
      </div>
    </section>`;
}

function renderMetrics(): string {
  const metrics = state.dashboard?.metrics;
  if (!metrics) {
    return '';
  }
  const cards = [
    {
      icon: '🏆',
      value: String(metrics.activeEvents),
      label: 'Active events',
      hint: 'running on this board',
      live: false,
    },
    {
      icon: '🗓',
      value: String(metrics.scheduledMatches),
      label: 'Scheduled matches',
      hint: 'waiting for a court',
      live: false,
    },
    {
      icon: '🏸',
      value: String(metrics.liveMatches),
      label: 'Live now',
      hint: metrics.liveMatches > 0 ? 'points being played' : 'all courts quiet',
      live: metrics.liveMatches > 0,
    },
    {
      icon: '✅',
      value: `${metrics.checkedInCount}/${metrics.participantCount}`,
      label: 'Checked-in players',
      hint: 'roster confirmed today',
      live: false,
    },
  ];
  return `
    <section class="metrics" aria-label="Board metrics">
      ${cards
        .map(
          (card) => `
        <article class="metric-card ${card.live ? 'metric-card--live' : ''}">
          <span class="metric-card__icon" aria-hidden="true">${card.icon}</span>
          <span class="metric-card__value">${esc(card.value)}</span>
          <span class="metric-card__label">${esc(card.label)}</span>
          <span class="metric-card__hint">${esc(card.hint)}</span>
        </article>`,
        )
        .join('')}
    </section>`;
}

function renderMatchSection(): string {
  const all = activeMatchList();
  const counts: Record<MatchFilter, number> = {
    all: all.length,
    live: all.filter((match) => match.status === 'live').length,
    scheduled: all.filter((match) => match.status === 'scheduled').length,
    complete: all.filter((match) => match.status === 'complete').length,
  };
  const visible = filteredMatches();
  const event = selectedEvent();
  const scope = event ? `${event.name} · ${event.roundLabel}` : 'All events on the board';
  const body =
    state.detailLoading && all.length === 0
      ? `<p class="panel-note" role="status">Loading matches…</p>`
      : visible.length > 0
        ? visible.map(renderMatchCard).join('')
        : renderMatchesEmpty();
  return `
    <section class="panel panel--matches" aria-labelledby="matches-heading">
      <div class="panel__head panel__head--split">
        <div>
          <p class="eyebrow">Match control</p>
          <h2 id="matches-heading">${visible.length === 1 ? '1 match shown' : `${visible.length} matches shown`}</h2>
          <p class="panel__sub">${esc(scope)}</p>
        </div>
        <div class="tabs" role="tablist" aria-label="Filter matches by status">
          ${MATCH_FILTERS.map((filter) => renderTab(filter, counts[filter.id])).join('')}
        </div>
      </div>
      <div
        class="match-list"
        id="match-list"
        role="tabpanel"
        aria-labelledby="tab-${state.matchFilter}"
        tabindex="0"
      >
        ${body}
      </div>
    </section>`;
}

function renderTab(filter: { id: MatchFilter; label: string }, count: number): string {
  const selected = state.matchFilter === filter.id;
  return `
    <button
      type="button"
      class="tab ${selected ? 'tab--selected' : ''}"
      id="tab-${filter.id}"
      role="tab"
      aria-selected="${selected}"
      aria-controls="match-list"
      tabindex="${selected ? '0' : '-1'}"
      data-action="filter-matches"
      data-filter="${filter.id}"
    >
      ${esc(filter.label)}
      <span class="tab__count">${count}</span>
    </button>`;
}

function renderMatchCard(match: MatchView): string {
  const modifier = statusModifier(match.status);
  const winner = winnerOf(match);
  return `
    <article class="match-card match-card--${modifier}">
      <header class="match-card__head">
        <p class="match-card__round">
          <span class="match-card__round-tag">Round ${match.round}</span>
          <span class="match-card__label">${esc(match.label)}</span>
        </p>
        <span class="badge badge--${modifier}">
          ${match.status === 'live' ? '<span class="badge__dot" aria-hidden="true"></span>' : ''}
          ${esc(matchStatusLabel(match.status))}
        </span>
      </header>
      <ul class="match-card__meta">
        <li><span aria-hidden="true">🎾</span> ${esc(match.court)}</li>
        <li><span aria-hidden="true">🕒</span> ${esc(formatMatchWhen(match.scheduledAt))}</li>
      </ul>
      <ul class="match-card__players">
        ${renderPlayerRow(match, 'A')}
        ${renderPlayerRow(match, 'B')}
      </ul>
      <footer class="match-card__foot">
        <div class="match-card__actions">${renderMatchActions(match)}</div>
        ${
          match.status === 'complete'
            ? `<p class="match-card__final">${winner ? `Winner: ${esc(winner.name)}` : 'Completed without a recorded winner'}</p>`
            : ''
        }
      </footer>
    </article>`;
}

function renderPlayerRow(match: MatchView, side: 'A' | 'B'): string {
  const player = side === 'A' ? match.playerA : match.playerB;
  const score = side === 'A' ? match.scoreA : match.scoreB;
  const isWinner = Boolean(match.winnerId && player && match.winnerId === player.id);
  const scoreText = score === null ? '–' : String(score);
  return `
    <li class="match-player ${isWinner ? 'match-player--winner' : ''}">
      <span class="match-player__side" aria-hidden="true">${side}</span>
      <span class="match-player__name">
        ${esc(playerLabel(player))}
        ${isWinner ? '<span class="match-player__winner" aria-label="Winner">✓</span>' : ''}
      </span>
      <span
        class="match-player__score"
        aria-label="${esc(player ? player.name : 'Unassigned slot')} score ${esc(scoreText)}"
      >${esc(scoreText)}</span>
    </li>`;
}

function renderMatchActions(match: MatchView): string {
  const hasBothPlayers = Boolean(match.playerA && match.playerB);
  if (match.status === 'scheduled') {
    return `
      <button type="button" class="btn btn--primary btn--sm" data-action="start-match" data-match-id="${esc(match.id)}">
        Start match
      </button>`;
  }
  if (match.status === 'live') {
    return hasBothPlayers
      ? `<button type="button" class="btn btn--primary btn--sm" data-action="record-result" data-match-id="${esc(match.id)}">
           Record result
         </button>`
      : `<button type="button" class="btn btn--primary btn--sm" data-action="mark-complete" data-match-id="${esc(match.id)}">
           Mark complete
         </button>`;
  }
  if (match.status === 'complete') {
    return `<span class="match-card__locked">Result recorded</span>`;
  }
  return '';
}

function renderMatchesEmpty(): string {
  const hasEvent = Boolean(selectedEvent());
  const copy: Record<MatchFilter, { icon: string; title: string; body: string }> = {
    all: hasEvent
      ? {
          icon: '🗒',
          title: 'No matches for this event yet',
          body: 'Once the draw is published, every round shows up here with court, time and live score.',
        }
      : {
          icon: '🗒',
          title: 'No matches on the board yet',
          body: 'Create an event and publish a draw; every round then shows up here with court, time and live score.',
        },
    live: {
      icon: '🟢',
      title: 'No matches on court right now',
      body: 'Start a scheduled match and it will move into this lane immediately.',
    },
    scheduled: {
      icon: '⏳',
      title: 'Nothing is waiting to start',
      body: 'Every scheduled match is either on court or already finished.',
    },
    complete: {
      icon: '🏁',
      title: 'No results recorded yet',
      body: 'Completed matches and their winners land here as soon as a result is saved.',
    },
  };
  const entry = copy[state.matchFilter];
  return `
    <div class="empty-state">
      <span class="empty-state__icon" aria-hidden="true">${entry.icon}</span>
      <h3>${esc(entry.title)}</h3>
      <p>${esc(entry.body)}</p>
    </div>`;
}

function renderRosterSection(): string {
  const event = selectedEvent();
  if (!event) {
    return '';
  }
  const detail = currentDetail();
  const participants = detail ? [...detail.participants] : [];
  participants.sort((a, b) => {
    if (a.seed === null && b.seed === null) {
      return a.name.localeCompare(b.name);
    }
    if (a.seed === null) {
      return 1;
    }
    if (b.seed === null) {
      return -1;
    }
    return a.seed - b.seed;
  });
  const checkedIn = participants.filter((participant) => participant.checkedIn).length;
  let body: string;
  if (state.detailLoading && participants.length === 0) {
    body = `<p class="panel-note" role="status">Loading roster…</p>`;
  } else if (state.detailError && participants.length === 0) {
    body = `
      <div class="panel-note panel-note--error" role="alert">
        <p>${esc(state.detailError)}</p>
        <button type="button" class="btn btn--ghost btn--sm" data-action="reload-event">Try again</button>
      </div>`;
  } else if (participants.length === 0) {
    body = `
      <div class="empty-state empty-state--tight">
        <span class="empty-state__icon" aria-hidden="true">🙋</span>
        <h3>No players registered yet</h3>
        <p>Add the first participant to open the draw for this event.</p>
      </div>`;
  } else {
    body = `<ul class="roster">${participants.map(renderRosterRow).join('')}</ul>`;
  }
  return `
    <section class="panel panel--roster" aria-labelledby="roster-heading">
      <div class="panel__head panel__head--split">
        <div>
          <p class="eyebrow">Player desk</p>
          <h2 id="roster-heading">Roster</h2>
          <p class="panel__sub">
            ${
              participants.length > 0
                ? `${checkedIn} of ${participants.length} players checked in`
                : 'Registration for this event'
            }
          </p>
        </div>
        <button type="button" class="btn btn--secondary btn--sm" data-action="add-participant">
          <span aria-hidden="true">＋</span> Add participant
        </button>
      </div>
      ${body}
    </section>`;
}

function renderRosterRow(participant: Participant): string {
  const seedLabel = participant.seed === null ? '—' : `#${participant.seed}`;
  const seedTitle = participant.seed === null ? 'Unseeded' : `Seed ${participant.seed}`;
  return `
    <li class="roster-row">
      <span class="roster-row__accent" style="--dot:${accentColor(participant.accent)}" aria-hidden="true"></span>
      <span class="roster-row__seed" title="${esc(seedTitle)}">
        <span class="visually-hidden">${esc(seedTitle)}:</span>${esc(seedLabel)}
      </span>
      <span class="roster-row__name">${esc(participant.name)}</span>
      <span class="check ${participant.checkedIn ? 'check--in' : 'check--out'}">
        ${participant.checkedIn ? '✓ Checked in' : '○ Awaiting check-in'}
      </span>
    </li>`;
}

function renderEventDesk(): string {
  const events = state.dashboard?.events ?? [];
  const body =
    events.length > 0
      ? `<ul class="event-list">${events.map(renderEventCard).join('')}</ul>`
      : `
        <div class="empty-state empty-state--tight">
          <span class="empty-state__icon" aria-hidden="true">📋</span>
          <h3>No events on this board</h3>
          <p>Create the first event to open a tournament desk.</p>
        </div>`;
  return `
    <section class="panel panel--events" aria-labelledby="events-heading">
      <div class="panel__head panel__head--split">
        <div>
          <p class="eyebrow">Board</p>
          <h2 id="events-heading">Event desk</h2>
        </div>
        <span class="panel__count">${plural(events.length, 'event')}</span>
      </div>
      ${body}
      <button type="button" class="btn btn--ghost btn--block" data-action="new-event">
        <span aria-hidden="true">＋</span> New event
      </button>
    </section>`;
}

function renderEventCard(event: TournamentEvent): string {
  const selected = event.id === state.selectedEventId;
  const total = Math.max(event.matchCount, 0);
  const percent = total > 0 ? Math.round((event.completedMatchCount / total) * 100) : 0;
  return `
    <li>
      <button
        type="button"
        class="event-card ${selected ? 'event-card--selected' : ''}"
        data-action="select-event"
        data-event-id="${esc(event.id)}"
        aria-pressed="${selected}"
        style="--event-accent:${accentColor(event.accent)}"
      >
        <span class="event-card__top">
          <span class="event-card__name">${esc(event.name)}</span>
          <span class="badge badge--${statusModifier(event.status)}">${esc(eventStatusLabel(event.status))}</span>
        </span>
        <span class="event-card__meta">${esc(formatEventDate(event.date))} · ${esc(event.venue)}</span>
        <span class="event-card__foot">
          <span class="mini-progress">
            <span class="mini-progress__fill" style="width:${percent}%"></span>
          </span>
          <span class="event-card__counts">${event.completedMatchCount}/${event.matchCount} matches</span>
        </span>
      </button>
    </li>`;
}

function renderActivityPanel(): string {
  const items = activityItems();
  const body =
    items.length > 0
      ? `<ol class="activity">${items.map(renderActivityItem).join('')}</ol>`
      : `
        <div class="empty-state empty-state--tight">
          <span class="empty-state__icon" aria-hidden="true">📣</span>
          <h3>No activity recorded yet</h3>
          <p>Event changes, check-ins and results appear here as they happen.</p>
        </div>`;
  return `
    <section class="panel panel--activity" aria-labelledby="activity-heading">
      <div class="panel__head">
        <p class="eyebrow">Timeline</p>
        <h2 id="activity-heading">Recent activity</h2>
      </div>
      ${body}
    </section>`;
}

function activityItems(): ActivityItem[] {
  const detail = currentDetail();
  if (detail && detail.activity.length > 0) {
    return detail.activity.slice(0, 8);
  }
  return (state.dashboard?.activity ?? []).slice(0, 8);
}

function renderActivityItem(item: ActivityItem): string {
  const tone = item.tone in TONE_ACCENTS ? item.tone : 'blue';
  const icon = ACTIVITY_ICONS[item.kind] ?? '•';
  return `
    <li class="activity__item activity__item--${esc(tone)}">
      <span class="activity__icon" aria-hidden="true">${icon}</span>
      <span class="activity__body">
        <span class="activity__message">${esc(item.message)}</span>
        <time class="activity__time" datetime="${esc(item.createdAt)}">${esc(formatRelativeTime(item.createdAt))}</time>
      </span>
    </li>`;
}

function renderToasts(): void {
  const ui = shell();
  ui.toasts.innerHTML = toasts
    .map(
      (toast) => `
      <div class="toast toast--${toast.kind}" role="status">
        <span class="toast__icon" aria-hidden="true">${TOAST_ICONS[toast.kind]}</span>
        <span class="toast__message">${esc(toast.message)}</span>
        <button
          type="button"
          class="toast__close"
          data-action="dismiss-toast"
          data-toast-id="${esc(toast.id)}"
          aria-label="Dismiss notification"
        >✕</button>
      </div>`,
    )
    .join('');
}

/* -------------------------------- dialogs -------------------------------- */

function openDialog(markup: string): void {
  const ui = shell();
  ui.dialogs.innerHTML = markup;
  const dialog = ui.dialogs.querySelector<HTMLDialogElement>('dialog');
  if (!dialog) {
    return;
  }
  dialog.addEventListener('close', () => {
    ui.dialogs.innerHTML = '';
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) {
      dialog.close();
    }
  });
  dialog.showModal();
  const focusTarget =
    dialog.querySelector<HTMLElement>('[data-autofocus]') ??
    dialog.querySelector<HTMLElement>('input:not([type="hidden"]), select, textarea');
  focusTarget?.focus();
}

function closeDialog(): void {
  const ui = shell();
  const dialog = ui.dialogs.querySelector<HTMLDialogElement>('dialog');
  if (dialog) {
    dialog.close();
  } else {
    ui.dialogs.innerHTML = '';
  }
}

function openNewEventDialog(): void {
  const today = new Date().toISOString().slice(0, 10);
  openDialog(`
    <dialog class="dialog" aria-labelledby="dialog-title">
      <form class="dialog__form" data-form="new-event" novalidate>
        <header class="dialog__head">
          <div>
            <p class="eyebrow">Event desk</p>
            <h2 class="dialog__title" id="dialog-title">Create a new event</h2>
          </div>
          <button type="button" class="icon-btn" data-action="close-dialog" aria-label="Close dialog">✕</button>
        </header>
        <p class="dialog__lead">
          Register the tournament on the local board. Players and the draw can be added right after.
        </p>
        <div class="dialog__error" data-dialog-error role="alert" hidden></div>
        <div class="field">
          <label for="new-event-name">Event name</label>
          <input
            id="new-event-name"
            name="name"
            type="text"
            maxlength="60"
            autocomplete="off"
            placeholder="Riverside Autumn Open"
            data-autofocus
          />
          <p class="field__error" data-field-error="name" hidden></p>
        </div>
        <div class="field-row">
          <div class="field">
            <label for="new-event-date">Date</label>
            <input id="new-event-date" name="date" type="date" value="${esc(today)}" />
            <p class="field__error" data-field-error="date" hidden></p>
          </div>
          <div class="field">
            <label for="new-event-venue">Venue</label>
            <input
              id="new-event-venue"
              name="venue"
              type="text"
              maxlength="60"
              autocomplete="off"
              placeholder="Riverside Community Hall"
            />
            <p class="field__error" data-field-error="venue" hidden></p>
          </div>
        </div>
        <div class="field">
          <label for="new-event-format">Format</label>
          <select id="new-event-format" name="format">
            <option value="Round robin">Round robin</option>
            <option value="Single elimination" selected>Single elimination</option>
            <option value="Double elimination">Double elimination</option>
            <option value="Group stage + knockout">Group stage + knockout</option>
            <option value="Ladder challenge">Ladder challenge</option>
          </select>
          <p class="field__error" data-field-error="format" hidden></p>
        </div>
        <footer class="dialog__actions">
          <button type="button" class="btn btn--ghost" data-action="close-dialog">Cancel</button>
          <button type="submit" class="btn btn--primary">Create event</button>
        </footer>
      </form>
    </dialog>`);
}

function openAddParticipantDialog(): void {
  const event = selectedEvent();
  if (!event) {
    pushToast('error', 'Select an event before adding a participant.');
    return;
  }
  openDialog(`
    <dialog class="dialog" aria-labelledby="dialog-title">
      <form class="dialog__form" data-form="add-participant" novalidate>
        <header class="dialog__head">
          <div>
            <p class="eyebrow">Player desk</p>
            <h2 class="dialog__title" id="dialog-title">Add a participant</h2>
          </div>
          <button type="button" class="icon-btn" data-action="close-dialog" aria-label="Close dialog">✕</button>
        </header>
        <p class="dialog__lead">Registering for <strong>${esc(event.name)}</strong>.</p>
        <div class="dialog__error" data-dialog-error role="alert" hidden></div>
        <div class="field">
          <label for="participant-name">Player name</label>
          <input
            id="participant-name"
            name="name"
            type="text"
            maxlength="60"
            autocomplete="off"
            placeholder="Maya Chen"
            data-autofocus
          />
          <p class="field__error" data-field-error="name" hidden></p>
        </div>
        <div class="field-row">
          <div class="field">
            <label for="participant-seed">Seed <span class="field__optional">optional</span></label>
            <input
              id="participant-seed"
              name="seed"
              type="number"
              min="1"
              max="999"
              step="1"
              inputmode="numeric"
            />
            <p class="field__error" data-field-error="seed" hidden></p>
          </div>
          <div class="field field--check">
            <span class="field__label">Check-in</span>
            <label class="check-field">
              <input type="checkbox" name="checkedIn" checked />
              <span>Checked in today</span>
            </label>
            <p class="field__hint">Uncheck if the player is still on the way.</p>
          </div>
        </div>
        <footer class="dialog__actions">
          <button type="button" class="btn btn--ghost" data-action="close-dialog">Cancel</button>
          <button type="submit" class="btn btn--primary">Add participant</button>
        </footer>
      </form>
    </dialog>`);
}

function matchSummaryHtml(match: MatchView): string {
  return `
    <div class="match-summary">
      <p class="match-summary__players">
        <strong>${esc(playerLabel(match.playerA))}</strong>
        <span class="match-summary__vs">vs</span>
        <strong>${esc(playerLabel(match.playerB))}</strong>
      </p>
      <p class="match-summary__meta">
        Round ${match.round} · ${esc(match.label)} · ${esc(match.court)} ·
        ${esc(formatMatchWhen(match.scheduledAt))}
      </p>
    </div>`;
}

function openStartMatchDialog(matchId: string): void {
  const match = findMatch(matchId);
  if (!match) {
    pushToast('error', 'That match is no longer on the board. Refresh to see the latest state.');
    return;
  }
  openDialog(`
    <dialog class="dialog" aria-labelledby="dialog-title">
      <form class="dialog__form" data-form="start-match" novalidate>
        <header class="dialog__head">
          <div>
            <p class="eyebrow">Match control</p>
            <h2 class="dialog__title" id="dialog-title">Start this match?</h2>
          </div>
          <button type="button" class="icon-btn" data-action="close-dialog" aria-label="Close dialog">✕</button>
        </header>
        ${matchSummaryHtml(match)}
        <p class="dialog__lead">
          The match moves to <strong>Live</strong> on the board. Record the result once the final
          point has been played.
        </p>
        <input type="hidden" name="matchId" value="${esc(match.id)}" />
        <div class="dialog__error" data-dialog-error role="alert" hidden></div>
        <footer class="dialog__actions">
          <button type="button" class="btn btn--ghost" data-action="close-dialog">Cancel</button>
          <button type="submit" class="btn btn--primary" data-autofocus>Start match</button>
        </footer>
      </form>
    </dialog>`);
}

function openResultDialog(matchId: string): void {
  const match = findMatch(matchId);
  if (!match || !match.playerA || !match.playerB) {
    pushToast('error', 'Both players must be assigned before a result can be recorded.');
    return;
  }
  openDialog(`
    <dialog class="dialog" aria-labelledby="dialog-title">
      <form class="dialog__form" data-form="record-result" novalidate>
        <header class="dialog__head">
          <div>
            <p class="eyebrow">Match control</p>
            <h2 class="dialog__title" id="dialog-title">Record the result</h2>
          </div>
          <button type="button" class="icon-btn" data-action="close-dialog" aria-label="Close dialog">✕</button>
        </header>
        ${matchSummaryHtml(match)}
        <div class="dialog__error" data-dialog-error role="alert" hidden></div>
        <fieldset class="field field--winner">
          <legend>Winner</legend>
          <div class="winner-picker">
            ${renderWinnerOption(match.playerA, match.winnerId === match.playerA.id)}
            ${renderWinnerOption(match.playerB, match.winnerId === match.playerB.id)}
          </div>
          <p class="field__error" data-field-error="winnerId" hidden></p>
        </fieldset>
        <div class="field-row">
          <div class="field">
            <label for="result-score-a">${esc(match.playerA.name)} — score</label>
            <input
              id="result-score-a"
              name="scoreA"
              type="number"
              min="0"
              max="99"
              step="1"
              inputmode="numeric"
              value="${match.scoreA === null ? '' : esc(match.scoreA)}"
              data-autofocus
            />
            <p class="field__error" data-field-error="scoreA" hidden></p>
          </div>
          <div class="field">
            <label for="result-score-b">${esc(match.playerB.name)} — score</label>
            <input
              id="result-score-b"
              name="scoreB"
              type="number"
              min="0"
              max="99"
              step="1"
              inputmode="numeric"
              value="${match.scoreB === null ? '' : esc(match.scoreB)}"
            />
            <p class="field__error" data-field-error="scoreB" hidden></p>
          </div>
        </div>
        <p class="field__hint">Whole numbers from 0 to 99. The winner must finish ahead.</p>
        <input type="hidden" name="matchId" value="${esc(match.id)}" />
        <footer class="dialog__actions">
          <button type="button" class="btn btn--ghost" data-action="close-dialog">Cancel</button>
          <button type="submit" class="btn btn--primary">Save result</button>
        </footer>
      </form>
    </dialog>`);
}

function renderWinnerOption(player: Participant, checked: boolean): string {
  const seedLabel = player.seed === null ? 'Unseeded' : `Seed #${player.seed}`;
  const checkLabel = player.checkedIn ? 'Checked in' : 'Not checked in';
  return `
    <label class="winner-option ${checked ? 'winner-option--checked' : ''}">
      <input type="radio" name="winnerId" value="${esc(player.id)}" ${checked ? 'checked' : ''} />
      <span class="winner-option__body">
        <span class="winner-option__name">${esc(player.name)}</span>
        <span class="winner-option__meta">${esc(seedLabel)} · ${esc(checkLabel)}</span>
      </span>
    </label>`;
}

function openCompleteMatchDialog(matchId: string): void {
  const match = findMatch(matchId);
  if (!match) {
    pushToast('error', 'That match is no longer on the board. Refresh to see the latest state.');
    return;
  }
  const missingPlayer = !match.playerA || !match.playerB;
  openDialog(`
    <dialog class="dialog" aria-labelledby="dialog-title">
      <form class="dialog__form" data-form="mark-complete" novalidate>
        <header class="dialog__head">
          <div>
            <p class="eyebrow">Match control</p>
            <h2 class="dialog__title" id="dialog-title">Mark this match complete?</h2>
          </div>
          <button type="button" class="icon-btn" data-action="close-dialog" aria-label="Close dialog">✕</button>
        </header>
        ${matchSummaryHtml(match)}
        <p class="dialog__lead">
          ${
            missingPlayer
              ? 'One player slot is still open, so no score is needed. Completing the match closes it out on the board.'
              : 'This closes the match without changing the recorded score.'
          }
        </p>
        <input type="hidden" name="matchId" value="${esc(match.id)}" />
        <div class="dialog__error" data-dialog-error role="alert" hidden></div>
        <footer class="dialog__actions">
          <button type="button" class="btn btn--ghost" data-action="close-dialog">Cancel</button>
          <button type="submit" class="btn btn--primary" data-autofocus>Mark complete</button>
        </footer>
      </form>
    </dialog>`);
}

/* ----------------------------- form handling ----------------------------- */

function fieldValue(form: HTMLFormElement, name: string): string {
  const control = form.querySelector<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
    `[name="${name}"]`,
  );
  return control ? control.value.trim() : '';
}

const KNOWN_FIELDS = ['name', 'date', 'venue', 'format', 'seed', 'winnerId', 'scoreA', 'scoreB'];

function setFieldError(form: HTMLFormElement, field: string, message: string | null): void {
  const errorNode = form.querySelector<HTMLElement>(`[data-field-error="${field}"]`);
  const control = form.querySelector<HTMLElement>(`[name="${field}"]`);
  if (errorNode) {
    errorNode.hidden = message === null;
    errorNode.textContent = message ?? '';
  }
  if (control) {
    if (message === null) {
      control.removeAttribute('aria-invalid');
    } else {
      control.setAttribute('aria-invalid', 'true');
    }
  }
}

function applyFieldErrors(form: HTMLFormElement, errors: Record<string, string>): void {
  for (const field of KNOWN_FIELDS) {
    setFieldError(form, field, errors[field] ?? null);
  }
}

function showDialogError(form: HTMLFormElement, message: string): void {
  const node = form.querySelector<HTMLElement>('[data-dialog-error]');
  if (node) {
    node.textContent = message;
    node.hidden = false;
  }
}

function clearDialogError(form: HTMLFormElement): void {
  const node = form.querySelector<HTMLElement>('[data-dialog-error]');
  if (node) {
    node.textContent = '';
    node.hidden = true;
  }
}

function focusFirstInvalid(form: HTMLFormElement): void {
  form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
}

function setSubmitBusy(form: HTMLFormElement, busy: boolean, busyLabel = 'Saving…'): void {
  const button = form.querySelector<HTMLButtonElement>('button[type="submit"]');
  if (!button) {
    return;
  }
  if (busy) {
    button.dataset.label = button.textContent ?? '';
    button.textContent = busyLabel;
    button.disabled = true;
  } else {
    button.textContent = button.dataset.label ?? 'Save';
    button.disabled = false;
  }
}

function parseScore(raw: string): number | null {
  if (!/^\d{1,2}$/.test(raw)) {
    return null;
  }
  const value = Number.parseInt(raw, 10);
  return value >= 0 && value <= 99 ? value : null;
}

async function submitNewEvent(form: HTMLFormElement): Promise<void> {
  clearDialogError(form);
  const name = fieldValue(form, 'name');
  const date = fieldValue(form, 'date');
  const venue = fieldValue(form, 'venue');
  const format = fieldValue(form, 'format');
  const errors: Record<string, string> = {};
  if (name.length < 2) {
    errors.name = 'Give the event a name of at least 2 characters.';
  } else if (name.length > 60) {
    errors.name = 'Keep the event name under 60 characters.';
  }
  if (date.length === 0) {
    errors.date = 'Pick the tournament date.';
  } else if (Number.isNaN(new Date(`${date}T12:00:00`).getTime())) {
    errors.date = 'Use a valid calendar date.';
  }
  if (venue.length < 2) {
    errors.venue = 'Where is it played? Add a venue.';
  }
  if (format.length === 0) {
    errors.format = 'Choose a competition format.';
  }
  applyFieldErrors(form, errors);
  if (Object.keys(errors).length > 0) {
    focusFirstInvalid(form);
    return;
  }
  setSubmitBusy(form, true, 'Creating…');
  try {
    const created = await api.createEvent({ name, date, venue, format });
    closeDialog();
    state.selectedEventId = created.id;
    state.detail = null;
    state.matchFilter = 'all';
    pushToast('success', `${created.name} is on the board.`);
    announce(`${created.name} was created. The board is refreshing.`);
    await refreshBoard();
  } catch (error) {
    setSubmitBusy(form, false);
    showDialogError(form, messageOf(error));
  }
}

/* ------------------------------ data loading ------------------------------ */

function pickDefaultEventId(events: TournamentEvent[]): string | null {
  const active = events.find((event) => event.status === 'active');
  if (active) {
    return active.id;
  }
  return events.length > 0 ? events[0].id : null;
}

async function loadDashboard(): Promise<void> {
  try {
    const dashboard = await api.dashboard();
    const events = dashboard.events ?? [];
    const selectionIsValid =
      state.selectedEventId !== null && events.some((event) => event.id === state.selectedEventId);
    state.dashboard = dashboard;
    if (!selectionIsValid) {
      state.selectedEventId = pickDefaultEventId(events);
      state.detail = null;
      state.matchFilter = 'all';
    }
    state.view = 'ready';
    state.loadError = null;
    state.serverOnline = true;
    state.lastUpdated = Date.now();
    render();
  } catch (error) {
    state.serverOnline = false;
    if (state.dashboard) {
      pushToast('error', messageOf(error));
    } else {
      state.view = 'error';
      state.loadError = messageOf(error);
    }
    render();
  }
}

async function loadEventDetail(eventId: string): Promise<void> {
  const token = ++detailRequestToken;
  state.detailLoading = true;
  state.detailError = null;
  render();
  try {
    const detail = await api.eventDetail(eventId);
    if (token !== detailRequestToken || state.selectedEventId !== eventId) {
      return;
    }
    state.detail = detail;
    state.detailLoading = false;
    state.serverOnline = true;
    state.lastUpdated = Date.now();
    render();
  } catch (error) {
    if (token !== detailRequestToken) {
      return;
    }
    state.detail = null;
    state.detailLoading = false;
    state.detailError = messageOf(error);
    render();
  }
}

async function refreshBoard(): Promise<void> {
  state.refreshing = true;
  render();
  await loadDashboard();
  if (state.selectedEventId) {
    await loadEventDetail(state.selectedEventId);
  }
  state.refreshing = false;
  render();
}

async function checkHealth(): Promise<void> {
  try {
    await api.health();
    if (state.serverOnline !== true) {
      state.serverOnline = true;
      render();
    }
  } catch {
    if (state.serverOnline !== false) {
      state.serverOnline = false;
      render();
    }
  }
}

async function initialLoad(): Promise<void> {
  state.view = state.dashboard ? state.view : 'loading';
  render();
  void checkHealth();
  await loadDashboard();
  if (state.selectedEventId) {
    await loadEventDetail(state.selectedEventId);
  }
}

function selectEvent(eventId: string): void {
  if (state.selectedEventId === eventId && currentDetail()) {
    return;
  }
  state.selectedEventId = eventId;
  state.detail = null;
  state.detailError = null;
  state.matchFilter = 'all';
  render();
  void loadEventDetail(eventId);
}

function hasOpenDialog(): boolean {
  return shell().dialogs.querySelector('dialog[open]') !== null;
}

/* ------------------------------- interaction ------------------------------ */

function handleClick(event: MouseEvent): void {
  const target = asElement(event.target);
  const actionElement = target?.closest<HTMLElement>('[data-action]') ?? null;
  if (!actionElement) {
    return;
  }
  const action = actionElement.dataset.action;
  switch (action) {
    case 'refresh':
      void refreshBoard();
      break;
    case 'retry':
      void initialLoad();
      break;
    case 'reload-event': {
      const eventId = state.selectedEventId;
      if (eventId) {
        void loadEventDetail(eventId);
      }
      break;
    }
    case 'new-event':
      openNewEventDialog();
      break;
    case 'select-event': {
      const eventId = actionElement.dataset.eventId;
      if (eventId) {
        pendingFocusSelector = `[data-action="select-event"][data-event-id="${eventId}"]`;
        selectEvent(eventId);
      }
      break;
    }
    case 'filter-matches': {
      const filter = actionElement.dataset.filter;
      if (isMatchFilter(filter)) {
        state.matchFilter = filter;
        render();
      }
      break;
    }
    case 'start-match': {
      const matchId = actionElement.dataset.matchId;
      if (matchId) {
        openStartMatchDialog(matchId);
      }
      break;
    }
    case 'record-result': {
      const matchId = actionElement.dataset.matchId;
      if (matchId) {
        openResultDialog(matchId);
      }
      break;
    }
    case 'mark-complete': {
      const matchId = actionElement.dataset.matchId;
      if (matchId) {
        openCompleteMatchDialog(matchId);
      }
      break;
    }
    case 'add-participant':
      openAddParticipantDialog();
      break;
    case 'close-dialog':
      closeDialog();
      break;
    case 'dismiss-toast': {
      const toastId = actionElement.dataset.toastId;
      if (toastId) {
        dismissToast(toastId);
      }
      break;
    }
    default:
      break;
  }
}

function handleSubmit(event: SubmitEvent): void {
  const form = asElement(event.target)?.closest<HTMLFormElement>('form[data-form]') ?? null;
  if (!form) {
    return;
  }
  event.preventDefault();
  switch (form.dataset.form) {
    case 'new-event':
      void submitNewEvent(form);
      break;
    case 'add-participant':
      void submitAddParticipant(form);
      break;
    case 'start-match':
      void submitStartMatch(form);
      break;
    case 'record-result':
      void submitResult(form);
      break;
    case 'mark-complete':
      void submitCompleteMatch(form);
      break;
    default:
      break;
  }
}

function handleKeydown(event: KeyboardEvent): void {
  const target = asElement(event.target);
  const tab = target?.closest<HTMLElement>('[role="tab"]');
  if (!tab) {
    return;
  }
  const keys = ['ArrowRight', 'ArrowLeft', 'Home', 'End'];
  if (!keys.includes(event.key)) {
    return;
  }
  const tabs = Array.from(shell().view.querySelectorAll<HTMLElement>('[role="tab"]'));
  if (tabs.length === 0) {
    return;
  }
  const current = tabs.indexOf(tab);
  let next = current;
  if (event.key === 'ArrowRight') {
    next = (current + 1) % tabs.length;
  } else if (event.key === 'ArrowLeft') {
    next = (current - 1 + tabs.length) % tabs.length;
  } else if (event.key === 'Home') {
    next = 0;
  } else if (event.key === 'End') {
    next = tabs.length - 1;
  }
  event.preventDefault();
  const nextTab = tabs[next];
  const filter = nextTab?.dataset.filter;
  if (!isMatchFilter(filter)) {
    return;
  }
  state.matchFilter = filter;
  pendingFocusSelector = `[role="tab"][data-filter="${filter}"]`;
  render();
}

function handlePoll(): void {
  if (document.hidden || state.refreshing || hasOpenDialog()) {
    return;
  }
  void refreshBoard();
}

function handleVisibilityChange(): void {
  if (document.hidden) {
    return;
  }
  const stale = state.lastUpdated === null || Date.now() - state.lastUpdated > 30_000;
  if (stale && !state.refreshing && !hasOpenDialog()) {
    void refreshBoard();
  }
}

/* --------------------------------- toasts -------------------------------- */

function pushToast(kind: ToastKind, message: string): void {
  toastSequence += 1;
  const id = `toast-${toastSequence}`;
  const timer = window.setTimeout(() => dismissToast(id), TOAST_DURATION_MS);
  toasts.push({ id, kind, message, timer });
  while (toasts.length > MAX_TOASTS) {
    const oldest = toasts[0];
    window.clearTimeout(oldest.timer);
    toasts = toasts.slice(1);
  }
  renderToasts();
}

function dismissToast(id: string): void {
  const toast = toasts.find((item) => item.id === id);
  if (!toast) {
    return;
  }
  window.clearTimeout(toast.timer);
  toasts = toasts.filter((item) => item.id !== id);
  renderToasts();
}

function announce(message: string): void {
  shell().announcer.textContent = message;
}

/* --------------------------------- mount --------------------------------- */

export function mountApp(root: HTMLElement): void {
  root.classList.add('app-root');
  root.innerHTML = `
    <div class="view" id="board-view"></div>
    <div class="dialog-host" id="board-dialogs"></div>
    <div
      class="toast-host"
      id="board-toasts"
      role="region"
      aria-label="Board notifications"
      aria-live="polite"
    ></div>
    <p class="visually-hidden" id="board-announcer" role="status" aria-live="polite"></p>
  `;
  const view = root.querySelector<HTMLElement>('#board-view');
  const dialogs = root.querySelector<HTMLElement>('#board-dialogs');
  const toastHost = root.querySelector<HTMLElement>('#board-toasts');
  const announcer = root.querySelector<HTMLElement>('#board-announcer');
  if (!view || !dialogs || !toastHost || !announcer) {
    root.textContent = 'Rallyboard could not start because its interface shell failed to render.';
    return;
  }
  elements = { view, dialogs, toasts: toastHost, announcer };
  state = createInitialState();
  root.addEventListener('click', handleClick);
  root.addEventListener('submit', handleSubmit);
  root.addEventListener('keydown', handleKeydown);
  document.addEventListener('visibilitychange', handleVisibilityChange);
  render();
  void initialLoad();
  window.setInterval(handlePoll, POLL_INTERVAL_MS);
}

async function submitAddParticipant(form: HTMLFormElement): Promise<void> {
  clearDialogError(form);
  const eventId = state.selectedEventId;
  if (!eventId) {
    showDialogError(form, 'Select an event before adding a participant.');
    return;
  }
  const name = fieldValue(form, 'name');
  const seedRaw = fieldValue(form, 'seed');
  const checkedInControl = form.querySelector<HTMLInputElement>('[name="checkedIn"]');
  const checkedIn = checkedInControl ? checkedInControl.checked : false;
  const errors: Record<string, string> = {};
  if (name.length < 2) {
    errors.name = 'Enter the player name (at least 2 characters).';
  } else if (name.length > 60) {
    errors.name = 'Keep the player name under 60 characters.';
  }
  let seed: number | null = null;
  if (seedRaw.length > 0) {
    const parsed = Number.parseInt(seedRaw, 10);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 999) {
      errors.seed = 'Seed must be a whole number between 1 and 999.';
    } else {
      seed = parsed;
    }
  }
  applyFieldErrors(form, errors);
  if (Object.keys(errors).length > 0) {
    focusFirstInvalid(form);
    return;
  }
  const payload: AddParticipantInput = { name, checkedIn };
  if (seed !== null) {
    payload.seed = seed;
  }
  setSubmitBusy(form, true, 'Adding…');
  try {
    await api.addParticipant(eventId, payload);
    closeDialog();
    pushToast('success', `${name} joined the roster${seed === null ? '' : ` as seed #${seed}`}.`);
    announce(`${name} was added to the roster.`);
    await refreshBoard();
  } catch (error) {
    setSubmitBusy(form, false);
    showDialogError(form, messageOf(error));
  }
}

async function submitStartMatch(form: HTMLFormElement): Promise<void> {
  clearDialogError(form);
  const match = findMatch(fieldValue(form, 'matchId'));
  if (!match) {
    showDialogError(form, 'That match is no longer on the board. Close the dialog and refresh.');
    return;
  }
  setSubmitBusy(form, true, 'Starting…');
  try {
    await api.updateMatch(match.id, { status: 'live' });
    closeDialog();
    pushToast('success', `${playerPair(match)} are live on ${match.court}.`);
    announce(`Match started on ${match.court}.`);
    await refreshBoard();
  } catch (error) {
    setSubmitBusy(form, false);
    showDialogError(form, messageOf(error));
  }
}

async function submitResult(form: HTMLFormElement): Promise<void> {
  clearDialogError(form);
  const match = findMatch(fieldValue(form, 'matchId'));
  if (!match) {
    showDialogError(form, 'That match is no longer on the board. Close the dialog and refresh.');
    return;
  }
  const winnerInput = form.querySelector<HTMLInputElement>('input[name="winnerId"]:checked');
  const winnerId = winnerInput ? winnerInput.value : null;
  const scoreA = parseScore(fieldValue(form, 'scoreA'));
  const scoreB = parseScore(fieldValue(form, 'scoreB'));
  const bothPlayers = Boolean(match.playerA && match.playerB);
  const errors: Record<string, string> = {};
  if (bothPlayers && winnerId === null) {
    errors.winnerId = 'Choose the winner of this match.';
  }
  if (scoreA === null) {
    errors.scoreA = 'Enter a whole number from 0 to 99.';
  }
  if (scoreB === null) {
    errors.scoreB = 'Enter a whole number from 0 to 99.';
  }
  if (winnerId && scoreA !== null && scoreB !== null) {
    const winnerScore = winnerId === match.playerAId ? scoreA : scoreB;
    const loserScore = winnerId === match.playerAId ? scoreB : scoreA;
    if (winnerScore <= loserScore) {
      errors.winnerId = 'The winner must finish with the higher score.';
    }
  }
  applyFieldErrors(form, errors);
  if (Object.keys(errors).length > 0) {
    focusFirstInvalid(form);
    return;
  }
  if (scoreA === null || scoreB === null) {
    return;
  }
  setSubmitBusy(form, true, 'Saving…');
  try {
    await api.updateMatch(match.id, {
      status: 'complete',
      scoreA,
      scoreB,
      winnerId,
    });
    closeDialog();
    const winnerName =
      winnerId === match.playerAId ? playerLabel(match.playerA) : playerLabel(match.playerB);
    pushToast('success', `Result recorded: ${winnerName} wins ${scoreA}–${scoreB}.`);
    announce(`Result saved for ${playerPair(match)}.`);
    await refreshBoard();
  } catch (error) {
    setSubmitBusy(form, false);
    showDialogError(form, messageOf(error));
  }
}

async function submitCompleteMatch(form: HTMLFormElement): Promise<void> {
  clearDialogError(form);
  const match = findMatch(fieldValue(form, 'matchId'));
  if (!match) {
    showDialogError(form, 'That match is no longer on the board. Close the dialog and refresh.');
    return;
  }
  setSubmitBusy(form, true, 'Completing…');
  try {
    await api.updateMatch(match.id, {
      status: 'complete',
      winnerId: match.playerAId ?? match.playerBId,
    });
    closeDialog();
    pushToast('success', `${match.label} is closed out.`);
    announce(`${match.label} was marked complete.`);
    await refreshBoard();
  } catch (error) {
    setSubmitBusy(form, false);
    showDialogError(form, messageOf(error));
  }
}
