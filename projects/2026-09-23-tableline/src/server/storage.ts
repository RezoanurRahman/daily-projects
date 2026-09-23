import { isDietaryPreference, isDinnerStatus, isRsvpStatus } from "../shared/types.js";
import type {
  Activity,
  CreateDinnerInput,
  CreateGuestInput,
  DashboardStats,
  DietaryPreference,
  Dinner,
  DinnerStatus,
  DinnerTask,
  Guest,
  RsvpStatus,
  UpdateDinnerInput,
  UpdateGuestInput,
  UpdateTaskInput,
} from "../shared/types.js";

/**
 * Deterministic in-memory store for Tableline.
 *
 * Every method that leaves the store hands out deep clones, so callers can
 * never mutate the seed state by accident. Identifiers come from counters and
 * timestamps only move forward, which keeps tests and demos reproducible.
 */

export const PRODUCT_TODAY = "2026-09-23";

export interface DinnerQuery {
  status?: DinnerStatus | "all";
  q?: string;
}

export interface GuestChange {
  guest: Guest;
  dinner: Dinner;
}

export interface TaskChange {
  task: DinnerTask;
  dinner: Dinner;
}

const SEED_DINNERS: Dinner[] = [
  {
    id: "din-1001",
    title: "Harvest Table Supper",
    date: "2026-09-26",
    time: "19:00",
    venue: "The Copper Vine Loft, Riverside",
    host: "Amara Osei",
    theme: "Late-summer harvest, served family style",
    status: "confirmed",
    capacity: 8,
    notes:
      "One long candlelit table. Every guest brings a story from the season, and the loft keeps a coat rail by the stairs.",
    menu: [
      "Charred squash agnolotti",
      "Cider-braised pork shoulder with mustard greens",
      "Plum and thyme galette",
      "Brown butter cornbread",
    ],
    guests: [
      {
        id: "gst-1001",
        name: "Marisol Vega",
        email: "marisol.vega@example.com",
        dietary: "gluten-free",
        dietaryNote: "Celiac, so plated on a separate board.",
        rsvp: "confirmed",
        createdAt: "2026-09-12T10:05:00.000Z",
      },
      {
        id: "gst-1002",
        name: "Devon Clarke",
        email: "devon.clarke@example.com",
        dietary: "none",
        dietaryNote: "",
        rsvp: "confirmed",
        createdAt: "2026-09-12T14:40:00.000Z",
      },
      {
        id: "gst-1003",
        name: "Priya Nair",
        email: "priya.nair@example.com",
        dietary: "vegetarian",
        dietaryNote: "No mushrooms, please.",
        rsvp: "confirmed",
        createdAt: "2026-09-13T09:15:00.000Z",
      },
      {
        id: "gst-1004",
        name: "Tomas Berg",
        email: "tomas.berg@example.com",
        dietary: "none",
        dietaryNote: "",
        rsvp: "invited",
        createdAt: "2026-09-18T17:20:00.000Z",
      },
    ],
    tasks: [
      {
        id: "tsk-1001",
        label: "Confirm the final headcount with the loft",
        done: true,
        dueDate: "2026-09-21",
      },
      {
        id: "tsk-1002",
        label: "Print the seasonal menus",
        done: true,
        dueDate: "2026-09-23",
      },
      {
        id: "tsk-1003",
        label: "Chill the natural wines",
        done: false,
        dueDate: "2026-09-26",
      },
      {
        id: "tsk-1004",
        label: "Send reminder with parking notes",
        done: false,
        dueDate: "2026-09-25",
      },
    ],
    createdAt: "2026-09-10T09:00:00.000Z",
    updatedAt: "2026-09-22T16:20:00.000Z",
  },
  {
    id: "din-1002",
    title: "Night Market Noodle Social",
    date: "2026-10-03",
    time: "18:30",
    venue: "Courtyard Kitchen, Old Wharf",
    host: "Julian Ferrer",
    theme: "Southeast Asian street food, shared bowls",
    status: "planning",
    capacity: 12,
    notes:
      "Two long tables under the string lights. Guests rotate seats between courses to meet everyone.",
    menu: [
      "Lemongrass broth with hand-pulled noodles",
      "Charred cabbage with chili crisp",
      "Mango sticky rice with toasted coconut",
    ],
    guests: [
      {
        id: "gst-1005",
        name: "Hana Kobayashi",
        email: "hana.kobayashi@example.com",
        dietary: "none",
        dietaryNote: "",
        rsvp: "confirmed",
        createdAt: "2026-09-19T12:00:00.000Z",
      },
      {
        id: "gst-1006",
        name: "Rafael Ortiz",
        email: "rafael.ortiz@example.com",
        dietary: "allergy",
        dietaryNote: "Shellfish allergy, no fish sauce at the table.",
        rsvp: "invited",
        createdAt: "2026-09-20T08:30:00.000Z",
      },
      {
        id: "gst-1007",
        name: "Lena Fischer",
        email: "lena.fischer@example.com",
        dietary: "vegan",
        dietaryNote: "Prefers no honey in dressings.",
        rsvp: "declined",
        createdAt: "2026-09-21T15:10:00.000Z",
      },
    ],
    tasks: [
      {
        id: "tsk-1005",
        label: "Book the courtyard for the full evening",
        done: true,
        dueDate: "2026-09-22",
      },
      {
        id: "tsk-1006",
        label: "Source rice noodles from Sunrise Grocer",
        done: false,
        dueDate: "2026-09-30",
      },
      {
        id: "tsk-1007",
        label: "Test the chili crisp recipe",
        done: false,
        dueDate: "2026-09-27",
      },
      {
        id: "tsk-1008",
        label: "Confirm the playlist with the DJ",
        done: false,
        dueDate: "2026-10-01",
      },
    ],
    createdAt: "2026-09-15T11:30:00.000Z",
    updatedAt: "2026-09-22T09:05:00.000Z",
  },
  {
    id: "din-1003",
    title: "Sourdough & Stories",
    date: "2026-09-19",
    time: "19:30",
    venue: "Miller's Hall Bakehouse",
    host: "Nadia Rahman",
    theme: "Slow-fermented breads and braises",
    status: "completed",
    capacity: 10,
    notes:
      "Guests brought starters from their own kitchens and the bakehouse ovens stayed warm until midnight.",
    menu: [
      "Country sourdough",
      "Rye and caraway loaves",
      "Red wine braise with soft polenta",
      "Honeycomb ice cream",
    ],
    guests: [
      {
        id: "gst-1008",
        name: "Owen Mercer",
        email: "owen.mercer@example.com",
        dietary: "none",
        dietaryNote: "",
        rsvp: "confirmed",
        createdAt: "2026-09-05T09:45:00.000Z",
      },
      {
        id: "gst-1009",
        name: "Sofia Duarte",
        email: "sofia.duarte@example.com",
        dietary: "vegetarian",
        dietaryNote: "Happy with the braise swapped for mushrooms.",
        rsvp: "confirmed",
        createdAt: "2026-09-06T16:20:00.000Z",
      },
      {
        id: "gst-1010",
        name: "Kenji Watanabe",
        email: "kenji.watanabe@example.com",
        dietary: "none",
        dietaryNote: "Prefers low-salt plates.",
        rsvp: "confirmed",
        createdAt: "2026-09-07T11:05:00.000Z",
      },
      {
        id: "gst-1011",
        name: "Ingrid Halvorsen",
        email: "ingrid.halvorsen@example.com",
        dietary: "gluten-free",
        dietaryNote: "Sent her regrets but asked for the rye recipe.",
        rsvp: "declined",
        createdAt: "2026-09-08T14:35:00.000Z",
      },
    ],
    tasks: [
      {
        id: "tsk-1009",
        label: "Fire the ovens by 15:00",
        done: true,
        dueDate: "2026-09-19",
      },
      {
        id: "tsk-1010",
        label: "Label the allergy-friendly loaves",
        done: true,
        dueDate: "2026-09-19",
      },
      {
        id: "tsk-1011",
        label: "Return the borrowed dough trough",
        done: false,
        dueDate: "2026-09-24",
      },
    ],
    createdAt: "2026-09-02T08:45:00.000Z",
    updatedAt: "2026-09-20T10:10:00.000Z",
  },
  {
    id: "din-1004",
    title: "Coastal Citrus Table",
    date: "2026-10-10",
    time: "19:15",
    venue: "The Sunroom at Palmetto House",
    host: "Theo Lindqvist",
    theme: "Mediterranean coast: citrus, olive, and charcoal",
    status: "planning",
    capacity: 6,
    notes:
      "A small table with big flavours. Aperitivo on the terrace at 18:45, then dinner in the sunroom.",
    menu: [
      "Charcoal-grilled sea bream",
      "Preserved lemon couscous",
      "Blood orange granita",
      "Warm flatbread",
    ],
    guests: [
      {
        id: "gst-1012",
        name: "Camille Laurent",
        email: "camille.laurent@example.com",
        dietary: "none",
        dietaryNote: "",
        rsvp: "confirmed",
        createdAt: "2026-09-22T10:00:00.000Z",
      },
      {
        id: "gst-1013",
        name: "Bruno Alves",
        email: "bruno.alves@example.com",
        dietary: "vegan",
        dietaryNote: "No dairy in the couscous, please.",
        rsvp: "invited",
        createdAt: "2026-09-22T12:15:00.000Z",
      },
      {
        id: "gst-1014",
        name: "Mira Shah",
        email: "mira.shah@example.com",
        dietary: "allergy",
        dietaryNote: "Tree nuts; carries an epinephrine pen.",
        rsvp: "invited",
        createdAt: "2026-09-23T08:05:00.000Z",
      },
    ],
    tasks: [
      {
        id: "tsk-1012",
        label: "Reserve the bream at the harbour market",
        done: false,
        dueDate: "2026-10-08",
      },
      {
        id: "tsk-1013",
        label: "Confirm the terrace weather plan",
        done: false,
        dueDate: "2026-10-06",
      },
      {
        id: "tsk-1014",
        label: "Ask Camille about wine pairings",
        done: true,
        dueDate: "2026-09-22",
      },
    ],
    createdAt: "2026-09-17T13:25:00.000Z",
    updatedAt: "2026-09-23T08:05:00.000Z",
  },
  {
    id: "din-1005",
    title: "Fire & Fig Anniversary Supper",
    date: "2026-09-30",
    time: "20:00",
    venue: "The Glasshouse at Alder Row",
    host: "Priya and Sam Whitfield",
    theme: "Wood-fired plates and late-summer figs",
    status: "confirmed",
    capacity: 14,
    notes:
      "Our fifth anniversary table. Short toast at 21:00, then dessert and coffee in the garden.",
    menu: [
      "Wood-fired flatbreads",
      "Fig and prosciutto salad",
      "Smoked lamb shoulder",
      "Burnt honey panna cotta",
    ],
    guests: [
      {
        id: "gst-1015",
        name: "Yara Haddad",
        email: "yara.haddad@example.com",
        dietary: "vegetarian",
        dietaryNote: "",
        rsvp: "confirmed",
        createdAt: "2026-09-14T09:30:00.000Z",
      },
      {
        id: "gst-1016",
        name: "Marcus Bell",
        email: "marcus.bell@example.com",
        dietary: "none",
        dietaryNote: "",
        rsvp: "confirmed",
        createdAt: "2026-09-15T10:45:00.000Z",
      },
      {
        id: "gst-1017",
        name: "Anneke de Vries",
        email: "anneke.devries@example.com",
        dietary: "gluten-free",
        dietaryNote: "Avoids wheat-based desserts.",
        rsvp: "confirmed",
        createdAt: "2026-09-16T18:10:00.000Z",
      },
      {
        id: "gst-1018",
        name: "Pedro Salinas",
        email: "pedro.salinas@example.com",
        dietary: "none",
        dietaryNote: "",
        rsvp: "declined",
        createdAt: "2026-09-21T09:20:00.000Z",
      },
    ],
    tasks: [
      {
        id: "tsk-1015",
        label: "Order the anniversary cake",
        done: true,
        dueDate: "2026-09-20",
      },
      {
        id: "tsk-1016",
        label: "Set up the extra garden tables",
        done: false,
        dueDate: "2026-09-29",
      },
      {
        id: "tsk-1017",
        label: "Confirm the toast with Sam's parents",
        done: true,
        dueDate: "2026-09-22",
      },
      {
        id: "tsk-1018",
        label: "Chill the sparkling wine",
        done: false,
        dueDate: "2026-09-30",
      },
    ],
    createdAt: "2026-09-08T10:15:00.000Z",
    updatedAt: "2026-09-22T18:30:00.000Z",
  },
];

