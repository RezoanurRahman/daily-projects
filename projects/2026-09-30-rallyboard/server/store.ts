/**
 * Rallyboard's deterministic in-memory store.
 *
 * The store owns every piece of tournament state: events, participants,
 * matches, activity, and the derived metrics the dashboard renders. It is
 * deliberately dependency-free and deterministic: the seed fixture uses fixed
 * 2026 dates and stable ids, mutations draw ids from process-local counters,
 * and timestamps come from a logical clock that ticks once per mutation.
 */

import type {
  ActivityItem,
  ActivityKind,
  AddParticipantInput,
  CreateEventInput,
  CreateMatchInput,
  DashboardMetrics,
  DashboardResponse,
  EventDetail,
  EventStatus,
  Match,
  MatchStatus,
  MatchView,
  Participant,
  Tone,
  TournamentEvent,
  UpdateMatchInput,
} from '../src/shared/types';

/** The small accent palette shared by events, participants, and activity. */
export const TONES: readonly Tone[] = ['blue', 'green', 'orange', 'purple'];

export const EVENT_STATUS_ORDER: Readonly<Record<EventStatus, number>> = {
  active: 0,
  draft: 1,
  complete: 2,
};

export const MATCH_STATUS_ORDER: Readonly<Record<MatchStatus, number>> = {
  live: 0,
  scheduled: 1,
  complete: 2,
};

const CLOCK_START_MS = Date.parse('2026-09-30T10:31:00.000Z');
const CLOCK_STEP_MS = 1_000;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DASHBOARD_ACTIVITY_LIMIT = 10;
const EVENT_ACTIVITY_LIMIT = 12;

type IdKind = 'event' | 'participant' | 'match' | 'activity';

const ID_PREFIXES: Readonly<Record<IdKind, string>> = {
  event: 'evt',
  participant: 'par',
  match: 'mat',
  activity: 'act',
};

/** Error carrying the HTTP status and optional field name the API should report. */
export class StoreError extends Error {
  readonly status: number;
  readonly details?: string;

  constructor(message: string, status = 400, details?: string) {
    super(message);
    this.name = 'StoreError';
    this.status = status;
    this.details = details;
  }
}

/** Activity as the store keeps it: the public shape plus the owning event. */
export interface ActivityRecord extends ActivityItem {
  eventId: string | null;
}

export interface SeedData {
  events: TournamentEvent[];
  participants: Participant[];
  matches: Match[];
  activity: ActivityRecord[];
}

/* ------------------------------- validation ------------------------------- */

function asRecord(input: unknown, label = 'Request body'): Record<string, unknown> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new StoreError(`${label} must be a JSON object.`);
  }
  return input as Record<string, unknown>;
}

function requiredText(value: unknown, field: string, label: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new StoreError(`${label} is required.`, 400, field);
  }
  return value.trim();
}

function integerAtLeast(value: unknown, field: string, label: string, minimum: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < minimum) {
    throw new StoreError(`${label} must be a whole number of at least ${minimum}.`, 400, field);
  }
  return value;
}

function optionalIdentifier(value: unknown, field: string, label: string): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new StoreError(`${label} must reference a participant, or be null.`, 400, field);
  }
  return value.trim();
}

/** True when the value looks like a real calendar date such as `2026-09-30`. */
export function isCalendarDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) {
    return false;
  }
  const [year, month, day] = value.split('-').map(Number);
  if (year === undefined || month === undefined || day === undefined) {
    return false;
  }
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

/** True when the value parses as an ISO-8601 date-time. */
export function isIsoDateTime(value: string): boolean {
  return value.trim().length > 0 && !Number.isNaN(Date.parse(value));
}

export function validateCreateEventInput(input: unknown): CreateEventInput {
  const record = asRecord(input);
  const name = requiredText(record.name, 'name', 'Event name');
  const date = requiredText(record.date, 'date', 'Event date');
  if (!isCalendarDate(date)) {
    throw new StoreError(
      'Event date must be a real calendar date such as 2026-10-17.',
      400,
      'date',
    );
  }
  const venue = requiredText(record.venue, 'venue', 'Venue');
  const format = requiredText(record.format, 'format', 'Format');
  return { name, date, venue, format };
}

export function validateAddParticipantInput(input: unknown): AddParticipantInput {
  const record = asRecord(input);
  const name = requiredText(record.name, 'name', 'Participant name');
  const validated: AddParticipantInput = { name };
  if (record.seed !== undefined && record.seed !== null) {
    validated.seed = integerAtLeast(record.seed, 'seed', 'Seed', 1);
  }
  if (record.checkedIn !== undefined) {
    if (typeof record.checkedIn !== 'boolean') {
      throw new StoreError('Checked-in must be true or false.', 400, 'checkedIn');
    }
    validated.checkedIn = record.checkedIn;
  }
  return validated;
}

