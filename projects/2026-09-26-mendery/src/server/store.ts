/**
 * Mendery in-memory repair store.
 *
 * The store owns every repair, part and activity entry for the lifetime of the
 * server process. Seed data is deterministic, and values are cloned on the way
 * in and on the way out so callers can never mutate internal state by accident.
 */

import {
  PRIORITIES,
  REPAIR_STATUSES,
  type Activity,
  type ActivityKind,
  type CreateRepairInput,
  type Priority,
  type Repair,
  type RepairStatus,
  type RepairStoreSnapshot,
  type UpdateRepairInput,
} from "../shared/types";

export interface RepairStore {
  listRepairs(): Repair[];
  getRepair(id: string): Repair | undefined;
  createRepair(input: CreateRepairInput): Repair;
  updateRepair(id: string, patch: UpdateRepairInput): Repair | undefined;
  addPart(id: string, name: string): Repair | undefined;
  togglePart(
    repairId: string,
    partId: string,
    complete: boolean,
  ): Repair | undefined;
  listActivity(): Activity[];
}

/** Thrown when a caller supplies a value the store cannot accept. */
export class RepairInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RepairInputError";
  }
}

const STATUS_LABELS: Record<RepairStatus, string> = {
  backlog: "Backlog",
  scheduled: "Scheduled",
  "in-progress": "In progress",
  completed: "Completed",
};

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const PART_ID_PATTERN = /^part-(\d+)$/;
const REPAIR_ID_PATTERN = /^repair-(\d+)$/;
const ACTIVITY_ID_PATTERN = /^activity-(\d+)$/;

type IdKind = "repair" | "part" | "activity";

interface StoreState {
  repairs: Repair[];
  activity: Activity[];
  counters: Record<IdKind, number>;
  usedIds: Set<string>;
}

export function createRepairStore(snapshot?: RepairStoreSnapshot): RepairStore {
  const source = snapshot ?? seedSnapshot();
  const state: StoreState = {
    repairs: source.repairs.map(clone),
    activity: source.activity
      .map(clone)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
    counters: { repair: 1, part: 1, activity: 1 },
    usedIds: new Set<string>(),
  };

  for (const repair of state.repairs) {
    state.usedIds.add(repair.id);
    for (const part of repair.parts) state.usedIds.add(part.id);
  }
  for (const entry of state.activity) state.usedIds.add(entry.id);

  state.counters.repair = nextCounter(state, "repair");
  state.counters.part = nextCounter(state, "part");
  state.counters.activity = nextCounter(state, "activity");

  return {
    listRepairs: () => state.repairs.map(clone),
    getRepair: (id) => {
      const repair = state.repairs.find((candidate) => candidate.id === id);
      return repair === undefined ? undefined : clone(repair);
    },
    createRepair: (input) => createRepair(state, input),
    updateRepair: (id, patch) => updateRepair(state, id, patch),
    addPart: (id, name) => addPart(state, id, name),
    togglePart: (repairId, partId, complete) =>
      togglePart(state, repairId, partId, complete),
    listActivity: () => state.activity.map(clone),
  };
}

function createRepair(state: StoreState, input: CreateRepairInput): Repair {
  const draft = normalizeCreateInput(input);
  const now = new Date().toISOString();
  const repair: Repair = {
    id: generateId(state, "repair"),
    title: draft.title,
    room: draft.room,
    category: draft.category,
    priority: draft.priority,
    status: draft.status,
    dueDate: draft.dueDate,
    estimatedCost: draft.estimatedCost,
    notes: draft.notes,
    parts: [],
    createdAt: now,
    updatedAt: now,
  };

  state.repairs.push(repair);
  recordActivity(state, {
    repairId: repair.id,
    kind: "created",
    text: `Created repair "${repair.title}".`,
    createdAt: now,
  });

  return clone(repair);
}

function updateRepair(
  state: StoreState,
  id: string,
  patch: UpdateRepairInput,
): Repair | undefined {
  const index = state.repairs.findIndex((candidate) => candidate.id === id);
  if (index === -1) return undefined;

  const current = state.repairs[index];
  const change = normalizeUpdateInput(current, patch);
  if (change.fields.length === 0 && !change.statusChanged)
    return clone(current);

  const now = new Date().toISOString();
  const updated: Repair = { ...current, ...change.values, updatedAt: now };
  state.repairs[index] = updated;

  if (change.fields.length > 0) {
    recordActivity(state, {
      repairId: updated.id,
      kind: "updated",
      text: `Updated ${formatList(change.fields)} on "${updated.title}".`,
      createdAt: now,
    });
  }
  if (change.statusChanged) {
    recordActivity(state, {
      repairId: updated.id,
      kind: "status",
      text: `Moved "${updated.title}" to ${STATUS_LABELS[updated.status]}.`,
      createdAt: now,
    });
  }

  return clone(updated);
}

