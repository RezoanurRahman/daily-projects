/**
 * Shared Rallyboard contract.
 *
 * These declarations are the single source of truth for the JSON payloads
 * exchanged between the browser UI and the Node HTTP API. They are
 * dependency-free and JSON-serializable: dates and timestamps travel as
 * ISO-8601 strings, and every value the API may return as `null` is declared
 * nullable.
 */

export type EventStatus = "draft" | "active" | "complete";

export type MatchStatus = "scheduled" | "live" | "complete";

export type ActivityKind = "event" | "participant" | "match";

/** Palette token shared by event/participant accents and activity tones. */
export type Tone = "blue" | "green" | "orange" | "purple";

/** Filter value for event and match lists: a concrete status, or no filter. */
export type EventStatusFilter = EventStatus | "all";

/** Filter value for event and match lists: a concrete status, or no filter. */
export type MatchStatusFilter = MatchStatus | "all";

export interface TournamentEvent {
  id: string;
  name: string;
  /** Calendar date as an ISO-8601 string, e.g. `2026-10-04`. */
  date: string;
  venue: string;
  /** Free-form competition format, e.g. `Single elimination`. */
  format: string;
  status: EventStatus;
  /** Human-readable current bracket stage, e.g. `Quarterfinals`. */
  roundLabel: string;
  participantCount: number;
  matchCount: number;
  completedMatchCount: number;
  accent: Tone;
  /** ISO-8601 date-time the event was created. */
  createdAt: string;
}

export interface Participant {
  id: string;
  eventId: string;
  name: string;
  /** Draw position; `null` when the participant is unseeded. */
  seed: number | null;
  checkedIn: boolean;
  accent: Tone;
}

export interface Match {
  id: string;
  eventId: string;
  /** 1-based bracket round; round 1 is played first. */
  round: number;
  label: string;
  court: string;
  /** ISO-8601 date-time the match is due to start. */
  scheduledAt: string;
  status: MatchStatus;
  /** `null` while the slot is still open. */
  playerAId: string | null;
  playerBId: string | null;
  /** `null` until the match is under way. */
  scoreA: number | null;
  scoreB: number | null;
  /** Set only once the match is complete. */
  winnerId: string | null;
}

/** A match enriched with display data for dashboard and event detail views. */
export interface MatchView extends Match {
  playerA: Participant | null;
  playerB: Participant | null;
  eventName: string;
}

export interface ActivityItem {
  id: string;
  kind: ActivityKind;
  message: string;
  /** ISO-8601 date-time the activity was recorded. */
  createdAt: string;
  tone: Tone;
}

export interface DashboardMetrics {
  activeEvents: number;
  scheduledMatches: number;
  liveMatches: number;
  /** Completed matches divided by total matches, in the range 0..1. */
  completionRate: number;
  checkedInCount: number;
  participantCount: number;
}

export interface DashboardResponse {
  metrics: DashboardMetrics;
  events: TournamentEvent[];
  matches: MatchView[];
  activity: ActivityItem[];
}

export interface EventDetail {
  event: TournamentEvent;
  participants: Participant[];
  matches: MatchView[];
  activity: ActivityItem[];
}

export interface EventListResponse {
  events: TournamentEvent[];
}

export interface HealthResponse {
  status: "ok";
  service?: string;
  /** Seconds since the server process started. */
  uptimeSeconds?: number;
}

export interface ApiError {
  /** Human-readable message that is safe to show in the UI. */
  error: string;
  /** Optional machine-readable context, e.g. the rejected field name. */
  details?: string;
}

export interface CreateEventInput {
  name: string;
  /** Calendar date as an ISO-8601 string, e.g. `2026-10-04`. */
  date: string;
  venue: string;
  format: string;
}

export interface AddParticipantInput {
  name: string;
  seed?: number;
  checkedIn?: boolean;
}

export interface CreateMatchInput {
  round: number;
  label: string;
  court: string;
  /** ISO-8601 date-time the match is due to start. */
  scheduledAt: string;
  playerAId: string | null;
  playerBId: string | null;
}

/**
 * Partial patch for a match. Recording a completed result sends `status`,
 * both scores and `winnerId`.
 */
export interface UpdateMatchInput {
  status?: MatchStatus;
  scoreA?: number;
  scoreB?: number;
  winnerId?: string | null;
}
