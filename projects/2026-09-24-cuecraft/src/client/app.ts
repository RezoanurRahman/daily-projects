export type ShowStatus = 'draft' | 'ready' | 'live' | 'archived';
export type CueKind = 'music' | 'lighting' | 'spoken' | 'video' | 'transition';
export type CueStatus = 'queued' | 'in-progress' | 'complete';
export type ShowFilter = 'all' | ShowStatus;

export interface Cue {
  id: string;
  showId: string;
  title: string;
  kind: CueKind;
  owner: string;
  durationMinutes: number;
  status: CueStatus;
  notes: string;
  position: number;
}

export interface Show {
  id: string;
  title: string;
  venue: string;
  date: string;
  doorsTime: string;
  status: ShowStatus;
  notes: string;
  cues: Cue[];
  cueCount: number | null;
  completedCueCount: number | null;
  runtimeMinutes: number | null;
  readiness: number | null;
}

export interface DashboardStats {
  totalShows: number | null;
  upcoming: number | null;
  draft: number | null;
  ready: number | null;
  live: number | null;
  archived: number | null;
  totalCues: number | null;
  totalRuntimeMinutes: number | null;
}

export interface ActivityEntry {
  id: string;
  type: string;
  message: string;
  showId: string | null;
  showTitle: string | null;
  timestamp: string;
}

export interface Dashboard {
  stats: DashboardStats;
  upcomingShows: Show[];
  recentActivity: ActivityEntry[];
}

interface ShowInput {
  title: string;
  venue: string;
  date: string;
  doorsTime: string;
  status: ShowStatus;
  notes: string;
}

interface CueInput {
  title: string;
  kind: CueKind;
  owner: string;
  durationMinutes: number;
  status: CueStatus;
  notes: string;
}

type RouteName = 'overview' | 'shows' | 'show' | 'activity' | 'not-found';
type ModalKind = 'create-show' | 'delete-show';
type LoadState = 'idle' | 'loading' | 'ready' | 'error';
type ToastKind = 'success' | 'error' | 'info';
type RetryAction = 'retry-dashboard' | 'retry-shows' | 'retry-detail';
type FormField = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

interface Route {
  name: RouteName;
  showId?: string;
  modal?: ModalKind;
}

interface Toast {
  id: number;
  kind: ToastKind;
  message: string;
}

interface FormError {
  form: string;
  field: string;
  message: string;
}

interface ListCache {
  data: Show[] | null;
  state: LoadState;
  error: string;
  loadedAt: number;
  requestId: number;
}

interface AppState {
  route: Route;
  routeKey: string;
  navOpen: boolean;
  dashboard: Dashboard | null;
  dashboardState: LoadState;
  dashboardError: string;
  dashboardLoadedAt: number;
  dashboardRequestId: number;
  lists: Record<ShowFilter, ListCache>;
  filter: ShowFilter;
  detail: Show | null;
  detailId: string | null;
  detailState: LoadState;
  detailError: string;
  detailLoadedAt: number;
  detailRequestId: number;
  inFlight: number;
  toast: Toast | null;
  formError: FormError | null;
  pendingCueDelete: { showId: string; cueId: string } | null;
}

const SHOW_STATUSES: readonly ShowStatus[] = ['draft', 'ready', 'live', 'archived'];
const CUE_STATUSES: readonly CueStatus[] = ['queued', 'in-progress', 'complete'];
const CUE_KINDS: readonly CueKind[] = ['music', 'lighting', 'spoken', 'video', 'transition'];
const FILTERS: readonly ShowFilter[] = ['all', 'draft', 'ready', 'live', 'archived'];
const STALE_MS = 15000;
const TOAST_MS = 4200;

const STATUS_LABELS: Record<ShowStatus, string> = {
  draft: 'Draft',
  ready: 'Ready',
  live: 'Live',
  archived: 'Archived',
};

const FILTER_LABELS: Record<ShowFilter, string> = {
  all: 'All',
  draft: 'Draft',
  ready: 'Ready',
  live: 'Live',
  archived: 'Archived',
};

const CUE_STATUS_LABELS: Record<CueStatus, string> = {
  queued: 'Queued',
  'in-progress': 'In progress',
  complete: 'Complete',
};

const KIND_LABELS: Record<CueKind, string> = {
  music: 'Music',
  lighting: 'Lighting',
  spoken: 'Spoken',
  video: 'Video',
  transition: 'Transition',
};

const VIEW_LABELS: Record<RouteName, string> = {
  overview: 'Overview',
  shows: 'Shows',
  show: 'Run of show',
  activity: 'Activity',
  'not-found': 'Not found',
};

interface ShowTransition {
  status: ShowStatus;
  label: string;
  primary: boolean;
}

const SHOW_TRANSITIONS: Record<ShowStatus, readonly ShowTransition[]> = {
  draft: [
    { status: 'ready', label: 'Mark ready', primary: true },
    { status: 'archived', label: 'Archive', primary: false },
  ],
  ready: [
    { status: 'live', label: 'Go live', primary: true },
    { status: 'draft', label: 'Back to draft', primary: false },
    { status: 'archived', label: 'Archive', primary: false },
  ],
  live: [
    { status: 'ready', label: 'End show', primary: true },
    { status: 'archived', label: 'Archive', primary: false },
  ],
  archived: [{ status: 'draft', label: 'Restore as draft', primary: true }],
};

const ICON_BRAND =
  '<svg class="brand__svg" viewBox="0 0 32 32" aria-hidden="true" focusable="false"><rect width="32" height="32" rx="9" fill="currentColor" opacity="0.16"></rect><path d="M12 23V9l12 7-12 7Z" fill="currentColor"></path></svg>';
const ICON_OVERVIEW =
  '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 13h6V4H4v9Zm0 7h6v-5H4v5Zm10 0h6V11h-6v9Zm0-16v5h6V4h-6Z" fill="currentColor"></path></svg>';
const ICON_SHOWS =
  '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm1 5v2h12V8H6Zm0 4v2h12v-2H6Zm0 4v2h7v-2H6Z" fill="currentColor"></path></svg>';
const ICON_ACTIVITY =
  '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M3 12h3.6l2.2-5.6 3.3 11.2 2.5-6.6L16 14h5v-2h-4l-2.6-2.6-3.4 8.9-3.1-10.4L7.9 12H3Z" fill="currentColor"></path></svg>';

let appRoot: HTMLElement | null = null;
let toastRoot: HTMLElement | null = null;
let toastSequence = 0;
let cueDeleteTimer = 0;
const state: AppState = createInitialState();

function createListCache(): ListCache {
  return { data: null, state: 'idle', error: '', loadedAt: 0, requestId: 0 };
}