function addPart(
  state: StoreState,
  repairId: string,
  rawName: string,
): Repair | undefined {
  const repair = state.repairs.find((candidate) => candidate.id === repairId);
  if (repair === undefined) return undefined;

  const name = cleanText(readString(rawName, "part name"));
  if (name.length === 0) {
    throw new RepairInputError("A part name is required.");
  }

  const now = new Date().toISOString();
  repair.parts.push({
    id: generateId(state, "part"),
    name,
    complete: false,
    createdAt: now,
  });
  repair.updatedAt = now;
  recordActivity(state, {
    repairId: repair.id,
    kind: "part",
    text: `Added part "${name}" to "${repair.title}".`,
    createdAt: now,
  });

  return clone(repair);
}

function togglePart(
  state: StoreState,
  repairId: string,
  partId: string,
  complete: boolean,
): Repair | undefined {
  if (typeof complete !== "boolean") {
    throw new RepairInputError('A boolean "complete" value is required.');
  }

  const repair = state.repairs.find((candidate) => candidate.id === repairId);
  if (repair === undefined) return undefined;

  const part = repair.parts.find((candidate) => candidate.id === partId);
  if (part === undefined) return undefined;

  const now = new Date().toISOString();
  part.complete = complete;
  repair.updatedAt = now;
  recordActivity(state, {
    repairId: repair.id,
    kind: "part",
    text: complete
      ? `Checked off "${part.name}" for "${repair.title}".`
      : `Reopened "${part.name}" for "${repair.title}".`,
    createdAt: now,
  });

  return clone(repair);
}

interface RepairChange {
  values: Partial<Repair>;
  fields: string[];
  statusChanged: boolean;
}

/** A create payload after validation, with the status guaranteed to be set. */
type NormalizedDraft = Omit<CreateRepairInput, "status"> & {
  status: RepairStatus;
};

function normalizeCreateInput(input: CreateRepairInput): NormalizedDraft {
  if (typeof input !== "object" || input === null) {
    throw new RepairInputError("A repair draft is required.");
  }

  return {
    title: readTitle(input.title),
    room: readRequiredText(input.room, "room"),
    category: readRequiredText(input.category, "category"),
    priority: readPriority(input.priority),
    status: input.status === undefined ? "backlog" : readStatus(input.status),
    dueDate: normalizeDueDate(input.dueDate),
    estimatedCost: normalizeCost(input.estimatedCost),
    notes: normalizeNotes(input.notes),
  };
}

function normalizeUpdateInput(
  current: Repair,
  patch: UpdateRepairInput,
): RepairChange {
  if (typeof patch !== "object" || patch === null) {
    throw new RepairInputError("A repair update is required.");
  }

  const values: Partial<Repair> = {};
  const fields: string[] = [];

  if (patch.title !== undefined) {
    const title = readTitle(patch.title);
    if (title !== current.title) {
      values.title = title;
      fields.push("title");
    }
  }
  if (patch.room !== undefined) {
    const room = readRequiredText(patch.room, "room");
    if (room !== current.room) {
      values.room = room;
      fields.push("room");
    }
  }
  if (patch.category !== undefined) {
    const category = readRequiredText(patch.category, "category");
    if (category !== current.category) {
      values.category = category;
      fields.push("category");
    }
  }
  if (patch.priority !== undefined) {
    const priority = readPriority(patch.priority);
    if (priority !== current.priority) {
      values.priority = priority;
      fields.push("priority");
    }
  }
  if (patch.dueDate !== undefined) {
    const dueDate = normalizeDueDate(patch.dueDate);
    if (dueDate !== current.dueDate) {
      values.dueDate = dueDate;
      fields.push("due date");
    }
  }
  if (patch.estimatedCost !== undefined) {
    const estimatedCost = normalizeCost(patch.estimatedCost);
    if (estimatedCost !== current.estimatedCost) {
      values.estimatedCost = estimatedCost;
      fields.push("cost estimate");
    }
  }
  if (patch.notes !== undefined) {
    const notes = normalizeNotes(patch.notes);
    if (notes !== current.notes) {
      values.notes = notes;
      fields.push("notes");
    }
  }

  let statusChanged = false;
  if (patch.status !== undefined) {
    const status = readStatus(patch.status);
    if (status !== current.status) {
      values.status = status;
      statusChanged = true;
    }
  }

  return { values, fields, statusChanged };
}

function recordActivity(
  state: StoreState,
  entry: {
    repairId: string | null;
    kind: ActivityKind;
    text: string;
    createdAt: string;
  },
): void {
  state.activity.unshift({
    id: generateId(state, "activity"),
    repairId: entry.repairId,
    kind: entry.kind,
    text: entry.text,
    createdAt: entry.createdAt,
  });
}

