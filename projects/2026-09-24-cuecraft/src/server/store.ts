import { randomUUID } from 'node:crypto';
import type {
  Activity,
  CreateCueInput,
  CreateShowInput,
  Cue,
  DashboardResponse,
  DashboardStats,
  Show,
  ShowDetail,
  ShowStatus,
  ShowStatusFilter,
  ShowSummary,
  UpdateCueInput,
  UpdateShowInput,
} from '../shared/types.js';

const ACTIVITY_LIMIT = 50;
const RECENT_ACTIVITY_LIMIT = 10;

export interface MemoryStoreOptions {
  seed?: boolean;
}

function cloneCue(cue: Cue): Cue {
  return { ...cue };
}

function cloneShow(show: Show): Show {
  return { ...show, cues: show.cues.map(cloneCue) };
}

function cloneActivity(activity: Activity): Activity {
  return { ...activity };
}

function sortShows(shows: readonly Show[]): Show[] {
  return [...shows].sort(
    (left, right) =>
      left.showDate.localeCompare(right.showDate) ||
      left.doorsAt.localeCompare(right.doorsAt) ||
      left.title.localeCompare(right.title),
  );
}

function completionPercent(cueCount: number, completedCueCount: number): number {
  if (cueCount === 0) return 0;
  return Math.round((completedCueCount / cueCount) * 100);
}

function cueStats(cues: readonly Cue[]): {
  cueCount: number;
  completedCueCount: number;
  runtimeMinutes: number;
  completionPercent: number;
} {
  const completedCueCount = cues.filter((cue) => cue.status === 'complete').length;
  const runtimeMinutes = cues.reduce((total, cue) => total + cue.durationMinutes, 0);
  return {
    cueCount: cues.length,
    completedCueCount,
    runtimeMinutes,
    completionPercent: completionPercent(cues.length, completedCueCount),
  };
}

function summarize(show: Show): ShowSummary {
  const { cues, ...rest } = show;
  return { ...rest, ...cueStats(cues) };
}

function toShowDetail(show: Show): ShowDetail {
  return { ...cloneShow(show), ...cueStats(show.cues) };
}

function nextPosition(cues: readonly Cue[]): number {
  return cues.reduce((max, cue) => Math.max(max, cue.position), 0) + 1;
}

function normalizePositions(show: Show): void {
  show.cues.sort((left, right) => left.position - right.position);
  show.cues.forEach((cue, index) => {
    cue.position = index + 1;
  });
}

function moveCue(show: Show, cue: Cue, position: number): void {
  const reordered = show.cues.filter((candidate) => candidate.id !== cue.id);
  const index = Math.min(Math.max(position - 1, 0), reordered.length);
  reordered.splice(index, 0, cue);
  reordered.forEach((candidate, cueIndex) => {
    candidate.position = cueIndex + 1;
  });
  show.cues.splice(0, show.cues.length, ...reordered);
}

function createId(prefix: string): string {
  return `${prefix}-${randomUUID()}`;
}