function createInitialState(): AppState {
  const route = parseRoute(window.location.hash);
  return {
    route,
    routeKey: routeKey(route),
    navOpen: false,
    dashboard: null,
    dashboardState: 'idle',
    dashboardError: '',
    dashboardLoadedAt: 0,
    dashboardRequestId: 0,
    lists: {
      all: createListCache(),
      draft: createListCache(),
      ready: createListCache(),
      live: createListCache(),
      archived: createListCache(),
    },
    filter: 'all',
    detail: null,
    detailId: null,
    detailState: 'idle',
    detailError: '',
    detailLoadedAt: 0,
    detailRequestId: 0,
    inFlight: 0,
    toast: null,
    formError: null,
    pendingCueDelete: null,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFormField(element: Element): element is FormField {
  return (
    element instanceof HTMLInputElement ||
    element instanceof HTMLSelectElement ||
    element instanceof HTMLTextAreaElement
  );
}

function isShowStatus(value: unknown): value is ShowStatus {
  return typeof value === 'string' && (SHOW_STATUSES as readonly string[]).includes(value);
}

function isCueStatus(value: unknown): value is CueStatus {
  return typeof value === 'string' && (CUE_STATUSES as readonly string[]).includes(value);
}

function isCueKind(value: unknown): value is CueKind {
  return typeof value === 'string' && (CUE_KINDS as readonly string[]).includes(value);
}

const CUE_STATUS_ALIASES: Record<string, CueStatus> = {
  queued: 'queued',
  'in-progress': 'in-progress',
  complete: 'complete',
  pending: 'queued',
  ready: 'queued',
  active: 'in-progress',
  done: 'complete',
  skipped: 'complete',
};

const CUE_KIND_ALIASES: Record<string, CueKind> = {
  music: 'music',
  lighting: 'lighting',
  spoken: 'spoken',
  video: 'video',
  transition: 'transition',
  talk: 'spoken',
  break: 'transition',
  other: 'transition',
};

function normalizeCueStatus(value: unknown): CueStatus {
  if (typeof value !== 'string') return 'queued';
  return CUE_STATUS_ALIASES[value.trim().toLowerCase()] ?? 'queued';
}

function normalizeCueKind(value: unknown): CueKind {
  if (typeof value !== 'string') return 'transition';
  return CUE_KIND_ALIASES[value.trim().toLowerCase()] ?? 'transition';
}

function isShowFilter(value: unknown): value is ShowFilter {
  return typeof value === 'string' && (FILTERS as readonly string[]).includes(value);
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const esc = escapeHtml;

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function domId(prefix: string, value: string): string {
  return `${prefix}-${value.replace(/[^A-Za-z0-9_-]/g, '-')}`;
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function toDate(value: string): Date | null {
  const trimmed = (value ?? '').trim();
  if (!trimmed) return null;
  const parsed = new Date(trimmed.length === 10 ? `${trimmed}T00:00:00` : trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function isoAttr(value: string): string {
  const date = toDate(value);
  return date ? ` datetime="${esc(date.toISOString())}"` : '';
}

function formatShowDate(value: string): string {
  const date = toDate(value);
  if (!date) return value ? value : 'Date to be confirmed';
  return date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}

function formatShowDateLong(value: string): string {
  const date = toDate(value);
  if (!date) return value ? value : 'Date to be confirmed';
  return date.toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatClock(value: string): string {
  const trimmed = (value ?? '').trim();
  if (!trimmed) return '';
  const timeMatch = /^(\d{1,2}):(\d{2})/.exec(trimmed);
  if (timeMatch) {
    const hours = Number(timeMatch[1]);
    const minutes = timeMatch[2] ?? '00';
    if (Number.isFinite(hours) && hours >= 0 && hours < 24) {
      const suffix = hours >= 12 ? 'PM' : 'AM';
      const hour12 = hours % 12 === 0 ? 12 : hours % 12;
      return `${hour12}:${minutes} ${suffix}`;
    }
  }
  const date = toDate(trimmed);
  if (!date) return trimmed;
  return date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

function formatDuration(minutes: number | null): string {
  if (minutes === null || !Number.isFinite(minutes)) return '—';
  const total = Math.max(0, Math.round(minutes));
  if (total === 0) return '0m';
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  if (hours === 0) return `${rest}m`;
  if (rest === 0) return `${hours}h`;
  return `${hours}h ${rest}m`;
}

function formatCount(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return value.toLocaleString();
}

function formatRelative(value: string): string {
  const date = toDate(value);
  if (!date) return value;
  const difference = Date.now() - date.getTime();
  const magnitude = Math.abs(difference);
  const minute = 60000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (magnitude < minute) return 'just now';
  if (magnitude < hour) {
    const count = Math.round(magnitude / minute);
    return `${count}m ${difference >= 0 ? 'ago' : 'from now'}`;
  }
  if (magnitude < day) {
    const count = Math.round(magnitude / hour);
    return `${count}h ${difference >= 0 ? 'ago' : 'from now'}`;
  }
  if (magnitude < 7 * day) {
    const count = Math.round(magnitude / day);
    return `${count}d ${difference >= 0 ? 'ago' : 'from now'}`;
  }
  return formatShowDate(value);
}

function formatToday(): string {
  return new Date().toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
}

function todayIso(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

function pluralize(count: number, singular: string, plural: string): string {
  return count === 1 ? singular : plural;
}

function pick(record: Record<string, unknown>, keys: readonly string[]): unknown {
  for (const key of keys) {
    const value = record[key];
    if (value !== undefined && value !== null) return value;
  }
  return undefined;
}

function pickString(record: Record<string, unknown>, keys: readonly string[]): string {
  const value = pick(record, keys);
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function pickNumber(record: Record<string, unknown>, keys: readonly string[]): number | null {
  const value = pick(record, keys);
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function pickArray(record: Record<string, unknown>, keys: readonly string[]): unknown[] {
  const value = pick(record, keys);
  return Array.isArray(value) ? value : [];
}

function parseCue(value: unknown): Cue {
  const record = isRecord(value) ? value : {};
  const rawStatus = pickString(record, ['status', 'state']);
  const rawKind = pickString(record, ['kind', 'type', 'category']);
  return {
    id: pickString(record, ['id', 'cueId', 'slug']),
    showId: pickString(record, ['showId', 'show_id']),
    title: pickString(record, ['title', 'label', 'name']),
    kind: normalizeCueKind(rawKind),
    owner: pickString(record, ['owner', 'lead', 'assignedTo', 'operator']),
    durationMinutes: Math.max(
      0,
      pickNumber(record, ['durationMinutes', 'duration', 'minutes', 'lengthMinutes']) ?? 0,
    ),
    status: normalizeCueStatus(rawStatus),
    notes: pickString(record, ['notes', 'note', 'description']),
    position: Math.max(0, Math.round(pickNumber(record, ['position', 'order', 'index']) ?? 0)),
  };
}

function parseShow(value: unknown): Show | null {
  const record = isRecord(value) ? value : null;
  if (!record) return null;
  const id = pickString(record, ['id', 'showId', 'slug']);
  if (!id) return null;
  const rawStatus = pickString(record, ['status', 'state']);
  return {
    id,
    title: pickString(record, ['title', 'name', 'showTitle']) || 'Untitled show',
    venue: pickString(record, ['venue', 'venueName', 'location']),
    date: pickString(record, ['showDate', 'date', 'startsAt', 'startDate']),
    doorsTime: pickString(record, ['doorsAt', 'doorsTime', 'doors', 'doorTime']),
    status: isShowStatus(rawStatus.toLowerCase())
      ? (rawStatus.toLowerCase() as ShowStatus)
      : 'draft',
    notes: pickString(record, ['note', 'notes', 'description']),
    cues: pickArray(record, ['cues', 'segments', 'items'])
      .map(parseCue)
      .sort((left, right) => left.position - right.position),
    cueCount: pickNumber(record, ['cueCount', 'totalCues']),
    completedCueCount: pickNumber(record, ['completedCueCount', 'completedCues']),
    runtimeMinutes: pickNumber(record, [
      'runtimeMinutes',
      'runtime',
      'durationMinutes',
      'totalMinutes',
    ]),
    readiness: pickNumber(record, [
      'completionPercent',
      'readiness',
      'readyPercent',
      'progress',
      'percentReady',
    ]),
  };
}

function parseShowEnvelope(value: unknown): Show | null {
  if (isRecord(value)) {
    const nested = pick(value, ['show', 'data', 'result']);
    if (nested !== undefined) return parseShow(nested);
  }
  return parseShow(value);
}

function parseShowList(value: unknown): Show[] {
  const list = Array.isArray(value)
    ? value
    : isRecord(value)
      ? pickArray(value, ['shows', 'items', 'data', 'results'])
      : [];
  return list.map(parseShow).filter((show): show is Show => show !== null);
}

function parseStats(value: unknown): DashboardStats {
  const record = isRecord(value) ? value : {};
  return {
    totalShows: pickNumber(record, ['totalShows', 'total', 'shows', 'showCount', 'showsTotal']),
    upcoming: pickNumber(record, ['upcomingShows', 'upcoming', 'upcomingCount', 'totalUpcoming']),
    draft: pickNumber(record, ['draftShows', 'draft', 'drafts', 'draftCount']),
    ready: pickNumber(record, ['readyShows', 'ready', 'readyCount']),
    live: pickNumber(record, ['liveShows', 'live', 'liveCount']),
    archived: pickNumber(record, ['archivedShows', 'archived', 'archivedCount']),
    totalCues: pickNumber(record, ['totalCues', 'cues', 'cueCount', 'cuesTotal']),
    totalRuntimeMinutes: pickNumber(record, [
      'totalRuntimeMinutes',
      'runtimeMinutes',
      'totalRuntime',
      'totalMinutes',
    ]),
  };
}

function parseActivity(value: unknown): ActivityEntry {
  const record = isRecord(value) ? value : {};
  return {
    id: pickString(record, ['id', 'activityId', 'eventId']),
    type: pickString(record, ['type', 'action', 'kind', 'event']),
    message: pickString(record, ['detail', 'message', 'summary', 'description', 'label']),
    showId: pickString(record, ['showId', 'show_id']) || null,
    showTitle: pickString(record, ['showTitle', 'showName', 'show_title']) || null,
    timestamp: pickString(record, ['timestamp', 'createdAt', 'at', 'time', 'occurredAt']),
  };
}

function parseDashboard(value: unknown): Dashboard {
  const record = isRecord(value) ? value : {};
  const stats = isRecord(record.stats) ? record.stats : record;
  return {
    stats: parseStats(stats),
    upcomingShows: parseShowList(pickArray(record, ['upcomingShows', 'upcoming', 'shows'])),
    recentActivity: pickArray(record, ['recentActivity', 'activity', 'events']).map(parseActivity),
  };
}

function derivedTotal(stats: DashboardStats): number | null {
  const parts = [stats.draft, stats.ready, stats.live, stats.archived];
  if (parts.some((part) => part === null)) return null;
  return parts.reduce<number>((sum, part) => sum + (part ?? 0), 0);
}

function showRuntime(show: Show): number | null {
  if (show.runtimeMinutes !== null) return show.runtimeMinutes;
  const cueTotal = show.cues.reduce((sum, cue) => sum + Math.max(0, cue.durationMinutes), 0);
  return show.cues.length > 0 ? cueTotal : null;
}

function showCueCount(show: Show): number {
  if (show.cueCount !== null) return show.cueCount;
  return show.cues.length;
}

function showSettledCount(show: Show): number {
  if (show.completedCueCount !== null) return show.completedCueCount;
  return show.cues.filter((cue) => cue.status === 'complete').length;
}

function showReadiness(show: Show): number {
  if (show.readiness !== null) return clampPercent(show.readiness);
  const total = showCueCount(show);
  if (total === 0) return 0;
  return clampPercent((showSettledCount(show) / total) * 100);
}

function sortShows(shows: readonly Show[]): Show[] {
  return [...shows].sort((left, right) => {
    const leftDate = toDate(left.date)?.getTime() ?? Number.POSITIVE_INFINITY;
    const rightDate = toDate(right.date)?.getTime() ?? Number.POSITIVE_INFINITY;
    return leftDate - rightDate;
  });
}

function statusChip(status: ShowStatus): string {
  return `<span class="chip chip--${status}">${esc(STATUS_LABELS[status])}</span>`;
}

function cueStatusChip(status: CueStatus): string {
  return `<span class="chip chip--cue-${status}">${esc(CUE_STATUS_LABELS[status])}</span>`;
}

function kindChip(kind: CueKind): string {
  return `<span class="chip chip--kind chip--kind-${kind}">${esc(KIND_LABELS[kind])}</span>`;
}

function meter(percent: number, label: string, small = false): string {
  const value = clampPercent(percent);
  return `<div class="meter${small ? ' meter--sm' : ''}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${value}" aria-label="${esc(label)}"><span class="meter__fill" style="width: ${value}%"></span></div>`;
}

class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function requestJson(path: string, init: RequestInit = {}): Promise<unknown> {
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  if (init.body !== undefined) headers.set('Content-Type', 'application/json');
  let response: Response;
  try {
    response = await fetch(path, { ...init, headers, cache: 'no-store' });
  } catch {
    throw new ApiError(
      'Cuecraft could not reach the local API. Make sure the server is running, then try again.',
      0,
    );
  }
  const text = await response.text();
  let payload: unknown = null;
  if (text.trim() !== '') {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = text;
    }
  }
  if (!response.ok) {
    const message = isRecord(payload)
      ? pickString(payload, ['error', 'message', 'detail'])
      : typeof payload === 'string'
        ? payload
        : '';
    throw new ApiError(message || `The API responded with ${response.status}.`, response.status);
  }
  return payload;
}

function encodeId(value: string): string {
  return encodeURIComponent(value);
}

async function cueRequest(
  method: 'POST' | 'PATCH' | 'DELETE',
  showId: string,
  cueId: string | null,
  payload: Record<string, unknown> | null,
): Promise<unknown> {
  const nested = cueId
    ? `/api/shows/${encodeId(showId)}/cues/${encodeId(cueId)}`
    : `/api/shows/${encodeId(showId)}/cues`;
  const nestedInit: RequestInit = payload ? { method, body: JSON.stringify(payload) } : { method };
  try {
    return await requestJson(nested, nestedInit);
  } catch (error) {
    // Accept the flat cue routes too, so the client survives either backend shape.
    if (!(error instanceof ApiError) || error.status !== 404) throw error;
    const flat = cueId ? `/api/cues/${encodeId(cueId)}` : '/api/cues';
    const flatPayload = payload && !cueId ? { ...payload, showId } : payload;
    return requestJson(
      flat,
      flatPayload ? { method, body: JSON.stringify(flatPayload) } : { method },
    );
  }
}

const api = {
  async dashboard(): Promise<Dashboard> {
    return parseDashboard(await requestJson('/api/dashboard'));
  },
  async shows(filter: ShowFilter): Promise<Show[]> {
    const query = filter === 'all' ? '' : `?status=${encodeURIComponent(filter)}`;
    return parseShowList(await requestJson(`/api/shows${query}`));
  },
  async show(id: string): Promise<Show> {
    const show = parseShowEnvelope(await requestJson(`/api/shows/${encodeId(id)}`));
    if (!show) throw new Error('The API returned a show payload Cuecraft could not read.');
    return show;
  },
  async createShow(input: ShowInput): Promise<Show | null> {
    const payload = {
      title: input.title,
      venue: input.venue,
      showDate: input.date,
      doorsAt: input.doorsTime,
      status: input.status,
      note: input.notes,
    };
    return parseShowEnvelope(
      await requestJson('/api/shows', { method: 'POST', body: JSON.stringify(payload) }),
    );
  },
  async updateShow(id: string, patch: { status: ShowStatus }): Promise<Show | null> {
    return parseShowEnvelope(
      await requestJson(`/api/shows/${encodeId(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }),
    );
  },
  async deleteShow(id: string): Promise<void> {
    await requestJson(`/api/shows/${encodeId(id)}`, { method: 'DELETE' });
  },
  async createCue(showId: string, input: CueInput): Promise<void> {
    await cueRequest('POST', showId, null, {
      title: input.title,
      kind: input.kind,
      durationMinutes: input.durationMinutes,
      owner: input.owner,
      notes: input.notes,
      status: input.status,
    });
  },
  async updateCue(showId: string, cueId: string, patch: { status: CueStatus }): Promise<void> {
    await cueRequest('PATCH', showId, cueId, { ...patch });
  },
  async deleteCue(showId: string, cueId: string): Promise<void> {
    await cueRequest('DELETE', showId, cueId, null);
  },
};

function parseRoute(hash: string): Route {
  const clean = hash.replace(/^#/, '').replace(/^\/+/, '');
  const parts = clean
    .split('/')
    .filter((part) => part !== '')
    .map(safeDecode);
  const head = parts[0] ?? '';
  const second = parts[1] ?? '';
  const third = parts[2] ?? '';
  if (head === '' || head === 'overview') return { name: 'overview' };
  if (head === 'activity') return { name: 'activity' };
  if (head === 'shows') {
    if (second === 'new') return { name: 'shows', modal: 'create-show' };
    if (second !== '') {
      if (third === 'delete') return { name: 'show', showId: second, modal: 'delete-show' };
      return { name: 'show', showId: second };
    }
    return { name: 'shows' };
  }
  return { name: 'not-found' };
}

function routeKey(route: Route): string {
  return `${route.name}|${route.showId ?? ''}|${route.modal ?? ''}`;
}

function errorText(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return 'Something went wrong. Please try again.';
}

function beginRequest(): void {
  state.inFlight += 1;
  updateSyncIndicator();
}

function endRequest(): void {
  state.inFlight = Math.max(0, state.inFlight - 1);
  updateSyncIndicator();
}

function updateSyncIndicator(): void {
  const busy = state.inFlight > 0;
  document.querySelectorAll<HTMLElement>('[data-sync-indicator]').forEach((element) => {
    element.textContent = busy ? 'Syncing…' : 'Up to date';
    element.dataset.state = busy ? 'busy' : 'idle';
  });
  if (appRoot) appRoot.dataset.loading = busy ? 'true' : 'false';
}

function updateToastLayer(): void {
  if (!toastRoot) return;
  toastRoot.innerHTML = state.toast ? renderToast(state.toast) : '';
}

function showToast(kind: ToastKind, message: string): void {
  toastSequence += 1;
  const toast: Toast = { id: toastSequence, kind, message };
  state.toast = toast;
  render();
  window.setTimeout(() => {
    if (state.toast && state.toast.id === toast.id) {
      state.toast = null;
      render();
    }
  }, TOAST_MS);
}

function activeElementId(): string | null {
  const active = document.activeElement;
  if (active instanceof HTMLElement && active.id) return active.id;
  return null;
}

function captureFormValues(): Map<string, { value: string; checked: boolean }> {
  const values = new Map<string, { value: string; checked: boolean }>();
  document.querySelectorAll('[data-form] [name]').forEach((element) => {
    if (!isFormField(element)) return;
    const formName = element.closest<HTMLFormElement>('[data-form]')?.dataset.form;
    if (!formName || !element.name) return;
    values.set(`${formName}::${element.name}`, {
      value: element.value,
      checked: element instanceof HTMLInputElement ? element.checked : false,
    });
  });
  return values;
}

function restoreFormValues(values: Map<string, { value: string; checked: boolean }>): void {
  if (values.size === 0) return;
  document.querySelectorAll('[data-form] [name]').forEach((element) => {
    if (!isFormField(element)) return;
    const formName = element.closest<HTMLFormElement>('[data-form]')?.dataset.form;
    if (!formName || !element.name) return;
    const saved = values.get(`${formName}::${element.name}`);
    if (!saved) return;
    if (
      element instanceof HTMLInputElement &&
      (element.type === 'checkbox' || element.type === 'radio')
    ) {
      element.checked = saved.checked;
      return;
    }
    if (element.value !== saved.value) element.value = saved.value;
  });
}

function focusById(id: string): void {
  const element = document.getElementById(id);
  if (!(element instanceof HTMLElement)) return;
  element.focus({ preventScroll: true });
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    const end = element.value.length;
    try {
      element.setSelectionRange(end, end);
    } catch {
      // Some input types (number, date) do not support selection ranges.
    }
  }
}

interface RenderOptions {
  scrollToTop?: boolean;
  focusId?: string | null | undefined;
}

function render(options: RenderOptions = {}): void {
  const root = appRoot;
  if (!root) return;
  const previousFocus = activeElementId();
  const formValues = captureFormValues();
  const scrollY = window.scrollY;
  root.innerHTML = renderApp();
  root.dataset.nav = state.navOpen ? 'open' : 'closed';
  if (root.dataset.state === 'booting') {
    root.dataset.state = 'ready';
    root.setAttribute('aria-busy', 'false');
  }
  restoreFormValues(formValues);
  const focusId = options.focusId === undefined ? previousFocus : options.focusId;
  if (focusId) focusById(focusId);
  if (options.scrollToTop) window.scrollTo({ top: 0, behavior: 'auto' });
  else window.scrollTo({ top: scrollY, behavior: 'auto' });
  updateSyncIndicator();
  updateToastLayer();
}

function renderApp(): string {
  const route = state.route;
  const scrim = state.navOpen
    ? '<button class="nav-scrim" type="button" data-action="close-nav" aria-label="Close navigation"></button>'
    : '';
  return `${scrim}${renderSidebar(route)}<div class="content-column">${renderTopbar(route)}<main class="main-content" id="main-content" tabindex="-1">${renderView()}${renderFooter()}</main></div>${renderModal()}`;
}

function renderFooter(): string {
  return `<footer class="app-footer"><p>Cuecraft · local-first run-of-show planner. Data lives in memory on this machine.</p></footer>`;
}

function renderSidebar(route: Route): string {
  const items = [
    {
      key: 'overview',
      href: '#/overview',
      label: 'Overview',
      icon: ICON_OVERVIEW,
      active: route.name === 'overview',
    },
    {
      key: 'shows',
      href: '#/shows',
      label: 'Shows',
      icon: ICON_SHOWS,
      active: route.name === 'shows' || route.name === 'show',
    },
    {
      key: 'activity',
      href: '#/activity',
      label: 'Activity',
      icon: ICON_ACTIVITY,
      active: route.name === 'activity',
    },
  ];
  const links = items
    .map(
      (item) =>
        `<li class="sidebar__item"><a class="nav-link${item.active ? ' is-active' : ''}" href="${item.href}"${item.active ? ' aria-current="page"' : ''}><span class="nav-link__icon" aria-hidden="true">${item.icon}</span><span class="nav-link__label">${esc(item.label)}</span></a></li>`,
    )
    .join('');
  return `<aside class="sidebar" aria-label="Cuecraft navigation">
      <a class="brand" href="#/overview" aria-label="Cuecraft — go to overview">
        <span class="brand__mark" aria-hidden="true">${ICON_BRAND}</span>
        <span class="brand__text"><span class="brand__name">Cuecraft</span><span class="brand__tag">Run-of-show planner</span></span>
      </a>
      <nav class="sidebar__nav" id="primary-nav" aria-label="Primary">
        <ul class="sidebar__list">${links}</ul>
      </nav>
      <div class="sidebar__footer">
        <p class="sidebar__note">Local-first · shows and cues live in memory on this machine.</p>
        <button class="button button--ghost button--sm" type="button" id="refresh-data" data-action="refresh">Refresh data</button>
      </div>
    </aside>`;
}

function renderBreadcrumb(route: Route): string {
  const items = [
    `<li class="breadcrumb__item"><a class="breadcrumb__link" href="#/overview">Cuecraft</a></li>`,
  ];
  if (route.name === 'show') {
    items.push(
      `<li class="breadcrumb__item"><a class="breadcrumb__link" href="#/shows">Shows</a></li>`,
    );
    const label =
      state.detail && state.detail.id === route.showId ? state.detail.title : VIEW_LABELS.show;
    items.push(
      `<li class="breadcrumb__item"><span class="breadcrumb__current" aria-current="page">${esc(label)}</span></li>`,
    );
  } else {
    items.push(
      `<li class="breadcrumb__item"><span class="breadcrumb__current" aria-current="page">${esc(VIEW_LABELS[route.name])}</span></li>`,
    );
  }
  return `<nav class="breadcrumb" aria-label="Breadcrumb"><ol class="breadcrumb__list">${items.join('')}</ol></nav>`;
}

function renderTopbar(route: Route): string {
  const newShowButton =
    route.modal === 'create-show'
      ? ''
      : '<a class="button button--primary button--sm" href="#/shows/new">New show</a>';
  return `<header class="topbar">
      <button class="topbar__menu" type="button" data-action="toggle-nav" aria-expanded="${state.navOpen}" aria-controls="primary-nav" aria-label="Toggle navigation"><span class="topbar__menu-icon" aria-hidden="true">☰</span></button>
      <div class="topbar__titles">
        ${renderBreadcrumb(route)}
        <h1 class="topbar__title" id="view-title" tabindex="-1">${esc(VIEW_LABELS[route.name])}</h1>
      </div>
      <div class="topbar__actions">
        <span class="sync-indicator" data-sync-indicator data-state="idle" aria-live="polite">Up to date</span>
        ${newShowButton}
      </div>
    </header>`;
}

function renderView(): string {
  switch (state.route.name) {
    case 'overview':
      return renderOverviewView();
    case 'shows':
      return renderShowsView();
    case 'show':
      return renderDetailView();
    case 'activity':
      return renderActivityView();
    default:
      return renderNotFoundView();
  }
}

function renderLoading(message: string): string {
  return `<div class="state-panel state-panel--loading" role="status" aria-live="polite">
      <span class="spinner" aria-hidden="true"></span>
      <p class="state-panel__message">${esc(message)}</p>
      <span class="skeleton-line" aria-hidden="true"></span>
      <span class="skeleton-line skeleton-line--short" aria-hidden="true"></span>
    </div>`;
}

function renderErrorPanel(message: string, action: RetryAction): string {
  return `<div class="state-panel state-panel--error" role="alert">
      <p class="state-panel__title">We hit a snag</p>
      <p class="state-panel__message">${esc(message)}</p>
      <button class="button button--primary" type="button" data-action="${action}">Try again</button>
    </div>`;
}

function renderEmptyPanel(title: string, message: string, actionHtml = ''): string {
  return `<div class="state-panel state-panel--empty">
      <p class="state-panel__title">${esc(title)}</p>
      <p class="state-panel__message">${esc(message)}</p>
      ${actionHtml}
    </div>`;
}

function renderSectionHead(title: string, id: string, actionHtml = ''): string {
  return `<div class="section-head"><h2 class="section-title" id="${esc(id)}">${esc(title)}</h2>${actionHtml}</div>`;
}

function renderStatCard(label: string, value: string, hint: string): string {
  return `<li class="stat-card"><p class="stat-card__label">${esc(label)}</p><p class="stat-card__value">${esc(value)}</p><p class="stat-card__hint">${esc(hint)}</p></li>`;
}

function renderSummaryRow(label: string, value: string): string {
  return `<li class="summary-list__row"><span class="summary-list__label">${esc(label)}</span><span class="summary-list__value">${esc(value)}</span></li>`;
}

function overviewHeadline(stats: DashboardStats, upcoming: readonly Show[]): string {
  const total = stats.totalShows ?? derivedTotal(stats);
  const readyToRun = (stats.ready ?? 0) + (stats.live ?? 0);
  if (total !== null && total > 0) {
    if (total === 1) return 'One show on the board';
    if (readyToRun > 0) return `${total} shows on the board — ${readyToRun} ready to roll`;
    return `${total} shows on the board`;
  }
  if (upcoming.length > 0) {
    return `${upcoming.length} ${pluralize(upcoming.length, 'show', 'shows')} coming up`;
  }
  return 'Your run of show, at a glance';
}

function renderHeroCard(show: Show): string {
  const readiness = showReadiness(show);
  const runtime = showRuntime(show);
  const cueCount = showCueCount(show);
  const settled = showSettledCount(show);
  const href = `#/shows/${encodeId(show.id)}`;
  const transition = SHOW_TRANSITIONS[show.status][0];
  const doorLine = show.doorsTime
    ? `Doors ${formatClock(show.doorsTime)}`
    : 'Doors to be confirmed';
  return `<article class="hero-card">
      <p class="eyebrow">Next show</p>
      <h3 class="hero-card__title"><a class="hero-card__link" href="${href}">${esc(show.title)}</a></h3>
      <p class="hero-card__meta-line">${esc(show.venue || 'Venue to be confirmed')} · <time${isoAttr(show.date)}>${esc(formatShowDateLong(show.date))}</time> · ${esc(doorLine)}</p>
      <div class="hero-card__badges">
        ${statusChip(show.status)}
        <span class="badge badge--runtime">Runtime ${esc(formatDuration(runtime))}</span>
        <span class="badge">${cueCount} ${pluralize(cueCount, 'cue', 'cues')}</span>
      </div>
      ${meter(readiness, `Readiness ${readiness}%`)}
      <p class="hero-card__progress-label">Readiness ${readiness}% · ${settled} of ${cueCount} ${pluralize(cueCount, 'cue', 'cues')} settled</p>
      <div class="hero-card__actions">
        <a class="button button--primary" href="${href}">Open run of show</a>
        ${
          transition
            ? `<button class="button button--ghost" type="button" id="hero-status-${transition.status}" data-action="show-status" data-show-id="${esc(show.id)}" data-status="${transition.status}">${esc(transition.label)}</button>`
            : ''
        }
      </div>
    </article>`;
}

function renderHeroEmpty(): string {
  return `<article class="hero-card hero-card--empty">
      <p class="eyebrow">Next show</p>
      <h3 class="hero-card__title">Nothing on the calendar</h3>
      <p class="hero-card__meta-line">Add a show and Cuecraft features it here with its cues, runtime, and readiness.</p>
      <div class="hero-card__actions"><a class="button button--primary" href="#/shows/new">Create a show</a></div>
    </article>`;
}

function renderShowCard(show: Show): string {
  const runtime = showRuntime(show);
  const readiness = showReadiness(show);
  const date = toDate(show.date);
  const href = `#/shows/${encodeId(show.id)}`;
  const weekday = date ? date.toLocaleDateString(undefined, { weekday: 'short' }) : 'TBC';
  const dayNumber = date ? String(date.getDate()) : '–';
  const month = date ? date.toLocaleDateString(undefined, { month: 'short' }) : '';
  const cueCount = showCueCount(show);
  return `<li class="show-card" data-status="${esc(show.status)}">
      <p class="show-card__date" aria-hidden="true">
        <span class="show-card__weekday">${esc(weekday)}</span>
        <span class="show-card__day">${esc(dayNumber)}</span>
        <span class="show-card__month">${esc(month)}</span>
      </p>
      <div class="show-card__body">
        <div class="show-card__head">
          <h3 class="show-card__title"><a class="show-card__link" href="${href}">${esc(show.title)}</a></h3>
          ${statusChip(show.status)}
        </div>
        <p class="show-card__details">
          <span class="show-card__venue">${esc(show.venue || 'Venue to be confirmed')}</span>
          <span class="show-card__sep" aria-hidden="true">·</span>
          <time${isoAttr(show.date)}>${esc(formatShowDate(show.date))}</time>
          ${show.doorsTime ? `<span class="show-card__sep" aria-hidden="true">·</span><span class="show-card__doors">Doors ${esc(formatClock(show.doorsTime))}</span>` : ''}
        </p>
        <p class="show-card__stats">
          <span class="show-card__stat">Runtime ${esc(formatDuration(runtime))}</span>
          <span class="show-card__stat">Readiness ${readiness}%</span>
          <span class="show-card__stat">${cueCount} ${pluralize(cueCount, 'cue', 'cues')}</span>
        </p>
        ${meter(readiness, `Readiness ${readiness}%`, true)}
      </div>
      <div class="show-card__actions">
        <a class="button button--ghost button--sm" href="${href}">Open<span class="sr-only"> run of show for ${esc(show.title)}</span></a>
      </div>
    </li>`;
}

function renderActivityItem(entry: ActivityEntry): string {
  const message = entry.message || humanizeActivityType(entry.type);
  const time = entry.timestamp
    ? `<time class="activity-item__time"${isoAttr(entry.timestamp)}>${esc(formatRelative(entry.timestamp))}</time>`
    : '';
  const showLink = entry.showId
    ? `<span class="activity-item__sep" aria-hidden="true">·</span><a class="link" href="#/shows/${encodeId(entry.showId)}">${esc(entry.showTitle || 'Open show')}</a>`
    : '';
  return `<li class="activity-item">
      <span class="activity-item__marker" aria-hidden="true"></span>
      <div class="activity-item__body">
        <p class="activity-item__message">${esc(message)}</p>
        <p class="activity-item__meta">${time}${showLink}</p>
      </div>
    </li>`;
}

function humanizeActivityType(type: string): string {
  if (!type) return 'Activity recorded';
  return type.replace(/[._-]+/g, ' ').replace(/\b\w/g, (character) => character.toUpperCase());
}

function renderActivityFeed(entries: readonly ActivityEntry[], limit?: number): string {
  const visible = typeof limit === 'number' ? entries.slice(0, limit) : entries;
  if (visible.length === 0) {
    return renderEmptyPanel('No activity yet', 'Create or update a show and it will appear here.');
  }
  return `<ol class="activity-feed">${visible.map(renderActivityItem).join('')}</ol>`;
}

function renderOverviewView(): string {
  const header = `<header class="dashboard-intro">
      <p class="eyebrow">Run of show</p>
      <h2 class="dashboard-intro__headline">${esc(
        state.dashboard
          ? overviewHeadline(state.dashboard.stats, state.dashboard.upcomingShows)
          : 'Getting the board ready',
      )}</h2>
      <p class="dashboard-intro__sub">${esc(formatToday())} · everything stays on this machine.</p>
    </header>`;
  const dashboard = state.dashboard;
  if (!dashboard) {
    if (state.dashboardState === 'error')
      return header + renderErrorPanel(state.dashboardError, 'retry-dashboard');
    return header + renderLoading('Loading your dashboard…');
  }
  const upcoming = sortShows(dashboard.upcomingShows);
  const next = upcoming[0] ?? null;
  const stats = dashboard.stats;
  const totalShows = stats.totalShows ?? derivedTotal(stats);
  const upcomingCount = stats.upcoming ?? upcoming.length;
  const readyToRun =
    stats.ready !== null || stats.live !== null
      ? (stats.ready ?? 0) + (stats.live ?? 0)
      : upcoming.filter((show) => show.status === 'ready' || show.status === 'live').length;
  const runtimeMinutes =
    stats.totalRuntimeMinutes ??
    (upcoming.length > 0
      ? upcoming.reduce((sum, show) => sum + (showRuntime(show) ?? 0), 0)
      : null);
  const cueTotal =
    stats.totalCues ??
    (upcoming.length > 0 ? upcoming.reduce((sum, show) => sum + showCueCount(show), 0) : null);

  const heroSection = `<section class="overview-section" aria-labelledby="next-show-heading">
      <h2 class="sr-only" id="next-show-heading">Next show</h2>
      ${next ? renderHeroCard(next) : renderHeroEmpty()}
    </section>`;

  const statSection = `<section class="overview-section" aria-labelledby="stats-heading">
      ${renderSectionHead('At a glance', 'stats-heading')}
      <ul class="stat-grid">
        ${renderStatCard('Shows tracked', formatCount(totalShows), 'Across every status')}
        ${renderStatCard('Upcoming', formatCount(upcomingCount), 'Scheduled from today')}
        ${renderStatCard('Ready to run', formatCount(readyToRun), 'Marked ready or live')}
        ${renderStatCard('Planned runtime', formatDuration(runtimeMinutes), cueTotal === null ? 'Across upcoming shows' : `${formatCount(cueTotal)} cues planned`)}
      </ul>
    </section>`;

  const upcomingSection = `<section class="overview-section" aria-labelledby="upcoming-heading">
      ${renderSectionHead('Upcoming shows', 'upcoming-heading', '<a class="link" href="#/shows">View all shows</a>')}
      ${
        upcoming.length === 0
          ? renderEmptyPanel(
              'Nothing scheduled yet',
              'Add the first show and Cuecraft will start the run sheet.',
              '<a class="button button--primary" href="#/shows/new">Create a show</a>',
            )
          : `<ul class="show-list">${upcoming.map(renderShowCard).join('')}</ul>`
      }
    </section>`;

  const activitySection = `<section class="overview-section" aria-labelledby="recent-activity-heading">
      ${renderSectionHead('Recent activity', 'recent-activity-heading', '<a class="link" href="#/activity">Full history</a>')}
      ${renderActivityFeed(dashboard.recentActivity, 6)}
    </section>`;

  return header + heroSection + statSection + upcomingSection + activitySection;
}

function filterCount(filter: ShowFilter): number | null {
  const cached = state.lists[filter].data;
  if (cached) return cached.length;
  const stats = state.dashboard?.stats;
  if (!stats) return null;
  if (filter === 'all') return stats.totalShows ?? derivedTotal(stats);
  if (filter === 'draft') return stats.draft;
  if (filter === 'ready') return stats.ready;
  if (filter === 'live') return stats.live;
  return stats.archived;
}

function renderFilterTabs(): string {
  const buttons = FILTERS.map((filter) => {
    const active = state.filter === filter;
    const count = filterCount(filter);
    const countHtml =
      count === null ? '' : ` <span class="filter-tab__count">${esc(formatCount(count))}</span>`;
    return `<li class="filter-tabs__item"><button class="filter-tab${active ? ' is-active' : ''}" type="button" id="filter-${filter}" data-action="filter" data-filter="${filter}" aria-pressed="${active ? 'true' : 'false'}">${esc(FILTER_LABELS[filter])}${countHtml}</button></li>`;
  }).join('');
  return `<nav class="filter-tabs" aria-label="Filter shows by status"><ul class="filter-tabs__list">${buttons}</ul></nav>`;
}

function renderShowsList(): string {
  const cache = state.lists[state.filter];
  const label = FILTER_LABELS[state.filter].toLowerCase();
  if (cache.data) {
    if (cache.data.length === 0) {
      const action =
        state.filter === 'all'
          ? '<a class="button button--primary" href="#/shows/new">Create a show</a>'
          : '<button class="button button--ghost" type="button" data-action="filter" data-filter="all">Show all shows</button>';
      const title = state.filter === 'all' ? 'No shows yet' : `No ${label} shows`;
      const message =
        state.filter === 'all'
          ? 'Your run sheet is empty — create a show to get started.'
          : `Nothing is currently marked ${label}. Try another filter or create a new show.`;
      return renderEmptyPanel(title, message, action);
    }
    return `<ul class="show-list">${sortShows(cache.data).map(renderShowCard).join('')}</ul>`;
  }
  if (cache.state === 'error') return renderErrorPanel(cache.error, 'retry-shows');
  return renderLoading(`Loading ${label} shows…`);
}

function renderShowsView(): string {
  const header = `<header class="view-header">
      <div class="view-header__text">
        <p class="eyebrow">Show library</p>
        <h2 class="view-header__title">${esc(FILTER_LABELS[state.filter])} shows</h2>
        <p class="view-header__sub">Filter the run sheet by status, then open a show to tune its cues.</p>
      </div>
      <a class="button button--primary" href="#/shows/new">New show</a>
    </header>`;
  return (
    header +
    renderFilterTabs() +
    `<section class="shows-section" aria-label="Show results">${renderShowsList()}</section>`
  );
}

function renderCueDeleteCell(cue: Cue, show: Show, rowKey: string): string {
  const armed =
    state.pendingCueDelete?.showId === show.id && state.pendingCueDelete?.cueId === cue.id;
  if (armed) {
    return `<span class="cue-row__confirm">
        <span class="cue-row__confirm-text">Delete cue?</span>
        <button class="button button--danger button--sm" type="button" id="${rowKey}-delete-confirm" data-action="cue-delete-confirm" data-show-id="${esc(show.id)}" data-cue-id="${esc(cue.id)}">Yes, delete</button>
        <button class="button button--ghost button--sm" type="button" id="${rowKey}-delete-cancel" data-action="cue-delete-cancel" data-show-id="${esc(show.id)}" data-cue-id="${esc(cue.id)}">Cancel</button>
      </span>`;
  }
  return `<button class="button button--ghost button--sm cue-row__delete" type="button" id="${rowKey}-delete" data-action="cue-delete" data-show-id="${esc(show.id)}" data-cue-id="${esc(cue.id)}" aria-label="Delete cue ${esc(cue.title)}">Delete</button>`;
}

function renderCueRow(cue: Cue, index: number, show: Show): string {
  const rowKey = domId('cue', cue.id || String(index + 1));
  const selectId = `${rowKey}-status`;
  const options = CUE_STATUSES.map(
    (status) =>
      `<option value="${status}"${status === cue.status ? ' selected' : ''}>${esc(CUE_STATUS_LABELS[status])}</option>`,
  ).join('');
  return `<tr class="cue-row" data-status="${esc(cue.status)}">
      <td class="cue-table__index">${index + 1}</td>
      <td class="cue-table__cue">
        <span class="cue-row__title">${esc(cue.title)}</span>
        ${cue.notes ? `<span class="cue-row__notes">${esc(cue.notes)}</span>` : ''}
        <span class="cue-row__chip">${cueStatusChip(cue.status)}</span>
      </td>
      <td class="cue-table__kind">${kindChip(cue.kind)}</td>
      <td class="cue-table__owner">${esc(cue.owner || '—')}</td>
      <td class="cue-table__duration">${esc(formatDuration(cue.durationMinutes))}</td>
      <td class="cue-table__status">
        <label class="sr-only" for="${esc(selectId)}">Status for ${esc(cue.title)}</label>
        <select class="select select--sm" id="${esc(selectId)}" data-action="cue-status" data-show-id="${esc(show.id)}" data-cue-id="${esc(cue.id)}">${options}</select>
      </td>
      <td class="cue-table__actions">${renderCueDeleteCell(cue, show, rowKey)}</td>
    </tr>`;
}

function renderCueSection(show: Show): string {
  if (show.cues.length === 0) {
    return `<section class="cue-section" aria-labelledby="cue-heading">
        ${renderSectionHead('Cues', 'cue-heading')}
        ${renderEmptyPanel('No cues yet', 'Add the first cue so the crew knows how the show starts.')}
      </section>`;
  }
  const settled = showSettledCount(show);
  const runtime = showRuntime(show);
  const rows = show.cues.map((cue, index) => renderCueRow(cue, index, show)).join('');
  return `<section class="cue-section" aria-labelledby="cue-heading">
      ${renderSectionHead(
        'Cues',
        'cue-heading',
        `<p class="section-hint">${settled} of ${showCueCount(show)} settled · ${esc(formatDuration(runtime))}</p>`,
      )}
      <div class="table-wrap">
        <table class="cue-table">
          <caption class="sr-only">Cues for ${esc(show.title)}</caption>
          <thead>
            <tr>
              <th scope="col" class="cue-table__index">#</th>
              <th scope="col">Cue</th>
              <th scope="col">Kind</th>
              <th scope="col">Owner</th>
              <th scope="col">Duration</th>
              <th scope="col">Status</th>
              <th scope="col" class="cue-table__actions"><span class="sr-only">Row actions</span></th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
          <tfoot>
            <tr>
              <td colspan="4" class="cue-table__total-label">Total runtime</td>
              <td class="cue-table__total">${esc(formatDuration(runtime))}</td>
              <td colspan="2"></td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>`;
}

function formErrorFor(form: string): FormError | null {
  const error = state.formError;
  if (!error || error.form !== form) return null;
  return error;
}

function fieldError(form: string, field: string): string | null {
  const error = formErrorFor(form);
  if (!error || error.field !== field) return null;
  return error.message;
}

function errorAttrs(form: string, field: string, errorId: string): string {
  if (!fieldError(form, field)) return '';
  return ` aria-invalid="true" aria-describedby="${esc(errorId)}"`;
}

function renderCueForm(show: Show): string {
  const formError = formErrorFor('add-cue');
  const kindOptions = CUE_KINDS.map(
    (kind) =>
      `<option value="${kind}"${kind === 'music' ? ' selected' : ''}>${esc(KIND_LABELS[kind])}</option>`,
  ).join('');
  const statusOptions = CUE_STATUSES.map(
    (status) =>
      `<option value="${status}"${status === 'queued' ? ' selected' : ''}>${esc(CUE_STATUS_LABELS[status])}</option>`,
  ).join('');
  return `<section class="cue-form-section" aria-labelledby="add-cue-heading">
      ${renderSectionHead('Add cue', 'add-cue-heading')}
      <form class="cue-form" data-form="add-cue" data-show-id="${esc(show.id)}" novalidate>
        ${
          formError
            ? `<p class="form-error" id="add-cue-error" role="alert">${esc(formError.message)}</p>`
            : ''
        }
        <div class="field">
          <label class="field__label" for="cue-title">Cue <span class="field__required" aria-hidden="true">*</span></label>
          <input class="input" id="cue-title" name="title" type="text" required autocomplete="off" placeholder="Walk-on music"${errorAttrs('add-cue', 'title', 'add-cue-error')} />
        </div>
        <div class="field-row">
          <div class="field">
            <label class="field__label" for="cue-kind">Kind</label>
            <select class="select" id="cue-kind" name="kind">${kindOptions}</select>
          </div>
          <div class="field">
            <label class="field__label" for="cue-duration">Duration (min) <span class="field__required" aria-hidden="true">*</span></label>
            <input class="input" id="cue-duration" name="durationMinutes" type="number" min="1" max="600" step="1" inputmode="numeric" required value="10"${errorAttrs('add-cue', 'durationMinutes', 'add-cue-error')} />
          </div>
        </div>
        <div class="field-row">
          <div class="field">
            <label class="field__label" for="cue-owner">Owner</label>
            <input class="input" id="cue-owner" name="owner" type="text" autocomplete="off" placeholder="Stage manager" />
          </div>
          <div class="field">
            <label class="field__label" for="cue-status">Status</label>
            <select class="select" id="cue-status" name="status">${statusOptions}</select>
          </div>
        </div>
        <button class="button button--primary" type="submit" id="add-cue-submit">Add cue</button>
        <p class="field__hint">Cues run in the order they appear in the table.</p>
      </form>
    </section>`;
}

function renderShowActions(show: Show): string {
  const transitions = SHOW_TRANSITIONS[show.status];
  const buttons = transitions
    .map(
      (transition) =>
        `<button class="button ${transition.primary ? 'button--primary' : 'button--ghost'}" type="button" id="action-status-${transition.status}" data-action="show-status" data-show-id="${esc(show.id)}" data-status="${transition.status}">${esc(transition.label)}</button>`,
    )
    .join('');
  return `<section class="show-actions" aria-labelledby="show-actions-heading">
      ${renderSectionHead('Show actions', 'show-actions-heading')}
      <div class="show-actions__buttons">${buttons}</div>
      <a class="button button--danger button--sm show-actions__delete" id="delete-show-link" href="#/shows/${encodeId(show.id)}/delete">Delete show</a>
      <p class="show-actions__hint">Status changes save instantly to the in-memory store.</p>
    </section>`;
}

function renderDetailView(): string {
  const back =
    '<a class="button button--ghost button--sm back-button" href="#/shows">← Back to shows</a>';
  const routeId = state.route.showId ?? '';
  const show = state.detail;
  if (!show || show.id !== routeId) {
    if (state.detailState === 'error') {
      return back + renderErrorPanel(state.detailError, 'retry-detail');
    }
    return back + renderLoading('Loading this run of show…');
  }
  const readiness = showReadiness(show);
  const runtime = showRuntime(show);
  const settled = showSettledCount(show);
  const doorLine = show.doorsTime ? formatClock(show.doorsTime) : 'To be confirmed';
  return `${back}
    <header class="detail-header">
      <div class="detail-header__info">
        <p class="eyebrow">Run of show</p>
        <h2 class="detail-header__title">${esc(show.title)}</h2>
        <dl class="detail-meta">
          <div class="detail-meta__item"><dt class="detail-meta__label">Venue</dt><dd class="detail-meta__value">${esc(show.venue || 'To be confirmed')}</dd></div>
          <div class="detail-meta__item"><dt class="detail-meta__label">Date</dt><dd class="detail-meta__value"><time${isoAttr(show.date)}>${esc(formatShowDateLong(show.date))}</time></dd></div>
          <div class="detail-meta__item"><dt class="detail-meta__label">Doors</dt><dd class="detail-meta__value">${esc(doorLine)}</dd></div>
          <div class="detail-meta__item"><dt class="detail-meta__label">Status</dt><dd class="detail-meta__value">${statusChip(show.status)}</dd></div>
        </dl>
        ${show.notes ? `<p class="detail-header__notes">${esc(show.notes)}</p>` : ''}
      </div>
      <div class="detail-header__progress">
        <p class="detail-header__progress-label">Readiness <strong>${readiness}%</strong></p>
        ${meter(readiness, `Readiness ${readiness}%`)}
        <p class="detail-header__progress-meta">${settled} of ${showCueCount(show)} ${pluralize(showCueCount(show), 'cue', 'cues')} settled · ${esc(formatDuration(runtime))} runtime</p>
      </div>
    </header>
    <div class="detail-layout">
      <div class="detail-layout__main">${renderCueSection(show)}</div>
      <aside class="detail-layout__aside">${renderCueForm(show)}${renderShowActions(show)}</aside>
    </div>`;
}

function renderActivityView(): string {
  const header = `<header class="view-header">
      <div class="view-header__text">
        <p class="eyebrow">History</p>
        <h2 class="view-header__title">Recent activity</h2>
        <p class="view-header__sub">Every create, update, and delete lands here while the local API is running.</p>
      </div>
      <button class="button button--ghost" type="button" id="reload-feed" data-action="refresh">Reload feed</button>
    </header>`;
  const dashboard = state.dashboard;
  if (!dashboard) {
    if (state.dashboardState === 'error')
      return header + renderErrorPanel(state.dashboardError, 'retry-dashboard');
    return header + renderLoading('Loading activity…');
  }
  const stats = dashboard.stats;
  const summary = `<aside class="activity-summary" aria-label="Library totals">
      <h3 class="section-title">Library totals</h3>
      <ul class="summary-list">
        ${renderSummaryRow('Shows tracked', formatCount(stats.totalShows ?? derivedTotal(stats)))}
        ${renderSummaryRow('Cues planned', formatCount(stats.totalCues))}
        ${renderSummaryRow('Planned runtime', formatDuration(stats.totalRuntimeMinutes))}
        ${renderSummaryRow('Ready to run', formatCount(stats.ready))}
      </ul>
    </aside>`;
  return `${header}<div class="activity-layout"><div class="activity-layout__main">${renderActivityFeed(dashboard.recentActivity)}</div>${summary}</div>`;
}

function renderNotFoundView(): string {
  return renderEmptyPanel(
    'That page is not part of Cuecraft',
    'The link may be out of date — head back to your run of show.',
    '<a class="button button--primary" href="#/overview">Back to overview</a>',
  );
}

function renderToast(toast: Toast): string {
  const icon = toast.kind === 'success' ? '✓' : toast.kind === 'error' ? '!' : 'i';
  return `<div class="toast toast--${toast.kind}">
      <span class="toast__icon" aria-hidden="true">${icon}</span>
      <p class="toast__message">${esc(toast.message)}</p>
      <button class="button button--icon toast__close" type="button" data-action="dismiss-toast" aria-label="Dismiss notification">✕</button>
    </div>`;
}

function renderCreateShowModal(): string {
  const formError = formErrorFor('create-show');
  const statusOptions = SHOW_STATUSES.map(
    (status) =>
      `<option value="${status}"${status === 'draft' ? ' selected' : ''}>${esc(STATUS_LABELS[status])}</option>`,
  ).join('');
  return `<div class="modal-backdrop" data-action="close-modal" data-modal="create-show">
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="create-show-heading">
        <header class="modal__header">
          <div class="modal__heading">
            <p class="eyebrow">New run of show</p>
            <h2 class="modal__title" id="create-show-heading">Create a show</h2>
          </div>
          <button class="button button--icon" type="button" data-action="close-modal" aria-label="Close dialog">✕</button>
        </header>
        <form class="modal__form" data-form="create-show" novalidate>
          ${formError ? `<p class="form-error" id="create-show-error" role="alert">${esc(formError.message)}</p>` : ''}
          <div class="field">
            <label class="field__label" for="show-title">Show title <span class="field__required" aria-hidden="true">*</span></label>
            <input class="input" id="show-title" name="title" type="text" required autocomplete="off" placeholder="Midnight Sessions"${errorAttrs('create-show', 'title', 'create-show-error')} />
          </div>
          <div class="field-row">
            <div class="field">
              <label class="field__label" for="show-venue">Venue <span class="field__required" aria-hidden="true">*</span></label>
              <input class="input" id="show-venue" name="venue" type="text" required autocomplete="off" value="The Harlow Room"${errorAttrs('create-show', 'venue', 'create-show-error')} />
            </div>
            <div class="field">
              <label class="field__label" for="show-date">Date <span class="field__required" aria-hidden="true">*</span></label>
              <input class="input" id="show-date" name="date" type="date" required value="${todayIso()}"${errorAttrs('create-show', 'date', 'create-show-error')} />
            </div>
          </div>
          <div class="field-row">
            <div class="field">
              <label class="field__label" for="show-doors-time">Doors</label>
              <input class="input" id="show-doors-time" name="doorsTime" type="time" value="19:00" />
            </div>
            <div class="field">
              <label class="field__label" for="show-status">Status</label>
              <select class="select" id="show-status" name="status">${statusOptions}</select>
            </div>
          </div>
          <div class="field">
            <label class="field__label" for="show-notes">Notes</label>
            <textarea class="textarea" id="show-notes" name="notes" rows="3" placeholder="Load-in at 16:00, soundcheck 17:30"></textarea>
          </div>
          <p class="field__hint">Venue, doors, and status are prefilled so a local demo is one click away.</p>
          <footer class="modal__footer">
            <button class="button button--ghost" type="button" id="create-show-cancel" data-action="close-modal">Cancel</button>
            <button class="button button--primary" type="submit" id="create-show-submit">Create show</button>
          </footer>
        </form>
      </div>
    </div>`;
}

function renderDeleteShowModal(): string {
  const show = state.detail && state.detail.id === state.route.showId ? state.detail : null;
  const title = show ? show.title : 'this show';
  const cueCount = show ? showCueCount(show) : 0;
  return `<div class="modal-backdrop" data-action="close-modal" data-modal="delete-show">
      <div class="modal modal--danger" role="dialog" aria-modal="true" aria-labelledby="delete-show-heading">
        <header class="modal__header">
          <div class="modal__heading">
            <p class="eyebrow">Delete show</p>
            <h2 class="modal__title" id="delete-show-heading">Delete “${esc(title)}”?</h2>
          </div>
          <button class="button button--icon" type="button" data-action="close-modal" aria-label="Close dialog">✕</button>
        </header>
        <div class="modal__body">
          <p>This removes the show and its ${cueCount} ${pluralize(cueCount, 'cue', 'cues')} from the in-memory store. This cannot be undone.</p>
          ${show ? `<p class="modal__meta">${esc(show.venue || 'Venue to be confirmed')} · ${esc(formatShowDate(show.date))} · ${statusChip(show.status)}</p>` : ''}
        </div>
        <footer class="modal__footer">
          <button class="button button--ghost" type="button" data-action="close-modal" id="delete-show-cancel">Keep show</button>
          <button class="button button--danger" type="button" data-action="delete-show" data-show-id="${esc(show?.id ?? state.route.showId ?? '')}">Delete show</button>
        </footer>
      </div>
    </div>`;
}

function renderModal(): string {
  if (state.route.modal === 'create-show') return renderCreateShowModal();
  if (state.route.modal === 'delete-show') return renderDeleteShowModal();
  return '';
}

function modalFocusId(route: Route): string | null {
  if (route.modal === 'create-show') return 'show-title';
  if (route.modal === 'delete-show') return 'delete-show-cancel';
  return null;
}

function invalidateLists(): void {
  for (const filter of FILTERS) {
    const cache = state.lists[filter];
    cache.data = null;
    cache.state = 'idle';
    cache.error = '';
    cache.loadedAt = 0;
    cache.requestId += 1;
  }
}

function markDashboardStale(): void {
  state.dashboardLoadedAt = 0;
}

async function loadDashboard(options: { silent?: boolean } = {}): Promise<void> {
  const silent = options.silent === true && state.dashboard !== null;
  const token = ++state.dashboardRequestId;
  if (!silent) {
    state.dashboardState = 'loading';
    state.dashboardError = '';
    render();
  }
  beginRequest();
  try {
    const dashboard = await api.dashboard();
    if (token !== state.dashboardRequestId) return;
    state.dashboard = dashboard;
    state.dashboardState = 'ready';
    state.dashboardError = '';
    state.dashboardLoadedAt = Date.now();
  } catch (error) {
    if (token !== state.dashboardRequestId) return;
    if (state.dashboard) {
      showToast('error', errorText(error));
    } else {
      state.dashboardState = 'error';
      state.dashboardError = errorText(error);
    }
  } finally {
    endRequest();
    render();
  }
}

async function loadShows(filter: ShowFilter, options: { silent?: boolean } = {}): Promise<void> {
  const cache = state.lists[filter];
  const silent = options.silent === true && cache.data !== null;
  const token = ++cache.requestId;
  if (!silent) {
    cache.state = 'loading';
    cache.error = '';
    if (state.filter === filter) render();
  }
  beginRequest();
  try {
    const shows = await api.shows(filter);
    if (cache.requestId !== token) return;
    cache.data = shows;
    cache.state = 'ready';
    cache.error = '';
    cache.loadedAt = Date.now();
  } catch (error) {
    if (cache.requestId !== token) return;
    if (cache.data) {
      showToast('error', errorText(error));
    } else {
      cache.state = 'error';
      cache.error = errorText(error);
    }
  } finally {
    endRequest();
    render();
  }
}

async function loadDetail(id: string, options: { silent?: boolean } = {}): Promise<void> {
  const silent = options.silent === true && state.detail !== null && state.detail.id === id;
  if (state.detail && state.detail.id !== id) state.detail = null;
  state.detailId = id;
  const token = ++state.detailRequestId;
  if (!silent) {
    state.detailState = 'loading';
    state.detailError = '';
    render();
  }
  beginRequest();
  try {
    const show = await api.show(id);
    if (token !== state.detailRequestId) return;
    state.detail = show;
    state.detailState = 'ready';
    state.detailError = '';
    state.detailLoadedAt = Date.now();
  } catch (error) {
    if (token !== state.detailRequestId) return;
    const message =
      error instanceof ApiError && error.status === 404
        ? 'That show is not in the run sheet — it may have been deleted.'
        : errorText(error);
    if (silent) {
      showToast('error', message);
    } else {
      state.detailState = 'error';
      state.detailError = message;
    }
  } finally {
    endRequest();
    render();
  }
}

function ensureDashboard(): void {
  if (!state.dashboard) {
    void loadDashboard();
    return;
  }
  if (Date.now() - state.dashboardLoadedAt > STALE_MS && state.dashboardState !== 'loading') {
    void loadDashboard({ silent: true });
  }
}

function ensureShows(filter: ShowFilter): void {
  const cache = state.lists[filter];
  if (!cache.data) {
    void loadShows(filter);
    return;
  }
  if (Date.now() - cache.loadedAt > STALE_MS && cache.state !== 'loading') {
    void loadShows(filter, { silent: true });
  }
}

function ensureDetail(id: string): void {
  if (state.detailId !== id || !state.detail) {
    void loadDetail(id);
    return;
  }
  if (Date.now() - state.detailLoadedAt > STALE_MS && state.detailState !== 'loading') {
    void loadDetail(id, { silent: true });
  }
}

function ensureRouteData(route: Route): void {
  if (route.name === 'show' && route.showId) {
    ensureDashboard();
    ensureDetail(route.showId);
    return;
  }
  if (route.name === 'shows') {
    ensureDashboard();
    ensureShows(state.filter);
    return;
  }
  if (route.name === 'overview' || route.name === 'activity') {
    ensureDashboard();
  }
}

function refreshCurrentView(): void {
  markDashboardStale();
  const route = state.route;
  if (route.name === 'show' && route.showId) {
    invalidateLists();
    void loadDetail(route.showId);
    void loadDashboard({ silent: true });
    return;
  }
  if (route.name === 'shows') {
    void loadShows(state.filter);
    void loadDashboard({ silent: true });
    return;
  }
  invalidateLists();
  void loadDashboard();
  render();
}

function navigateTo(hash: string): void {
  if (window.location.hash === hash) {
    handleRouteChange();
    return;
  }
  window.location.hash = hash;
}

function closeModal(): void {
  const route = state.route;
  if (route.modal === 'delete-show' && route.showId) {
    navigateTo(`#/shows/${encodeId(route.showId)}`);
    return;
  }
  if (route.name === 'shows') {
    navigateTo('#/shows');
    return;
  }
  navigateTo('#/overview');
}

function handleRouteChange(): void {
  const route = parseRoute(window.location.hash);
  const key = routeKey(route);
  const changed = key !== state.routeKey;
  state.route = route;
  state.routeKey = key;
  if (changed) {
    state.navOpen = false;
    state.pendingCueDelete = null;
    state.formError = null;
  }
  render({
    scrollToTop: changed,
    focusId: changed ? (modalFocusId(route) ?? 'view-title') : undefined,
  });
  ensureRouteData(route);
}

function readFormValues(form: HTMLFormElement): Record<string, string> {
  const values: Record<string, string> = {};
  new FormData(form).forEach((value, key) => {
    if (typeof value === 'string') values[key] = value;
  });
  return values;
}

function setFormBusy(form: HTMLFormElement, busy: boolean): void {
  form.setAttribute('aria-busy', busy ? 'true' : 'false');
  const submit = form.querySelector('button[type="submit"]');
  if (submit instanceof HTMLButtonElement) submit.disabled = busy;
}

function validateShowForm(values: Record<string, string>): FormError | null {
  if (!(values.title ?? '').trim()) {
    return {
      form: 'create-show',
      field: 'title',
      message: 'Give the show a title so the crew knows what it is.',
    };
  }
  if (!(values.venue ?? '').trim()) {
    return {
      form: 'create-show',
      field: 'venue',
      message: 'Add a venue — everyone needs to know where to load in.',
    };
  }
  const date = (values.date ?? '').trim();
  if (!date) {
    return { form: 'create-show', field: 'date', message: 'Pick a date for this show.' };
  }
  if (!toDate(date)) {
    return {
      form: 'create-show',
      field: 'date',
      message: 'That date does not look right — try the date picker.',
    };
  }
  return null;
}

function validateCueForm(values: Record<string, string>): FormError | null {
  if (!(values.title ?? '').trim()) {
    return {
      form: 'add-cue',
      field: 'title',
      message: 'Name the cue so the team knows what happens next.',
    };
  }
  const rawDuration = (values.durationMinutes ?? '').trim();
  const duration = Number(rawDuration);
  if (!rawDuration || !Number.isFinite(duration) || duration <= 0) {
    return {
      form: 'add-cue',
      field: 'durationMinutes',
      message: 'Give the cue a duration in minutes, for example 10.',
    };
  }
  return null;
}

async function submitCreateShow(
  form: HTMLFormElement,
  values: Record<string, string>,
): Promise<void> {
  const validationError = validateShowForm(values);
  if (validationError) {
    state.formError = validationError;
    render({ focusId: `show-${validationError.field}` });
    return;
  }
  state.formError = null;
  setFormBusy(form, true);
  try {
    const created = await api.createShow({
      title: (values.title ?? '').trim(),
      venue: (values.venue ?? '').trim(),
      date: (values.date ?? '').trim(),
      doorsTime: (values.doorsTime ?? '').trim() || '19:00',
      status: isShowStatus(values.status) ? values.status : 'draft',
      notes: (values.notes ?? '').trim(),
    });
    form.reset();
    invalidateLists();
    markDashboardStale();
    showToast('success', created ? `“${created.title}” is on the run sheet.` : 'Show created.');
    navigateTo(created ? `#/shows/${encodeId(created.id)}` : '#/shows');
    void loadDashboard({ silent: true });
  } catch (error) {
    state.formError = { form: 'create-show', field: '', message: errorText(error) };
    setFormBusy(form, false);
    render();
  }
}

async function submitAddCue(form: HTMLFormElement, values: Record<string, string>): Promise<void> {
  const showId = form.dataset.showId ?? state.detailId ?? '';
  if (!showId) return;
  const validationError = validateCueForm(values);
  if (validationError) {
    state.formError = validationError;
    render({
      focusId: `cue-${validationError.field === 'durationMinutes' ? 'duration' : validationError.field}`,
    });
    return;
  }
  state.formError = null;
  setFormBusy(form, true);
  const title = (values.title ?? '').trim();
  try {
    await api.createCue(showId, {
      title,
      kind: isCueKind(values.kind) ? values.kind : 'music',
      owner: (values.owner ?? '').trim(),
      durationMinutes: Math.max(1, Math.round(Number(values.durationMinutes))),
      status: isCueStatus(values.status) ? values.status : 'queued',
      notes: '',
    });
    form.reset();
    invalidateLists();
    markDashboardStale();
    showToast('success', `Cue “${title}” added to the run of show.`);
    void loadDashboard({ silent: true });
    void loadDetail(showId, { silent: true });
  } catch (error) {
    state.formError = { form: 'add-cue', field: '', message: errorText(error) };
    setFormBusy(form, false);
    render();
  }
}

async function changeShowStatus(showId: string, status: ShowStatus): Promise<void> {
  try {
    const updated = await api.updateShow(showId, { status });
    const title = updated?.title ?? state.detail?.title ?? 'Show';
    invalidateLists();
    markDashboardStale();
    showToast('success', `${title} is now ${STATUS_LABELS[status].toLowerCase()}.`);
    if (state.detailId === showId) void loadDetail(showId, { silent: true });
    void loadDashboard({ silent: true });
  } catch (error) {
    showToast('error', errorText(error));
  }
}

async function changeCueStatus(showId: string, cueId: string, status: CueStatus): Promise<void> {
  try {
    await api.updateCue(showId, cueId, { status });
    invalidateLists();
    markDashboardStale();
    showToast('success', `Cue marked ${CUE_STATUS_LABELS[status].toLowerCase()}.`);
    if (state.detailId === showId) void loadDetail(showId, { silent: true });
    void loadDashboard({ silent: true });
  } catch (error) {
    showToast('error', errorText(error));
    if (state.detailId === showId) void loadDetail(showId, { silent: true });
  }
}

async function confirmDeleteCue(showId: string, cueId: string): Promise<void> {
  state.pendingCueDelete = null;
  try {
    await api.deleteCue(showId, cueId);
    invalidateLists();
    markDashboardStale();
    showToast('success', 'Cue removed from the run of show.');
    void loadDetail(showId, { silent: true });
    void loadDashboard({ silent: true });
  } catch (error) {
    showToast('error', errorText(error));
    render();
  }
}

async function confirmDeleteShow(showId: string): Promise<void> {
  try {
    await api.deleteShow(showId);
    invalidateLists();
    markDashboardStale();
    if (state.detail?.id === showId) {
      state.detail = null;
      state.detailId = null;
      state.detailState = 'idle';
    }
    showToast('success', 'Show deleted.');
    navigateTo('#/shows');
    void loadDashboard({ silent: true });
  } catch (error) {
    showToast('error', errorText(error));
    render();
  }
}

function armCueDeleteTimer(): void {
  if (cueDeleteTimer) window.clearTimeout(cueDeleteTimer);
  cueDeleteTimer = window.setTimeout(() => {
    cueDeleteTimer = 0;
    if (state.pendingCueDelete) {
      state.pendingCueDelete = null;
      render();
    }
  }, 5000);
}

function handleClick(event: MouseEvent): void {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const actionElement = target.closest<HTMLElement>('[data-action]');
  if (!actionElement) return;
  const action = actionElement.dataset.action ?? '';
  switch (action) {
    case 'close-modal': {
      const isBackdrop = actionElement.classList.contains('modal-backdrop');
      if (isBackdrop && event.target !== actionElement) return;
      closeModal();
      return;
    }
    case 'toggle-nav': {
      state.navOpen = !state.navOpen;
      render();
      return;
    }
    case 'close-nav': {
      state.navOpen = false;
      render();
      return;
    }
    case 'refresh': {
      refreshCurrentView();
      return;
    }
    case 'filter': {
      const filter = actionElement.dataset.filter;
      if (!isShowFilter(filter)) return;
      state.filter = filter;
      render();
      ensureShows(filter);
      return;
    }
    case 'show-status': {
      const showId = actionElement.dataset.showId;
      const status = actionElement.dataset.status;
      if (!showId || !isShowStatus(status)) return;
      void changeShowStatus(showId, status);
      return;
    }
    case 'cue-delete': {
      const showId = actionElement.dataset.showId;
      const cueId = actionElement.dataset.cueId;
      if (!showId || !cueId) return;
      state.pendingCueDelete = { showId, cueId };
      render();
      armCueDeleteTimer();
      return;
    }
    case 'cue-delete-confirm': {
      const showId = actionElement.dataset.showId;
      const cueId = actionElement.dataset.cueId;
      if (!showId || !cueId) return;
      void confirmDeleteCue(showId, cueId);
      return;
    }
    case 'cue-delete-cancel': {
      const cueId = actionElement.dataset.cueId;
      if (state.pendingCueDelete?.cueId === cueId) {
        state.pendingCueDelete = null;
        render();
      }
      return;
    }
    case 'delete-show': {
      const showId = actionElement.dataset.showId;
      if (!showId) return;
      void confirmDeleteShow(showId);
      return;
    }
    case 'dismiss-toast': {
      state.toast = null;
      updateToastLayer();
      return;
    }
    case 'retry-dashboard': {
      void loadDashboard();
      return;
    }
    case 'retry-shows': {
      void loadShows(state.filter);
      return;
    }
    case 'retry-detail': {
      if (state.route.showId) void loadDetail(state.route.showId);
      return;
    }
    default:
      return;
  }
}

function handleChange(event: Event): void {
  const target = event.target;
  if (!(target instanceof HTMLSelectElement)) return;
  if (target.dataset.action !== 'cue-status') return;
  const showId = target.dataset.showId;
  const cueId = target.dataset.cueId;
  if (!showId || !cueId || !isCueStatus(target.value)) return;
  void changeCueStatus(showId, cueId, target.value);
}

function handleSubmit(event: SubmitEvent): void {
  const target = event.target;
  if (!(target instanceof HTMLFormElement)) return;
  const formName = target.dataset.form;
  if (!formName) return;
  event.preventDefault();
  const values = readFormValues(target);
  if (formName === 'create-show') {
    void submitCreateShow(target, values);
    return;
  }
  if (formName === 'add-cue') {
    void submitAddCue(target, values);
  }
}

function handleKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    if (state.route.modal) {
      closeModal();
      return;
    }
    if (state.navOpen) {
      state.navOpen = false;
      render();
    }
    return;
  }
  if (event.key !== 'Tab' || !state.route.modal) return;
  const panel = document.querySelector<HTMLElement>('.modal');
  if (!panel) return;
  const focusable = Array.from(
    panel.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  );
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (!first || !last) return;
  const active = document.activeElement;
  const inside = active instanceof HTMLElement && panel.contains(active);
  if (event.shiftKey) {
    if (!inside || active === first) {
      event.preventDefault();
      last.focus();
    }
    return;
  }
  if (!inside || active === last) {
    event.preventDefault();
    first.focus();
  }
}

function boot(): void {
  appRoot = document.getElementById('app');
  toastRoot = document.querySelector<HTMLElement>('[data-toast-layer]');
  if (!appRoot) {
    console.error('Cuecraft could not find the #app root element.');
    return;
  }
  state.route = parseRoute(window.location.hash);
  state.routeKey = routeKey(state.route);
  render({ scrollToTop: true, focusId: null });
  document.addEventListener('click', handleClick);
  document.addEventListener('change', handleChange);
  document.addEventListener('submit', handleSubmit);
  document.addEventListener('keydown', handleKeydown);
  window.addEventListener('hashchange', handleRouteChange);
  ensureRouteData(state.route);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
