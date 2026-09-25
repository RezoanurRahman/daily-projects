import {
  isShiftStatus,
  type Activity,
  type ActivityKind,
  type Shift,
  type ShiftDraft,
  type ShiftFilter,
  type ShiftStatus,
  type Summary,
  type Volunteer,
} from "./types.js";

/**
 * The demo workspace is pinned to a single day so seeded data, derived statuses,
 * and summaries stay deterministic regardless of wall-clock time.
 */
export const WORKSPACE_TODAY = "2026-09-25";

/** Mutations are timestamped from a fixed clock, one minute apart. */
const MUTATION_CLOCK_START = Date.parse("2026-09-25T09:00:00.000Z");
const MINUTE_MS = 60_000;

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const MONTH_LABELS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

type VolunteerSeed = Omit<Volunteer, "shifts" | "hours">;

const SEED_VOLUNTEERS: VolunteerSeed[] = [
  {
    id: "vol-001",
    name: "Maya Thompson",
    initials: "MT",
    role: "Shift lead",
    color: "#2563eb",
    availability: "Weekday mornings and alternate Saturdays",
  },
  {
    id: "vol-002",
    name: "Andre Silva",
    initials: "AS",
    role: "Kitchen coordinator",
    color: "#059669",
    availability: "Friday and Saturday evenings",
  },
  {
    id: "vol-003",
    name: "Priya Raman",
    initials: "PR",
    role: "Front-of-house guide",
    color: "#d97706",
    availability: "Tuesday to Thursday afternoons",
  },
  {
    id: "vol-004",
    name: "Noah Kim",
    initials: "NK",
    role: "Delivery driver",
    color: "#7c3aed",
    availability: "Early mornings, flexible at weekends",
  },
  {
    id: "vol-005",
    name: "Dana Whitfield",
    initials: "DW",
    role: "Pantry packer",
    color: "#db2777",
    availability: "Saturday mornings",
  },
  {
    id: "vol-006",
    name: "Luis Ortega",
    initials: "LO",
    role: "Setup crew",
    color: "#0891b2",
    availability: "First and third Fridays, on call",
  },
];

