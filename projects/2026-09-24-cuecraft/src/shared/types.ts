export type ShowStatus = 'draft' | 'ready' | 'live' | 'archived';

export type CueStatus = 'queued' | 'in-progress' | 'complete';

export type CueKind = 'music' | 'lighting' | 'spoken' | 'video' | 'transition';

export const SHOW_STATUSES: readonly ShowStatus[] = ['draft', 'ready', 'live', 'archived'];

export const CUE_STATUSES: readonly CueStatus[] = ['queued', 'in-progress', 'complete'];

export const CUE_KINDS: readonly CueKind[] = ['music', 'lighting', 'spoken', 'video', 'transition'];

export type ShowStatusFilter = ShowStatus | 'all';

export const SHOW_STATUS_FILTERS: readonly ShowStatusFilter[] = ['all', ...SHOW_STATUSES];

export interface Cue {
  id: string;
  title: string;
  kind: CueKind;
  durationMinutes: number;
  owner: string;
  notes: string;
  status: CueStatus;
  position: number;
}

export interface Show {
  id: string;
  title: string;
  venue: string;
  showDate: string;
  doorsAt: string;
  status: ShowStatus;
  note: string;
  cues: Cue[];
}

export type ShowSummary = Omit<Show, 'cues'> & {
  cueCount: number;
  completedCueCount: number;
  runtimeMinutes: number;
  completionPercent: number;
};

export type ShowDetail = Show & Omit<ShowSummary, keyof Show>;

export interface Activity {
  id: string;
  action: string;
  detail: string;
  createdAt: string;
}

export interface DashboardStats {
  totalShows: number;
  draftShows: number;
  readyShows: number;
  liveShows: number;
  archivedShows: number;
  upcomingShows: number;
  totalCues: number;
  completedCues: number;
  inProgressCues: number;
  totalRuntimeMinutes: number;
  averageCompletionPercent: number;
  showsByStatus: Record<ShowStatus, number>;
}

export interface DashboardResponse {
  stats: DashboardStats;
  upcomingShows: ShowSummary[];
  recentActivity: Activity[];
}

export interface CreateShowInput {
  title: string;
  venue: string;
  showDate: string;
  doorsAt: string;
  status?: ShowStatus;
  note?: string;
}

export type UpdateShowInput = Partial<Omit<Show, 'id' | 'cues'>>;

export interface CreateCueInput {
  title: string;
  kind: CueKind;
  durationMinutes: number;
  owner?: string;
  notes?: string;
  status?: CueStatus;
}

export type UpdateCueInput = Partial<Omit<Cue, 'id'>>;

export interface HealthResponse {
  status: 'ok';
  service: 'cuecraft';
}

export interface ShowListResponse {
  shows: ShowSummary[];
}

export interface ShowResponse {
  show: ShowDetail;
}

export interface CueResponse {
  cue: Cue;
}

export interface OkResponse {
  ok: true;
}

export interface ApiErrorResponse {
  error: string;
  details?: string[];
}