function generateId(state: StoreState, kind: IdKind): string {
  let counter = state.counters[kind];
  let id = formatId(kind, counter);
  while (state.usedIds.has(id)) {
    counter += 1;
    id = formatId(kind, counter);
  }
  state.counters[kind] = counter + 1;
  state.usedIds.add(id);
  return id;
}

function formatId(kind: IdKind, counter: number): string {
  return `${kind}-${String(counter).padStart(3, "0")}`;
}

function nextCounter(state: StoreState, kind: IdKind): number {
  const patterns: Record<IdKind, RegExp> = {
    repair: REPAIR_ID_PATTERN,
    part: PART_ID_PATTERN,
    activity: ACTIVITY_ID_PATTERN,
  };

  let highest = 0;
  for (const id of state.usedIds) {
    const match = patterns[kind].exec(id);
    if (match === null) continue;
    highest = Math.max(highest, Number(match[1]));
  }
  return highest + 1;
}

function readTitle(value: unknown): string {
  const title = cleanText(readString(value, "title"));
  if (title.length === 0) {
    throw new RepairInputError("A repair title is required.");
  }
  return title;
}

function readRequiredText(value: unknown, field: string): string {
  const text = cleanText(readString(value, field));
  if (text.length === 0) {
    throw new RepairInputError(`A non-empty "${field}" is required.`);
  }
  return text;
}

function readString(value: unknown, field: string): string {
  if (typeof value !== "string") {
    throw new RepairInputError(`"${field}" must be a string.`);
  }
  return value;
}

function readPriority(value: unknown): Priority {
  if (
    typeof value !== "string" ||
    !(PRIORITIES as readonly string[]).includes(value)
  ) {
    throw new RepairInputError(
      `"priority" must be one of: ${PRIORITIES.join(", ")}.`,
    );
  }
  return value as Priority;
}

function readStatus(value: unknown): RepairStatus {
  if (
    typeof value !== "string" ||
    !(REPAIR_STATUSES as readonly string[]).includes(value)
  ) {
    throw new RepairInputError(
      `"status" must be one of: ${REPAIR_STATUSES.join(", ")}.`,
    );
  }
  return value as RepairStatus;
}

function normalizeDueDate(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string" || !DATE_PATTERN.test(value)) {
    throw new RepairInputError('"dueDate" must be a YYYY-MM-DD date or null.');
  }
  if (!isCalendarDate(value)) {
    throw new RepairInputError(`"${value}" is not a real calendar date.`);
  }
  return value;
}

function isCalendarDate(value: string): boolean {
  const parsed = Date.parse(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed)) return false;
  return new Date(parsed).toISOString().slice(0, 10) === value;
}

function normalizeCost(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new RepairInputError(
      '"estimatedCost" must be a number greater than or equal to zero.',
    );
  }
  return Math.round(value * 100) / 100;
}

function normalizeNotes(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") {
    throw new RepairInputError('"notes" must be a string.');
  }
  return value.trim();
}