const SEED_ACTIVITIES: Activity[] = [
  {
    id: "act-1012",
    dinnerId: "din-1004",
    message: "Mira Shah joined Coastal Citrus Table with a tree-nut allergy note.",
    tone: "neutral",
    createdAt: "2026-09-23T08:05:00.000Z",
  },
  {
    id: "act-1011",
    dinnerId: "din-1005",
    message: "Anniversary cake ordered from Fig & Flour Bakehouse.",
    tone: "positive",
    createdAt: "2026-09-22T18:30:00.000Z",
  },
  {
    id: "act-1010",
    dinnerId: "din-1001",
    message: "Harvest Table Supper moved to confirmed with eight seats held.",
    tone: "positive",
    createdAt: "2026-09-22T16:20:00.000Z",
  },
  {
    id: "act-1009",
    dinnerId: "din-1002",
    message: "Courtyard booked for the full evening of the noodle social.",
    tone: "positive",
    createdAt: "2026-09-22T09:05:00.000Z",
  },
  {
    id: "act-1008",
    dinnerId: "din-1002",
    message: "Lena Fischer can no longer attend Night Market Noodle Social.",
    tone: "warning",
    createdAt: "2026-09-21T15:10:00.000Z",
  },
  {
    id: "act-1007",
    dinnerId: "din-1001",
    message: "Final headcount confirmed with the Copper Vine Loft.",
    tone: "neutral",
    createdAt: "2026-09-21T11:10:00.000Z",
  },
  {
    id: "act-1006",
    dinnerId: "din-1003",
    message: "Sourdough & Stories completed, thank-you notes queued.",
    tone: "positive",
    createdAt: "2026-09-20T10:10:00.000Z",
  },
  {
    id: "act-1005",
    dinnerId: "din-1003",
    message: "Doors opened at Miller's Hall Bakehouse for the bread supper.",
    tone: "neutral",
    createdAt: "2026-09-19T19:30:00.000Z",
  },
  {
    id: "act-1004",
    dinnerId: "din-1001",
    message: "Tomas Berg invited to Harvest Table Supper.",
    tone: "neutral",
    createdAt: "2026-09-18T17:20:00.000Z",
  },
  {
    id: "act-1003",
    dinnerId: "din-1004",
    message: "Coastal Citrus Table added to the calendar for 10 October.",
    tone: "neutral",
    createdAt: "2026-09-17T13:25:00.000Z",
  },
  {
    id: "act-1002",
    dinnerId: "din-1002",
    message: "Night Market Noodle Social added to the calendar for 3 October.",
    tone: "neutral",
    createdAt: "2026-09-15T11:30:00.000Z",
  },
  {
    id: "act-1001",
    dinnerId: "din-1001",
    message: "Harvest Table Supper added to the calendar for 26 September.",
    tone: "neutral",
    createdAt: "2026-09-10T09:00:00.000Z",
  },
];