function createSeedShows(): Show[] {
  return [
    {
      id: 'show-neon-skyline',
      title: 'Neon Skyline Album Release',
      venue: 'The Lantern Room',
      showDate: '2026-09-24',
      doorsAt: '18:30',
      status: 'ready',
      note: 'Headline set with the full lighting rig; doors at half six.',
      cues: [
        {
          id: 'cue-neon-doors',
          title: 'Doors open',
          kind: 'transition',
          durationMinutes: 20,
          owner: 'Mara Voss',
          notes: 'House playlist at 60 percent.',
          status: 'complete',
          position: 1,
        },
        {
          id: 'cue-neon-opener',
          title: 'Opener: Glass Harbor',
          kind: 'music',
          durationMinutes: 35,
          owner: 'Ilyas Chen',
          notes: 'Support act, eight minute changeover afterwards.',
          status: 'complete',
          position: 2,
        },
        {
          id: 'cue-neon-changeover',
          title: 'Changeover to headline',
          kind: 'transition',
          durationMinutes: 15,
          owner: 'Mara Voss',
          notes: 'Strike the support risers before the band walks on.',
          status: 'in-progress',
          position: 3,
        },
        {
          id: 'cue-neon-headline',
          title: 'Neon Skyline full set',
          kind: 'music',
          durationMinutes: 75,
          owner: 'Priya Raman',
          notes: 'Follow the album order; encore called from stage left.',
          status: 'queued',
          position: 4,
        },
        {
          id: 'cue-neon-encore',
          title: 'Encore lighting loops',
          kind: 'lighting',
          durationMinutes: 10,
          owner: 'Joel Baptista',
          notes: 'Hold the hazers back until the encore.',
          status: 'queued',
          position: 5,
        },
      ],
    },
    {
      id: 'show-solstice-live',
      title: 'Solstice Live at the Harbor',
      venue: 'Harbor Amphitheater',
      showDate: '2026-09-24',
      doorsAt: '19:00',
      status: 'live',
      note: 'Outdoor show; the wind hold plan lives in the production binder.',
      cues: [
        {
          id: 'cue-solstice-gates',
          title: 'Gates and warm-up DJ',
          kind: 'music',
          durationMinutes: 30,
          owner: 'Mara Voss',
          notes: 'DJ set while the crowd settles.',
          status: 'complete',
          position: 1,
        },
        {
          id: 'cue-solstice-welcome',
          title: 'Festival welcome speech',
          kind: 'spoken',
          durationMinutes: 10,
          owner: 'Dana Okonkwo',
          notes: 'Keep it to ten minutes for the broadcast window.',
          status: 'in-progress',
          position: 2,
        },
        {
          id: 'cue-solstice-headline',
          title: 'Solstice headline set',
          kind: 'music',
          durationMinutes: 90,
          owner: 'Priya Raman',
          notes: 'Fireworks cue lands on the final chorus.',
          status: 'queued',
          position: 3,
        },
        {
          id: 'cue-solstice-finale',
          title: 'Fireworks finale',
          kind: 'lighting',
          durationMinutes: 12,
          owner: 'Joel Baptista',
          notes: 'Pyro tech on channel four.',
          status: 'queued',
          position: 4,
        },
      ],
    },
    {
      id: 'show-midnight-static',
      title: 'Midnight Static Warehouse Session',
      venue: 'Warehouse 9',
      showDate: '2026-09-26',
      doorsAt: '20:00',
      status: 'draft',
      note: 'Soundcheck at 16:00; confirm the fog machine clearance.',
      cues: [
        {
          id: 'cue-static-loadin',
          title: 'Load-in and line check',
          kind: 'transition',
          durationMinutes: 45,
          owner: 'Ilyas Chen',
          notes: 'Loading dock access opens at 14:00.',
          status: 'queued',
          position: 1,
        },
        {
          id: 'cue-static-projection',
          title: 'Projection calibration',
          kind: 'video',
          durationMinutes: 30,
          owner: 'Noor Haddad',
          notes: 'Test the loop reel before doors.',
          status: 'queued',
          position: 2,
        },
        {
          id: 'cue-static-set',
          title: 'Midnight Static live set',
          kind: 'music',
          durationMinutes: 60,
          owner: 'Priya Raman',
          notes: 'Two song encore if the curfew allows it.',
          status: 'queued',
          position: 3,
        },
      ],
    },
    {
      id: 'show-lantern-gala',
      title: 'Lantern Festival Gala',
      venue: 'Riverside Pavilion',
      showDate: '2026-10-03',
      doorsAt: '17:00',
      status: 'draft',
      note: 'Awaiting the final sponsor run sheet and the host script.',
      cues: [
        {
          id: 'cue-lantern-arrival',
          title: 'Guest arrival and strings',
          kind: 'music',
          durationMinutes: 40,
          owner: 'Dana Okonkwo',
          notes: 'String quartet in the foyer.',
          status: 'queued',
          position: 1,
        },
        {
          id: 'cue-lantern-awards',
          title: 'Lantern awards ceremony',
          kind: 'spoken',
          durationMinutes: 30,
          owner: 'Mara Voss',
          notes: 'Fourteen awards; rehearse the walk-on order.',
          status: 'queued',
          position: 2,
        },
      ],
    },
    {
      id: 'show-winter-lights',
      title: 'Winter Lights Gala',
      venue: 'Grand Atrium',
      showDate: '2026-08-15',
      doorsAt: '19:30',
      status: 'archived',
      note: 'Archived after closing night; recordings delivered to the client.',
      cues: [
        {
          id: 'cue-winter-reception',
          title: 'Reception and string trio',
          kind: 'music',
          durationMinutes: 45,
          owner: 'Dana Okonkwo',
          notes: 'The trio played two sets.',
          status: 'complete',
          position: 1,
        },
        {
          id: 'cue-winter-awards',
          title: 'Awards presentation',
          kind: 'spoken',
          durationMinutes: 25,
          owner: 'Mara Voss',
          notes: 'Twelve awards presented.',
          status: 'complete',
          position: 2,
        },
        {
          id: 'cue-winter-finale',
          title: 'Winter lights finale',
          kind: 'lighting',
          durationMinutes: 15,
          owner: 'Joel Baptista',
          notes: 'Finale ran without incident.',
          status: 'complete',
          position: 3,
        },
      ],
    },
  ];
}