export function validateCreateMatchInput(input: unknown): CreateMatchInput {
  const record = asRecord(input);
  const round = integerAtLeast(record.round, 'round', 'Round', 1);
  const label = requiredText(record.label, 'label', 'Match label');
  const court = requiredText(record.court, 'court', 'Court');
  const scheduledAt = requiredText(record.scheduledAt, 'scheduledAt', 'Scheduled time');
  if (!isIsoDateTime(scheduledAt)) {
    throw new StoreError(
      'Scheduled time must be an ISO-8601 date-time such as 2026-09-30T10:30:00.000Z.',
      400,
      'scheduledAt',
    );
  }
  const playerAId = optionalIdentifier(record.playerAId, 'playerAId', 'Player A');
  const playerBId = optionalIdentifier(record.playerBId, 'playerBId', 'Player B');
  if (playerAId !== null && playerAId === playerBId) {
    throw new StoreError('A match needs two different players.', 400, 'playerBId');
  }
  return { round, label, court, scheduledAt, playerAId, playerBId };
}

export function validateUpdateMatchInput(input: unknown): UpdateMatchInput {
  const record = asRecord(input);
  const validated: UpdateMatchInput = {};
  if (record.status !== undefined) {
    if (record.status !== 'scheduled' && record.status !== 'live' && record.status !== 'complete') {
      throw new StoreError('Status must be scheduled, live, or complete.', 400, 'status');
    }
    validated.status = record.status;
  }
  if (record.scoreA !== undefined) {
    validated.scoreA = integerAtLeast(record.scoreA, 'scoreA', 'Score A', 0);
  }
  if (record.scoreB !== undefined) {
    validated.scoreB = integerAtLeast(record.scoreB, 'scoreB', 'Score B', 0);
  }
  if (record.winnerId !== undefined) {
    if (record.winnerId === null) {
      validated.winnerId = null;
    } else if (typeof record.winnerId === 'string' && record.winnerId.trim().length > 0) {
      validated.winnerId = record.winnerId.trim();
    } else {
      throw new StoreError('Winner must reference a participant, or be null.', 400, 'winnerId');
    }
  }
  return validated;
}

/* --------------------------------- helpers -------------------------------- */

function cloneEvent(event: TournamentEvent): TournamentEvent {
  return { ...event };
}

function cloneParticipant(participant: Participant): Participant {
  return { ...participant };
}

function cloneMatch(match: Match): Match {
  return { ...match };
}

function toActivityItem(record: ActivityRecord): ActivityItem {
  return {
    id: record.id,
    kind: record.kind,
    message: record.message,
    createdAt: record.createdAt,
    tone: record.tone,
  };
}

function compareEvents(a: TournamentEvent, b: TournamentEvent): number {
  const byStatus = EVENT_STATUS_ORDER[a.status] - EVENT_STATUS_ORDER[b.status];
  if (byStatus !== 0) {
    return byStatus;
  }
  const byDate = b.date.localeCompare(a.date);
  return byDate !== 0 ? byDate : a.name.localeCompare(b.name);
}

function compareParticipants(a: Participant, b: Participant): number {
  const seedA = a.seed ?? Number.MAX_SAFE_INTEGER;
  const seedB = b.seed ?? Number.MAX_SAFE_INTEGER;
  if (seedA !== seedB) {
    return seedA - seedB;
  }
  return a.name.localeCompare(b.name);
}

function compareMatchesInRound(a: Match, b: Match): number {
  const byRound = a.round - b.round;
  if (byRound !== 0) {
    return byRound;
  }
  const byTime = a.scheduledAt.localeCompare(b.scheduledAt);
  return byTime !== 0 ? byTime : a.id.localeCompare(b.id);
}

function compareActivityLatestFirst(a: ActivityRecord, b: ActivityRecord): number {
  const byTime = b.createdAt.localeCompare(a.createdAt);
  return byTime !== 0 ? byTime : b.id.localeCompare(a.id);
}

/** Derive the dashboard counters from the raw entities. */
export function computeDashboardMetrics(
  events: readonly TournamentEvent[],
  participants: readonly Participant[],
  matches: readonly Match[],
): DashboardMetrics {
  const completed = matches.filter((match) => match.status === 'complete').length;
  return {
    activeEvents: events.filter((event) => event.status === 'active').length,
    scheduledMatches: matches.filter((match) => match.status === 'scheduled').length,
    liveMatches: matches.filter((match) => match.status === 'live').length,
    completionRate: matches.length === 0 ? 0 : completed / matches.length,
    checkedInCount: participants.filter((participant) => participant.checkedIn).length,
    participantCount: participants.length,
  };
}

/* ------------------------------- seed fixture ------------------------------ */

