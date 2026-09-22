/**
 * Shared API types for Briefwell. Mirrors the NestJS contract served from `/api`.
 */

export type BriefStatus = "inbox" | "review" | "approved" | "archived";

export type BriefPriority = "urgent" | "high" | "normal";

export type ActivityType =
  "created" | "status" | "priority" | "note" | "archived";

export interface BriefNote {
  readonly id: string;
  readonly body: string;
  readonly author: string;
  readonly createdAt: string;
}

export interface Brief {
  readonly id: string;
  readonly title: string;
  readonly requester: string;
  readonly team: string;
  readonly dueDate: string;
  readonly priority: BriefPriority;
  readonly status: BriefStatus;
  readonly summary: string;
  readonly tags: readonly string[];
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly notes: readonly BriefNote[];
}

export interface ActivityItem {
  readonly id: string;
  readonly briefId: string;
  readonly briefTitle: string;
  readonly type: ActivityType;
  readonly message: string;
  readonly createdAt: string;
}

export interface CreateBriefInput {
  readonly title: string;
  readonly requester: string;
  readonly team: string;
  readonly dueDate: string;
  readonly priority: BriefPriority;
  readonly summary: string;
  readonly tags?: readonly string[];
}

export interface UpdateBriefInput {
  readonly title?: string;
  readonly requester?: string;
  readonly team?: string;
  readonly dueDate?: string;
  readonly priority?: BriefPriority;
  readonly status?: BriefStatus;
  readonly summary?: string;
  readonly tags?: readonly string[];
}

export interface DeletedBrief {
  readonly deleted: boolean;
  readonly id: string;
}

export type StatusFilter = "all" | BriefStatus;

export type PriorityFilter = "all" | BriefPriority;

export const BRIEF_STATUSES: readonly BriefStatus[] = [
  "inbox",
  "review",
  "approved",
  "archived",
];

export const BRIEF_PRIORITIES: readonly BriefPriority[] = [
  "urgent",
  "high",
  "normal",
];

export const STATUS_LABELS: Readonly<Record<BriefStatus, string>> = {
  inbox: "Inbox",
  review: "In review",
  approved: "Approved",
  archived: "Archived",
};

export const PRIORITY_LABELS: Readonly<Record<BriefPriority, string>> = {
  urgent: "Urgent",
  high: "High",
  normal: "Normal",
};

export const ACTIVITY_LABELS: Readonly<Record<ActivityType, string>> = {
  created: "Created",
  status: "Status",
  priority: "Priority",
  note: "Note",
  archived: "Archived",
};

/** Triage order: urgent first, then high, then normal. */
export const PRIORITY_RANK: Readonly<Record<BriefPriority, number>> = {
  urgent: 0,
  high: 1,
  normal: 2,
};

export function isBriefStatus(value: unknown): value is BriefStatus {
  return (
    typeof value === "string" &&
    (BRIEF_STATUSES as readonly string[]).includes(value)
  );
}

export function isBriefPriority(value: unknown): value is BriefPriority {
  return (
    typeof value === "string" &&
    (BRIEF_PRIORITIES as readonly string[]).includes(value)
  );
}
