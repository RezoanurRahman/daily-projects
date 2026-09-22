import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';

import {
  ActivityItem,
  ActivityType,
  AddNoteInput,
  BRIEF_PRIORITIES,
  BRIEF_STATUSES,
  Brief,
  BriefListOptions,
  BriefNote,
  BriefPriority,
  BriefStatus,
  CreateBriefInput,
  DeletedBrief,
  UpdateBriefInput,
  isBriefPriority,
  isBriefStatus,
} from './briefs.types';

const STATUS_LABELS: Readonly<Record<BriefStatus, string>> = {
  inbox: 'Inbox',
  review: 'In review',
  approved: 'Approved',
  archived: 'Archived',
};

const PRIORITY_LABELS: Readonly<Record<BriefPriority, string>> = {
  urgent: 'Urgent',
  high: 'High',
  normal: 'Normal',
};

const NOTE_PREVIEW_LENGTH = 80;

/** Fixed seed data: deterministic on every boot, timestamps around 2026-09-22. */
const SEED_BRIEFS: readonly Brief[] = [
  {
    id: 'brief-1001',
    title: 'Spring launch key visual refresh',
    requester: 'Maya Chen',
    team: 'Brand Studio',
    dueDate: '2026-09-24',
    priority: 'urgent',
    status: 'review',
    summary:
      'Refresh the hero key visual for the spring launch across paid, organic and retail placements.',
    tags: ['campaign', 'key-visual', 'brand'],
    createdAt: '2026-09-14T08:20:00.000Z',
    updatedAt: '2026-09-21T16:05:00.000Z',
    notes: [
      {
        id: 'note-2001',
        body: 'Direction A is closest. Push the palette warmer and keep the negative space on the left.',
        author: 'Maya Chen',
        createdAt: '2026-09-18T10:12:00.000Z',
      },
    ],
  },
  {
    id: 'brief-1002',
    title: 'Onboarding email sequence rewrite',
    requester: 'Devon Park',
    team: 'Lifecycle Marketing',
    dueDate: '2026-09-28',
    priority: 'high',
    status: 'inbox',
    summary:
      'Rewrite the five-part onboarding sequence with a warmer tone and a single call to action per email.',
    tags: ['email', 'onboarding', 'copy'],
    createdAt: '2026-09-19T13:40:00.000Z',
    updatedAt: '2026-09-21T09:30:00.000Z',
    notes: [],
  },
  {
    id: 'brief-1003',
    title: 'Q4 product demo video',
    requester: 'Priya Raman',
    team: 'Product Marketing',
    dueDate: '2026-10-06',
    priority: 'normal',
    status: 'approved',
    summary: 'Script and produce a three-minute demo video covering the new triage workspace.',
    tags: ['video', 'launch', 'product'],
    createdAt: '2026-09-10T07:55:00.000Z',
    updatedAt: '2026-09-20T14:45:00.000Z',
    notes: [
      {
        id: 'note-2002',
        body: 'Approved with the shortened intro. Keep captions on by default for social cuts.',
        author: 'Priya Raman',
        createdAt: '2026-09-20T14:45:00.000Z',
      },
    ],
  },
  {
    id: 'brief-1004',
    title: 'Conference booth signage set',
    requester: 'Luis Ortega',
    team: 'Events',
    dueDate: '2026-09-19',
    priority: 'high',
    status: 'inbox',
    summary:
      'Produce the booth backdrop, pull-up banners and table cards for the autumn conference.',
    tags: ['events', 'print', 'signage'],
    createdAt: '2026-09-15T15:10:00.000Z',
    updatedAt: '2026-09-18T11:25:00.000Z',
    notes: [],
  },
  {
    id: 'brief-1005',
    title: 'Podcast cover art refresh',
    requester: 'Nina Alvarez',
    team: 'Content',
    dueDate: '2026-10-12',
    priority: 'normal',
    status: 'archived',
    summary: 'A cleaner cover treatment for season four that still reads at thumbnail size.',
    tags: ['podcast', 'artwork'],
    createdAt: '2026-09-08T09:05:00.000Z',
    updatedAt: '2026-09-17T17:20:00.000Z',
    notes: [
      {
        id: 'note-2003',
        body: 'Parking this until the season four name is locked.',
        author: 'Nina Alvarez',
        createdAt: '2026-09-17T17:20:00.000Z',
      },
    ],
  },
  {
    id: 'brief-1006',
    title: 'Customer story microsite',
    requester: 'Sam Whitfield',
    team: 'Demand Gen',
    dueDate: '2026-09-30',
    priority: 'high',
    status: 'review',
    summary:
      'Turn the Northwind interview into a scannable microsite with pull quotes and results.',
    tags: ['microsite', 'customer-story', 'web'],
    createdAt: '2026-09-12T12:00:00.000Z',
    updatedAt: '2026-09-21T18:40:00.000Z',
    notes: [
      {
        id: 'note-2004',
        body: 'Copy is in review. Waiting on legal sign-off before the build starts.',
        author: 'Sam Whitfield',
        createdAt: '2026-09-21T18:40:00.000Z',
      },
      {
        id: 'note-2005',
        body: 'Northwind is happy to be named, but they want to approve the final quote.',
        author: 'Sam Whitfield',
        createdAt: '2026-09-19T08:15:00.000Z',
      },
    ],
  },
];