const SEED_SHIFTS: Shift[] = [
  {
    id: "shift-001",
    title: "Community pantry restock",
    date: "2026-09-25",
    startTime: "09:00",
    endTime: "12:00",
    location: "Meadowbrook Community Hall",
    needed: 3,
    notes: "Delivery arrives at 08:45. Bring the blue trolley up first.",
    status: "in-progress",
    assignments: [
      {
        volunteerId: "vol-001",
        assignedAt: "2026-09-24T16:12:00.000Z",
        checkedIn: true,
      },
      {
        volunteerId: "vol-003",
        assignedAt: "2026-09-24T16:20:00.000Z",
        checkedIn: true,
      },
    ],
    createdAt: "2026-09-15T09:12:00.000Z",
  },
  {
    id: "shift-002",
    title: "Friday supper service",
    date: "2026-09-25",
    startTime: "17:30",
    endTime: "21:00",
    location: "St. Anne's Kitchen",
    needed: 4,
    notes: "Doors open at 18:00; roughly 60 guests expected.",
    status: "open",
    assignments: [
      {
        volunteerId: "vol-002",
        assignedAt: "2026-09-21T10:02:00.000Z",
        checkedIn: false,
      },
      {
        volunteerId: "vol-005",
        assignedAt: "2026-09-21T10:30:00.000Z",
        checkedIn: false,
      },
    ],
    createdAt: "2026-09-14T15:30:00.000Z",
  },
  {
    id: "shift-003",
    title: "Weekend food drive",
    date: "2026-09-26",
    startTime: "10:00",
    endTime: "14:00",
    location: "Riverside Market Square",
    needed: 2,
    notes: "Tables, gazebo, and collection tins live in the lock-up.",
    status: "covered",
    assignments: [
      {
        volunteerId: "vol-004",
        assignedAt: "2026-09-22T08:15:00.000Z",
        checkedIn: false,
      },
      {
        volunteerId: "vol-006",
        assignedAt: "2026-09-22T09:05:00.000Z",
        checkedIn: false,
      },
    ],
    createdAt: "2026-09-16T11:40:00.000Z",
  },
  {
    id: "shift-004",
    title: "Home delivery route",
    date: "2026-09-28",
    startTime: "08:00",
    endTime: "11:30",
    location: "Dispatch yard, Bay 2",
    needed: 2,
    notes: "Route B covers nine households; the fuel card is in the office.",
    status: "open",
    assignments: [],
    createdAt: "2026-09-17T13:05:00.000Z",
  },
  {
    id: "shift-005",
    title: "New volunteer orientation",
    date: "2026-09-30",
    startTime: "18:00",
    endTime: "19:30",
    location: "Meadowbrook Community Hall, Room 2",
    needed: 2,
    notes: "Walk through the handbook and pair newcomers with a buddy.",
    status: "covered",
    assignments: [
      {
        volunteerId: "vol-001",
        assignedAt: "2026-09-19T17:20:00.000Z",
        checkedIn: false,
      },
      {
        volunteerId: "vol-003",
        assignedAt: "2026-09-19T17:44:00.000Z",
        checkedIn: false,
      },
    ],
    createdAt: "2026-09-18T10:00:00.000Z",
  },
  {
    id: "shift-006",
    title: "Saturday breakfast club",
    date: "2026-10-03",
    startTime: "07:30",
    endTime: "11:00",
    location: "St. Anne's Kitchen",
    needed: 3,
    notes: "Bacon baps for 45; two servers on the hatch.",
    status: "covered",
    assignments: [
      {
        volunteerId: "vol-002",
        assignedAt: "2026-09-22T10:05:00.000Z",
        checkedIn: false,
      },
      {
        volunteerId: "vol-005",
        assignedAt: "2026-09-22T09:15:00.000Z",
        checkedIn: false,
      },
      {
        volunteerId: "vol-006",
        assignedAt: "2026-09-23T08:40:00.000Z",
        checkedIn: false,
      },
    ],
    createdAt: "2026-09-20T09:30:00.000Z",
  },
  {
    id: "shift-007",
    title: "Garden harvest morning",
    date: "2026-10-06",
    startTime: "09:30",
    endTime: "12:30",
    location: "Allotment plot 14",
    needed: 4,
    notes: "Bring gloves; the compost delivery lands at 10:00.",
    status: "open",
    assignments: [
      {
        volunteerId: "vol-004",
        assignedAt: "2026-09-24T07:50:00.000Z",
        checkedIn: false,
      },
    ],
    createdAt: "2026-09-21T14:10:00.000Z",
  },
  {
    id: "shift-008",
    title: "Monthly stocktake",
    date: "2026-09-23",
    startTime: "14:00",
    endTime: "17:00",
    location: "Meadowbrook storeroom",
    needed: 2,
    notes: "Count dry goods and log anything below the reorder line.",
    status: "complete",
    assignments: [
      {
        volunteerId: "vol-001",
        assignedAt: "2026-09-19T09:00:00.000Z",
        checkedIn: true,
      },
      {
        volunteerId: "vol-002",
        assignedAt: "2026-09-19T09:20:00.000Z",
        checkedIn: true,
      },
    ],
    createdAt: "2026-09-10T08:45:00.000Z",
  },
  {
    id: "shift-009",
    title: "Community craft afternoon",
    date: "2026-10-10",
    startTime: "13:00",
    endTime: "16:00",
    location: "Riverside Library Annexe",
    needed: 2,
    notes: "The materials cupboard code is on the noticeboard.",
    status: "open",
    assignments: [
      {
        volunteerId: "vol-003",
        assignedAt: "2026-09-24T18:05:00.000Z",
        checkedIn: false,
      },
    ],
    createdAt: "2026-09-23T12:15:00.000Z",
  },
];