/**
 * Build a fresh copy of the deterministic demo fixture: three community
 * events, sixteen participants, thirteen matches, and fourteen activity items.
 */
export function createSeedData(): SeedData {
  const events: TournamentEvent[] = [
    {
      id: 'evt-riverside-open',
      name: 'Riverside Autumn Open',
      date: '2026-09-30',
      venue: 'Riverside Community Hall · Courts 1–4',
      format: 'Single elimination · Best of three to 21',
      status: 'active',
      roundLabel: 'Semifinals',
      participantCount: 0,
      matchCount: 0,
      completedMatchCount: 0,
      accent: 'green',
      createdAt: '2026-09-12T09:15:00.000Z',
    },
    {
      id: 'evt-cedar-jam',
      name: 'Cedar Park Pickleball Jam',
      date: '2026-08-22',
      venue: 'Cedar Park Recreation Centre · Courts A–B',
      format: 'Round robin · First to 11',
      status: 'complete',
      roundLabel: 'Final standings confirmed',
      participantCount: 0,
      matchCount: 0,
      completedMatchCount: 0,
      accent: 'orange',
      createdAt: '2026-08-01T18:40:00.000Z',
    },
    {
      id: 'evt-lakeside-trials',
      name: 'Lakeside Tabletop Trials',
      date: '2026-10-17',
      venue: 'Lakeside Library · Meeting Room B',
      format: 'Swiss · Five rounds',
      status: 'draft',
      roundLabel: 'Registration open',
      participantCount: 0,
      matchCount: 0,
      completedMatchCount: 0,
      accent: 'purple',
      createdAt: '2026-09-20T15:10:00.000Z',
    },
  ];

  const participants: Participant[] = [
    {
      id: 'par-riverside-01',
      eventId: 'evt-riverside-open',
      name: 'Maya Okafor',
      seed: 1,
      checkedIn: true,
      accent: 'green',
    },
    {
      id: 'par-riverside-02',
      eventId: 'evt-riverside-open',
      name: 'Priya Raman',
      seed: 2,
      checkedIn: true,
      accent: 'blue',
    },
    {
      id: 'par-riverside-03',
      eventId: 'evt-riverside-open',
      name: 'Daniel Whitfield',
      seed: 3,
      checkedIn: true,
      accent: 'orange',
    },
    {
      id: 'par-riverside-04',
      eventId: 'evt-riverside-open',
      name: 'Sofia Berg',
      seed: 4,
      checkedIn: false,
      accent: 'purple',
    },
    {
      id: 'par-riverside-05',
      eventId: 'evt-riverside-open',
      name: 'Tomas Lindqvist',
      seed: 5,
      checkedIn: true,
      accent: 'blue',
    },
    {
      id: 'par-riverside-06',
      eventId: 'evt-riverside-open',
      name: 'Aiko Tanaka',
      seed: 6,
      checkedIn: true,
      accent: 'orange',
    },
    {
      id: 'par-riverside-07',
      eventId: 'evt-riverside-open',
      name: 'Grace Mbeki',
      seed: 7,
      checkedIn: true,
      accent: 'green',
    },
    {
      id: 'par-riverside-08',
      eventId: 'evt-riverside-open',
      name: 'Ravi Patel',
      seed: 8,
      checkedIn: false,
      accent: 'purple',
    },
    {
      id: 'par-cedar-01',
      eventId: 'evt-cedar-jam',
      name: 'Lena Fischer',
      seed: 1,
      checkedIn: true,
      accent: 'orange',
    },
    {
      id: 'par-cedar-02',
      eventId: 'evt-cedar-jam',
      name: 'Marcus Reed',
      seed: 2,
      checkedIn: true,
      accent: 'blue',
    },
    {
      id: 'par-cedar-03',
      eventId: 'evt-cedar-jam',
      name: 'Hana Suzuki',
      seed: 3,
      checkedIn: true,
      accent: 'green',
    },
    {
      id: 'par-cedar-04',
      eventId: 'evt-cedar-jam',
      name: 'Owen Gallagher',
      seed: 4,
      checkedIn: true,
      accent: 'purple',
    },
    {
      id: 'par-lakeside-01',
      eventId: 'evt-lakeside-trials',
      name: 'Noor Haddad',
      seed: 1,
      checkedIn: false,
      accent: 'purple',
    },
    {
      id: 'par-lakeside-02',
      eventId: 'evt-lakeside-trials',
      name: 'Elliot Barnes',
      seed: 2,
      checkedIn: false,
      accent: 'blue',
    },
    {
      id: 'par-lakeside-03',
      eventId: 'evt-lakeside-trials',
      name: 'Camila Duarte',
      seed: 3,
      checkedIn: false,
      accent: 'green',
    },
    {
      id: 'par-lakeside-04',
      eventId: 'evt-lakeside-trials',
      name: 'Jonah Weiss',
      seed: 4,
      checkedIn: false,
      accent: 'orange',
    },
  ];

  const matches: Match[] = [
    {
      id: 'mat-riverside-r1m1',
      eventId: 'evt-riverside-open',
      round: 1,
      label: 'Quarterfinal 1',
      court: 'Court 1',
      scheduledAt: '2026-09-30T09:00:00.000Z',
      status: 'complete',
      playerAId: 'par-riverside-01',
      playerBId: 'par-riverside-08',
      scoreA: 21,
      scoreB: 17,
      winnerId: 'par-riverside-01',
    },
    {
      id: 'mat-riverside-r1m2',
      eventId: 'evt-riverside-open',
      round: 1,
      label: 'Quarterfinal 2',
      court: 'Court 2',
      scheduledAt: '2026-09-30T09:00:00.000Z',
      status: 'complete',
      playerAId: 'par-riverside-02',
      playerBId: 'par-riverside-07',
      scoreA: 21,
      scoreB: 19,
      winnerId: 'par-riverside-02',
    },
    {
      id: 'mat-riverside-r1m3',
      eventId: 'evt-riverside-open',
      round: 1,
      label: 'Quarterfinal 3',
      court: 'Court 3',
      scheduledAt: '2026-09-30T09:00:00.000Z',
      status: 'complete',
      playerAId: 'par-riverside-03',
      playerBId: 'par-riverside-06',
      scoreA: 21,
      scoreB: 14,
      winnerId: 'par-riverside-03',
    },
    {
      id: 'mat-riverside-r1m4',
      eventId: 'evt-riverside-open',
      round: 1,
      label: 'Quarterfinal 4',
      court: 'Court 4',
      scheduledAt: '2026-09-30T09:00:00.000Z',
      status: 'complete',
      playerAId: 'par-riverside-04',
      playerBId: 'par-riverside-05',
      scoreA: 18,
      scoreB: 21,
      winnerId: 'par-riverside-05',
    },
    {
      id: 'mat-riverside-r2m1',
      eventId: 'evt-riverside-open',
      round: 2,
      label: 'Semifinal 1',
      court: 'Court 1',
      scheduledAt: '2026-09-30T10:30:00.000Z',
      status: 'live',
      playerAId: 'par-riverside-01',
      playerBId: 'par-riverside-02',
      scoreA: 18,
      scoreB: 16,
      winnerId: null,
    },
    {
      id: 'mat-riverside-r2m2',
      eventId: 'evt-riverside-open',
      round: 2,
      label: 'Semifinal 2',
      court: 'Court 2',
      scheduledAt: '2026-09-30T11:15:00.000Z',
      status: 'scheduled',
      playerAId: 'par-riverside-03',
      playerBId: 'par-riverside-05',
      scoreA: null,
      scoreB: null,
      winnerId: null,
    },
    {
      id: 'mat-riverside-r3m1',
      eventId: 'evt-riverside-open',
      round: 3,
      label: 'Final',
      court: 'Court 1',
      scheduledAt: '2026-09-30T13:30:00.000Z',
      status: 'scheduled',
      playerAId: null,
      playerBId: null,
      scoreA: null,
      scoreB: null,
      winnerId: null,
    },
    {
      id: 'mat-cedar-r1m1',
      eventId: 'evt-cedar-jam',
      round: 1,
      label: 'Round 1 · Game 1',
      court: 'Court A',
      scheduledAt: '2026-08-22T09:00:00.000Z',
      status: 'complete',
      playerAId: 'par-cedar-01',
      playerBId: 'par-cedar-04',
      scoreA: 11,
      scoreB: 7,
      winnerId: 'par-cedar-01',
    },
    {
      id: 'mat-cedar-r1m2',
      eventId: 'evt-cedar-jam',
      round: 1,
      label: 'Round 1 · Game 2',
      court: 'Court B',
      scheduledAt: '2026-08-22T09:00:00.000Z',
      status: 'complete',
      playerAId: 'par-cedar-02',
      playerBId: 'par-cedar-03',
      scoreA: 11,
      scoreB: 9,
      winnerId: 'par-cedar-02',
    },
    {
      id: 'mat-cedar-r2m1',
      eventId: 'evt-cedar-jam',
      round: 2,
      label: 'Round 2 · Game 1',
      court: 'Court A',
      scheduledAt: '2026-08-22T10:00:00.000Z',
      status: 'complete',
      playerAId: 'par-cedar-01',
      playerBId: 'par-cedar-03',
      scoreA: 11,
      scoreB: 5,
      winnerId: 'par-cedar-01',
    },
    {
      id: 'mat-cedar-r2m2',
      eventId: 'evt-cedar-jam',
      round: 2,
      label: 'Round 2 · Game 2',
      court: 'Court B',
      scheduledAt: '2026-08-22T10:00:00.000Z',
      status: 'complete',
      playerAId: 'par-cedar-02',
      playerBId: 'par-cedar-04',
      scoreA: 11,
      scoreB: 8,
      winnerId: 'par-cedar-02',
    },
    {
      id: 'mat-cedar-r3m1',
      eventId: 'evt-cedar-jam',
      round: 3,
      label: 'Round 3 · Game 1',
      court: 'Court A',
      scheduledAt: '2026-08-22T11:00:00.000Z',
      status: 'complete',
      playerAId: 'par-cedar-01',
      playerBId: 'par-cedar-02',
      scoreA: 11,
      scoreB: 6,
      winnerId: 'par-cedar-01',
    },
    {
      id: 'mat-cedar-r3m2',
      eventId: 'evt-cedar-jam',
      round: 3,
      label: 'Round 3 · Game 2',
      court: 'Court B',
      scheduledAt: '2026-08-22T11:00:00.000Z',
      status: 'complete',
      playerAId: 'par-cedar-03',
      playerBId: 'par-cedar-04',
      scoreA: 11,
      scoreB: 4,
      winnerId: 'par-cedar-03',
    },
  ];

  const activity: ActivityRecord[] = [
    {
      id: 'act-0001',
      kind: 'event',
      message: 'Cedar Park Pickleball Jam opened registration for a four-player round robin.',
      createdAt: '2026-08-01T18:40:30.000Z',
      tone: 'orange',
      eventId: 'evt-cedar-jam',
    },
    {
      id: 'act-0002',
      kind: 'participant',
      message: 'Lena Fischer checked in at the Cedar Park desk.',
      createdAt: '2026-08-22T08:45:00.000Z',
      tone: 'green',
      eventId: 'evt-cedar-jam',
    },
    {
      id: 'act-0003',
      kind: 'match',
      message: 'Marcus Reed held off Hana Suzuki 11–9 in Round 1.',
      createdAt: '2026-08-22T09:20:00.000Z',
      tone: 'blue',
      eventId: 'evt-cedar-jam',
    },
    {
      id: 'act-0004',
      kind: 'event',
      message: 'Cedar Park Pickleball Jam completed: Lena Fischer finished the round robin 3–0.',
      createdAt: '2026-08-22T12:05:00.000Z',
      tone: 'orange',
      eventId: 'evt-cedar-jam',
    },
    {
      id: 'act-0005',
      kind: 'event',
      message: 'Riverside Autumn Open published with an eight-player knockout draw.',
      createdAt: '2026-09-12T09:15:30.000Z',
      tone: 'green',
      eventId: 'evt-riverside-open',
    },
    {
      id: 'act-0006',
      kind: 'participant',
      message: 'Ravi Patel registered for the Riverside Autumn Open as the eighth seed.',
      createdAt: '2026-09-12T09:42:00.000Z',
      tone: 'blue',
      eventId: 'evt-riverside-open',
    },
    {
      id: 'act-0007',
      kind: 'event',
      message: 'Lakeside Tabletop Trials opened registration for a five-round Swiss.',
      createdAt: '2026-09-20T15:10:30.000Z',
      tone: 'purple',
      eventId: 'evt-lakeside-trials',
    },
    {
      id: 'act-0008',
      kind: 'participant',
      message: 'Noor Haddad signed up for the Lakeside Tabletop Trials.',
      createdAt: '2026-09-20T15:22:00.000Z',
      tone: 'blue',
      eventId: 'evt-lakeside-trials',
    },
    {
      id: 'act-0009',
      kind: 'match',
      message: 'Maya Okafor took the opening quarterfinal 21–17 over Ravi Patel.',
      createdAt: '2026-09-30T09:01:00.000Z',
      tone: 'green',
      eventId: 'evt-riverside-open',
    },
    {
      id: 'act-0010',
      kind: 'match',
      message: 'Priya Raman edged Grace Mbeki 21–19 in the quarterfinals.',
      createdAt: '2026-09-30T09:02:00.000Z',
      tone: 'blue',
      eventId: 'evt-riverside-open',
    },
    {
      id: 'act-0011',
      kind: 'match',
      message: 'Daniel Whitfield advanced past Aiko Tanaka 21–14.',
      createdAt: '2026-09-30T09:03:00.000Z',
      tone: 'orange',
      eventId: 'evt-riverside-open',
    },
    {
      id: 'act-0012',
      kind: 'match',
      message: 'Tomas Lindqvist upset fourth seed Sofia Berg 21–18.',
      createdAt: '2026-09-30T09:04:00.000Z',
      tone: 'purple',
      eventId: 'evt-riverside-open',
    },
    {
      id: 'act-0013',
      kind: 'participant',
      message: 'Priya Raman confirmed her semifinal check-in at the desk.',
      createdAt: '2026-09-30T10:05:00.000Z',
      tone: 'green',
      eventId: 'evt-riverside-open',
    },
    {
      id: 'act-0014',
      kind: 'match',
      message: 'Semifinal 1 is under way on Court 1: Maya Okafor leads Priya Raman 18–16.',
      createdAt: '2026-09-30T10:30:00.000Z',
      tone: 'orange',
      eventId: 'evt-riverside-open',
    },
  ];

  for (const event of events) {
    const eventParticipants = participants.filter(
      (participant) => participant.eventId === event.id,
    );
    const eventMatches = matches.filter((match) => match.eventId === event.id);
    event.participantCount = eventParticipants.length;
    event.matchCount = eventMatches.length;
    event.completedMatchCount = eventMatches.filter((match) => match.status === 'complete').length;
  }

  return { events, participants, matches, activity };
}

