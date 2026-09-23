/**
 * Tableline — a local-first supper-club dashboard in Mithril 2.
 *
 * One typed controller owns every piece of state; the components below are
 * plain functions that read from it. All rendering goes through Mithril
 * values, so guest names, notes, and menu lines are never injected as HTML.
 */
import m from "mithril";
import {
  DIETARY_PREFERENCES,
  DINNER_STATUSES,
  RSVP_STATUSES,
  isDietaryPreference,
  isRsvpStatus,
} from "../shared/types.js";
import type {
  Activity,
  CreateDinnerInput,
  DashboardStats,
  DietaryPreference,
  Dinner,
  DinnerStatus,
  DinnerTask,
  Guest,
  RsvpStatus,
} from "../shared/types.js";
import { createTablelineApi, errorMessage, type DinnerQuery, type TablelineApi } from "./api.js";
import "./styles.css";

/* -------------------------------------------------------------------------- */
/* Constants and labels                                                       */
/* -------------------------------------------------------------------------- */

const SEARCH_DEBOUNCE_MS = 280;
const TOAST_TIMEOUT_MS = 5200;
const TOAST_ERROR_TIMEOUT_MS = 9000;
const RECENT_ACTIVITY_LIMIT = 5;
const ACTIVITY_FETCH_LIMIT = 120;
const SKELETON_CARDS = 4;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

type TabId = "overview" | "dinners" | "activity";
type StatusFilter = DinnerStatus | "all";
type ToastTone = "success" | "error";

interface TabDefinition {
  readonly id: TabId;
  readonly label: string;
}

const TABS: readonly TabDefinition[] = [
  { id: "overview", label: "Overview" },
  { id: "dinners", label: "Dinners" },
  { id: "activity", label: "Activity" },
];

const DINNER_STATUS_LABELS: Record<DinnerStatus, string> = {
  planning: "Planning",
  confirmed: "Confirmed",
  completed: "Completed",
};

const RSVP_LABELS: Record<RsvpStatus, string> = {
  invited: "Invited",
  confirmed: "Confirmed",
  declined: "Declined",
};

const DIETARY_LABELS: Record<DietaryPreference, string> = {
  none: "No restrictions",
  vegetarian: "Vegetarian",
  vegan: "Vegan",
  "gluten-free": "Gluten-free",
  allergy: "Allergy",
};

const STATUS_FILTERS: readonly { readonly value: StatusFilter; readonly label: string }[] = [
  { value: "all", label: "All" },
  ...DINNER_STATUSES.map((status) => ({ value: status, label: DINNER_STATUS_LABELS[status] })),
];

/* -------------------------------------------------------------------------- */
/* Formatting helpers                                                         */
/* -------------------------------------------------------------------------- */

const FULL_DATE_FORMAT = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const MEDIUM_DATE_FORMAT = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const WEEKDAY_FORMAT = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" });
const DAY_FORMAT = new Intl.DateTimeFormat("en-GB", { day: "numeric", timeZone: "UTC" });
const MONTH_FORMAT = new Intl.DateTimeFormat("en-GB", { month: "short", timeZone: "UTC" });
const STAMP_FORMAT = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});
const TIME_OF_DAY_FORMAT = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

function todayIso(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

/** Parses a calendar date without timezone drift; `null` when it is not real. */
function parseIsoDate(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (match === null) {
    return null;
  }
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  return date.toISOString().slice(0, 10) === value.trim() ? date : null;
}

function formatDinnerDate(iso: string): string {
  const date = parseIsoDate(iso);
  return date === null ? "Date to be confirmed" : FULL_DATE_FORMAT.format(date);
}

function formatDinnerDateShort(iso: string): string {
  const date = parseIsoDate(iso);
  return date === null ? "No date" : MEDIUM_DATE_FORMAT.format(date);
}

function formatClock(time: string): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (match === null) {
    return time.trim() === "" ? "Time to confirm" : time.trim();
  }
  const hours = Number(match[1]);
  const suffix = hours >= 12 ? "pm" : "am";
  const display = hours % 12 === 0 ? 12 : hours % 12;
  return `${display}:${match[2]} ${suffix}`;
}

function formatTimestamp(iso: string): string {
  if (iso.trim() === "") {
    return "Unknown";
  }
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : STAMP_FORMAT.format(date);
}

function formatTimeOfDay(date: Date): string {
  return TIME_OF_DAY_FORMAT.format(date);
}

function plural(count: number, singular: string, pluralForm?: string): string {
  return `${count} ${count === 1 ? singular : (pluralForm ?? `${singular}s`)}`;
}

function relativeDayLabel(iso: string, today: string): string {
  const target = parseIsoDate(iso);
  const base = parseIsoDate(today);
  if (target === null || base === null) {
    return "";
  }
  const days = Math.round((target.getTime() - base.getTime()) / 86_400_000);
  if (days === 0) {
    return "Today";
  }
  if (days === 1) {
    return "Tomorrow";
  }
  if (days === -1) {
    return "Yesterday";
  }
  return days > 1 ? `In ${days} days` : `${Math.abs(days)} days ago`;
}

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) {
    return "Good morning";
  }
  if (hour < 18) {
    return "Good afternoon";
  }
  return "Good evening";
}

/* -------------------------------------------------------------------------- */
/* Domain helpers                                                             */
/* -------------------------------------------------------------------------- */

function statusLabel(status: DinnerStatus): string {
  return DINNER_STATUS_LABELS[status];
}

function statusBadgeClass(status: DinnerStatus): string {
  switch (status) {
    case "confirmed":
      return "badge-confirmed";
    case "completed":
      return "badge-completed";
    default:
      return "badge-planning";
  }
}

function rsvpLabel(rsvp: RsvpStatus): string {
  return RSVP_LABELS[rsvp];
}

function dietaryLabel(dietary: DietaryPreference): string {
  return DIETARY_LABELS[dietary];
}

function dietaryBadgeClass(dietary: DietaryPreference): string {
  if (dietary === "none") {
    return "badge-quiet";
  }
  return dietary === "allergy" ? "badge-alert" : "badge-sage";
}

function confirmedGuestCount(dinner: Dinner): number {
  return dinner.guests.filter((guest) => guest.rsvp === "confirmed").length;
}

function dietaryFlagCount(dinner: Dinner): number {
  return dinner.guests.filter((guest) => guest.dietary !== "none").length;
}

function doneTaskCount(dinner: Dinner): number {
  return dinner.tasks.filter((task) => task.done).length;
}

function percentOf(value: number, total: number): number {
  if (total <= 0) {
    return 0;
  }
  return Math.max(0, Math.min(100, Math.round((value / total) * 100)));
}

function seatLabel(dinner: Dinner): string {
  const confirmed = confirmedGuestCount(dinner);
  if (dinner.capacity === 0) {
    return `${plural(confirmed, "seat")} confirmed · no limit set`;
  }
  return `${confirmed} of ${dinner.capacity} seats confirmed`;
}

function compareDinners(left: Dinner, right: Dinner): number {
  if (left.date !== right.date) {
    return left.date < right.date ? -1 : 1;
  }
  if (left.time !== right.time) {
    return left.time < right.time ? -1 : 1;
  }
  return left.title.localeCompare(right.title);
}

function sortDinners(dinners: Dinner[]): Dinner[] {
  return [...dinners].sort(compareDinners);
}

function nextUpcomingDinner(dinners: Dinner[], today: string): Dinner | null {
  const upcoming = sortDinners(
    dinners.filter((dinner) => dinner.status !== "completed" && dinner.date >= today),
  );
  return upcoming.length === 0 ? null : upcoming[0];
}

function groupActivities(
  activities: Activity[],
): readonly { readonly key: string; readonly items: Activity[] }[] {
  const groups: { key: string; items: Activity[] }[] = [];
  for (const activity of activities) {
    const key = activity.createdAt.slice(0, 10);
    const last = groups[groups.length - 1];
    if (last !== undefined && last.key === key) {
      last.items.push(activity);
    } else {
      groups.push({ key, items: [activity] });
    }
  }
  return groups;
}

function formatActivityDay(dayKey: string): string {
  const today = todayIso();
  if (dayKey === today) {
    return "Today";
  }
  const date = parseIsoDate(dayKey);
  if (date === null) {
    return "Earlier";
  }
  return FULL_DATE_FORMAT.format(date);
}

function focusElement(id: string): void {
  const element = document.getElementById(id);
  if (element instanceof HTMLElement) {
    element.focus();
  }
}

function inputValue(event: Event): string {
  const target = event.target;
  if (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  ) {
    return target.value;
  }
  return "";
}

function checkboxValue(event: Event): boolean {
  const target = event.target;
  return target instanceof HTMLInputElement ? target.checked : false;
}