function cleanText(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

function formatList(fields: string[]): string {
  if (fields.length === 1) return fields[0];
  return `${fields.slice(0, -1).join(", ")} and ${fields[fields.length - 1]}`;
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function seedSnapshot(): RepairStoreSnapshot {
  return {
    repairs: [
      {
        id: "repair-001",
        title: "Replace kitchen faucet washer",
        room: "Kitchen",
        category: "plumbing",
        priority: "high",
        status: "in-progress",
        dueDate: "2026-09-29",
        estimatedCost: 42.5,
        notes:
          "Drip at the base of the spout gets worse when the tap runs hot.",
        parts: [
          {
            id: "part-001",
            name: "Faucet washer kit",
            complete: true,
            createdAt: "2026-09-19T09:10:00.000Z",
          },
          {
            id: "part-002",
            name: "Plumber's putty",
            complete: false,
            createdAt: "2026-09-19T09:10:00.000Z",
          },
        ],
        createdAt: "2026-09-18T08:20:00.000Z",
        updatedAt: "2026-09-25T17:05:00.000Z",
      },
      {
        id: "repair-002",
        title: "Patch hallway drywall",
        room: "Hallway",
        category: "drywall",
        priority: "medium",
        status: "scheduled",
        dueDate: "2026-10-03",
        estimatedCost: 80,
        notes: "Anchor holes from the old coat rack need filling before paint.",
        parts: [
          {
            id: "part-003",
            name: "Joint compound",
            complete: false,
            createdAt: "2026-09-20T11:30:00.000Z",
          },
          {
            id: "part-004",
            name: "Sandpaper, 120 grit",
            complete: false,
            createdAt: "2026-09-20T11:30:00.000Z",
          },
        ],
        createdAt: "2026-09-19T10:05:00.000Z",
        updatedAt: "2026-09-21T14:30:00.000Z",
      },
      {
        id: "repair-003",
        title: "Swap smoke detector battery",
        room: "Guest room",
        category: "electrical",
        priority: "high",
        status: "backlog",
        dueDate: "2026-09-27",
        estimatedCost: 12,
        notes: "Chirps every night around 2 am and wakes the whole house.",
        parts: [
          {
            id: "part-005",
            name: "9V battery",
            complete: false,
            createdAt: "2026-09-22T08:30:00.000Z",
          },
        ],
        createdAt: "2026-09-22T08:30:00.000Z",
        updatedAt: "2026-09-22T08:30:00.000Z",
      },
      {
        id: "repair-004",
        title: "Service the garage door opener",
        room: "Garage",
        category: "mechanical",
        priority: "low",
        status: "backlog",
        dueDate: "2026-10-17",
        estimatedCost: 65,
        notes: "Chain runs dry and the door shudders on the way down.",
        parts: [
          {
            id: "part-006",
            name: "White lithium grease",
            complete: false,
            createdAt: "2026-09-20T16:45:00.000Z",
          },
        ],
        createdAt: "2026-09-20T16:45:00.000Z",
        updatedAt: "2026-09-20T16:45:00.000Z",
      },
      {
        id: "repair-005",
        title: "Seal the back porch steps",
        room: "Porch",
        category: "exterior",
        priority: "medium",
        status: "completed",
        dueDate: "2026-09-20",
        estimatedCost: 55,
        notes: "Two treads soak up water and stay damp for days after rain.",
        parts: [
          {
            id: "part-007",
            name: "Clear wood sealer",
            complete: true,
            createdAt: "2026-09-15T10:00:00.000Z",
          },
          {
            id: "part-008",
            name: "Foam brush",
            complete: true,
            createdAt: "2026-09-15T10:00:00.000Z",
          },
        ],
        createdAt: "2026-09-14T09:10:00.000Z",
        updatedAt: "2026-09-24T15:20:00.000Z",
      },
      {
        id: "repair-006",
        title: "Unclog the laundry drain",
        room: "Laundry room",
        category: "plumbing",
        priority: "high",
        status: "scheduled",
        dueDate: "2026-09-30",
        estimatedCost: 0,
        notes:
          "Standing water after every wash cycle; drain snake already owned.",
        parts: [
          {
            id: "part-009",
            name: "Drain snake",
            complete: false,
            createdAt: "2026-09-24T07:15:00.000Z",
          },
        ],
        createdAt: "2026-09-24T07:15:00.000Z",
        updatedAt: "2026-09-26T06:40:00.000Z",
      },
    ],
    activity: [
      {
        id: "activity-001",
        repairId: null,
        kind: "created",
        text: "Workspace created with the first six repairs.",
        createdAt: "2026-09-14T09:00:00.000Z",
      },
      {
        id: "activity-002",
        repairId: "repair-005",
        kind: "part",
        text: 'Checked off "Foam brush" for "Seal the back porch steps".',
        createdAt: "2026-09-20T13:40:00.000Z",
      },
      {
        id: "activity-003",
        repairId: "repair-002",
        kind: "updated",
        text: 'Updated notes on "Patch hallway drywall".',
        createdAt: "2026-09-21T14:30:00.000Z",
      },
      {
        id: "activity-004",
        repairId: "repair-003",
        kind: "created",
        text: 'Created repair "Swap smoke detector battery".',
        createdAt: "2026-09-22T08:30:00.000Z",
      },
      {
        id: "activity-005",
        repairId: "repair-001",
        kind: "status",
        text: 'Moved "Replace kitchen faucet washer" to In progress.',
        createdAt: "2026-09-24T18:20:00.000Z",
      },
      {
        id: "activity-006",
        repairId: "repair-005",
        kind: "status",
        text: 'Moved "Seal the back porch steps" to Completed.',
        createdAt: "2026-09-24T15:20:00.000Z",
      },
      {
        id: "activity-007",
        repairId: "repair-001",
        kind: "part",
        text: 'Checked off "Faucet washer kit" for "Replace kitchen faucet washer".',
        createdAt: "2026-09-25T17:05:00.000Z",
      },
      {
        id: "activity-008",
        repairId: "repair-006",
        kind: "created",
        text: 'Created repair "Unclog the laundry drain".',
        createdAt: "2026-09-24T07:15:00.000Z",
      },
      {
        id: "activity-009",
        repairId: "repair-006",
        kind: "status",
        text: 'Moved "Unclog the laundry drain" to Scheduled.',
        createdAt: "2026-09-26T06:40:00.000Z",
      },
    ],
  };
}