/* ---------------------------------- store ---------------------------------- */

export interface RallyboardStoreOptions {
  /** Set to false to start with an empty board (used by tests and tooling). */
  seed?: boolean;
}

export class RallyboardStore {
  private readonly events = new Map<string, TournamentEvent>();
  private readonly participants = new Map<string, Participant>();
  private readonly matches = new Map<string, Match>();
  private readonly activity: ActivityRecord[] = [];
  private readonly counters: Record<IdKind, number> = {
    event: 1001,
    participant: 2001,
    match: 3001,
    activity: 5001,
  };

  private eventAccentCursor = 0;
  private participantAccentCursor = 0;
  private clockMs = CLOCK_START_MS;

  constructor(options: RallyboardStoreOptions = {}) {
    if (options.seed !== false) {
      this.seed();
    }
  }

  /* --------------------------------- reads --------------------------------- */

  listEvents(): TournamentEvent[] {
    return [...this.events.values()].sort(compareEvents).map(cloneEvent);
  }

  getEvent(eventId: string): TournamentEvent | undefined {
    const event = this.events.get(eventId);
    return event ? cloneEvent(event) : undefined;
  }

  listParticipants(eventId?: string): Participant[] {
    const participants = [...this.participants.values()].filter(
      (participant) => eventId === undefined || participant.eventId === eventId,
    );
    return participants.sort(compareParticipants).map(cloneParticipant);
  }