const SEED_ACTIVITY: readonly ActivityItem[] = [
  {
    id: 'activity-5001',
    briefId: 'brief-1001',
    briefTitle: 'Spring launch key visual refresh',
    type: 'created',
    message: 'Brief created by Maya Chen for Brand Studio.',
    createdAt: '2026-09-14T08:20:00.000Z',
  },
  {
    id: 'activity-5002',
    briefId: 'brief-1002',
    briefTitle: 'Onboarding email sequence rewrite',
    type: 'created',
    message: 'Brief created by Devon Park for Lifecycle Marketing.',
    createdAt: '2026-09-19T13:40:00.000Z',
  },
  {
    id: 'activity-5003',
    briefId: 'brief-1003',
    briefTitle: 'Q4 product demo video',
    type: 'created',
    message: 'Brief created by Priya Raman for Product Marketing.',
    createdAt: '2026-09-10T07:55:00.000Z',
  },
  {
    id: 'activity-5004',
    briefId: 'brief-1004',
    briefTitle: 'Conference booth signage set',
    type: 'created',
    message: 'Brief created by Luis Ortega for Events.',
    createdAt: '2026-09-15T15:10:00.000Z',
  },
  {
    id: 'activity-5005',
    briefId: 'brief-1005',
    briefTitle: 'Podcast cover art refresh',
    type: 'created',
    message: 'Brief created by Nina Alvarez for Content.',
    createdAt: '2026-09-08T09:05:00.000Z',
  },
  {
    id: 'activity-5006',
    briefId: 'brief-1006',
    briefTitle: 'Customer story microsite',
    type: 'created',
    message: 'Brief created by Sam Whitfield for Demand Gen.',
    createdAt: '2026-09-12T12:00:00.000Z',
  },
  {
    id: 'activity-5007',
    briefId: 'brief-1001',
    briefTitle: 'Spring launch key visual refresh',
    type: 'status',
    message: 'Status moved from Inbox to In review.',
    createdAt: '2026-09-16T09:00:00.000Z',
  },
  {
    id: 'activity-5008',
    briefId: 'brief-1001',
    briefTitle: 'Spring launch key visual refresh',
    type: 'priority',
    message: 'Priority changed from Normal to Urgent.',
    createdAt: '2026-09-18T08:15:00.000Z',
  },
  {
    id: 'activity-5009',
    briefId: 'brief-1001',
    briefTitle: 'Spring launch key visual refresh',
    type: 'note',
    message: 'Note added: Direction A is closest. Push the palette warmer.',
    createdAt: '2026-09-18T10:12:00.000Z',
  },
  {
    id: 'activity-5010',
    briefId: 'brief-1005',
    briefTitle: 'Podcast cover art refresh',
    type: 'archived',
    message: 'Brief archived and removed from the queue.',
    createdAt: '2026-09-17T17:20:00.000Z',
  },
  {
    id: 'activity-5011',
    briefId: 'brief-1003',
    briefTitle: 'Q4 product demo video',
    type: 'status',
    message: 'Status moved from In review to Approved.',
    createdAt: '2026-09-20T14:45:00.000Z',
  },
  {
    id: 'activity-5012',
    briefId: 'brief-1006',
    briefTitle: 'Customer story microsite',
    type: 'note',
    message: 'Note added: Copy is in review. Waiting on legal sign-off.',
    createdAt: '2026-09-21T18:40:00.000Z',
  },
];

function cloneNote(note: BriefNote): BriefNote {
  return { ...note };
}

function cloneBrief(brief: Brief): Brief {
  return { ...brief, tags: [...brief.tags], notes: brief.notes.map(cloneNote) };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readRequiredString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new BadRequestException(`${field} must be a non-empty string.`);
  }
  return value.trim();
}