interface Counters {
  dinner: number;
  guest: number;
  task: number;
  activity: number;
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value === "object" && value !== null) {
    return value as Record<string, unknown>;
  }
  return {};
}

function has(source: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(source, key);
}

function readText(source: Record<string, unknown>, key: string): string {
  const value = source[key];
  return typeof value === "string" ? value.trim() : "";
}

function readNumber(source: Record<string, unknown>, key: string): number | null {
  const value = source[key];
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return null;
}

function readBoolean(source: Record<string, unknown>, key: string): boolean | null {
  const value = source[key];
  return typeof value === "boolean" ? value : null;
}

/** Accepts a list of menu lines, or one string split on newlines/semicolons. */
function readMenu(value: unknown): string[] | null {
  const parts = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/[\n;]+/)
      : null;
  if (parts === null) {
    return null;
  }
  return parts
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter((item) => item !== "");
}

function readStatus(source: Record<string, unknown>): DinnerStatus | null {
  const value = source["status"];
  return isDinnerStatus(value) ? value : null;
}

function readRsvp(source: Record<string, unknown>): RsvpStatus | null {
  const value = source["rsvp"];
  return isRsvpStatus(value) ? value : null;
}

function readDietary(source: Record<string, unknown>): DietaryPreference | null {
  const value = source["dietary"];
  return isDietaryPreference(value) ? value : null;
}