  listMatches(eventId?: string): Match[] {
    const matches = [...this.matches.values()].filter(
      (match) => eventId === undefined || match.eventId === eventId,
    );
    return matches.sort(compareMatchesInRound).map(cloneMatch);
  }

  /**
   * Match views ordered for the dashboard: active events first, then live
   * before scheduled before complete. Event detail passes an event id to get
   * the bracket order instead.
   */
  listMatchViews(eventId?: string): MatchView[] {
    const matches = [...this.matches.values()].filter(
      (match) => eventId === undefined || match.eventId === eventId,
    );
    if (eventId !== undefined) {
      return matches.sort(compareMatchesInRound).map((match) => this.toMatchView(match));
    }
    const rank = new Map<string, number>();
    for (const event of this.events.values()) {
      rank.set(event.id, EVENT_STATUS_ORDER[event.status]);
    }
    return matches
      .sort((a, b) => {
        const byEvent = (rank.get(a.eventId) ?? 9) - (rank.get(b.eventId) ?? 9);
        if (byEvent !== 0) {
          return byEvent;
        }
        const byStatus = MATCH_STATUS_ORDER[a.status] - MATCH_STATUS_ORDER[b.status];
        if (byStatus !== 0) {
          return byStatus;
        }
        const byTime = a.scheduledAt.localeCompare(b.scheduledAt);
        return byTime !== 0 ? byTime : a.id.localeCompare(b.id);
      })
      .map((match) => this.toMatchView(match));
  }