function readStatus(value: unknown): BriefStatus {
  if (!isBriefStatus(value)) {
    throw new BadRequestException(`status must be one of: ${BRIEF_STATUSES.join(', ')}.`);
  }
  return value;
}

function readPriority(value: unknown): BriefPriority {
  if (!isBriefPriority(value)) {
    throw new BadRequestException(`priority must be one of: ${BRIEF_PRIORITIES.join(', ')}.`);
  }
  return value;
}

function readDefaultPriority(value: unknown): BriefPriority {
  if (value === undefined) {
    return 'normal';
  }
  return readPriority(value);
}

function readFilter(value: unknown, field: 'status' | 'priority'): string {
  if (value === undefined || value === null) {
    return 'all';
  }
  if (typeof value !== 'string') {
    throw new BadRequestException(`${field} must be a string.`);
  }
  const normalized = value.trim();
  if (normalized.length === 0 || normalized === 'all') {
    return 'all';
  }
  if (field === 'status') {
    return readStatus(normalized);
  }
  return readPriority(normalized);
}

function readSearch(value: unknown): string {
  if (value === undefined || value === null) {
    return '';
  }
  if (typeof value !== 'string') {
    throw new BadRequestException('search must be a string.');
  }
  return value.trim();
}

function normalizeTags(value: unknown): string[] {
  if (value === undefined || value === null) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new BadRequestException('tags must be an array of strings.');
  }
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string') {
      throw new BadRequestException('tags must be an array of strings.');
    }
    const tag = entry.trim();
    const key = tag.toLowerCase();
    if (tag.length === 0 || seen.has(key)) {
      continue;
    }
    seen.add(key);
    tags.push(tag);
  }
  return tags;
}

function previewNote(body: string): string {
  if (body.length <= NOTE_PREVIEW_LENGTH) {
    return body;
  }
  return `${body.slice(0, NOTE_PREVIEW_LENGTH - 3).trimEnd()}...`;
}

function compareByUpdatedAtDescending(a: Brief, b: Brief): number {
  const byUpdatedAt = b.updatedAt.localeCompare(a.updatedAt);
  return byUpdatedAt !== 0 ? byUpdatedAt : a.id.localeCompare(b.id);
}

function compareByCreatedAtDescending(a: ActivityItem, b: ActivityItem): number {
  const byCreatedAt = b.createdAt.localeCompare(a.createdAt);
  return byCreatedAt !== 0 ? byCreatedAt : b.id.localeCompare(a.id);
}

@Injectable()
export class BriefsService {
  private readonly briefs = new Map<string, Brief>();
  private readonly activity: ActivityItem[] = [];
  private briefCounter: number;
  private noteCounter: number;
  private activityCounter: number;

  constructor() {
    this.briefCounter = 1000 + SEED_BRIEFS.length;
    this.noteCounter = 2000 + SEED_BRIEFS.reduce((count, brief) => count + brief.notes.length, 0);
    this.activityCounter = 5000 + SEED_ACTIVITY.length;

    for (const brief of SEED_BRIEFS) {
      this.briefs.set(brief.id, cloneBrief(brief));
    }
    for (const item of SEED_ACTIVITY) {
      this.activity.push({ ...item });
    }
  }

  /** Newest `updatedAt` first, optionally filtered by status, priority and free-text search. */
  list(options: BriefListOptions = {}): Brief[] {
    const status = readFilter(options?.status, 'status');
    const priority = readFilter(options?.priority, 'priority');
    const search = readSearch(options?.search);

    return [...this.briefs.values()]
      .filter((brief) => {
        if (status !== 'all' && brief.status !== status) {
          return false;
        }
        if (priority !== 'all' && brief.priority !== priority) {
          return false;
        }
        return matchesSearch(brief, search);
      })
      .sort(compareByUpdatedAtDescending)
      .map(cloneBrief);
  }

  get(id: string): Brief {
    return cloneBrief(this.requireBrief(id));
  }

  create(input: CreateBriefInput): Brief {
    const title = readRequiredString(input?.title, 'title');
    const requester = readRequiredString(input?.requester, 'requester');
    const team = readRequiredString(input?.team, 'team');
    const dueDate = readRequiredString(input?.dueDate, 'dueDate');
    const summary = readRequiredString(input?.summary, 'summary');
    const priority = readDefaultPriority(input?.priority);
    const tags = normalizeTags(input?.tags);
    const now = new Date().toISOString();

    const brief: Brief = {
      id: this.nextBriefId(),
      title,
      requester,
      team,
      dueDate,
      priority,
      status: 'inbox',
      summary,
      tags,
      createdAt: now,
      updatedAt: now,
      notes: [],
    };

    this.briefs.set(brief.id, brief);
    this.record(brief, 'created', `Brief created by ${requester} for ${team}.`, now);
    return cloneBrief(brief);
  }

