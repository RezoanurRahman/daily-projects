/**
 * Shared API types for the Briefwell NestJS API. Mirrors the Angular client contract
 * in `src/app/briefwell.models.ts`.
 */

export type BriefStatus = 'inbox' | 'review' | 'approved' | 'archived';

export type BriefPriority = 'urgent' | 'high' | 'normal';

export type ActivityType = 'created' | 'status' | 'priority' | 'note' | 'archived';

export const BRIEF_STATUSES: readonly BriefStatus[] = ['inbox', 'review', 'approved', 'archived'];

export const BRIEF_PRIORITIES: readonly BriefPriority[] = ['urgent', 'high', 'normal'];

export interface BriefNote {
  id: string;
  body: string;
  author: string;
  createdAt: string;
}

export interface Brief {
  id: string;
  title: string;
  requester: string;
  team: string;
  dueDate: string;
  priority: BriefPriority;
  status: BriefStatus;
  summary: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
  notes: BriefNote[];
}

export interface ActivityItem {
  id: string;
  briefId: string;
  briefTitle: string;
  type: ActivityType;
  message: string;
  createdAt: string;
}

export interface CreateBriefInput {
  title: string;
  requester: string;
  team: string;
  dueDate: string;
  /** Defaults to "normal" when omitted or null. */
  priority?: BriefPriority;
  summary: string;
  tags?: string[];
}

export interface UpdateBriefInput {
  title?: string;
  requester?: string;
  team?: string;
  dueDate?: string;
  priority?: BriefPriority;
  status?: BriefStatus;
  summary?: string;
  tags?: string[];
}

export interface AddNoteInput {
  body: string;
}

export interface DeletedBrief {
  deleted: true;
  id: string;
}

/**
 * Raw query values accepted by `GET /api/briefs`. `status` and `priority` accept the
 * literal "all" (or are omitted) to skip that filter; `search` is a free-text query.
 */
export interface BriefListOptions {
  status?: string;
  priority?: string;
  search?: string;
}

export function isBriefStatus(value: unknown): value is BriefStatus {
  return typeof value === 'string' && (BRIEF_STATUSES as readonly string[]).includes(value);
}

export function isBriefPriority(value: unknown): value is BriefPriority {
  return typeof value === 'string' && (BRIEF_PRIORITIES as readonly string[]).includes(value);
}