  getMatchView(matchId: string): MatchView | undefined {
    const match = this.matches.get(matchId);
    return match ? this.toMatchView(match) : undefined;
  }

  /** Latest activity first; pass a limit to cap the list (the dashboard does). */
  getActivity(limit?: number): ActivityItem[] {
    const records = [...this.activity].sort(compareActivityLatestFirst);
    const selected = limit === undefined ? records : records.slice(0, Math.max(limit, 0));
    return selected.map(toActivityItem);
  }

  getDashboard(): DashboardResponse {
    const events = this.listEvents();
    const participants = this.listParticipants();
    return {
      metrics: computeDashboardMetrics(events, participants, [...this.matches.values()]),
      events,
      matches: this.listMatchViews(),
      activity: this.getActivity(DASHBOARD_ACTIVITY_LIMIT),
    };
  }

  getEventDetail(eventId: string): EventDetail | undefined {
    const event = this.events.get(eventId);
    if (!event) {
      return undefined;
    }
    return {
      event: cloneEvent(event),
      participants: this.listParticipants(eventId),
      matches: this.listMatchViews(eventId),
      activity: this.listActivityForEvent(eventId, EVENT_ACTIVITY_LIMIT),
    };
  }

  /* ------------------------------- mutations ------------------------------- */

  createEvent(input: unknown): TournamentEvent {
    const validated = validateCreateEventInput(input);
    const at = this.tick();
    const accent = TONES[this.eventAccentCursor % TONES.length];
    this.eventAccentCursor += 1;
    const event: TournamentEvent = {
      id: this.nextId('event'),
      name: validated.name,
      date: validated.date,
      venue: validated.venue,
      format: validated.format,
      status: 'draft',
      roundLabel: 'Registration open',
      participantCount: 0,
      matchCount: 0,
      completedMatchCount: 0,
      accent,
      createdAt: at,
    };
    this.events.set(event.id, event);
    this.recordActivity(
      'event',
      `${event.name} was added to the board as a draft at ${event.venue}.`,
      accent,
      event.id,
      at,
    );
    return cloneEvent(event);
  }

