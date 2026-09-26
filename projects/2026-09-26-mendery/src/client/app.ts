/**
 * Mendery client application.
 *
 * One Alpine.js data component drives the whole browser experience: it loads
 * repairs and activity from the h3 API, derives the filtered workspace view,
 * and exposes the typed actions the template calls.
 *
 * Every call goes through {@link request}, which turns non-2xx responses into
 * friendly messages instead of unhandled rejections. Every mutation ends with
 * a refresh, so the queue, the counters and the activity trail always agree
 * with the API.
 */

import type {
  Activity,
  CreateRepairInput,
  Part,
  Priority,
  Repair,
  RepairStatus,
  UpdateRepairInput,
} from "../shared/types";

type ActivityKind = Activity["kind"];

export type DueTone = "none" | "overdue" | "soon" | "later";

export interface StatusOption {
  value: RepairStatus;
  label: string;
  count: number;
}

export interface Toast {
  id: string;
  tone: "success" | "error" | "info";
  message: string;
  repairId: string | null;
}

export interface RepairDraft {
  title: string;
  room: string;
  category: string;
  priority: Priority;
  /** Calendar date as `YYYY-MM-DD`, or an empty string when unscheduled. */
  dueDate: string;
  estimatedCost: number;
  notes: string;
}

/**
 * UI-side copy of the shared vocabulary. Keeping the literals local means the
 * browser never executes the contract module, while `satisfies` still fails
 * the build if the shared unions ever change.
 */
const STATUS_VALUES = [
  "backlog",
  "scheduled",
  "in-progress",
  "completed",
] as const satisfies readonly RepairStatus[];

const PRIORITY_VALUES = [
  "low",
  "medium",
  "high",
] as const satisfies readonly Priority[];

const ACTIVITY_KINDS = [
  "created",
  "updated",
  "status",
  "part",
] as const satisfies readonly ActivityKind[];

const STATUS_LABELS: Record<RepairStatus, string> = {
  backlog: "Backlog",
  scheduled: "Scheduled",
  "in-progress": "In progress",
  completed: "Completed",
};

const PRIORITY_LABELS: Record<Priority, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
};

/** Urgent, unfinished work sorts first; finished work sinks to the bottom. */
const STATUS_RANK: Record<RepairStatus, number> = {
  "in-progress": 0,
  scheduled: 1,
  backlog: 2,
  completed: 3,
};

const PRIORITY_RANK: Record<Priority, number> = { high: 0, medium: 1, low: 2 };

const DUE_SOON_DAYS = 7;
const TOAST_LIFETIME_MS = 7000;
const MAX_TOASTS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

const API = {
  repairs: "/api/repairs",
  activity: "/api/activity",
  repair: (id: string) => `/api/repairs/${encodeURIComponent(id)}`,
  parts: (id: string) => `/api/repairs/${encodeURIComponent(id)}/parts`,
  part: (id: string, partId: string) =>
    `/api/repairs/${encodeURIComponent(id)}/parts/${encodeURIComponent(partId)}`,
};

const WHOLE_CURRENCY = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

const CENT_CURRENCY = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const DATE_FORMAT = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
});

const DATE_YEAR_FORMAT = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
});

const DATE_TIME_FORMAT = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

const RELATIVE_FORMAT = new Intl.RelativeTimeFormat("en-US", {
  numeric: "auto",
});

class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

/** Sends a JSON request and normalises every failure into an {@link ApiError}. */
async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (init.body !== undefined) headers.set("Content-Type", "application/json");

  let response: Response;
  try {
    response = await fetch(path, { ...init, headers });
  } catch {
    throw new ApiError(
      "Mendery could not reach the API. Check that the server is running and try again.",
      0,
    );
  }

  const text = await response.text();
  let payload: unknown = null;
  if (text.trim().length > 0) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = text;
    }
  }

  if (!response.ok) {
    throw new ApiError(describeFailure(payload, response), response.status);
  }

  return payload as T;
}