const SEED_ACTIVITY: Activity[] = [
  {
    id: "act-001",
    kind: "shift-created",
    message: "Monthly stocktake added for 23 Sep 2026, 14:00 to 17:00.",
    createdAt: "2026-09-10T08:45:00.000Z",
  },
  {
    id: "act-002",
    kind: "shift-created",
    message: "Friday supper service added for 25 Sep 2026, 17:30 to 21:00.",
    createdAt: "2026-09-14T15:30:00.000Z",
  },
  {
    id: "act-003",
    kind: "shift-created",
    message: "Community pantry restock added for 25 Sep 2026, 09:00 to 12:00.",
    createdAt: "2026-09-15T09:12:00.000Z",
  },
  {
    id: "act-004",
    kind: "volunteer-assigned",
    message: "Maya Thompson joined Monthly stocktake.",
    createdAt: "2026-09-19T09:00:00.000Z",
  },
  {
    id: "act-005",
    kind: "volunteer-assigned",
    message: "Andre Silva joined Monthly stocktake.",
    createdAt: "2026-09-19T09:20:00.000Z",
  },
  {
    id: "act-006",
    kind: "volunteer-assigned",
    message: "Andre Silva joined Friday supper service.",
    createdAt: "2026-09-21T10:02:00.000Z",
  },
  {
    id: "act-007",
    kind: "volunteer-assigned",
    message: "Dana Whitfield joined Friday supper service.",
    createdAt: "2026-09-21T10:30:00.000Z",
  },
  {
    id: "act-008",
    kind: "volunteer-assigned",
    message: "Noah Kim joined Weekend food drive.",
    createdAt: "2026-09-22T08:15:00.000Z",
  },
  {
    id: "act-009",
    kind: "volunteer-assigned",
    message: "Luis Ortega joined Weekend food drive.",
    createdAt: "2026-09-22T09:05:00.000Z",
  },
  {
    id: "act-010",
    kind: "volunteer-checked-in",
    message: "Maya Thompson checked in for Monthly stocktake.",
    createdAt: "2026-09-23T13:52:00.000Z",
  },
  {
    id: "act-011",
    kind: "status-updated",
    message: "Monthly stocktake moved to complete.",
    createdAt: "2026-09-23T16:40:00.000Z",
  },
  {
    id: "act-012",
    kind: "volunteer-assigned",
    message: "Priya Raman joined Community pantry restock.",
    createdAt: "2026-09-24T16:20:00.000Z",
  },
  {
    id: "act-013",
    kind: "status-updated",
    message: "Community pantry restock moved to in-progress.",
    createdAt: "2026-09-25T07:45:00.000Z",
  },
  {
    id: "act-014",
    kind: "volunteer-checked-in",
    message: "Maya Thompson checked in for Community pantry restock.",
    createdAt: "2026-09-25T08:02:00.000Z",
  },
];

/**
 * Statuses a shift may move to next. `complete` is final; `open` and `covered`
 * are otherwise driven by how many volunteers are assigned.
 */
const ALLOWED_STATUS_TRANSITIONS: Record<ShiftStatus, readonly ShiftStatus[]> =
  {
    open: ["covered", "in-progress", "complete"],
    covered: ["open", "in-progress", "complete"],
    "in-progress": ["covered", "complete"],
    complete: [],
  };

export interface StoreOptions {
  /** Overrides the workspace "today" used for summary maths. */
  today?: string;
}

/** Domain error carrying the HTTP status the route layer should send. */
export class StoreError extends Error {
  readonly statusCode: 400 | 404 | 409;

  constructor(statusCode: 400 | 404 | 409, message: string) {
    super(message);
    this.name = "StoreError";
    this.statusCode = statusCode;
  }
}

/**
 * Deterministic in-memory workspace. Every list method returns copies, so
 * callers can never mutate stored state by accident.
 */
export class ShiftwellStore {
  private readonly shifts: Shift[];
  private readonly volunteers: VolunteerSeed[];
  private readonly activity: Activity[];
  private readonly today: string;
  private shiftSequence: number;
  private activitySequence: number;
  private clockTick: number;