function createSeedActivities(): Activity[] {
  return [
    {
      id: 'activity-seed-changeover',
      action: 'Cue updated',
      detail: '"Changeover to headline" moved to in progress on Neon Skyline Album Release',
      createdAt: '2026-09-24T08:15:00.000Z',
    },
    {
      id: 'activity-seed-ready',
      action: 'Show updated',
      detail: '"Neon Skyline Album Release" marked ready for doors',
      createdAt: '2026-09-23T17:40:00.000Z',
    },
    {
      id: 'activity-seed-projection',
      action: 'Cue added',
      detail: '"Projection calibration" added to Midnight Static Warehouse Session',
      createdAt: '2026-09-23T11:05:00.000Z',
    },
    {
      id: 'activity-seed-created',
      action: 'Show created',
      detail: '"Midnight Static Warehouse Session" added to the schedule',
      createdAt: '2026-09-22T09:30:00.000Z',
    },
    {
      id: 'activity-seed-live',
      action: 'Show updated',
      detail: '"Solstice Live at the Harbor" advanced to live',
      createdAt: '2026-09-21T19:05:00.000Z',
    },
    {
      id: 'activity-seed-archived',
      action: 'Show updated',
      detail: '"Winter Lights Gala" archived after closing night',
      createdAt: '2026-08-16T10:20:00.000Z',
    },
  ];
}

export class MemoryStore {
  private readonly shows: Show[];
  private readonly activities: Activity[];

  constructor(options: boolean | MemoryStoreOptions = true) {
    const seed = typeof options === 'boolean' ? options : options.seed !== false;
    this.shows = seed ? createSeedShows() : [];
    this.activities = seed ? createSeedActivities() : [];
  }

  listShows(status: ShowStatusFilter = 'all'): ShowSummary[] {
    return sortShows(this.shows)
      .filter((show) => status === 'all' || show.status === status)
      .map(summarize);
  }

  getShow(id: string): ShowDetail | undefined {
    const show = this.shows.find((candidate) => candidate.id === id);
    return show === undefined ? undefined : toShowDetail(show);
  }

  createShow(input: CreateShowInput): ShowDetail {
    const show: Show = {
      id: createId('show'),
      title: input.title,
      venue: input.venue,
      showDate: input.showDate,
      doorsAt: input.doorsAt,
      status: input.status ?? 'draft',
      note: input.note ?? '',
      cues: [],
    };
    this.shows.push(show);
    this.recordActivity('Show created', `"${show.title}" added to the schedule`);
    return toShowDetail(show);
  }

  updateShow(id: string, input: UpdateShowInput): ShowDetail | undefined {
    const show = this.shows.find((candidate) => candidate.id === id);
    if (show === undefined) return undefined;
    if (input.title !== undefined) show.title = input.title;
    if (input.venue !== undefined) show.venue = input.venue;
    if (input.showDate !== undefined) show.showDate = input.showDate;
    if (input.doorsAt !== undefined) show.doorsAt = input.doorsAt;
    if (input.status !== undefined) show.status = input.status;
    if (input.note !== undefined) show.note = input.note;
    this.recordActivity('Show updated', `"${show.title}" details updated`);
    return toShowDetail(show);
  }

  deleteShow(id: string): boolean {
    const index = this.shows.findIndex((candidate) => candidate.id === id);
    if (index === -1) return false;
    const removed = this.shows[index];
    this.shows.splice(index, 1);
    if (removed === undefined) return false;
    this.recordActivity('Show deleted', `"${removed.title}" removed from the schedule`);
    return true;
  }