  update(id: string, patch: UpdateBriefInput): Brief {
    const brief = this.requireBrief(id);
    if (!isRecord(patch)) {
      throw new BadRequestException('A brief update payload is required.');
    }

    const nextStatus = patch.status === undefined ? brief.status : readStatus(patch.status);
    const nextPriority =
      patch.priority === undefined ? brief.priority : readPriority(patch.priority);
    const previousStatus = brief.status;
    const previousPriority = brief.priority;

    brief.title =
      patch.title === undefined ? brief.title : readRequiredString(patch.title, 'title');
    brief.requester =
      patch.requester === undefined
        ? brief.requester
        : readRequiredString(patch.requester, 'requester');
    brief.team = patch.team === undefined ? brief.team : readRequiredString(patch.team, 'team');
    brief.dueDate =
      patch.dueDate === undefined ? brief.dueDate : readRequiredString(patch.dueDate, 'dueDate');
    brief.summary =
      patch.summary === undefined ? brief.summary : readRequiredString(patch.summary, 'summary');
    brief.tags = patch.tags === undefined ? brief.tags : normalizeTags(patch.tags);
    brief.status = nextStatus;
    brief.priority = nextPriority;

    const now = new Date().toISOString();
    brief.updatedAt = now;

    if (nextStatus !== previousStatus) {
      this.record(
        brief,
        'status',
        `Status moved from ${STATUS_LABELS[previousStatus]} to ${STATUS_LABELS[nextStatus]}.`,
        now,
      );
    }
    if (nextPriority !== previousPriority) {
      this.record(
        brief,
        'priority',
        `Priority changed from ${PRIORITY_LABELS[previousPriority]} to ${PRIORITY_LABELS[nextPriority]}.`,
        now,
      );
    }

    return cloneBrief(brief);
  }

  addNote(id: string, input: AddNoteInput): Brief {
    const brief = this.requireBrief(id);
    const body = readRequiredString(input?.body, 'body');
    const now = new Date().toISOString();
    const note: BriefNote = {
      id: this.nextNoteId(),
      body,
      author: 'You',
      createdAt: now,
    };

    brief.notes.push(note);
    brief.updatedAt = now;
    this.record(brief, 'note', `Note added: ${previewNote(body)}`, now);
    return cloneBrief(brief);
  }

  remove(id: string): DeletedBrief {
    const brief = this.requireBrief(id);
    this.briefs.delete(brief.id);
    this.record(brief, 'archived', 'Brief archived and removed from the queue.');
    return { deleted: true, id: brief.id };
  }

  /** Every activity entry across briefs, newest first. */
  listActivity(): ActivityItem[] {
    return [...this.activity].sort(compareByCreatedAtDescending).map((item) => ({ ...item }));
  }

  private requireBrief(id: string): Brief {
    const key = typeof id === 'string' ? id.trim() : '';
    const brief = key.length > 0 ? this.briefs.get(key) : undefined;
    if (brief === undefined) {
      throw new NotFoundException(`Brief "${id}" was not found.`);
    }
    return brief;
  }

  private record(
    brief: Brief,
    type: ActivityType,
    message: string,
    createdAt: string = new Date().toISOString(),
  ): ActivityItem {
    const item: ActivityItem = {
      id: this.nextActivityId(),
      briefId: brief.id,
      briefTitle: brief.title,
      type,
      message,
      createdAt,
    };
    this.activity.push(item);
    return item;
  }

  private nextBriefId(): string {
    this.briefCounter += 1;
    return `brief-${this.briefCounter}`;
  }

  private nextNoteId(): string {
    this.noteCounter += 1;
    return `note-${this.noteCounter}`;
  }

  private nextActivityId(): string {
    this.activityCounter += 1;
    return `activity-${this.activityCounter}`;
  }
}

function matchesSearch(brief: Brief, search: string): boolean {
  if (search.length === 0) {
    return true;
  }
  const haystack = [brief.title, brief.requester, brief.team, brief.summary, ...brief.tags]
    .join(' ')
    .toLowerCase();
  return search
    .toLowerCase()
    .split(/\s+/)
    .filter((term) => term.length > 0)
    .every((term) => haystack.includes(term));
}