  constructor(options: StoreOptions = {}) {
    this.today = options.today ?? WORKSPACE_TODAY;
    this.shifts = SEED_SHIFTS.map((shift) => normalizeShift(shift));
    this.volunteers = SEED_VOLUNTEERS.map((volunteer) => ({ ...volunteer }));
    this.activity = SEED_ACTIVITY.map((entry) => ({ ...entry }));
    this.shiftSequence = SEED_SHIFTS.length;
    this.activitySequence = SEED_ACTIVITY.length;
    this.clockTick = 0;
  }

  listShifts(filter: ShiftFilter = {}): Shift[] {
    const status = filter.status ?? "all";
    const search = filter.search?.trim().toLowerCase() ?? "";
    return this.shifts
      .filter((shift) => status === "all" || shift.status === status)
      .filter((shift) => search === "" || matchesSearch(shift, search))
      .sort(compareShifts)
      .map(cloneShift);
  }

  getShift(id: string): Shift | undefined {
    const shift = this.shifts.find((candidate) => candidate.id === id);
    return shift ? cloneShift(shift) : undefined;
  }

  getSummary(): Summary {
    const upcoming = this.listShifts().filter(
      (shift) => shift.date >= this.today && shift.status !== "complete",
    );
    const openShifts = this.shifts.filter(
      (shift) => shift.status === "open",
    ).length;
    const active = this.shifts.filter((shift) => shift.status !== "complete");
    const needed = active.reduce((total, shift) => total + shift.needed, 0);
    const filled = active.reduce(
      (total, shift) =>
        total + Math.min(shift.assignments.length, shift.needed),
      0,
    );
    const nextShift = upcoming.length > 0 ? upcoming[0] : undefined;

    return {
      upcomingShifts: upcoming.length,
      openShifts,
      volunteers: this.volunteers.length,
      coveragePercent: needed === 0 ? 100 : Math.round((filled / needed) * 100),
      nextShift: nextShift ? cloneShift(nextShift) : null,
    };
  }

  listVolunteers(): Volunteer[] {
    return this.volunteers.map((volunteer) => {
      const assigned = this.shifts.filter((shift) =>
        shift.assignments.some(
          (assignment) => assignment.volunteerId === volunteer.id,
        ),
      );
      const hours = assigned.reduce(
        (total, shift) => total + shiftHours(shift),
        0,
      );
      return {
        ...volunteer,
        shifts: assigned.length,
        hours: Math.round(hours * 10) / 10,
      };
    });
  }

  listActivity(): Activity[] {
    return [...this.activity]
      .sort((left, right) => {
        if (left.createdAt !== right.createdAt) {
          return left.createdAt < right.createdAt ? 1 : -1;
        }
        return right.id.localeCompare(left.id);
      })
      .map((entry) => ({ ...entry }));
  }

  createShift(draft: ShiftDraft): Shift {
    const title = readRequiredText(draft.title, "title");
    const date = readDate(draft.date);
    const startTime = readTime(draft.startTime, "startTime");
    const endTime = readTime(draft.endTime, "endTime");
    const location = readRequiredText(draft.location, "location");
    const needed = readNeeded(draft.needed);
    const notes = readOptionalText(draft.notes);
    if (toMinutes(endTime) <= toMinutes(startTime)) {
      throw new StoreError(400, "endTime must be later than startTime.");
    }

    const shift: Shift = {
      id: this.nextShiftId(),
      title,
      date,
      startTime,
      endTime,
      location,
      needed,
      notes,
      status: "open",
      assignments: [],
      createdAt: this.nextTimestamp(),
    };
    this.shifts.push(shift);
    this.pushActivity(
      "shift-created",
      `${title} added for ${formatDate(date)}, ${startTime} to ${endTime}.`,
    );
    return cloneShift(shift);
  }

