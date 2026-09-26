/**
 * Shared domain contract for Mendery.
 *
 * This module is the single source of truth for the shapes exchanged between
 * the h3 API, the in-memory store, and the Alpine.js frontend. It holds types
 * and immutable value lists only - no runtime framework code.
 */

export type RepairStatus =
  "backlog" | "scheduled" | "in-progress" | "completed";

export type Priority = "low" | "medium" | "high";

export type ActivityKind = "created" | "updated" | "status" | "part";

/** Every repair status, ordered from newest work to finished work. */
export const REPAIR_STATUSES = Object.freeze([
  "backlog",
  "scheduled",
  "in-progress",
  "completed",
] as const satisfies readonly RepairStatus[]);

/** Every priority, from least to most urgent. */
export const PRIORITIES = Object.freeze([
  "low",
  "medium",
  "high",
] as const satisfies readonly Priority[]);

/** Every activity kind, useful for validating and rendering the trail. */
export const ACTIVITY_KINDS = Object.freeze([
  "created",
  "updated",
  "status",
  "part",
] as const satisfies readonly ActivityKind[]);

/** A single parts-checklist item belonging to a repair. */
export interface Part {
  id: string;
  name: string;
  complete: boolean;
  /** ISO-8601 timestamp. */
  createdAt: string;
}

export interface Repair {
  id: string;
  title: string;
  room: string;
  category: string;
  priority: Priority;
  status: RepairStatus;
  /** Calendar due date as `YYYY-MM-DD`, or `null` when unscheduled. */
  dueDate: string | null;
  /** Estimated cost in the app's single currency unit. */
  estimatedCost: number;
  notes: string;
  parts: Part[];
  /** ISO-8601 timestamp. */
  createdAt: string;
  /** ISO-8601 timestamp. */
  updatedAt: string;
}

export interface Activity {
  id: string;
  /** Owning repair, or `null` for workspace-level activity. */
  repairId: string | null;
  kind: ActivityKind;
  text: string;
  /** ISO-8601 timestamp. */
  createdAt: string;
}

/** Payload accepted when creating a repair. */
export interface CreateRepairInput {
  title: string;
  room: string;
  category: string;
  priority: Priority;
  /** Defaults to `backlog` when omitted. */
  status?: RepairStatus;
  dueDate: string | null;
  estimatedCost: number;
  notes: string;
}

/**
 * Payload accepted when updating a repair. Every editable field is optional;
 * `id`, `parts`, `createdAt` and `updatedAt` cannot be patched. Send
 * `dueDate: null` to clear the date, or `notes: ""` to clear the notes.
 */
export interface UpdateRepairInput {
  title?: string;
  room?: string;
  category?: string;
  priority?: Priority;
  status?: RepairStatus;
  dueDate?: string | null;
  estimatedCost?: number;
  notes?: string;
}

/** Everything the in-memory store persists. */
export interface RepairStoreSnapshot {
  repairs: Repair[];
  activity: Activity[];
}

export interface RepairsResponse {
  repairs: Repair[];
}

export interface RepairResponse {
  repair: Repair;
}

export interface ActivityResponse {
  activity: Activity[];
}