function highestId(items: { id: string }[], prefix: string): number {
  let highest = 1000;
  for (const item of items) {
    const parsed = Number.parseInt(item.id.slice(prefix.length), 10);
    if (Number.isFinite(parsed) && parsed > highest) {
      highest = parsed;
    }
  }
  return highest;
}

function compareDinners(left: Dinner, right: Dinner): number {
  if (left.date !== right.date) {
    return left.date < right.date ? -1 : 1;
  }
  if (left.time !== right.time) {
    return left.time < right.time ? -1 : 1;
  }
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

function compareActivities(left: Activity, right: Activity): number {
  if (left.createdAt !== right.createdAt) {
    return left.createdAt < right.createdAt ? 1 : -1;
  }
  return left.id < right.id ? 1 : left.id > right.id ? -1 : 0;
}

export class TablelineStore {
  private dinners: Dinner[] = [];
  private activities: Activity[] = [];
  private counters: Counters = {
    dinner: 1000,
    guest: 1000,
    task: 1000,
    activity: 1000,
  };
  private lastTimestamp = 0;

  constructor(seed = true) {
    this.reset(seed);
  }

  /** Restores the deterministic seed data and rewinds the id counters. */
  reset(seed = true): void {
    this.dinners = seed ? clone(SEED_DINNERS) : [];
    this.activities = seed ? clone(SEED_ACTIVITIES) : [];
    this.counters = {
      dinner: highestId(this.dinners, "din-"),
      guest: highestId(
        this.dinners.flatMap((dinner) => dinner.guests),
        "gst-",
      ),
      task: highestId(
        this.dinners.flatMap((dinner) => dinner.tasks),
        "tsk-",
      ),
      activity: highestId(this.activities, "act-"),
    };
    this.lastTimestamp = 0;
  }

  listDinners(query: DinnerQuery = {}): Dinner[] {
    const status = query.status ?? "all";
    const needle = (query.q ?? "").trim().toLowerCase();
    return this.dinners
      .filter((dinner) => status === "all" || dinner.status === status)
      .filter((dinner) => needle === "" || matchesQuery(dinner, needle))
      .sort(compareDinners)
      .map((dinner) => clone(dinner));
  }

  getDinner(id: string): Dinner | undefined {
    const dinner = this.dinners.find((candidate) => candidate.id === id);
    return dinner ? clone(dinner) : undefined;
  }

  createDinner(input: CreateDinnerInput): Dinner {
    const raw = asRecord(input);
    const at = this.now();
    const dinner: Dinner = {
      id: this.nextId("din", "dinner"),
      title: readText(raw, "title"),
      date: readText(raw, "date"),
      time: readText(raw, "time"),
      venue: readText(raw, "venue"),
      host: readText(raw, "host"),
      theme: readText(raw, "theme"),
      status: readStatus(raw) ?? "planning",
      capacity: readNumber(raw, "capacity") ?? 0,
      notes: readText(raw, "notes"),
      menu: readMenu(raw["menu"]) ?? [],
      guests: [],
      tasks: [],
      createdAt: at,
      updatedAt: at,
    };
    this.dinners.push(dinner);
    this.recordActivity(dinner.id, `Created ${dinner.title} for ${dinner.date}.`, "neutral", at);
    return clone(dinner);
  }

  updateDinner(id: string, input: UpdateDinnerInput): Dinner | undefined {
    const dinner = this.dinners.find((candidate) => candidate.id === id);
    if (!dinner) {
      return undefined;
    }
    const raw = asRecord(input);
    const at = this.now();
    let detailsChanged = false;
    let statusChanged = false;

    if (has(raw, "title") && readText(raw, "title") !== "") {
      dinner.title = readText(raw, "title");
      detailsChanged = true;
    }
    if (has(raw, "date") && readText(raw, "date") !== "") {
      dinner.date = readText(raw, "date");
      detailsChanged = true;
    }
    if (has(raw, "time") && readText(raw, "time") !== "") {
      dinner.time = readText(raw, "time");
      detailsChanged = true;
    }
    if (has(raw, "venue") && readText(raw, "venue") !== "") {
      dinner.venue = readText(raw, "venue");
      detailsChanged = true;
    }
    if (has(raw, "host") && readText(raw, "host") !== "") {
      dinner.host = readText(raw, "host");
      detailsChanged = true;
    }
    if (has(raw, "theme")) {
      dinner.theme = readText(raw, "theme");
      detailsChanged = true;
    }
    if (has(raw, "notes")) {
      dinner.notes = readText(raw, "notes");
      detailsChanged = true;
    }
    const menu = readMenu(raw["menu"]);
    if (has(raw, "menu") && menu !== null) {
      dinner.menu = menu;
      detailsChanged = true;
    }
    const capacity = readNumber(raw, "capacity");
    if (has(raw, "capacity") && capacity !== null && capacity >= 0) {
      dinner.capacity = Math.round(capacity);
      detailsChanged = true;
    }
    const status = readStatus(raw);
    if (status !== null && status !== dinner.status) {
      dinner.status = status;
      statusChanged = true;
    }

    if (detailsChanged || statusChanged) {
      dinner.updatedAt = at;
      if (statusChanged) {
        this.recordActivity(
          dinner.id,
          `Moved ${dinner.title} to ${dinner.status}.`,
          dinner.status === "planning" ? "warning" : "positive",
          at,
        );
      }
      if (detailsChanged) {
        this.recordActivity(dinner.id, `Updated the details for ${dinner.title}.`, "neutral", at);
      }
    }
    return clone(dinner);
  }

  addGuest(dinnerId: string, input: CreateGuestInput): GuestChange | undefined {
    const dinner = this.dinners.find((candidate) => candidate.id === dinnerId);
    if (!dinner) {
      return undefined;
    }
    const raw = asRecord(input);
    const at = this.now();
    const guest: Guest = {
      id: this.nextId("gst", "guest"),
      name: readText(raw, "name"),
      email: readText(raw, "email"),
      dietary: readDietary(raw) ?? "none",
      dietaryNote: readText(raw, "dietaryNote"),
      rsvp: readRsvp(raw) ?? "invited",
      createdAt: at,
    };
    dinner.guests.push(guest);
    dinner.updatedAt = at;
    this.recordActivity(
      dinner.id,
      `Added ${guest.name} to ${dinner.title}.`,
      guest.rsvp === "confirmed" ? "positive" : "neutral",
      at,
    );
    return { guest: clone(guest), dinner: clone(dinner) };
  }

  updateGuest(dinnerId: string, guestId: string, input: UpdateGuestInput): GuestChange | undefined {
    const dinner = this.dinners.find((candidate) => candidate.id === dinnerId);
    if (!dinner) {
      return undefined;
    }
    const guest = dinner.guests.find((candidate) => candidate.id === guestId);
    if (!guest) {
      return undefined;
    }
    const raw = asRecord(input);
    const at = this.now();
    const previousRsvp = guest.rsvp;
    let changed = false;

    if (has(raw, "name") && readText(raw, "name") !== "") {
      guest.name = readText(raw, "name");
      changed = true;
    }
    if (has(raw, "email")) {
      guest.email = readText(raw, "email");
      changed = true;
    }
    const dietary = readDietary(raw);
    if (dietary !== null && dietary !== guest.dietary) {
      guest.dietary = dietary;
      changed = true;
    }
    if (has(raw, "dietaryNote")) {
      guest.dietaryNote = readText(raw, "dietaryNote");
      changed = true;
    }
    const rsvp = readRsvp(raw);
    if (rsvp !== null && rsvp !== guest.rsvp) {
      guest.rsvp = rsvp;
      changed = true;
    }

    if (changed) {
      dinner.updatedAt = at;
      const tone =
        guest.rsvp === "confirmed" ? "positive" : guest.rsvp === "declined" ? "warning" : "neutral";
      const message =
        guest.rsvp !== previousRsvp
          ? `${guest.name} is now ${guest.rsvp} for ${dinner.title}.`
          : `Updated the guest details for ${guest.name} on ${dinner.title}.`;
      this.recordActivity(dinner.id, message, tone, at);
    }
    return { guest: clone(guest), dinner: clone(dinner) };
  }

  updateTask(dinnerId: string, taskId: string, input: UpdateTaskInput): TaskChange | undefined {
    const dinner = this.dinners.find((candidate) => candidate.id === dinnerId);
    if (!dinner) {
      return undefined;
    }
    const task = dinner.tasks.find((candidate) => candidate.id === taskId);
    if (!task) {
      return undefined;
    }
    const raw = asRecord(input);
    const at = this.now();
    const wasDone = task.done;
    let changed = false;

    if (has(raw, "label") && readText(raw, "label") !== "") {
      task.label = readText(raw, "label");
      changed = true;
    }
    const done = readBoolean(raw, "done");
    if (done !== null && done !== task.done) {
      task.done = done;
      changed = true;
    }
    if (has(raw, "dueDate")) {
      const dueDate = raw["dueDate"];
      if (dueDate === null) {
        task.dueDate = null;
        changed = true;
      } else if (readText(raw, "dueDate") !== "") {
        task.dueDate = readText(raw, "dueDate");
        changed = true;
      }
    }

    if (changed) {
      dinner.updatedAt = at;
      if (task.done !== wasDone) {
        this.recordActivity(
          dinner.id,
          task.done
            ? `Completed "${task.label}" for ${dinner.title}.`
            : `Reopened "${task.label}" for ${dinner.title}.`,
          task.done ? "positive" : "warning",
          at,
        );
      } else {
        this.recordActivity(
          dinner.id,
          `Updated "${task.label}" for ${dinner.title}.`,
          "neutral",
          at,
        );
      }
    }
    return { task: clone(task), dinner: clone(dinner) };
  }

  listActivities(limit?: number): Activity[] {
    const sorted = [...this.activities].sort(compareActivities);
    const capped =
      typeof limit === "number" && Number.isFinite(limit) && limit > 0
        ? sorted.slice(0, Math.floor(limit))
        : sorted;
    return capped.map((activity) => clone(activity));
  }

  getDashboardStats(): DashboardStats {
    const guests = this.dinners.flatMap((dinner) => dinner.guests);
    const tasks = this.dinners.flatMap((dinner) => dinner.tasks);
    return {
      dinnerCount: this.dinners.length,
      upcomingCount: this.dinners.filter(
        (dinner) => dinner.status !== "completed" && dinner.date >= PRODUCT_TODAY,
      ).length,
      confirmedSeats: guests.filter((guest) => guest.rsvp === "confirmed").length,
      openTasks: tasks.filter((task) => !task.done).length,
      dietaryFlags: guests.filter((guest) => guest.dietary !== "none").length,
    };
  }

  private nextId(prefix: string, key: keyof Counters): string {
    this.counters[key] += 1;
    return `${prefix}-${this.counters[key]}`;
  }

  private now(): string {
    const wallClock = Date.now();
    this.lastTimestamp = Math.max(wallClock, this.lastTimestamp + 1000);
    return new Date(this.lastTimestamp).toISOString();
  }

  private recordActivity(
    dinnerId: string,
    message: string,
    tone: Activity["tone"],
    at: string,
  ): void {
    this.activities.push({
      id: this.nextId("act", "activity"),
      dinnerId,
      message,
      tone,
      createdAt: at,
    });
  }
}

export function createStore(seed = true): TablelineStore {
  return new TablelineStore(seed);
}

function matchesQuery(dinner: Dinner, needle: string): boolean {
  const haystack = [
    dinner.title,
    dinner.theme,
    dinner.venue,
    dinner.host,
    dinner.status,
    dinner.date,
    dinner.notes,
    dinner.menu.join(" "),
    dinner.guests.map((guest) => guest.name).join(" "),
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(needle);
}