  updateShiftStatus(id: string, status: unknown): Shift {
    const shift = this.findShiftOrThrow(id);
    if (!isShiftStatus(status)) {
      throw new StoreError(
        400,
        `status must be one of open, covered, in-progress, complete.`,
      );
    }
    if (shift.status === status) {
      return cloneShift(shift);
    }

    const allowed = ALLOWED_STATUS_TRANSITIONS[shift.status];
    if (!allowed.includes(status)) {
      const hint =
        allowed.length === 0
          ? `${shift.title} is complete and cannot move again.`
          : `Allowed next statuses: ${allowed.join(", ")}.`;
      throw new StoreError(
        400,
        `Cannot move a shift from ${shift.status} to ${status}. ${hint}`,
      );
    }

    shift.status = status;
    this.pushActivity("status-updated", `${shift.title} moved to ${status}.`);
    return cloneShift(shift);
  }

  assignVolunteer(shiftId: string, volunteerId: string): Shift {
    const shift = this.findShiftOrThrow(shiftId);
    const volunteer = this.volunteers.find(
      (candidate) => candidate.id === volunteerId,
    );
    if (!volunteer) {
      throw new StoreError(404, `Volunteer ${volunteerId} was not found.`);
    }
    if (shift.status === "complete") {
      throw new StoreError(
        409,
        `${shift.title} is complete; reopen it before adding volunteers.`,
      );
    }
    if (
      shift.assignments.some(
        (assignment) => assignment.volunteerId === volunteerId,
      )
    ) {
      throw new StoreError(
        409,
        `${volunteer.name} is already assigned to ${shift.title}.`,
      );
    }
    if (shift.assignments.length >= shift.needed) {
      throw new StoreError(
        409,
        `${shift.title} is fully staffed with ${shift.needed} volunteer(s).`,
      );
    }

    shift.assignments.push({
      volunteerId,
      assignedAt: this.nextTimestamp(),
      checkedIn: false,
    });
    shift.status = deriveStatus(shift);
    this.pushActivity(
      "volunteer-assigned",
      `${volunteer.name} joined ${shift.title}.`,
    );
    return cloneShift(shift);
  }

  removeAssignment(shiftId: string, volunteerId: string): Shift {
    const shift = this.findShiftOrThrow(shiftId);
    const index = shift.assignments.findIndex(
      (assignment) => assignment.volunteerId === volunteerId,
    );
    if (index === -1) {
      throw new StoreError(
        404,
        `No assignment for ${volunteerId} on ${shift.title}.`,
      );
    }
    const volunteer = this.volunteers.find(
      (candidate) => candidate.id === volunteerId,
    );
    shift.assignments.splice(index, 1);
    shift.status = deriveStatus(shift);
    this.pushActivity(
      "volunteer-removed",
      `${volunteer ? volunteer.name : volunteerId} left ${shift.title}.`,
    );
    return cloneShift(shift);
  }

  checkInAssignment(
    shiftId: string,
    volunteerId: string,
    checkedIn = true,
  ): Shift {
    const shift = this.findShiftOrThrow(shiftId);
    const assignment = shift.assignments.find(
      (candidate) => candidate.volunteerId === volunteerId,
    );
    if (!assignment) {
      throw new StoreError(
        404,
        `No assignment for ${volunteerId} on ${shift.title}.`,
      );
    }
    if (assignment.checkedIn === checkedIn) {
      return cloneShift(shift);
    }

    assignment.checkedIn = checkedIn;
    const volunteer = this.volunteers.find(
      (candidate) => candidate.id === volunteerId,
    );
    this.pushActivity(
      "volunteer-checked-in",
      `${volunteer ? volunteer.name : volunteerId} ${
        checkedIn ? "checked in for" : "checked out of"
      } ${shift.title}.`,
    );
    return cloneShift(shift);
  }

  private findShiftOrThrow(id: string): Shift {
    const shift = this.shifts.find((candidate) => candidate.id === id);
    if (!shift) {
      throw new StoreError(404, `Shift ${id} was not found.`);
    }
    return shift;
  }