function menuLines(value: string): string[] {
  return value
    .split(/[\n;]+/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

/* -------------------------------------------------------------------------- */
/* Controller                                                                 */
/* -------------------------------------------------------------------------- */

interface Toast {
  readonly id: number;
  readonly tone: ToastTone;
  readonly message: string;
}

interface GuestDraft {
  name: string;
  email: string;
  dietary: DietaryPreference;
  dietaryNote: string;
  rsvp: RsvpStatus;
}

interface GuestErrors {
  name: string;
  email: string;
}

interface CreateDinnerDraft {
  title: string;
  date: string;
  time: string;
  venue: string;
  host: string;
  capacity: string;
  theme: string;
  notes: string;
  menu: string;
}

type CreateField = keyof CreateDinnerDraft;

const CREATE_FIELD_ORDER: readonly CreateField[] = [
  "title",
  "date",
  "time",
  "venue",
  "host",
  "capacity",
  "theme",
  "notes",
  "menu",
];

interface ControllerState {
  tab: TabId;
  status: StatusFilter;
  searchDraft: string;
  query: string;
  dinners: Dinner[];
  allDinners: Dinner[];
  dinnersLoading: boolean;
  dinnersError: string | null;
  stats: DashboardStats | null;
  statsLoading: boolean;
  statsError: string | null;
  activities: Activity[];
  activitiesLoading: boolean;
  activitiesError: string | null;
  selectedId: string | null;
  detail: Dinner | null;
  detailLoading: boolean;
  detailError: string | null;
  statusSaving: boolean;
  rsvpBusyId: string | null;
  taskBusyId: string | null;
  guestDraft: GuestDraft;
  guestErrors: GuestErrors;
  guestSubmitting: boolean;
  createOpen: boolean;
  createDraft: CreateDinnerDraft;
  createErrors: Partial<Record<CreateField, string>>;
  createError: string | null;
  creating: boolean;
  toasts: Toast[];
  lastSynced: Date | null;
}

function emptyCreateDraft(): CreateDinnerDraft {
  return {
    title: "",
    date: todayIso(),
    time: "19:00",
    venue: "",
    host: "",
    capacity: "",
    theme: "",
    notes: "",
    menu: "",
  };
}

function emptyGuestDraft(): GuestDraft {
  return { name: "", email: "", dietary: "none", dietaryNote: "", rsvp: "invited" };
}

function emptyGuestErrors(): GuestErrors {
  return { name: "", email: "" };
}

function validateCreateDraft(draft: CreateDinnerDraft): Partial<Record<CreateField, string>> {
  const errors: Partial<Record<CreateField, string>> = {};

  const title = draft.title.trim();
  if (title === "") {
    errors.title = "Give the dinner a title.";
  } else if (title.length > 160) {
    errors.title = "Keep the title to 160 characters or fewer.";
  }

  const date = draft.date.trim();
  if (date === "") {
    errors.date = "Choose a date.";
  } else if (!DATE_PATTERN.test(date) || parseIsoDate(date) === null) {
    errors.date = "Use a real date in YYYY-MM-DD form.";
  }

  const time = draft.time.trim();
  if (time === "") {
    errors.time = "Pick a start time.";
  } else if (!TIME_PATTERN.test(time)) {
    errors.time = "Use 24-hour time, like 19:30.";
  }

  const venue = draft.venue.trim();
  if (venue === "") {
    errors.venue = "Add the venue or address.";
  } else if (venue.length > 160) {
    errors.venue = "Keep the venue to 160 characters or fewer.";
  }

  const host = draft.host.trim();
  if (host === "") {
    errors.host = "Who is hosting?";
  } else if (host.length > 120) {
    errors.host = "Keep the host name to 120 characters or fewer.";
  }

  const capacity = draft.capacity.trim();
  if (capacity === "") {
    errors.capacity = "Set the seat count — use 0 for no limit.";
  } else {
    const parsed = Number(capacity);
    if (!Number.isInteger(parsed)) {
      errors.capacity = "Capacity must be a whole number.";
    } else if (parsed < 0) {
      errors.capacity = "Capacity cannot be negative.";
    } else if (parsed > 500) {
      errors.capacity = "Keep capacity to 500 seats or fewer.";
    }
  }

  if (draft.theme.trim().length > 160) {
    errors.theme = "Keep the theme to 160 characters or fewer.";
  }

  if (draft.notes.trim().length > 2000) {
    errors.notes = "Keep notes to 2000 characters or fewer.";
  }

  const menu = menuLines(draft.menu);
  if (menu.length > 40) {
    errors.menu = "Keep the menu to 40 items or fewer.";
  } else if (menu.some((line) => line.length > 200)) {
    errors.menu = "Each menu item must be 200 characters or fewer.";
  }

  return errors;
}

class TablelineController {
  readonly state: ControllerState;

  private readonly api: TablelineApi;
  private searchTimer: number | null = null;
  private dinnersToken = 0;
  private detailToken = 0;
  private toastId = 0;

  constructor(api: TablelineApi) {
    this.api = api;
    this.state = {
      tab: "overview",
      status: "all",
      searchDraft: "",
      query: "",
      dinners: [],
      allDinners: [],
      dinnersLoading: true,
      dinnersError: null,
      stats: null,
      statsLoading: true,
      statsError: null,
      activities: [],
      activitiesLoading: true,
      activitiesError: null,
      selectedId: null,
      detail: null,
      detailLoading: false,
      detailError: null,
      statusSaving: false,
      rsvpBusyId: null,
      taskBusyId: null,
      guestDraft: emptyGuestDraft(),
      guestErrors: emptyGuestErrors(),
      guestSubmitting: false,
      createOpen: false,
      createDraft: emptyCreateDraft(),
      createErrors: {},
      createError: null,
      creating: false,
      toasts: [],
      lastSynced: null,
    };
    void this.refreshAll();
  }

  /* ---------------------------------------------------------------- reads */

  async refreshAll(): Promise<void> {
    const pending: Promise<void>[] = [this.loadDinners(), this.loadStats(), this.loadActivities()];
    if (this.state.selectedId !== null) {
      pending.push(this.loadDetail(this.state.selectedId));
    }
    await Promise.all(pending);
  }

  async loadDinners(): Promise<void> {
    const token = ++this.dinnersToken;
    this.state.dinnersLoading = true;
    this.state.dinnersError = null;
    this.redraw();
    const query: DinnerQuery = { status: this.state.status, q: this.state.query };
    try {
      const dinners = await this.api.listDinners(query);
      if (token !== this.dinnersToken) {
        return;
      }
      this.state.dinners = dinners;
      const unfiltered =
        this.state.status === "all" && this.state.query === ""
          ? dinners
          : await this.api.listDinners();
      if (token !== this.dinnersToken) {
        return;
      }
      this.state.allDinners = unfiltered;
      this.state.lastSynced = new Date();
    } catch (error) {
      if (token !== this.dinnersToken) {
        return;
      }
      this.state.dinnersError = errorMessage(error);
    } finally {
      if (token === this.dinnersToken) {
        this.state.dinnersLoading = false;
        this.redraw();
      }
    }
  }

  async loadStats(): Promise<void> {
    this.state.statsLoading = true;
    this.redraw();
    try {
      this.state.stats = await this.api.getDashboard();
      this.state.statsError = null;
    } catch (error) {
      this.state.statsError = errorMessage(error);
    } finally {
      this.state.statsLoading = false;
      this.redraw();
    }
  }

  async loadActivities(): Promise<void> {
    this.state.activitiesLoading = true;
    this.redraw();
    try {
      this.state.activities = await this.api.listActivities({ limit: ACTIVITY_FETCH_LIMIT });
      this.state.activitiesError = null;
    } catch (error) {
      this.state.activitiesError = errorMessage(error);
    } finally {
      this.state.activitiesLoading = false;
      this.redraw();
    }
  }

  async loadDetail(id: string): Promise<void> {
    const token = ++this.detailToken;
    this.state.detailLoading = true;
    this.redraw();
    try {
      const dinner = await this.api.getDinner(id);
      if (token !== this.detailToken || this.state.selectedId !== id) {
        return;
      }
      this.state.detail = dinner;
      this.state.detailError = null;
    } catch (error) {
      if (token !== this.detailToken || this.state.selectedId !== id) {
        return;
      }
      this.state.detailError = errorMessage(error);
    } finally {
      if (token === this.detailToken) {
        this.state.detailLoading = false;
        this.redraw();
      }
    }
  }

  /* ------------------------------------------------------------ navigation */

  setTab(tab: TabId): void {
    if (this.state.tab === tab) {
      return;
    }
    this.state.tab = tab;
    this.redraw();
  }

  setStatusFilter(status: StatusFilter): void {
    if (this.state.status === status) {
      return;
    }
    this.state.status = status;
    void this.loadDinners();
    this.redraw();
  }

  setSearchDraft(value: string): void {
    this.state.searchDraft = value;
    if (this.searchTimer !== null) {
      window.clearTimeout(this.searchTimer);
    }
    this.searchTimer = window.setTimeout(() => {
      this.searchTimer = null;
      this.applySearch(value);
    }, SEARCH_DEBOUNCE_MS);
    this.redraw();
  }

  commitSearch(): void {
    if (this.searchTimer !== null) {
      window.clearTimeout(this.searchTimer);
      this.searchTimer = null;
    }
    this.applySearch(this.state.searchDraft);
  }

  clearSearch(): void {
    this.state.searchDraft = "";
    this.commitSearch();
  }

  private applySearch(value: string): void {
    const next = value.trim();
    if (next === this.state.query) {
      return;
    }
    this.state.query = next;
    void this.loadDinners();
    this.redraw();
  }

  /* ---------------------------------------------------------------- detail */

  openDetail(id: string): void {
    if (this.state.selectedId !== id) {
      this.state.detail = null;
      this.state.guestDraft = emptyGuestDraft();
      this.state.guestErrors = emptyGuestErrors();
    }
    this.state.selectedId = id;
    this.state.detailError = null;
    void this.loadDetail(id);
    this.redraw();
  }

  closeDetail(): void {
    this.detailToken += 1;
    this.state.selectedId = null;
    this.state.detail = null;
    this.state.detailLoading = false;
    this.state.detailError = null;
    this.redraw();
  }

  async setDinnerStatus(status: DinnerStatus): Promise<void> {
    const dinner = this.state.detail;
    if (dinner === null || dinner.status === status || this.state.statusSaving) {
      return;
    }
    this.state.statusSaving = true;
    this.redraw();
    try {
      const updated = await this.api.updateDinner(dinner.id, { status });
      this.applyDinner(updated);
      this.pushToast(
        `"${updated.title}" is now ${statusLabel(updated.status).toLowerCase()}.`,
        "success",
      );
      await this.refreshAll();
    } catch (error) {
      this.pushToast(errorMessage(error), "error");
    } finally {
      this.state.statusSaving = false;
      this.redraw();
    }
  }

  async setRsvp(guestId: string, rsvp: RsvpStatus): Promise<void> {
    const dinner = this.state.detail;
    if (dinner === null || this.state.rsvpBusyId !== null) {
      return;
    }
    const guest = dinner.guests.find((candidate) => candidate.id === guestId);
    if (guest === undefined || guest.rsvp === rsvp) {
      return;
    }
    this.state.rsvpBusyId = guestId;
    this.redraw();
    try {
      const change = await this.api.updateGuest(dinner.id, guestId, { rsvp });
      this.applyDinner(change.dinner);
      this.pushToast(
        `${change.guest.name} is now ${RSVP_LABELS[change.guest.rsvp].toLowerCase()}.`,
        "success",
      );
      await this.refreshAll();
    } catch (error) {
      this.pushToast(errorMessage(error), "error");
    } finally {
      this.state.rsvpBusyId = null;
      this.redraw();
    }
  }

  async toggleTask(taskId: string, done: boolean): Promise<void> {
    const dinner = this.state.detail;
    if (dinner === null || this.state.taskBusyId !== null) {
      return;
    }
    const task = dinner.tasks.find((candidate) => candidate.id === taskId);
    if (task === undefined || task.done === done) {
      return;
    }
    this.state.taskBusyId = taskId;
    this.redraw();
    try {
      const change = await this.api.updateTask(dinner.id, taskId, { done });
      this.applyDinner(change.dinner);
      this.pushToast(
        done ? `Completed "${change.task.label}".` : `Reopened "${change.task.label}".`,
        "success",
      );
      await this.refreshAll();
    } catch (error) {
      this.pushToast(errorMessage(error), "error");
    } finally {
      this.state.taskBusyId = null;
      this.redraw();
    }
  }

  updateGuestDraft(patch: Partial<GuestDraft>): void {
    this.state.guestDraft = { ...this.state.guestDraft, ...patch };
    this.redraw();
  }

  async addGuest(): Promise<void> {
    const dinner = this.state.detail;
    if (dinner === null || this.state.guestSubmitting) {
      return;
    }
    const draft = this.state.guestDraft;
    const name = draft.name.trim();
    const email = draft.email.trim();
    const errors: GuestErrors = { name: "", email: "" };
    if (name === "") {
      errors.name = "Add the guest's name.";
    } else if (name.length > 120) {
      errors.name = "Keep the name to 120 characters or fewer.";
    }
    if (email !== "" && !EMAIL_PATTERN.test(email)) {
      errors.email = "Use an email like name@example.com.";
    }
    this.state.guestErrors = errors;
    if (errors.name !== "" || errors.email !== "") {
      focusElement("guest-name");
      this.redraw();
      return;
    }
    this.state.guestSubmitting = true;
    this.redraw();
    try {
      const change = await this.api.addGuest(dinner.id, {
        name,
        email,
        dietary: draft.dietary,
        dietaryNote: draft.dietaryNote.trim(),
        rsvp: draft.rsvp,
      });
      this.applyDinner(change.dinner);
      this.state.guestDraft = { ...emptyGuestDraft(), dietary: draft.dietary, rsvp: draft.rsvp };
      this.state.guestErrors = emptyGuestErrors();
      this.pushToast(`${change.guest.name} joined "${change.dinner.title}".`, "success");
      await this.refreshAll();
    } catch (error) {
      this.pushToast(errorMessage(error), "error");
    } finally {
      this.state.guestSubmitting = false;
      this.redraw();
    }
  }

  /* ---------------------------------------------------------------- create */

  openCreate(): void {
    this.state.createOpen = true;
    this.state.createError = null;
    this.redraw();
  }

  closeCreate(): void {
    this.state.createOpen = false;
    this.state.createErrors = {};
    this.state.createError = null;
    this.redraw();
  }

  updateCreateDraft(patch: Partial<CreateDinnerDraft>): void {
    this.state.createDraft = { ...this.state.createDraft, ...patch };
    this.redraw();
  }

  async submitCreateDinner(): Promise<void> {
    if (this.state.creating) {
      return;
    }
    const draft = this.state.createDraft;
    const errors = validateCreateDraft(draft);
    this.state.createErrors = errors;
    if (Object.keys(errors).length > 0) {
      this.state.createError = "Check the highlighted fields and try again.";
      const firstInvalid = CREATE_FIELD_ORDER.find((field) => errors[field] !== undefined);
      if (firstInvalid !== undefined) {
        focusElement(`create-${firstInvalid}`);
      }
      this.redraw();
      return;
    }
    this.state.createError = null;
    this.state.creating = true;
    this.redraw();
    const input: CreateDinnerInput = {
      title: draft.title.trim(),
      date: draft.date.trim(),
      time: draft.time.trim(),
      venue: draft.venue.trim(),
      host: draft.host.trim(),
      capacity: Number(draft.capacity.trim()),
      theme: draft.theme.trim(),
      notes: draft.notes.trim(),
      menu: menuLines(draft.menu),
    };
    try {
      const dinner = await this.api.createDinner(input);
      this.state.createOpen = false;
      this.state.createDraft = emptyCreateDraft();
      this.state.createErrors = {};
      this.state.selectedId = dinner.id;
      this.state.detail = dinner;
      this.state.detailError = null;
      this.pushToast(`"${dinner.title}" is on the calendar.`, "success");
      await this.refreshAll();
    } catch (error) {
      this.state.createError = errorMessage(error);
      this.pushToast(errorMessage(error), "error");
    } finally {
      this.state.creating = false;
      this.redraw();
    }
  }

  /* ----------------------------------------------------------------- misc */

  dinnerTitle(id: string): string {
    const match =
      this.state.allDinners.find((dinner) => dinner.id === id) ??
      this.state.dinners.find((dinner) => dinner.id === id);
    return match === undefined ? "Dinner" : match.title;
  }

  activitiesFor(dinnerId: string): Activity[] {
    return this.state.activities.filter((activity) => activity.dinnerId === dinnerId);
  }

  pushToast(message: string, tone: ToastTone): void {
    const id = ++this.toastId;
    this.state.toasts = [...this.state.toasts, { id, tone, message }].slice(-3);
    window.setTimeout(
      () => this.dismissToast(id),
      tone === "error" ? TOAST_ERROR_TIMEOUT_MS : TOAST_TIMEOUT_MS,
    );
    this.redraw();
  }

  dismissToast(id: number): void {
    const next = this.state.toasts.filter((toast) => toast.id !== id);
    if (next.length === this.state.toasts.length) {
      return;
    }
    this.state.toasts = next;
    this.redraw();
  }

  private applyDinner(dinner: Dinner): void {
    if (this.state.selectedId === dinner.id) {
      this.state.detail = dinner;
    }
    const replace = (item: Dinner): Dinner => (item.id === dinner.id ? dinner : item);
    this.state.dinners = this.state.dinners.map(replace);
    this.state.allDinners = this.state.allDinners.map(replace);
  }

  private redraw(): void {
    m.redraw();
  }
}

/* -------------------------------------------------------------------------- */
/* Small shared pieces                                                        */
/* -------------------------------------------------------------------------- */

type IconName =
  | "alert"
  | "arrow"
  | "back"
  | "calendar"
  | "check"
  | "clock"
  | "close"
  | "leaf"
  | "pin"
  | "plus"
  | "refresh"
  | "search"
  | "seats"
  | "spark"
  | "user";

const ICON_PATHS: Record<IconName, readonly string[]> = {
  alert: [
    "M12 9v4",
    "M12 17h.01",
    "M10.3 3.9 2.9 17.1A2 2 0 0 0 4.6 20h14.8a2 2 0 0 0 1.7-2.9L13.7 3.9a2 2 0 0 0-3.4 0Z",
  ],
  arrow: ["m9 6 6 6-6 6"],
  back: ["m15 6-6 6 6 6"],
  calendar: [
    "M7 3v3",
    "M17 3v3",
    "M4 9h16",
    "M6 5h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z",
  ],
  check: ["m5 12.5 4.5 4.5L19 7.5"],
  clock: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z", "M12 7.5V12l3 2"],
  close: ["m6 6 12 12", "m18 6-12 12"],
  leaf: [
    "M12 20.5c0-6 4-10 8.5-10 0 6-4 10-8.5 10Z",
    "M12 20.5c0-4.5-3-7.5-7-7.5 0 4.5 3 7.5 7 7.5Z",
    "M12 20.5V12",
  ],
  pin: [
    "M12 21s6.5-5.8 6.5-11a6.5 6.5 0 1 0-13 0C5.5 15.2 12 21 12 21Z",
    "M12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z",
  ],
  plus: ["M12 5v14", "M5 12h14"],
  refresh: ["M20.5 12a8.5 8.5 0 1 1-2.5-6", "M20.5 4.5V10h-5.5"],
  search: ["M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Z", "m20 20-3.6-3.6"],
  seats: [
    "M9 11.5a3.25 3.25 0 1 0 0-6.5 3.25 3.25 0 0 0 0 6.5Z",
    "M3.5 20a5.5 5.5 0 0 1 11 0",
    "M16 11a3 3 0 1 0-2-5.2",
    "M16.5 20a5.4 5.4 0 0 0-1.6-3.9A5.4 5.4 0 0 1 20.5 20",
  ],
  spark: ["M12 3.5 13.7 9l5.5 1.7L13.7 12.4 12 18l-1.7-5.6L4.8 10.7 10.3 9 12 3.5Z"],
  user: ["M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z", "M19.5 20a7.5 7.5 0 0 0-15 0"],
};

function icon(name: IconName): m.Children {
  return m(
    "svg",
    {
      class: "icon",
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "1.7",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
      focusable: "false",
    },
    ICON_PATHS[name].map((path, index) => m("path", { d: path, key: index })),
  );
}

function brandMark(): m.Children {
  return m(
    "svg",
    {
      class: "brand-mark",
      viewBox: "0 0 32 32",
      "aria-hidden": "true",
      focusable: "false",
    },
    [
      m("circle", {
        cx: "16",
        cy: "16",
        r: "11",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "2",
      }),
      m("path", {
        d: "M5 16h22",
        stroke: "currentColor",
        "stroke-width": "2",
        "stroke-linecap": "round",
      }),
    ],
  );
}

function statusBadge(status: DinnerStatus): m.Children {
  return m("span", { class: `badge ${statusBadgeClass(status)}` }, statusLabel(status));
}

function progressBar(label: string, percent: number, detail: string): m.Children {
  return m("div", { class: "meter" }, [
    m("p", { class: "meter-label" }, [
      m("span", { class: "meter-name" }, label),
      m("strong", detail),
    ]),
    m(
      "div",
      {
        class: "progress",
        role: "progressbar",
        "aria-label": label,
        "aria-valuenow": String(percent),
        "aria-valuemin": "0",
        "aria-valuemax": "100",
      },
      m("span", { class: "progress-fill", style: { width: `${percent}%` } }),
    ),
  ]);
}

/* -------------------------------------------------------------------------- */
/* Form fields                                                                */
/* -------------------------------------------------------------------------- */

interface BaseFieldOptions {
  id: string;
  label: string;
  value: string;
  onInput: (value: string) => void;
  hint?: string;
  error?: string;
  required?: boolean;
  fullWidth?: boolean;
}

interface TextFieldOptions extends BaseFieldOptions {
  type?: "text" | "date" | "time" | "number" | "email";
  placeholder?: string;
  maxLength?: number;
  autocomplete?: string;
  inputMode?: "text" | "numeric" | "email";
  min?: string;
  max?: string;
  step?: string;
}

interface TextAreaFieldOptions extends BaseFieldOptions {
  rows?: number;
  placeholder?: string;
  maxLength?: number;
}

interface SelectFieldOptions extends BaseFieldOptions {
  choices: readonly { readonly value: string; readonly label: string }[];
}

function describedBy(options: BaseFieldOptions): string | undefined {
  const ids: string[] = [];
  if (options.hint !== undefined) {
    ids.push(`${options.id}-hint`);
  }
  if (options.error !== undefined) {
    ids.push(`${options.id}-error`);
  }
  return ids.length === 0 ? undefined : ids.join(" ");
}

function field(options: BaseFieldOptions, control: m.Children): m.Children {
  return m("div", { class: `field${options.fullWidth === true ? " field-full" : ""}` }, [
    m("label", { class: "field-label", for: options.id }, [
      options.label,
      options.required === true
        ? m("span", { class: "field-required", "aria-hidden": "true" }, " *")
        : null,
    ]),
    control,
    options.hint === undefined
      ? null
      : m("p", { class: "field-hint", id: `${options.id}-hint` }, options.hint),
    options.error === undefined
      ? null
      : m("p", { class: "field-error", id: `${options.id}-error` }, options.error),
  ]);
}

function textField(options: TextFieldOptions): m.Children {
  return field(
    options,
    m("input", {
      id: options.id,
      class: "input",
      type: options.type ?? "text",
      value: options.value,
      placeholder: options.placeholder,
      autocomplete: options.autocomplete ?? "off",
      maxlength: options.maxLength,
      inputmode: options.inputMode,
      min: options.min,
      max: options.max,
      step: options.step,
      "aria-required": options.required === true ? "true" : undefined,
      "aria-invalid": options.error === undefined ? undefined : "true",
      "aria-describedby": describedBy(options),
      oninput: (event: Event) => options.onInput(inputValue(event)),
    }),
  );
}

function textAreaField(options: TextAreaFieldOptions): m.Children {
  return field(
    options,
    m("textarea", {
      id: options.id,
      class: "input textarea",
      value: options.value,
      rows: options.rows ?? 3,
      placeholder: options.placeholder,
      maxlength: options.maxLength,
      "aria-required": options.required === true ? "true" : undefined,
      "aria-invalid": options.error === undefined ? undefined : "true",
      "aria-describedby": describedBy(options),
      oninput: (event: Event) => options.onInput(inputValue(event)),
    }),
  );
}

function selectField(options: SelectFieldOptions): m.Children {
  return field(
    options,
    m(
      "select",
      {
        id: options.id,
        class: "input select",
        value: options.value,
        "aria-required": options.required === true ? "true" : undefined,
        "aria-invalid": options.error === undefined ? undefined : "true",
        "aria-describedby": describedBy(options),
        onchange: (event: Event) => options.onInput(inputValue(event)),
      },
      options.choices.map((choice) =>
        m("option", { value: choice.value, key: choice.value }, choice.label),
      ),
    ),
  );
}

/* -------------------------------------------------------------------------- */
/* States                                                                     */
/* -------------------------------------------------------------------------- */

function skeletonCards(count: number, variant: "grid" | "list"): m.Children {
  return m(
    "div",
    { class: `dinner-grid dinner-grid-${variant}`, "aria-hidden": "true" },
    Array.from({ length: count }, (_unused, index) =>
      m("article", { class: "dinner-card is-skeleton", key: index }, [
        m("span", { class: "skeleton skeleton-chip" }),
        m("span", { class: "skeleton skeleton-title" }),
        m("span", { class: "skeleton skeleton-line" }),
        m("span", { class: "skeleton skeleton-line is-short" }),
        m("span", { class: "skeleton skeleton-meter" }),
      ]),
    ),
  );
}

function inlineWarning(message: string, onRetry?: () => void): m.Children {
  return m("p", { class: "inline-warning", role: "status" }, [
    icon("alert"),
    m("span", { class: "inline-warning-text" }, message),
    onRetry === undefined
      ? null
      : m("button", { class: "link-button", type: "button", onclick: onRetry }, "Retry"),
  ]);
}

function loadingNote(message: string): m.Children {
  return m("p", { class: "visually-hidden", role: "status" }, message);
}

function errorState(options: {
  title: string;
  message: string;
  onRetry: () => void;
  compact?: boolean;
}): m.Children {
  return m(
    "div",
    { class: `state-card state-error${options.compact === true ? " is-compact" : ""}` },
    [
      m("span", { class: "state-icon", "aria-hidden": "true" }, icon("alert")),
      m("h3", { class: "state-title" }, options.title),
      m("p", { class: "state-message" }, options.message),
      m("button", { class: "button button-primary", type: "button", onclick: options.onRetry }, [
        icon("refresh"),
        "Try again",
      ]),
    ],
  );
}

function emptyState(options: {
  icon: IconName;
  title: string;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}): m.Children {
  return m("div", { class: "state-card state-empty" }, [
    m("span", { class: "state-icon", "aria-hidden": "true" }, icon(options.icon)),
    m("h3", { class: "state-title" }, options.title),
    m("p", { class: "state-message" }, options.message),
    options.actionLabel === undefined || options.onAction === undefined
      ? null
      : m(
          "button",
          { class: "button button-primary", type: "button", onclick: options.onAction },
          options.actionLabel,
        ),
  ]);
}

/* -------------------------------------------------------------------------- */
/* Dinner cards                                                               */
/* -------------------------------------------------------------------------- */

function dateChip(iso: string): m.Children {
  const date = parseIsoDate(iso);
  if (date === null) {
    return m("span", { class: "date-chip is-empty" }, "TBC");
  }
  return m("span", { class: "date-chip" }, [
    m("span", { class: "date-chip-weekday" }, WEEKDAY_FORMAT.format(date)),
    m("span", { class: "date-chip-day" }, DAY_FORMAT.format(date)),
    m("span", { class: "date-chip-month" }, MONTH_FORMAT.format(date)),
  ]);
}

function dinnerCard(ctrl: TablelineController, dinner: Dinner): m.Children {
  const confirmed = confirmedGuestCount(dinner);
  const seatPercent = percentOf(confirmed, dinner.capacity);
  const doneTasks = doneTaskCount(dinner);
  const taskPercent = percentOf(doneTasks, dinner.tasks.length);
  const flags = dietaryFlagCount(dinner);

  return m(
    "article",
    { class: "dinner-card", key: dinner.id, onclick: () => ctrl.openDetail(dinner.id) },
    [
      m("div", { class: "card-top" }, [
        dateChip(dinner.date),
        m("div", { class: "card-top-right" }, [
          statusBadge(dinner.status),
          dinner.date >= todayIso()
            ? m("span", { class: "card-when" }, relativeDayLabel(dinner.date, todayIso()))
            : null,
        ]),
      ]),
      m(
        "h3",
        { class: "card-title" },
        m(
          "button",
          {
            class: "card-title-button",
            type: "button",
            "aria-haspopup": "dialog",
            onclick: () => ctrl.openDetail(dinner.id),
          },
          dinner.title,
        ),
      ),
      dinner.theme === ""
        ? m("p", { class: "card-theme is-quiet" }, "No theme yet")
        : m("p", { class: "card-theme" }, dinner.theme),
      m("ul", { class: "card-meta" }, [
        m("li", [icon("calendar"), formatDinnerDateShort(dinner.date)]),
        m("li", [icon("clock"), formatClock(dinner.time)]),
        m("li", [icon("pin"), dinner.venue === "" ? "Venue to confirm" : dinner.venue]),
        m("li", [
          icon("user"),
          dinner.host === "" ? "Host to confirm" : `Hosted by ${dinner.host}`,
        ]),
      ]),
      m("div", { class: "card-meters" }, [
        progressBar(
          "Seats",
          seatPercent,
          `${confirmed}${dinner.capacity > 0 ? ` / ${dinner.capacity}` : ""}`,
        ),
        progressBar("Tasks", taskPercent, `${doneTasks} / ${dinner.tasks.length}`),
      ]),
      m("div", { class: "card-foot" }, [
        m("span", { class: `flag${flags > 0 ? " is-active" : ""}` }, [
          icon("leaf"),
          flags > 0 ? plural(flags, "dietary flag") : "No dietary flags",
        ]),
        m(
          "button",
          {
            class: "button button-card",
            type: "button",
            "aria-haspopup": "dialog",
            onclick: () => ctrl.openDetail(dinner.id),
          },
          ["View details", icon("arrow")],
        ),
      ]),
    ],
  );
}

/* -------------------------------------------------------------------------- */
/* Dinner board                                                               */
/* -------------------------------------------------------------------------- */

interface BoardOptions {
  readonly variant: "grid" | "list";
  readonly id: string;
  readonly headingId: string;
  readonly title: string;
  readonly subtitle: string;
}

function boardSummary(ctrl: TablelineController): string {
  const { dinners, status, query, dinnersLoading } = ctrl.state;
  if (dinnersLoading && dinners.length === 0) {
    return "Loading the season…";
  }
  const count = plural(dinners.length, "dinner");
  const filters: string[] = [];
  if (status !== "all") {
    filters.push(`status: ${statusLabel(status).toLowerCase()}`);
  }
  if (query !== "") {
    filters.push(`search: “${query}”`);
  }
  return filters.length === 0
    ? `${count} on the books, soonest first`
    : `${count} matching ${filters.join(" · ")}`;
}

function boardControls(ctrl: TablelineController): m.Children {
  return m("div", { class: "board-controls" }, [
    m(
      "div",
      { class: "segmented", role: "group", "aria-label": "Filter dinners by status" },
      STATUS_FILTERS.map((option) =>
        m(
          "button",
          {
            key: option.value,
            class: `segment${ctrl.state.status === option.value ? " is-active" : ""}`,
            type: "button",
            "aria-pressed": ctrl.state.status === option.value ? "true" : "false",
            onclick: () => ctrl.setStatusFilter(option.value),
          },
          option.label,
        ),
      ),
    ),
    m(
      "form",
      {
        class: "search",
        role: "search",
        onsubmit: (event: SubmitEvent) => {
          event.preventDefault();
          ctrl.commitSearch();
        },
      },
      [
        m("label", { class: "visually-hidden", for: "dinner-search" }, "Search dinners"),
        m("span", { class: "search-icon", "aria-hidden": "true" }, icon("search")),
        m("input", {
          id: "dinner-search",
          class: "input search-input",
          type: "search",
          value: ctrl.state.searchDraft,
          placeholder: "Search titles, hosts, venues, menus…",
          autocomplete: "off",
          oninput: (event: Event) => ctrl.setSearchDraft(inputValue(event)),
        }),
        ctrl.state.searchDraft === ""
          ? null
          : m(
              "button",
              {
                class: "search-clear",
                type: "button",
                "aria-label": "Clear search",
                onclick: () => ctrl.clearSearch(),
              },
              icon("close"),
            ),
      ],
    ),
    m(
      "button",
      {
        class: "icon-button",
        type: "button",
        "aria-label": "Refresh dinners, stats, and activity",
        title: "Refresh",
        onclick: () => {
          void ctrl.refreshAll();
        },
      },
      icon("refresh"),
    ),
  ]);
}

function boardBody(ctrl: TablelineController, options: BoardOptions): m.Children {
  const { dinners, dinnersLoading, dinnersError } = ctrl.state;

  if (dinnersLoading && dinners.length === 0) {
    return m("div", { class: "board-body" }, [
      loadingNote("Loading dinners…"),
      skeletonCards(SKELETON_CARDS, options.variant),
    ]);
  }

  if (dinnersError !== null && dinners.length === 0) {
    return m("div", { class: "board-body" }, [
      errorState({
        title: "Can't load dinners",
        message: dinnersError,
        onRetry: () => {
          void ctrl.loadDinners();
        },
      }),
    ]);
  }

  if (dinners.length === 0) {
    const filtered = ctrl.state.status !== "all" || ctrl.state.query !== "";
    return m("div", { class: "board-body" }, [
      emptyState({
        icon: filtered ? "search" : "calendar",
        title: filtered ? "No dinners match those filters" : "No dinners on the books yet",
        message: filtered
          ? "Try another status or a shorter search — the whole season is searched server-side."
          : "Plan the first dinner of the season and it will appear here with its guests and tasks.",
        actionLabel: filtered ? "Clear filters" : "Plan a dinner",
        onAction: filtered
          ? () => {
              ctrl.clearSearch();
              ctrl.setStatusFilter("all");
            }
          : () => ctrl.openCreate(),
      }),
    ]);
  }

  return m("div", { class: "board-body" }, [
    dinnersError === null
      ? null
      : inlineWarning(dinnersError, () => {
          void ctrl.loadDinners();
        }),
    dinnersLoading ? loadingNote("Updating dinners…") : null,
    m(
      "div",
      { class: `dinner-grid dinner-grid-${options.variant}` },
      dinners.map((dinner) => dinnerCard(ctrl, dinner)),
    ),
  ]);
}

function dinnerBoard(ctrl: TablelineController, options: BoardOptions): m.Children {
  return m(
    "section",
    {
      class: `board board-${options.variant}`,
      id: options.id,
      "aria-labelledby": options.headingId,
    },
    [
      m("header", { class: "board-head" }, [
        m("div", { class: "board-heading" }, [
          m("h2", { class: "section-title", id: options.headingId }, options.title),
          m("p", { class: "section-sub" }, options.subtitle),
        ]),
      ]),
      boardControls(ctrl),
      m("p", { class: "board-summary", role: "status" }, boardSummary(ctrl)),
      boardBody(ctrl, options),
    ],
  );
}

/* -------------------------------------------------------------------------- */
/* Stats                                                                      */
/* -------------------------------------------------------------------------- */

interface StatCard {
  readonly key: string;
  readonly label: string;
  readonly value: number;
  readonly hint: string;
  readonly iconName: IconName;
  readonly tone: string;
}

function statCards(stats: DashboardStats): readonly StatCard[] {
  return [
    {
      key: "upcoming",
      label: "Upcoming dinners",
      value: stats.upcomingCount,
      hint: "Planning or confirmed, today or later",
      iconName: "calendar",
      tone: "coral",
    },
    {
      key: "seats",
      label: "Confirmed seats",
      value: stats.confirmedSeats,
      hint: "Guests who have said yes",
      iconName: "seats",
      tone: "teal",
    },
    {
      key: "tasks",
      label: "Open tasks",
      value: stats.openTasks,
      hint: "Follow-ups still to tick off",
      iconName: "check",
      tone: "ink",
    },
    {
      key: "dietary",
      label: "Dietary flags",
      value: stats.dietaryFlags,
      hint: "Guests with a note for the kitchen",
      iconName: "leaf",
      tone: "sage",
    },
  ];
}

function renderStats(ctrl: TablelineController): m.Children {
  const { stats, statsLoading, statsError } = ctrl.state;

  if (stats === null && statsLoading) {
    return m(
      "section",
      { class: "stats", "aria-label": "Dashboard summary" },
      Array.from({ length: 4 }, (_unused, index) =>
        m("article", { class: "stat is-skeleton", key: index, "aria-hidden": "true" }, [
          m("span", { class: "skeleton skeleton-icon" }),
          m("span", { class: "skeleton skeleton-line" }),
          m("span", { class: "skeleton skeleton-value" }),
        ]),
      ),
    );
  }

  if (stats === null) {
    return m("section", { class: "stats", "aria-label": "Dashboard summary" }, [
      m("div", { class: "stats-error" }, [
        errorState({
          title: "Stats are unavailable",
          message: statsError ?? "The dashboard could not be loaded.",
          compact: true,
          onRetry: () => {
            void ctrl.loadStats();
          },
        }),
      ]),
    ]);
  }

  return m(
    "section",
    { class: "stats", "aria-label": "Dashboard summary" },
    statCards(stats).map((card, index) =>
      m("article", { class: `stat stat-${card.tone}`, key: card.key }, [
        m("span", { class: "stat-icon", "aria-hidden": "true" }, icon(card.iconName)),
        m("div", { class: "stat-body" }, [
          m("p", { class: "stat-label" }, card.label),
          m("p", { class: "stat-value" }, card.value),
          m("p", { class: "stat-hint" }, card.hint),
        ]),
        m("span", { class: "stat-index", "aria-hidden": "true" }, `0${index + 1}`),
      ]),
    ),
  );
}

/* -------------------------------------------------------------------------- */
/* Activity                                                                   */
/* -------------------------------------------------------------------------- */

function timelineItem(ctrl: TablelineController, activity: Activity): m.Children {
  return m("li", { class: `timeline-item timeline-${activity.tone}`, key: activity.id }, [
    m("span", { class: "timeline-dot", "aria-hidden": "true" }),
    m("div", { class: "timeline-body" }, [
      m("p", { class: "timeline-message" }, activity.message),
      m("p", { class: "timeline-meta" }, [
        m(
          "time",
          { datetime: activity.createdAt, class: "timeline-time" },
          formatTimestamp(activity.createdAt),
        ),
        m("span", { class: "timeline-sep", "aria-hidden": "true" }, "·"),
        m(
          "button",
          {
            class: "link-button",
            type: "button",
            "aria-haspopup": "dialog",
            onclick: () => ctrl.openDetail(activity.dinnerId),
          },
          ctrl.dinnerTitle(activity.dinnerId),
        ),
      ]),
    ]),
  ]);
}

function activityRail(ctrl: TablelineController): m.Children {
  const { activities, activitiesLoading, activitiesError } = ctrl.state;
  const recent = activities.slice(0, RECENT_ACTIVITY_LIMIT);

  return m("aside", { class: "rail", "aria-labelledby": "rail-title" }, [
    m("header", { class: "rail-head" }, [
      m("h2", { class: "section-title", id: "rail-title" }, "Activity"),
      m(
        "button",
        { class: "link-button", type: "button", onclick: () => ctrl.setTab("activity") },
        ["View all", icon("arrow")],
      ),
    ]),
    recent.length > 0
      ? m(
          "ul",
          { class: "timeline timeline-compact" },
          recent.map((activity) => timelineItem(ctrl, activity)),
        )
      : activitiesLoading
        ? m("div", { class: "rail-skeleton", "aria-hidden": "true" }, [
            loadingNote("Loading activity…"),
            m("span", { class: "skeleton skeleton-line" }),
            m("span", { class: "skeleton skeleton-line is-short" }),
            m("span", { class: "skeleton skeleton-line" }),
          ])
        : activitiesError !== null
          ? errorState({
              title: "Activity is unavailable",
              message: activitiesError,
              compact: true,
              onRetry: () => {
                void ctrl.loadActivities();
              },
            })
          : emptyState({
              icon: "spark",
              title: "No activity yet",
              message: "RSVPs, task changes, and new dinners will show up here.",
            }),
  ]);
}

function activityPanel(ctrl: TablelineController): m.Children {
  const { activities, activitiesLoading, activitiesError } = ctrl.state;
  const groups = groupActivities(activities);

  return m(
    "section",
    { class: "panel", id: "panel-activity", role: "tabpanel", "aria-labelledby": "tab-activity" },
    [
      m("header", { class: "panel-head" }, [
        m("p", { class: "eyebrow" }, "History"),
        m("h1", { class: "panel-title" }, "Activity timeline"),
        m(
          "p",
          { class: "panel-lede" },
          "Every change to a dinner — RSVPs, tasks, menus, and status — lands here with a timestamp. Newest first.",
        ),
      ]),
      activitiesLoading && groups.length === 0
        ? m("div", { class: "timeline-skeleton", "aria-hidden": "true" }, [
            loadingNote("Loading activity…"),
            m("span", { class: "skeleton skeleton-line" }),
            m("span", { class: "skeleton skeleton-line" }),
            m("span", { class: "skeleton skeleton-line is-short" }),
          ])
        : activitiesError !== null && groups.length === 0
          ? errorState({
              title: "Can't load activity",
              message: activitiesError,
              onRetry: () => {
                void ctrl.loadActivities();
              },
            })
          : groups.length === 0
            ? emptyState({
                icon: "spark",
                title: "Nothing has happened yet",
                message: "Add a dinner or change an RSVP and the story will start here.",
              })
            : groups.map((group) =>
                m("section", { class: "timeline-group", key: group.key }, [
                  m("h2", { class: "timeline-day" }, formatActivityDay(group.key)),
                  m(
                    "ol",
                    { class: "timeline" },
                    group.items.map((activity) => timelineItem(ctrl, activity)),
                  ),
                ]),
              ),
    ],
  );
}

/* -------------------------------------------------------------------------- */
/* Hero, overview, dinners panel                                              */
/* -------------------------------------------------------------------------- */

function nextDinnerCard(ctrl: TablelineController, dinner: Dinner): m.Children {
  const today = todayIso();
  return m("article", { class: "next-card" }, [
    m("div", { class: "next-top" }, [
      m("p", { class: "next-label" }, [icon("spark"), "Next dinner"]),
      statusBadge(dinner.status),
    ]),
    m("p", { class: "next-when" }, [
      formatDinnerDate(dinner.date),
      m("span", { class: "next-sep", "aria-hidden": "true" }, "·"),
      formatClock(dinner.time),
      m("span", { class: "next-sep", "aria-hidden": "true" }, "·"),
      relativeDayLabel(dinner.date, today),
    ]),
    m("h2", { class: "next-title" }, dinner.title),
    dinner.theme === "" ? null : m("p", { class: "next-theme" }, dinner.theme),
    m("ul", { class: "next-meta" }, [
      m("li", [icon("pin"), dinner.venue === "" ? "Venue to confirm" : dinner.venue]),
      m("li", [icon("user"), dinner.host === "" ? "Host to confirm" : `Hosted by ${dinner.host}`]),
      m("li", [icon("seats"), seatLabel(dinner)]),
      m("li", [icon("check"), `${doneTaskCount(dinner)} of ${dinner.tasks.length} tasks done`]),
    ]),
    m("div", { class: "next-actions" }, [
      m(
        "button",
        {
          class: "button button-primary",
          type: "button",
          "aria-haspopup": "dialog",
          onclick: () => ctrl.openDetail(dinner.id),
        },
        "Open workspace",
      ),
      m(
        "button",
        { class: "button button-quiet", type: "button", onclick: () => ctrl.setTab("dinners") },
        "See all dinners",
      ),
    ]),
  ]);
}

function hero(ctrl: TablelineController): m.Children {
  const today = todayIso();
  const next = nextUpcomingDinner(ctrl.state.allDinners, today);
  return m("section", { class: "hero", "aria-labelledby": "hero-title" }, [
    m("div", { class: "hero-copy" }, [
      m("p", { class: "eyebrow" }, `${greeting()} — here's the plan`),
      m("h1", { class: "hero-title", id: "hero-title" }, "Welcome back to the table."),
      m(
        "p",
        { class: "hero-lede" },
        "Tableline keeps your hosted dinners in one calm place: who is coming, what is cooking, and the small jobs that keep a supper club running.",
      ),
      m("div", { class: "hero-actions" }, [
        m(
          "button",
          { class: "button button-primary", type: "button", onclick: () => ctrl.openCreate() },
          [icon("plus"), "Plan a dinner"],
        ),
        m(
          "button",
          { class: "button button-ghost", type: "button", onclick: () => ctrl.setTab("activity") },
          [icon("clock"), "See the timeline"],
        ),
      ]),
      m("p", { class: "hero-note" }, [
        "Everything stays on this machine — no account, no cloud, no network calls beyond the local API.",
      ]),
    ]),
    next === null
      ? m("article", { class: "next-card next-card-empty" }, [
          m("p", { class: "next-label" }, [icon("spark"), "Next dinner"]),
          m("h2", { class: "next-title" }, "Nothing on the calendar yet"),
          m(
            "p",
            { class: "next-theme" },
            "Plan a dinner and its guests, menu, and follow-ups will appear here.",
          ),
          m("div", { class: "next-actions" }, [
            m(
              "button",
              { class: "button button-primary", type: "button", onclick: () => ctrl.openCreate() },
              [icon("plus"), "Plan a dinner"],
            ),
          ]),
        ])
      : nextDinnerCard(ctrl, next),
  ]);
}

function overviewPanel(ctrl: TablelineController): m.Children {
  return m(
    "section",
    { class: "panel", id: "panel-overview", role: "tabpanel", "aria-labelledby": "tab-overview" },
    [
      hero(ctrl),
      renderStats(ctrl),
      m("div", { class: "overview-columns" }, [
        dinnerBoard(ctrl, {
          variant: "grid",
          id: "board-overview",
          headingId: "board-overview-title",
          title: "Dinner board",
          subtitle: "The season ahead, served straight from the local store.",
        }),
        activityRail(ctrl),
      ]),
    ],
  );
}

function dinnersPanel(ctrl: TablelineController): m.Children {
  return m(
    "section",
    { class: "panel", id: "panel-dinners", role: "tabpanel", "aria-labelledby": "tab-dinners" },
    [
      m("header", { class: "panel-head" }, [
        m("p", { class: "eyebrow" }, "Schedule"),
        m("h1", { class: "panel-title" }, "Every dinner"),
        m(
          "p",
          { class: "panel-lede" },
          "Filter by status and search across titles, hosts, venues, menus, and guest names. Both filters run on the server.",
        ),
      ]),
      dinnerBoard(ctrl, {
        variant: "list",
        id: "board-dinners",
        headingId: "board-dinners-title",
        title: "Dinner board",
        subtitle: "Open any dinner to work on its guests, menu, and tasks.",
      }),
    ],
  );
}

/* -------------------------------------------------------------------------- */
/* Detail drawer                                                              */
/* -------------------------------------------------------------------------- */

function guestRow(ctrl: TablelineController, guest: Guest): m.Children {
  const busy = ctrl.state.rsvpBusyId === guest.id;
  return m("li", { class: "guest-row", key: guest.id }, [
    m("div", { class: "guest-main" }, [
      m("p", { class: "guest-name" }, guest.name),
      guest.email === "" ? null : m("p", { class: "guest-email" }, guest.email),
      m("div", { class: "guest-badges" }, [
        m(
          "span",
          { class: `badge ${dietaryBadgeClass(guest.dietary)}` },
          dietaryLabel(guest.dietary),
        ),
        guest.dietaryNote === "" ? null : m("span", { class: "guest-note" }, guest.dietaryNote),
      ]),
    ]),
    m(
      "div",
      {
        class: "rsvp-group",
        role: "group",
        "aria-label": `RSVP for ${guest.name}`,
        "aria-busy": busy ? "true" : "false",
      },
      RSVP_STATUSES.map((status) =>
        m(
          "button",
          {
            key: status,
            class: `rsvp-button rsvp-${status}${guest.rsvp === status ? " is-active" : ""}`,
            type: "button",
            "aria-pressed": guest.rsvp === status ? "true" : "false",
            disabled: busy,
            onclick: () => {
              void ctrl.setRsvp(guest.id, status);
            },
          },
          rsvpLabel(status),
        ),
      ),
    ),
  ]);
}

function guestForm(ctrl: TablelineController): m.Children {
  const draft = ctrl.state.guestDraft;
  return m(
    "form",
    {
      class: "guest-form",
      onsubmit: (event: SubmitEvent) => {
        event.preventDefault();
        void ctrl.addGuest();
      },
    },
    [
      m("h4", { class: "form-subtitle" }, "Add a guest"),
      m("div", { class: "form-grid" }, [
        textField({
          id: "guest-name",
          label: "Name",
          value: draft.name,
          required: true,
          error: ctrl.state.guestErrors.name === "" ? undefined : ctrl.state.guestErrors.name,
          onInput: (value: string) => ctrl.updateGuestDraft({ name: value }),
        }),
        textField({
          id: "guest-email",
          label: "Email",
          type: "email",
          value: draft.email,
          error: ctrl.state.guestErrors.email === "" ? undefined : ctrl.state.guestErrors.email,
          hint: "Optional — used on the invitation only.",
          onInput: (value: string) => ctrl.updateGuestDraft({ email: value }),
        }),
        selectField({
          id: "guest-dietary",
          label: "Dietary preference",
          value: draft.dietary,
          choices: DIETARY_PREFERENCES.map((dietary) => ({
            value: dietary,
            label: dietaryLabel(dietary),
          })),
          onInput: (value: string) =>
            ctrl.updateGuestDraft({ dietary: isDietaryPreference(value) ? value : "none" }),
        }),
        selectField({
          id: "guest-rsvp",
          label: "RSVP",
          value: draft.rsvp,
          choices: RSVP_STATUSES.map((rsvp) => ({ value: rsvp, label: rsvpLabel(rsvp) })),
          onInput: (value: string) =>
            ctrl.updateGuestDraft({ rsvp: isRsvpStatus(value) ? value : "invited" }),
        }),
        textField({
          id: "guest-note",
          label: "Dietary note",
          value: draft.dietaryNote,
          fullWidth: true,
          placeholder: "e.g. coeliac — separate board, please",
          maxLength: 400,
          onInput: (value: string) => ctrl.updateGuestDraft({ dietaryNote: value }),
        }),
      ]),
      m("div", { class: "form-actions" }, [
        m(
          "button",
          { class: "button button-primary", type: "submit", disabled: ctrl.state.guestSubmitting },
          ctrl.state.guestSubmitting ? "Adding…" : "Add guest",
        ),
      ]),
    ],
  );
}

function taskList(ctrl: TablelineController, dinner: Dinner): m.Children {
  if (dinner.tasks.length === 0) {
    return m("p", { class: "empty-note" }, "No tasks yet — the checklist is clear.");
  }
  return m(
    "ul",
    { class: "task-list" },
    dinner.tasks.map((task: DinnerTask) =>
      m("li", { class: `task-row${task.done ? " is-done" : ""}`, key: task.id }, [
        m("label", { class: "task-label" }, [
          m("input", {
            class: "task-check",
            type: "checkbox",
            checked: task.done,
            disabled: ctrl.state.taskBusyId === task.id,
            onchange: (event: Event) => {
              void ctrl.toggleTask(task.id, checkboxValue(event));
            },
          }),
          m("span", { class: "task-text" }, task.label),
        ]),
        m(
          "span",
          { class: "task-due" },
          task.dueDate === null ? "No due date" : `Due ${formatDinnerDateShort(task.dueDate)}`,
        ),
      ]),
    ),
  );
}

function detailFacts(ctrl: TablelineController, dinner: Dinner): m.Children {
  const rows: readonly { readonly label: string; readonly value: string }[] = [
    { label: "Status", value: statusLabel(dinner.status) },
    { label: "Date", value: formatDinnerDate(dinner.date) },
    { label: "Time", value: formatClock(dinner.time) },
    { label: "Venue", value: dinner.venue === "" ? "To confirm" : dinner.venue },
    { label: "Host", value: dinner.host === "" ? "To confirm" : dinner.host },
    {
      label: "Capacity",
      value: dinner.capacity === 0 ? "No limit set" : `${dinner.capacity} seats`,
    },
    {
      label: "Confirmed seats",
      value: `${confirmedGuestCount(dinner)} of ${dinner.guests.length}`,
    },
    { label: "Dietary flags", value: String(dietaryFlagCount(dinner)) },
    { label: "Created", value: formatTimestamp(dinner.createdAt) },
    { label: "Last updated", value: formatTimestamp(dinner.updatedAt) },
  ];
  return m(
    "dl",
    { class: "facts" },
    rows.flatMap((row) => [
      m("dt", { key: `${row.label}-term` }, row.label),
      m("dd", { key: `${row.label}-value` }, row.value),
    ]),
  );
}

function detailDrawer(ctrl: TablelineController): m.Children {
  const dinner = ctrl.state.detail;
  const selectedId = ctrl.state.selectedId;

  let body: m.Children;
  if (dinner === null && ctrl.state.detailLoading) {
    body = m("div", { class: "drawer-loading" }, [
      loadingNote("Loading dinner details…"),
      m("span", { class: "skeleton skeleton-title" }),
      m("span", { class: "skeleton skeleton-line" }),
      m("span", { class: "skeleton skeleton-line is-short" }),
      m("span", { class: "skeleton skeleton-meter" }),
    ]);
  } else if (dinner === null) {
    body = errorState({
      title: "Can't open this dinner",
      message: ctrl.state.detailError ?? "The dinner could not be loaded.",
      onRetry: () => {
        if (selectedId !== null) {
          void ctrl.loadDetail(selectedId);
        }
      },
    });
  } else {
    const confirmed = confirmedGuestCount(dinner);
    const seatPercent = percentOf(confirmed, dinner.capacity);
    const doneTasks = doneTaskCount(dinner);
    const taskPercent = percentOf(doneTasks, dinner.tasks.length);
    const dinnerActivity = ctrl.activitiesFor(dinner.id).slice(0, 6);

    body = [
      ctrl.state.detailError === null
        ? null
        : inlineWarning(ctrl.state.detailError, () => {
            void ctrl.loadDetail(dinner.id);
          }),
      m("div", { class: "drawer-body" }, [
        m("div", { class: "drawer-main" }, [
          m("section", { class: "drawer-section", "aria-labelledby": "detail-notes-title" }, [
            m("h3", { class: "section-title", id: "detail-notes-title" }, "Notes"),
            dinner.notes === ""
              ? m("p", { class: "empty-note" }, "No notes for this dinner yet.")
              : m("p", { class: "notes-body" }, dinner.notes),
          ]),
          m("section", { class: "drawer-section", "aria-labelledby": "detail-menu-title" }, [
            m("h3", { class: "section-title", id: "detail-menu-title" }, "Menu"),
            dinner.menu.length === 0
              ? m("p", { class: "empty-note" }, "No menu planned yet.")
              : m(
                  "ol",
                  { class: "menu-list" },
                  dinner.menu.map((item, index) => m("li", { key: `${item}-${index}` }, item)),
                ),
          ]),
          m("section", { class: "drawer-section", "aria-labelledby": "detail-guests-title" }, [
            m("div", { class: "section-head" }, [
              m("h3", { class: "section-title", id: "detail-guests-title" }, "Guests"),
              m(
                "span",
                { class: "section-count" },
                `${plural(dinner.guests.length, "guest")} · ${confirmed} confirmed`,
              ),
            ]),
            dinner.guests.length === 0
              ? m("p", { class: "empty-note" }, "No guests invited yet.")
              : m(
                  "ul",
                  { class: "guest-list" },
                  dinner.guests.map((guest) => guestRow(ctrl, guest)),
                ),
            guestForm(ctrl),
          ]),
          m("section", { class: "drawer-section", "aria-labelledby": "detail-tasks-title" }, [
            m("div", { class: "section-head" }, [
              m("h3", { class: "section-title", id: "detail-tasks-title" }, "Tasks"),
              m("span", { class: "section-count" }, `${doneTasks} of ${dinner.tasks.length} done`),
            ]),
            taskList(ctrl, dinner),
          ]),
        ]),
        m("aside", { class: "drawer-side" }, [
          m("section", { class: "drawer-section", "aria-labelledby": "detail-facts-title" }, [
            m("h3", { class: "section-title", id: "detail-facts-title" }, "Details"),
            detailFacts(ctrl, dinner),
          ]),
          m("section", { class: "drawer-section", "aria-labelledby": "detail-progress-title" }, [
            m("h3", { class: "section-title", id: "detail-progress-title" }, "Progress"),
            m("div", { class: "meter-stack" }, [
              progressBar(
                "Seats confirmed",
                seatPercent,
                `${confirmed}${dinner.capacity > 0 ? ` / ${dinner.capacity}` : ""}`,
              ),
              progressBar("Tasks done", taskPercent, `${doneTasks} / ${dinner.tasks.length}`),
            ]),
          ]),
          m("section", { class: "drawer-section", "aria-labelledby": "detail-activity-title" }, [
            m("h3", { class: "section-title", id: "detail-activity-title" }, "Recent activity"),
            dinnerActivity.length === 0
              ? m("p", { class: "empty-note" }, "No activity recorded for this dinner yet.")
              : m(
                  "ul",
                  { class: "timeline timeline-compact" },
                  dinnerActivity.map((activity) => timelineItem(ctrl, activity)),
                ),
          ]),
        ]),
      ]),
    ];
  }

  return m(
    "div",
    {
      class: "overlay",
      onclick: (event: MouseEvent) => {
        if (event.target === event.currentTarget) {
          ctrl.closeDetail();
        }
      },
    },
    m(
      "div",
      {
        class: "drawer",
        role: "dialog",
        "aria-modal": "true",
        "aria-labelledby": "detail-title",
        tabindex: "-1",
        oncreate: (vnode: { dom: Element }) => {
          if (vnode.dom instanceof HTMLElement) {
            vnode.dom.focus();
          }
        },
        onkeydown: (event: KeyboardEvent) => {
          if (event.key === "Escape") {
            ctrl.closeDetail();
          }
        },
      },
      [
        m("header", { class: "drawer-head" }, [
          m("div", { class: "drawer-nav" }, [
            m(
              "button",
              { class: "button button-quiet", type: "button", onclick: () => ctrl.closeDetail() },
              [icon("back"), "Back to board"],
            ),
            m(
              "button",
              {
                class: "icon-button",
                type: "button",
                "aria-label": "Close dinner details",
                onclick: () => ctrl.closeDetail(),
              },
              icon("close"),
            ),
          ]),
          dinner === null
            ? m("h2", { class: "drawer-title", id: "detail-title" }, "Dinner details")
            : [
                m("p", { class: "eyebrow" }, formatDinnerDate(dinner.date)),
                m("h2", { class: "drawer-title", id: "detail-title" }, dinner.title),
                dinner.theme === "" ? null : m("p", { class: "drawer-theme" }, dinner.theme),
                m("div", { class: "drawer-status" }, [
                  m("span", { class: "drawer-status-label", id: "detail-status-label" }, "Status"),
                  m(
                    "div",
                    {
                      class: "segmented",
                      role: "group",
                      "aria-labelledby": "detail-status-label",
                      "aria-busy": ctrl.state.statusSaving ? "true" : "false",
                    },
                    DINNER_STATUSES.map((status) =>
                      m(
                        "button",
                        {
                          key: status,
                          class: `segment${dinner.status === status ? " is-active" : ""}`,
                          type: "button",
                          "aria-pressed": dinner.status === status ? "true" : "false",
                          disabled: ctrl.state.statusSaving,
                          onclick: () => {
                            void ctrl.setDinnerStatus(status);
                          },
                        },
                        statusLabel(status),
                      ),
                    ),
                  ),
                  m(
                    "span",
                    { class: "drawer-updated" },
                    `Updated ${formatTimestamp(dinner.updatedAt)}`,
                  ),
                ]),
              ],
        ]),
        body,
      ],
    ),
  );
}

/* -------------------------------------------------------------------------- */
/* Create modal                                                               */
/* -------------------------------------------------------------------------- */

function createModal(ctrl: TablelineController): m.Children {
  const draft = ctrl.state.createDraft;
  const errors = ctrl.state.createErrors;
  return m(
    "div",
    {
      class: "overlay overlay-center",
      onclick: (event: MouseEvent) => {
        if (event.target === event.currentTarget) {
          ctrl.closeCreate();
        }
      },
    },
    m(
      "div",
      {
        class: "modal",
        role: "dialog",
        "aria-modal": "true",
        "aria-labelledby": "create-heading",
        tabindex: "-1",
        oncreate: (vnode: { dom: Element }) => {
          if (vnode.dom instanceof HTMLElement) {
            vnode.dom.focus();
          }
        },
        onkeydown: (event: KeyboardEvent) => {
          if (event.key === "Escape") {
            ctrl.closeCreate();
          }
        },
      },
      m(
        "form",
        {
          class: "create-form",
          novalidate: true,
          onsubmit: (event: SubmitEvent) => {
            event.preventDefault();
            void ctrl.submitCreateDinner();
          },
        },
        [
          m("header", { class: "modal-head" }, [
            m("div", { class: "modal-heading" }, [
              m("p", { class: "eyebrow" }, "New dinner"),
              m("h2", { class: "modal-title", id: "create-heading" }, "Plan a dinner"),
              m(
                "p",
                { class: "modal-lede" },
                "Add the essentials now — guests and tasks can follow once it exists.",
              ),
            ]),
            m(
              "button",
              {
                class: "icon-button",
                type: "button",
                "aria-label": "Close create dinner dialog",
                onclick: () => ctrl.closeCreate(),
              },
              icon("close"),
            ),
          ]),
          ctrl.state.createError === null
            ? null
            : m("p", { class: "form-alert", role: "alert" }, [
                icon("alert"),
                ctrl.state.createError,
              ]),
          m("div", { class: "form-grid" }, [
            textField({
              id: "create-title",
              label: "Title",
              value: draft.title,
              required: true,
              fullWidth: true,
              placeholder: "e.g. Harvest Table Supper",
              maxLength: 160,
              error: errors.title,
              onInput: (value: string) => ctrl.updateCreateDraft({ title: value }),
            }),
            textField({
              id: "create-date",
              label: "Date",
              type: "date",
              value: draft.date,
              required: true,
              error: errors.date,
              onInput: (value: string) => ctrl.updateCreateDraft({ date: value }),
            }),
            textField({
              id: "create-time",
              label: "Start time",
              type: "time",
              value: draft.time,
              required: true,
              hint: "24-hour clock, e.g. 19:30.",
              error: errors.time,
              onInput: (value: string) => ctrl.updateCreateDraft({ time: value }),
            }),
            textField({
              id: "create-venue",
              label: "Venue",
              value: draft.venue,
              required: true,
              placeholder: "The Copper Vine Loft, Riverside",
              maxLength: 160,
              error: errors.venue,
              onInput: (value: string) => ctrl.updateCreateDraft({ venue: value }),
            }),
            textField({
              id: "create-host",
              label: "Host",
              value: draft.host,
              required: true,
              placeholder: "Who is hosting?",
              maxLength: 120,
              error: errors.host,
              onInput: (value: string) => ctrl.updateCreateDraft({ host: value }),
            }),
            textField({
              id: "create-capacity",
              label: "Capacity",
              type: "number",
              value: draft.capacity,
              required: true,
              inputMode: "numeric",
              min: "0",
              max: "500",
              step: "1",
              hint: "Seats available — use 0 when there is no limit.",
              error: errors.capacity,
              onInput: (value: string) => ctrl.updateCreateDraft({ capacity: value }),
            }),
            textField({
              id: "create-theme",
              label: "Theme",
              value: draft.theme,
              fullWidth: true,
              placeholder: "e.g. Late-summer harvest, served family style",
              maxLength: 160,
              error: errors.theme,
              onInput: (value: string) => ctrl.updateCreateDraft({ theme: value }),
            }),
            textAreaField({
              id: "create-notes",
              label: "Notes",
              value: draft.notes,
              fullWidth: true,
              rows: 3,
              maxLength: 2000,
              placeholder: "Seating, parking, timings, anything the host should remember.",
              error: errors.notes,
              onInput: (value: string) => ctrl.updateCreateDraft({ notes: value }),
            }),
            textAreaField({
              id: "create-menu",
              label: "Menu",
              value: draft.menu,
              fullWidth: true,
              rows: 4,
              placeholder:
                "Charred squash agnolotti\nCider-braised pork shoulder\nPlum and thyme galette",
              hint: "One item per line, served in order.",
              error: errors.menu,
              onInput: (value: string) => ctrl.updateCreateDraft({ menu: value }),
            }),
          ]),
          m("footer", { class: "modal-foot" }, [
            m(
              "p",
              { class: "modal-hint" },
              "Stored in memory on this machine — restarting the server resets the demo.",
            ),
            m("div", { class: "modal-actions" }, [
              m(
                "button",
                { class: "button button-quiet", type: "button", onclick: () => ctrl.closeCreate() },
                "Cancel",
              ),
              m(
                "button",
                { class: "button button-primary", type: "submit", disabled: ctrl.state.creating },
                ctrl.state.creating ? "Adding dinner…" : "Add dinner",
              ),
            ]),
          ]),
        ],
      ),
    ),
  );
}

/* -------------------------------------------------------------------------- */
/* Shell                                                                      */
/* -------------------------------------------------------------------------- */

function masthead(ctrl: TablelineController): m.Children {
  const { stats, statsLoading, statsError, lastSynced } = ctrl.state;
  let summary: string;
  if (stats === null && statsLoading) {
    summary = "Loading the table plan…";
  } else if (stats === null && statsError !== null) {
    summary = "Server offline — retry below";
  } else if (stats === null) {
    summary = "No summary available";
  } else {
    summary = `${plural(stats.dinnerCount, "dinner")} planned · ${stats.upcomingCount} upcoming · ${plural(stats.openTasks, "open task")}`;
  }

  return m("header", { class: "masthead" }, [
    m("div", { class: "masthead-inner" }, [
      m("div", { class: "brand" }, [
        m("span", { class: "brand-badge-mark" }, brandMark()),
        m("span", { class: "brand-copy" }, [
          m("span", { class: "brand-name" }, "Tableline"),
          m("span", { class: "brand-tag" }, "Supper-club planner"),
        ]),
        m("span", { class: "badge badge-local" }, [icon("spark"), "Local-first"]),
      ]),
      m(
        "nav",
        { class: "tabs", role: "tablist", "aria-label": "Tableline sections" },
        TABS.map((tab, index) =>
          m(
            "button",
            {
              key: tab.id,
              id: `tab-${tab.id}`,
              class: `tab${ctrl.state.tab === tab.id ? " is-active" : ""}`,
              type: "button",
              role: "tab",
              "aria-selected": ctrl.state.tab === tab.id ? "true" : "false",
              "aria-controls": `panel-${tab.id}`,
              tabindex: ctrl.state.tab === tab.id ? "0" : "-1",
              onclick: () => ctrl.setTab(tab.id),
              onkeydown: (event: KeyboardEvent) => handleTabKeys(ctrl, event, index),
            },
            tab.label,
          ),
        ),
      ),
      m("div", { class: "dateline" }, [
        m("span", { class: "dateline-date" }, FULL_DATE_FORMAT.format(new Date())),
        m("span", { class: "dateline-summary" }, summary),
        m(
          "span",
          { class: "dateline-sync" },
          lastSynced === null ? "Not synced yet" : `Synced ${formatTimeOfDay(lastSynced)}`,
        ),
      ]),
    ]),
  ]);
}

function handleTabKeys(ctrl: TablelineController, event: KeyboardEvent, index: number): void {
  let nextIndex: number | null = null;
  if (event.key === "ArrowRight") {
    nextIndex = (index + 1) % TABS.length;
  } else if (event.key === "ArrowLeft") {
    nextIndex = (index - 1 + TABS.length) % TABS.length;
  } else if (event.key === "Home") {
    nextIndex = 0;
  } else if (event.key === "End") {
    nextIndex = TABS.length - 1;
  }
  if (nextIndex === null) {
    return;
  }
  event.preventDefault();
  const next = TABS[nextIndex];
  ctrl.setTab(next.id);
  focusElement(`tab-${next.id}`);
}

function toasts(ctrl: TablelineController): m.Children {
  if (ctrl.state.toasts.length === 0) {
    return m("div", { class: "toast-stack", "aria-live": "polite", "aria-relevant": "additions" });
  }
  return m(
    "div",
    { class: "toast-stack", "aria-live": "polite", "aria-relevant": "additions" },
    ctrl.state.toasts.map((toast) =>
      m(
        "div",
        {
          class: `toast toast-${toast.tone}`,
          key: toast.id,
          role: toast.tone === "error" ? "alert" : "status",
        },
        [
          m(
            "span",
            { class: "toast-icon", "aria-hidden": "true" },
            icon(toast.tone === "error" ? "alert" : "check"),
          ),
          m("p", { class: "toast-message" }, toast.message),
          m(
            "button",
            {
              class: "toast-close",
              type: "button",
              "aria-label": "Dismiss notification",
              onclick: () => ctrl.dismissToast(toast.id),
            },
            icon("close"),
          ),
        ],
      ),
    ),
  );
}

function footer(): m.Children {
  return m("footer", { class: "footer" }, [
    m("p", { class: "footer-line" }, [
      "Tableline · a local-first supper-club planner · ",
      m("span", { class: "footer-quiet" }, "in-memory data, reset on restart"),
    ]),
  ]);
}

function renderApp(ctrl: TablelineController): m.Children {
  const modalOpen = ctrl.state.selectedId !== null || ctrl.state.createOpen;
  return m("div", { class: `app${modalOpen ? " has-overlay" : ""}` }, [
    m("a", { class: "skip-link", href: "#main" }, "Skip to main content"),
    masthead(ctrl),
    m(
      "main",
      { class: "main", id: "main" },
      ctrl.state.tab === "overview"
        ? overviewPanel(ctrl)
        : ctrl.state.tab === "dinners"
          ? dinnersPanel(ctrl)
          : activityPanel(ctrl),
    ),
    footer(),
    ctrl.state.selectedId === null ? null : detailDrawer(ctrl),
    ctrl.state.createOpen ? createModal(ctrl) : null,
    toasts(ctrl),
  ]);
}

const root = document.getElementById("app")!;
const controller = new TablelineController(createTablelineApi());
m.mount(root, { view: () => renderApp(controller) });