  addParticipant(eventId: string, input: unknown): Participant {
    const event = this.events.get(eventId);
    if (!event) {
      throw new StoreError('Event not found.', 404);
    }
    const validated = validateAddParticipantInput(input);
    const at = this.tick();
    const accent = TONES[this.participantAccentCursor % TONES.length];
    this.participantAccentCursor += 1;
    const participant: Participant = {
      id: this.nextId('participant'),
      eventId,
      name: validated.name,
      seed: validated.seed ?? null,
      checkedIn: validated.checkedIn ?? false,
      accent,
    };
    this.participants.set(participant.id, participant);
    this.refreshEventCounts(eventId);
    this.recordActivity(
      'participant',
      `${participant.name} registered for ${event.name}.`,
      accent,
      eventId,
      at,
    );
    return cloneParticipant(participant);
  }

  createMatch(eventId: string, input: unknown): Match {
    const event = this.events.get(eventId);
    if (!event) {
      throw new StoreError('Event not found.', 404);
    }
    const validated = validateCreateMatchInput(input);
    this.assertParticipantsBelongToEvent(eventId, validated.playerAId, validated.playerBId);
    const at = this.tick();
    const match: Match = {
      id: this.nextId('match'),
      eventId,
      round: validated.round,
      label: validated.label,
      court: validated.court,
      scheduledAt: validated.scheduledAt,
      status: 'scheduled',
      playerAId: validated.playerAId,
      playerBId: validated.playerBId,
      scoreA: null,
      scoreB: null,
      winnerId: null,
    };
    this.matches.set(match.id, match);
    this.refreshEventCounts(eventId);
    this.recordActivity(
      'match',
      `${match.label} is scheduled for ${event.name} on ${match.court}.`,
      event.accent,
      eventId,
      at,
    );
    return cloneMatch(match);
  }

  updateMatch(matchId: string, input: unknown): MatchView {
    const match = this.matches.get(matchId);
    if (!match) {
      throw new StoreError('Match not found.', 404);
    }
    const patch = validateUpdateMatchInput(input);
    if (Object.keys(patch).length === 0) {
      return this.toMatchView(match);
    }

    const nextStatus = patch.status ?? match.status;
    const nextScoreA = patch.scoreA ?? match.scoreA;
    const nextScoreB = patch.scoreB ?? match.scoreB;
    let nextWinner = patch.winnerId !== undefined ? patch.winnerId : match.winnerId;
    const players = [match.playerAId, match.playerBId].filter((id): id is string => id !== null);

    if (
      patch.winnerId !== undefined &&
      patch.winnerId !== null &&
      !players.includes(patch.winnerId)
    ) {
      throw new StoreError('The winner must be one of the players in this match.', 400, 'winnerId');
    }

    if (nextStatus === 'complete') {
      if (players.length === 0) {
        nextWinner = null;
      } else if (nextWinner === null) {
        if (players.length === 1) {
          nextWinner = players[0] ?? null;
        } else {
          throw new StoreError(
            'A completed match needs a winner when both players are known.',
            400,
            'winnerId',
          );
        }
      }
    } else if (nextStatus === 'scheduled' && patch.winnerId === undefined) {
      nextWinner = null;
    }

    match.status = nextStatus;
    match.scoreA = nextScoreA;
    match.scoreB = nextScoreB;
    match.winnerId = nextWinner;
    this.refreshEventCounts(match.eventId);

    const at = this.tick();
    const event = this.events.get(match.eventId);
    this.recordActivity(
      'match',
      this.describeMatchUpdate(match),
      this.toneForMatch(match, event),
      match.eventId,
      at,
    );
    return this.toMatchView(match);
  }

  /* ------------------------------- internals ------------------------------- */