  private nextShiftId(): string {
    this.shiftSequence += 1;
    return `shift-${padSequence(this.shiftSequence)}`;
  }

  private nextActivityId(): string {
    this.activitySequence += 1;
    return `act-${padSequence(this.activitySequence)}`;
  }

  private nextTimestamp(): string {
    this.clockTick += 1;
    return new Date(
      MUTATION_CLOCK_START + this.clockTick * MINUTE_MS,
    ).toISOString();
  }

  private pushActivity(kind: ActivityKind, message: string): void {
    this.activity.unshift({
      id: this.nextActivityId(),
      kind,
      message,
      createdAt: this.nextTimestamp(),
    });
  }
}

export function createStore(options: StoreOptions = {}): ShiftwellStore {
  return new ShiftwellStore(options);
}

function deriveStatus(shift: Shift): ShiftStatus {
  if (shift.status === "in-progress" || shift.status === "complete") {
    return shift.status;
  }
  return shift.assignments.length >= shift.needed ? "covered" : "open";
}

function normalizeShift(shift: Shift): Shift {
  return { ...cloneShift(shift), status: deriveStatus(shift) };
}

function cloneShift(shift: Shift): Shift {
  return {
    ...shift,
    assignments: shift.assignments.map((assignment) => ({ ...assignment })),
  };
}

function compareShifts(left: Shift, right: Shift): number {
  if (left.date !== right.date) {
    return left.date < right.date ? -1 : 1;
  }
  if (left.startTime !== right.startTime) {
    return left.startTime < right.startTime ? -1 : 1;
  }
  return left.id.localeCompare(right.id);
}

function matchesSearch(shift: Shift, search: string): boolean {
  const haystack = [shift.title, shift.location, shift.notes]
    .join(" ")
    .toLowerCase();
  return haystack.includes(search);
}

function shiftHours(shift: Shift): number {
  const minutes = toMinutes(shift.endTime) - toMinutes(shift.startTime);
  if (!Number.isFinite(minutes) || minutes <= 0) {
    return 0;
  }
  return Math.round((minutes / 60) * 10) / 10;
}

function toMinutes(time: string): number {
  const [hours, minutes] = time.split(":");
  return Number(hours ?? 0) * 60 + Number(minutes ?? 0);
}

function padSequence(value: number): string {
  return String(value).padStart(3, "0");
}

function readRequiredText(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new StoreError(
      400,
      `${field} is required and must be a non-empty string.`,
    );
  }
  return value.trim();
}

function readOptionalText(value: unknown): string {
  if (value === undefined || value === null) {
    return "";
  }
  if (typeof value !== "string") {
    throw new StoreError(400, "notes must be a string when provided.");
  }
  return value.trim();
}

function readDate(value: unknown): string {
  if (typeof value !== "string" || !DATE_PATTERN.test(value.trim())) {
    throw new StoreError(400, "date must use the YYYY-MM-DD format.");
  }
  const date = value.trim();
  const parsed = new Date(`${date}T00:00:00.000Z`);
  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== date
  ) {
    throw new StoreError(400, `${date} is not a real calendar date.`);
  }
  return date;
}

function readTime(value: unknown, field: string): string {
  if (typeof value !== "string" || !TIME_PATTERN.test(value.trim())) {
    throw new StoreError(400, `${field} must use the HH:MM 24-hour format.`);
  }
  return value.trim();
}

function readNeeded(value: unknown): number {
  const needed =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value.trim())
        : Number.NaN;
  if (!Number.isInteger(needed) || needed < 1) {
    throw new StoreError(400, "needed must be a whole number of 1 or more.");
  }
  return needed;
}

function formatDate(date: string): string {
  const [year = "", month = "", day = ""] = date.split("-");
  const label = MONTH_LABELS[Number(month) - 1];
  if (!label || day === "") {
    return date;
  }
  return `${Number(day)} ${label} ${year}`;
}