function describeFailure(payload: unknown, response: Response): string {
  if (typeof payload === "string" && payload.trim().length > 0) {
    return payload.trim();
  }
  if (isRecord(payload)) {
    const direct = readString(
      payload,
      "error",
      "message",
      "statusMessage",
      "detail",
    );
    if (direct !== null) return direct;
    if (isRecord(payload.error)) {
      const nested = readString(payload.error, "message", "detail");
      if (nested !== null) return nested;
    }
  }
  const status = `${response.status} ${response.statusText}`.trim();
  return `The request failed (${status || "network error"}).`;
}

function messageOf(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message.trim();
  }
  return "Something went wrong. Please try again.";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readString(
  record: Record<string, unknown>,
  ...keys: string[]
): string | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }
  return null;
}

function readNumber(
  record: Record<string, unknown>,
  fallback: number,
  ...keys: string[]
): number {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim().length > 0) {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return fallback;
}

function readBoolean(
  record: Record<string, unknown>,
  fallback: boolean,
  ...keys: string[]
): boolean {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "boolean") return value;
  }
  return fallback;
}

function pickLiteral<T extends string>(
  values: readonly T[],
  value: unknown,
  fallback: T,
): T {
  return typeof value === "string" &&
    (values as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

function normalizePart(raw: unknown, index: number): Part {
  const record = isRecord(raw) ? raw : {};
  return {
    id: readString(record, "id", "partId") ?? `part-${index + 1}`,
    name: readString(record, "name", "label", "title") ?? `Part ${index + 1}`,
    complete: readBoolean(record, false, "complete", "completed", "done"),
    createdAt:
      readString(record, "createdAt", "created_at") ?? new Date().toISOString(),
  };
}

function normalizeRepair(raw: unknown, index: number): Repair {
  const record = isRecord(raw) ? raw : {};
  const createdAt = readString(record, "createdAt", "created_at");
  return {
    id: readString(record, "id") ?? `repair-${index + 1}`,
    title: readString(record, "title") ?? "Untitled repair",
    room: readString(record, "room") ?? "Unassigned",
    category: readString(record, "category") ?? "General",
    priority: pickLiteral(PRIORITY_VALUES, record.priority, "medium"),
    status: pickLiteral(STATUS_VALUES, record.status, "backlog"),
    dueDate: readString(record, "dueDate", "due_date"),
    estimatedCost: Math.max(
      0,
      readNumber(record, 0, "estimatedCost", "estimated_cost", "cost"),
    ),
    notes: readString(record, "notes") ?? "",
    parts: Array.isArray(record.parts) ? record.parts.map(normalizePart) : [],
    createdAt: createdAt ?? new Date().toISOString(),
    updatedAt:
      readString(record, "updatedAt", "updated_at") ??
      createdAt ??
      new Date().toISOString(),
  };
}

function normalizeActivity(raw: unknown, index: number): Activity {
  const record = isRecord(raw) ? raw : {};
  return {
    id: readString(record, "id") ?? `activity-${index + 1}`,
    repairId: readString(record, "repairId", "repair_id"),
    kind: pickLiteral(ACTIVITY_KINDS, record.kind, "updated"),
    text:
      readString(record, "text", "message", "summary") ?? "Workspace updated",
    createdAt:
      readString(record, "createdAt", "created_at") ?? new Date().toISOString(),
  };
}

function extractRepairs(payload: unknown): Repair[] {
  const list = Array.isArray(payload)
    ? payload
    : isRecord(payload) && Array.isArray(payload.repairs)
      ? payload.repairs
      : [];
  return list.map(normalizeRepair);
}

function extractActivity(payload: unknown): Activity[] {
  const list = Array.isArray(payload)
    ? payload
    : isRecord(payload) && Array.isArray(payload.activity)
      ? payload.activity
      : [];
  return list.map(normalizeActivity);
}

/** Reads a single repair from `{ repair }`, a bare repair, or a one-item list. */
function extractRepair(payload: unknown): Repair | null {
  if (isRecord(payload)) {
    if (isRecord(payload.repair)) return normalizeRepair(payload.repair, 0);
    if (typeof payload.id === "string") return normalizeRepair(payload, 0);
  }
  if (Array.isArray(payload) && payload.length > 0) {
    return normalizeRepair(payload[0], 0);
  }
  return null;
}

function emptyDraft(): RepairDraft {
  return {
    title: "",
    room: "",
    category: "",
    priority: "medium",
    dueDate: "",
    estimatedCost: 0,
    notes: "",
  };
}

/** Parses `YYYY-MM-DD` and ISO timestamps into a local `Date`. */
function parseDate(value: string | null | undefined): Date | null {
  if (typeof value !== "string" || value.trim().length === 0) return null;
  const trimmed = value.trim();
  const parsed = new Date(
    trimmed.length === 10 ? `${trimmed}T00:00:00` : trimmed,
  );
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/** Whole calendar days between today and `value`; `NaN` when unparseable. */
function daysUntil(value: string | null): number {
  const target = parseDate(value);
  if (target === null) return Number.NaN;
  const today = startOfDay(new Date()).getTime();
  return Math.round((startOfDay(target).getTime() - today) / DAY_MS);
}

function formatDateLabel(value: string | null): string {
  const date = parseDate(value);
  if (date === null) return "No date";
  return date.getFullYear() === new Date().getFullYear()
    ? DATE_FORMAT.format(date)
    : DATE_YEAR_FORMAT.format(date);
}

function formatCurrencyLabel(value: number): string {
  const safe = Number.isFinite(value) ? Math.max(0, value) : 0;
  return Number.isInteger(safe)
    ? WHOLE_CURRENCY.format(safe)
    : CENT_CURRENCY.format(safe);
}

function formatRelativeLabel(value: string | null): string {
  const date = parseDate(value);
  if (date === null) return "just now";
  const minutes = Math.round((date.getTime() - Date.now()) / 60000);
  if (Math.abs(minutes) < 1) return "just now";
  if (Math.abs(minutes) < 60) return RELATIVE_FORMAT.format(minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return RELATIVE_FORMAT.format(hours, "hour");
  const days = Math.round(hours / 24);
  if (Math.abs(days) < 31) return RELATIVE_FORMAT.format(days, "day");
  const months = Math.round(days / 30);
  if (Math.abs(months) < 12) return RELATIVE_FORMAT.format(months, "month");
  return RELATIVE_FORMAT.format(Math.round(days / 365), "year");
}

function focusElement(id: string): void {
  if (typeof window === "undefined") return;
  window.requestAnimationFrame(() => {
    const element = document.getElementById(id);
    if (element instanceof HTMLElement) element.focus();
  });
}

function lockScroll(locked: boolean): void {
  if (typeof document === "undefined") return;
  document.body.classList.toggle("is-locked", locked);
}

export interface MenderyApp {
  // ---- state -------------------------------------------------------------
  repairs: Repair[];
  activity: Activity[];
  loading: boolean;
  refreshing: boolean;
  saving: boolean;
  error: string | null;
  selectedRepairId: string | null;
  query: string;
  statusFilter: "all" | RepairStatus;
  roomFilter: string;
  draft: RepairDraft;
  formOpen: boolean;
  formError: string | null;
  newPartName: string;
  pending: Record<string, boolean>;
  toasts: Toast[];
  lastSyncedAt: string | null;
  toastSeq: number;

  // ---- vocabulary --------------------------------------------------------
  statuses: StatusOption[];
  priorities: readonly Priority[];
  rooms: string[];
  categories: string[];

  // ---- derived -----------------------------------------------------------
  sortedRepairs: Repair[];
  filteredRepairs: Repair[];
  selectedRepair: Repair | null;
  selectedProgressPercent: number;
  totalRepairs: number;
  activeRepairs: number;
  completedCount: number;
  openSpend: number;
  dueSoonCount: number;
  dueSoonRepairs: Repair[];
  nextUp: Repair[];
  hasFilters: boolean;
  resultsLabel: string;
  syncLabel: string;

  // ---- actions -----------------------------------------------------------
  init(): Promise<void>;
  load(options?: { silent?: boolean }): Promise<void>;
  refresh(): Promise<void>;
  selectRepair(id: string): void;
  changeStatus(status: string): Promise<void>;
  togglePart(part: Part): Promise<void>;
  addPart(): Promise<void>;
  openForm(): void;
  closeForm(): void;
  submitForm(): Promise<void>;
  dismissToast(id: string): void;
  selectToast(toast: Toast): void;
  clearFilters(): void;
  isBusy(id: string): boolean;
  applyPart(repairId: string, partId: string, complete: boolean): void;
  scrollDetailIntoView(): void;
  ensureSelection(): void;
  mergeRepair(repair: Repair): void;
  setPending(id: string, value: boolean): void;
  pushToast(
    tone: Toast["tone"],
    message: string,
    repairId?: string | null,
  ): void;
  failWith(error: unknown): void;

  // ---- formatting --------------------------------------------------------
  statusLabel(status: RepairStatus): string;
  priorityLabel(priority: Priority): string;
  formatCurrency(value: number): string;
  formatDateTime(value: string | null): string;
  formatDueLabel(dueDate: string | null, completed?: boolean): string;
  formatRelativeTime(value: string | null): string;
  dueTone(repair: Repair): DueTone;
  isOverdue(repair: Repair): boolean;
  partsDone(repair: Repair): number;
  partsPercent(repair: Repair): number;
  progressLabel(repair: Repair): string;
}

export function menderyApp(): MenderyApp {
  const app: MenderyApp = {
    repairs: [],
    activity: [],
    loading: true,
    refreshing: false,
    saving: false,
    error: null,
    selectedRepairId: null,
    query: "",
    statusFilter: "all",
    roomFilter: "all",
    draft: emptyDraft(),
    formOpen: false,
    formError: null,
    newPartName: "",
    pending: {},
    toasts: [],
    lastSyncedAt: null,
    toastSeq: 0,

    get statuses(): StatusOption[] {
      return STATUS_VALUES.map((value) => ({
        value,
        label: STATUS_LABELS[value],
        count: this.repairs.filter((repair) => repair.status === value).length,
      }));
    },

    get priorities(): readonly Priority[] {
      return PRIORITY_VALUES;
    },

    get rooms(): string[] {
      return uniqueSorted(this.repairs.map((repair) => repair.room));
    },

    get categories(): string[] {
      return uniqueSorted(this.repairs.map((repair) => repair.category));
    },

    get sortedRepairs(): Repair[] {
      return [...this.repairs].sort((a, b) => {
        if (
          a.status !== b.status &&
          (a.status === "completed") !== (b.status === "completed")
        ) {
          return a.status === "completed" ? 1 : -1;
        }
        const statusDelta = STATUS_RANK[a.status] - STATUS_RANK[b.status];
        if (statusDelta !== 0) return statusDelta;
        const dueDelta = dueSortValue(a.dueDate) - dueSortValue(b.dueDate);
        if (dueDelta !== 0) return dueDelta;
        const priorityDelta =
          PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
        if (priorityDelta !== 0) return priorityDelta;
        return b.updatedAt.localeCompare(a.updatedAt);
      });
    },

    get filteredRepairs(): Repair[] {
      const needle = this.query.trim().toLowerCase();
      return this.sortedRepairs.filter((repair) => {
        if (
          this.statusFilter !== "all" &&
          repair.status !== this.statusFilter
        ) {
          return false;
        }
        if (this.roomFilter !== "all" && repair.room !== this.roomFilter) {
          return false;
        }
        if (needle.length === 0) return true;
        return searchableText(repair).includes(needle);
      });
    },

    get selectedRepair(): Repair | null {
      return (
        this.repairs.find((repair) => repair.id === this.selectedRepairId) ??
        null
      );
    },

    get selectedProgressPercent(): number {
      const repair = this.selectedRepair;
      return repair === null ? 0 : this.partsPercent(repair);
    },

    get totalRepairs(): number {
      return this.repairs.length;
    },

    get activeRepairs(): number {
      return this.repairs.filter((repair) => repair.status !== "completed")
        .length;
    },

    get completedCount(): number {
      return this.repairs.filter((repair) => repair.status === "completed")
        .length;
    },

    get openSpend(): number {
      return roundCurrency(
        this.repairs
          .filter((repair) => repair.status !== "completed")
          .reduce((total, repair) => total + repair.estimatedCost, 0),
      );
    },

    get dueSoonCount(): number {
      return this.dueSoonRepairs.length;
    },

    get dueSoonRepairs(): Repair[] {
      return this.sortedRepairs.filter((repair) => {
        if (repair.status === "completed") return false;
        const days = daysUntil(repair.dueDate);
        return !Number.isNaN(days) && days <= DUE_SOON_DAYS;
      });
    },

    get nextUp(): Repair[] {
      return this.sortedRepairs
        .filter((repair) => repair.status !== "completed")
        .slice(0, 3);
    },

    get hasFilters(): boolean {
      return (
        this.query.trim().length > 0 ||
        this.statusFilter !== "all" ||
        this.roomFilter !== "all"
      );
    },

    get resultsLabel(): string {
      const visible = this.filteredRepairs.length;
      const total = this.totalRepairs;
      if (total === 0) return "The queue is empty";
      if (!this.hasFilters) {
        return `${total} ${total === 1 ? "repair" : "repairs"} in the queue`;
      }
      return `${visible} of ${total} ${total === 1 ? "repair" : "repairs"} shown`;
    },

    get syncLabel(): string {
      return this.lastSyncedAt === null
        ? "Not synced yet"
        : `Synced ${this.formatRelativeTime(this.lastSyncedAt)}`;
    },

    async init(): Promise<void> {
      await this.load();
    },

    /** Fetches both collections; keeps current data when a refresh fails. */
    async load(options: { silent?: boolean } = {}): Promise<void> {
      if (options.silent === true) {
        this.refreshing = true;
      } else {
        this.loading = true;
        this.refreshing = true;
      }
      this.error = null;

      try {
        const [repairsPayload, activityPayload] = await Promise.all([
          request<unknown>(API.repairs),
          request<unknown>(API.activity),
        ]);
        this.repairs = extractRepairs(repairsPayload);
        this.activity = extractActivity(activityPayload);
        this.lastSyncedAt = new Date().toISOString();
        this.ensureSelection();
      } catch (error) {
        this.error = messageOf(error);
      } finally {
        this.loading = false;
        this.refreshing = false;
      }
    },

    async refresh(): Promise<void> {
      await this.load({ silent: true });
    },

    selectRepair(id: string): void {
      this.selectedRepairId = id;
      this.scrollDetailIntoView();
    },

    async changeStatus(status: string): Promise<void> {
      const repair = this.selectedRepair;
      if (repair === null || this.isBusy(repair.id)) return;
      if (!isStatus(status)) {
        this.pushToast(
          "error",
          "That status is not part of the repair workflow.",
        );
        return;
      }
      if (repair.status === status) return;

      const previousStatus = repair.status;
      this.mergeRepair({ ...repair, status });
      this.setPending(repair.id, true);
      this.saving = true;

      try {
        const payload = await request<unknown>(API.repair(repair.id), {
          method: "PATCH",
          body: JSON.stringify({ status } satisfies UpdateRepairInput),
        });
        const updated = extractRepair(payload);
        if (updated !== null) this.mergeRepair(updated);
        await this.load({ silent: true });
        this.pushToast(
          "success",
          `“${repair.title}” moved to ${STATUS_LABELS[status]}.`,
          repair.id,
        );
      } catch (error) {
        this.mergeRepair({ ...repair, status: previousStatus });
        this.failWith(error);
      } finally {
        this.setPending(repair.id, false);
        this.saving = false;
      }
    },

    async togglePart(part: Part): Promise<void> {
      const repair = this.selectedRepair;
      if (repair === null || this.isBusy(repair.id)) return;

      const nextComplete = !part.complete;
      this.applyPart(repair.id, part.id, nextComplete);
      this.setPending(repair.id, true);
      this.saving = true;

      try {
        await request<unknown>(API.part(repair.id, part.id), {
          method: "PATCH",
          body: JSON.stringify({ complete: nextComplete }),
        });
        await this.load({ silent: true });
        this.pushToast(
          "success",
          nextComplete
            ? `“${part.name}” is ready to go.`
            : `“${part.name}” is back on the shopping list.`,
          repair.id,
        );
      } catch (error) {
        this.applyPart(repair.id, part.id, part.complete);
        this.failWith(error);
      } finally {
        this.setPending(repair.id, false);
        this.saving = false;
      }
    },

    async addPart(): Promise<void> {
      const repair = this.selectedRepair;
      const name = this.newPartName.trim();
      if (repair === null || name.length === 0 || this.isBusy(repair.id))
        return;

      this.setPending(repair.id, true);
      this.saving = true;

      try {
        await request<unknown>(API.parts(repair.id), {
          method: "POST",
          body: JSON.stringify({ name }),
        });
        this.newPartName = "";
        await this.load({ silent: true });
        this.pushToast(
          "success",
          `Added “${name}” to the parts list.`,
          repair.id,
        );
      } catch (error) {
        this.failWith(error);
      } finally {
        this.setPending(repair.id, false);
        this.saving = false;
      }
    },

    openForm(): void {
      this.formError = null;
      this.draft = emptyDraft();
      this.formOpen = true;
      lockScroll(true);
      focusElement("repair-title");
    },

    closeForm(): void {
      if (this.saving) return;
      this.formOpen = false;
      this.draft = emptyDraft();
      lockScroll(false);
      focusElement("open-repair-form");
    },

    async submitForm(): Promise<void> {
      if (this.saving) return;

      const input: CreateRepairInput = {
        title: this.draft.title.trim(),
        room: this.draft.room.trim() || "Unassigned",
        category: this.draft.category.trim() || "General",
        priority: this.draft.priority,
        dueDate:
          this.draft.dueDate.trim().length > 0
            ? this.draft.dueDate.trim()
            : null,
        estimatedCost: roundCurrency(
          Number.isFinite(this.draft.estimatedCost)
            ? Math.max(0, this.draft.estimatedCost)
            : 0,
        ),
        notes: this.draft.notes.trim(),
      };

      if (input.title.length === 0) {
        this.formError = "Give the repair a short title so it is easy to spot.";
        return;
      }

      this.saving = true;
      this.formError = null;

      try {
        const payload = await request<unknown>(API.repairs, {
          method: "POST",
          body: JSON.stringify(input),
        });
        const created = extractRepair(payload);
        this.formOpen = false;
        this.draft = emptyDraft();
        lockScroll(false);
        await this.load({ silent: true });
        if (created !== null) {
          this.selectRepair(created.id);
        } else {
          this.ensureSelection();
        }
        this.pushToast(
          "success",
          `“${input.title}” joined the queue.`,
          created?.id ?? null,
        );
        focusElement("open-repair-form");
      } catch (error) {
        this.formError = messageOf(error);
      } finally {
        this.saving = false;
      }
    },

    dismissToast(id: string): void {
      this.toasts = this.toasts.filter((toast) => toast.id !== id);
    },

    selectToast(toast: Toast): void {
      if (toast.repairId !== null) this.selectRepair(toast.repairId);
      this.dismissToast(toast.id);
    },

    clearFilters(): void {
      this.query = "";
      this.statusFilter = "all";
      this.roomFilter = "all";
    },

    isBusy(id: string): boolean {
      return this.pending[id] === true;
    },

    /** Keeps the detail panel filled: reselect the first visible repair. */
    ensureSelection(): void {
      const stillThere =
        this.selectedRepairId !== null &&
        this.repairs.some((repair) => repair.id === this.selectedRepairId);
      if (stillThere) return;
      const first = this.filteredRepairs[0] ?? this.repairs[0];
      this.selectedRepairId = first === undefined ? null : first.id;
    },

    mergeRepair(repair: Repair): void {
      const exists = this.repairs.some((item) => item.id === repair.id);
      this.repairs = exists
        ? this.repairs.map((item) => (item.id === repair.id ? repair : item))
        : [repair, ...this.repairs];
    },

    setPending(id: string, value: boolean): void {
      this.pending = { ...this.pending, [id]: value };
    },

    pushToast(
      tone: Toast["tone"],
      message: string,
      repairId: string | null = null,
    ): void {
      this.toastSeq += 1;
      const toast: Toast = {
        id: `toast-${this.toastSeq}`,
        tone,
        message,
        repairId,
      };
      this.toasts = [...this.toasts, toast].slice(-MAX_TOASTS);
      if (typeof window === "undefined") return;
      window.setTimeout(() => this.dismissToast(toast.id), TOAST_LIFETIME_MS);
    },

    failWith(error: unknown): void {
      const message = messageOf(error);
      this.error = message;
      this.pushToast("error", message);
    },

    statusLabel(status: RepairStatus): string {
      return STATUS_LABELS[status] ?? "Backlog";
    },

    priorityLabel(priority: Priority): string {
      return PRIORITY_LABELS[priority] ?? "Medium";
    },

    formatCurrency(value: number): string {
      return formatCurrencyLabel(value);
    },

    formatDateTime(value: string | null): string {
      const date = parseDate(value);
      return date === null ? "No date" : DATE_TIME_FORMAT.format(date);
    },

    formatDueLabel(dueDate: string | null, completed = false): string {
      const date = parseDate(dueDate);
      if (date === null) return "No due date";
      const days = daysUntil(dueDate);
      if (completed) return `Was due ${formatDateLabel(dueDate)}`;
      if (days < -1) return `${Math.abs(days)} days overdue`;
      if (days === -1) return "1 day overdue";
      if (days === 0) return "Due today";
      if (days === 1) return "Due tomorrow";
      if (days <= DUE_SOON_DAYS) return `Due in ${days} days`;
      return `Due ${formatDateLabel(dueDate)}`;
    },

    formatRelativeTime(value: string | null): string {
      return formatRelativeLabel(value);
    },

    dueTone(repair: Repair): DueTone {
      if (repair.status === "completed") return "later";
      const days = daysUntil(repair.dueDate);
      if (Number.isNaN(days)) return "none";
      if (days < 0) return "overdue";
      if (days <= DUE_SOON_DAYS) return "soon";
      return "later";
    },

    isOverdue(repair: Repair): boolean {
      return this.dueTone(repair) === "overdue";
    },

    partsDone(repair: Repair): number {
      return repair.parts.filter((part) => part.complete).length;
    },

    partsPercent(repair: Repair): number {
      if (repair.parts.length === 0) {
        return repair.status === "completed" ? 100 : 0;
      }
      return Math.round((this.partsDone(repair) / repair.parts.length) * 100);
    },

    progressLabel(repair: Repair): string {
      if (repair.parts.length === 0) return "No parts tracked yet";
      return `${this.partsDone(repair)} of ${repair.parts.length} parts ready`;
    },

    /** Re-applies a part locally so the checkbox responds before the request. */
    applyPart(repairId: string, partId: string, complete: boolean): void {
      this.repairs = this.repairs.map((repair) =>
        repair.id === repairId
          ? {
              ...repair,
              parts: repair.parts.map((part) =>
                part.id === partId ? { ...part, complete } : part,
              ),
            }
          : repair,
      );
    },

    /** On narrow screens the detail panel lives below the list. */
    scrollDetailIntoView(): void {
      if (typeof window === "undefined") return;
      if (!window.matchMedia("(max-width: 1080px)").matches) return;
      const panel = document.getElementById("repair-detail");
      if (panel === null) return;
      const reduced = window.matchMedia(
        "(prefers-reduced-motion: reduce)",
      ).matches;
      panel.scrollIntoView({
        behavior: reduced ? "auto" : "smooth",
        block: "start",
      });
    },
  };

  return app;
}

/* ------------------------------------------------------------------ *
 * Small pure helpers used by the component above.
 * ------------------------------------------------------------------ */

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values.filter((value) => value.trim().length > 0))].sort(
    (a, b) => a.localeCompare(b),
  );
}

function searchableText(repair: Repair): string {
  return [
    repair.title,
    repair.room,
    repair.category,
    repair.notes,
    ...repair.parts.map((part) => part.name),
  ]
    .join(" ")
    .toLowerCase();
}

function dueSortValue(dueDate: string | null): number {
  const date = parseDate(dueDate);
  return date === null ? Number.MAX_SAFE_INTEGER : date.getTime();
}

function roundCurrency(value: number): number {
  return Math.round(value * 100) / 100;
}

function isStatus(value: string): value is RepairStatus {
  return (STATUS_VALUES as readonly string[]).includes(value);
}

export default menderyApp;