  createCue(showId: string, input: CreateCueInput): Cue | undefined {
    const show = this.shows.find((candidate) => candidate.id === showId);
    if (show === undefined) return undefined;
    const cue: Cue = {
      id: createId('cue'),
      title: input.title,
      kind: input.kind,
      durationMinutes: input.durationMinutes,
      owner: input.owner ?? '',
      notes: input.notes ?? '',
      status: input.status ?? 'queued',
      position: nextPosition(show.cues),
    };
    show.cues.push(cue);
    normalizePositions(show);
    this.recordActivity('Cue added', `"${cue.title}" added to "${show.title}"`);
    return cloneCue(cue);
  }

  updateCue(showId: string, cueId: string, input: UpdateCueInput): Cue | undefined {
    const show = this.shows.find((candidate) => candidate.id === showId);
    if (show === undefined) return undefined;
    const cue = show.cues.find((candidate) => candidate.id === cueId);
    if (cue === undefined) return undefined;
    if (input.title !== undefined) cue.title = input.title;
    if (input.kind !== undefined) cue.kind = input.kind;
    if (input.durationMinutes !== undefined) {
      cue.durationMinutes = input.durationMinutes;
    }
    if (input.owner !== undefined) cue.owner = input.owner;
    if (input.notes !== undefined) cue.notes = input.notes;
    if (input.status !== undefined) cue.status = input.status;
    if (input.position !== undefined) {
      moveCue(show, cue, input.position);
    }
    this.recordActivity('Cue updated', `"${cue.title}" on "${show.title}" updated`);
    return cloneCue(cue);
  }

  deleteCue(showId: string, cueId: string): boolean {
    const show = this.shows.find((candidate) => candidate.id === showId);
    if (show === undefined) return false;
    const index = show.cues.findIndex((candidate) => candidate.id === cueId);
    if (index === -1) return false;
    const removed = show.cues[index];
    show.cues.splice(index, 1);
    normalizePositions(show);
    if (removed === undefined) return false;
    this.recordActivity('Cue removed', `"${removed.title}" removed from "${show.title}"`);
    return true;
  }

  listActivities(limit: number = RECENT_ACTIVITY_LIMIT): Activity[] {
    if (limit <= 0) return [];
    return this.activities.slice(0, limit).map(cloneActivity);
  }

  dashboard(): DashboardResponse {
    const summaries = sortShows(this.shows).map(summarize);
    const countStatus = (status: ShowStatus): number =>
      summaries.filter((show) => show.status === status).length;
    const showsByStatus: Record<ShowStatus, number> = {
      draft: countStatus('draft'),
      ready: countStatus('ready'),
      live: countStatus('live'),
      archived: countStatus('archived'),
    };
    const upcomingShows = summaries.filter((show) => show.status !== 'archived');
    const totalCompletion = summaries.reduce((total, show) => total + show.completionPercent, 0);
    const stats: DashboardStats = {
      totalShows: summaries.length,
      draftShows: showsByStatus.draft,
      readyShows: showsByStatus.ready,
      liveShows: showsByStatus.live,
      archivedShows: showsByStatus.archived,
      upcomingShows: upcomingShows.length,
      totalCues: summaries.reduce((total, show) => total + show.cueCount, 0),
      completedCues: summaries.reduce((total, show) => total + show.completedCueCount, 0),
      inProgressCues: this.shows.reduce(
        (total, show) => total + show.cues.filter((cue) => cue.status === 'in-progress').length,
        0,
      ),
      totalRuntimeMinutes: summaries.reduce((total, show) => total + show.runtimeMinutes, 0),
      averageCompletionPercent:
        summaries.length === 0 ? 0 : Math.round(totalCompletion / summaries.length),
      showsByStatus,
    };
    return {
      stats,
      upcomingShows,
      recentActivity: this.listActivities(RECENT_ACTIVITY_LIMIT),
    };
  }

  private recordActivity(action: string, detail: string): void {
    this.activities.unshift({
      id: createId('activity'),
      action,
      detail,
      createdAt: new Date().toISOString(),
    });
    if (this.activities.length > ACTIVITY_LIMIT) {
      this.activities.length = ACTIVITY_LIMIT;
    }
  }
}