  private seed(): void {
    const data = createSeedData();
    for (const event of data.events) {
      this.events.set(event.id, event);
    }
    for (const participant of data.participants) {
      this.participants.set(participant.id, participant);
    }
    for (const match of data.matches) {
      this.matches.set(match.id, match);
    }
    this.activity.push(...data.activity);
    this.clockMs = CLOCK_START_MS;
  }

  private nextId(kind: IdKind): string {
    const value = this.counters[kind];
    this.counters[kind] = value + 1;
    return `${ID_PREFIXES[kind]}-${value}`;
  }

  private tick(): string {
    const stamp = new Date(this.clockMs).toISOString();
    this.clockMs += CLOCK_STEP_MS;
    return stamp;
  }

  private listActivityForEvent(eventId: string, limit: number): ActivityItem[] {
    return this.activity
      .filter((record) => record.eventId === eventId)
      .sort(compareActivityLatestFirst)
      .slice(0, Math.max(limit, 0))
      .map(toActivityItem);
  }

  private recordActivity(
    kind: ActivityKind,
    message: string,
    tone: Tone,
    eventId: string | null,
    createdAt: string,
  ): ActivityItem {
    const record: ActivityRecord = {
      id: this.nextId('activity'),
      kind,
      message,
      createdAt,
      tone,
      eventId,
    };
    this.activity.push(record);
    return toActivityItem(record);
  }

  private refreshEventCounts(eventId: string): void {
    const event = this.events.get(eventId);
    if (!event) {
      return;
    }
    let participantCount = 0;
    for (const participant of this.participants.values()) {
      if (participant.eventId === eventId) {
        participantCount += 1;
      }
    }
    let matchCount = 0;
    let completedMatchCount = 0;
    for (const match of this.matches.values()) {
      if (match.eventId !== eventId) {
        continue;
      }
      matchCount += 1;
      if (match.status === 'complete') {
        completedMatchCount += 1;
      }
    }
    event.participantCount = participantCount;
    event.matchCount = matchCount;
    event.completedMatchCount = completedMatchCount;
  }

  private assertParticipantsBelongToEvent(
    eventId: string,
    playerAId: string | null,
    playerBId: string | null,
  ): void {
    const entries: ReadonlyArray<[string, string | null, string]> = [
      ['playerAId', playerAId, 'Player A'],
      ['playerBId', playerBId, 'Player B'],
    ];
    for (const [field, participantId, label] of entries) {
      if (participantId === null) {
        continue;
      }
      const participant = this.participants.get(participantId);
      if (!participant || participant.eventId !== eventId) {
        throw new StoreError(`${label} is not registered for this event.`, 400, field);
      }
    }
  }

  private participantName(participantId: string | null): string | null {
    if (participantId === null) {
      return null;
    }
    return this.participants.get(participantId)?.name ?? null;
  }

  private toMatchView(match: Match): MatchView {
    const event = this.events.get(match.eventId);
    return {
      ...cloneMatch(match),
      playerA: this.participantOrNull(match.playerAId),
      playerB: this.participantOrNull(match.playerBId),
      eventName: event?.name ?? 'Unknown event',
    };
  }

  private participantOrNull(participantId: string | null): Participant | null {
    if (participantId === null) {
      return null;
    }
    const participant = this.participants.get(participantId);
    return participant ? cloneParticipant(participant) : null;
  }

  private describeMatchUpdate(match: Match): string {
    const nameA = this.participantName(match.playerAId);
    const nameB = this.participantName(match.playerBId);

    if (match.status === 'complete') {
      const winner = this.participantName(match.winnerId);
      const loser = match.winnerId !== null && match.winnerId === match.playerAId ? nameB : nameA;
      if (winner !== null && loser !== null) {
        const high = match.winnerId === match.playerAId ? match.scoreA : match.scoreB;
        const low = match.winnerId === match.playerAId ? match.scoreB : match.scoreA;
        if (high !== null && low !== null) {
          return `${winner} def. ${loser} ${high}–${low}.`;
        }
        return `${winner} def. ${loser}.`;
      }
      return `${match.label} was closed out.`;
    }

    if (match.status === 'live') {
      if (nameA !== null && nameB !== null) {
        if (match.scoreA !== null && match.scoreB !== null) {
          return `${nameA} vs ${nameB}: ${match.scoreA}–${match.scoreB} on ${match.court}.`;
        }
        return `${nameA} vs ${nameB} is under way on ${match.court}.`;
      }
      return `${match.label} is under way on ${match.court}.`;
    }

    return `${match.label} is scheduled for ${match.court}.`;
  }

  private toneForMatch(match: Match, event: TournamentEvent | undefined): Tone {
    if (match.status === 'complete') {
      return 'green';
    }
    if (match.status === 'live') {
      return 'orange';
    }
    return event?.accent ?? 'blue';
  }
}
