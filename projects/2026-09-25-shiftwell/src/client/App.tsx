import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";

import {
  SHIFT_STATUSES,
  type ActivityEntry,
  type CreateShiftInput,
  type Shift,
  type ShiftAssignment,
  type ShiftStatus,
  type StatusFilter,
  type Summary,
  type Volunteer,
} from "./types";

type FocusTarget = { readonly current: HTMLElement | null };

type ToastTone = "success" | "error" | "info";

interface Toast {
  id: number;
  tone: ToastTone;
  message: string;
}

type ModalState =
  | { kind: "add" }
  | { kind: "assign"; shiftId: string; returnToDetail: boolean }
  | { kind: "detail"; shiftId: string }
  | null;

interface NavItem {
  id: string;
  label: string;
  icon: ReactNode;
}

const STATUS_LABELS: Record<ShiftStatus, string> = {
  open: "Open",
  covered: "Covered",
  "in-progress": "In progress",
  complete: "Complete",
};

const STATUS_FILTERS: ReadonlyArray<{ value: StatusFilter; label: string }> = [
  { value: "all", label: "All shifts" },
  ...SHIFT_STATUSES.map((status) => ({
    value: status as StatusFilter,
    label: STATUS_LABELS[status],
  })),
];

const NEXT_STATUS: Partial<Record<ShiftStatus, ShiftStatus>> = {
  open: "covered",
  covered: "in-progress",
  "in-progress": "complete",
};

const ADVANCE_LABEL: Record<ShiftStatus, string> = {
  open: "Mark covered",
  covered: "Start shift",
  "in-progress": "Mark complete",
  complete: "Completed",
};

const MONTH_NAMES = [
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
const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface DateParts {
  year: number;
  month: number;
  day: number;
}

interface ShiftDateLabel {
  weekday: string;
  day: string;
  month: string;
  full: string;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asString(value: unknown, fallback = ""): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return fallback;
}

function asNumber(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value)))
    return Number(value);
  return fallback;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function clampCount(value: unknown): number {
  return Math.max(0, Math.round(asNumber(value, 0)));
}

function clampPercent(value: unknown): number {
  return Math.min(100, Math.max(0, Math.round(asNumber(value, 0))));
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

function isAbortError(error: unknown): boolean {
  if (error === null || typeof error !== "object") return false;
  return (error as { name?: unknown }).name === "AbortError";
}

function parseDateParts(value: string): DateParts | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1] ?? "");
  const month = Number(match[2] ?? "");
  const day = Number(match[3] ?? "");
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  )
    return null;
  return { year, month, day };
}

/** Formats a YYYY-MM-DD string without ever touching the local timezone. */
function formatShiftDate(value: string): ShiftDateLabel | null {
  const parts = parseDateParts(value);
  if (!parts) return null;
  const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  const weekday = WEEKDAY_NAMES[date.getUTCDay()] ?? "";
  const month = MONTH_NAMES[parts.month - 1] ?? "";
  return {
    weekday,
    day: String(parts.day).padStart(2, "0"),
    month,
    full: `${weekday}, ${month} ${parts.day}, ${parts.year}`,
  };
}

function parseClock(value: string): { hours: number; minutes: number } | null {
  const match = /^(\d{1,2}):(\d{2})/.exec(value.trim());
  if (!match) return null;
  const hours = Number(match[1] ?? "");
  const minutes = Number(match[2] ?? "");
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || hours > 23 || minutes > 59)
    return null;
  return { hours, minutes };
}

function isClockInput(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value.trim());
}

function formatClock(value: string): string {
  const parsed = parseClock(value);
  if (!parsed) return value.trim() || "—";
  const suffix = parsed.hours < 12 ? "AM" : "PM";
  const hour12 = parsed.hours % 12 === 0 ? 12 : parsed.hours % 12;
  return `${hour12}:${String(parsed.minutes).padStart(2, "0")} ${suffix}`;
}

function formatTimeRange(start: string, end: string): string {
  return `${formatClock(start)} – ${formatClock(end)}`;
}

function formatTimestamp(value: string | undefined): string | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(value.trim());
  if (!match) return null;
  const month = MONTH_NAMES[Number(match[2] ?? "0") - 1];
  if (!month) return null;
  return `${month} ${Number(match[3] ?? "0")} · ${match[4] ?? "00"}:${match[5] ?? "00"}`;
}

/** The only place the dashboard reads the current clock; every shift label is derived from data. */
function currentDateContext(): { label: string; greeting: string; iso: string } {
  const now = new Date();
  const iso = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-${String(now.getUTCDate()).padStart(2, "0")}`;
  const weekday = WEEKDAY_NAMES[now.getUTCDay()] ?? "";
  const month = MONTH_NAMES[now.getUTCMonth()] ?? "";
  const hour = now.getHours();
  const greeting =
    hour < 12
      ? "Good morning, coordinator"
      : hour < 18
        ? "Good afternoon, coordinator"
        : "Good evening, coordinator";
  return { label: `${weekday}, ${month} ${now.getUTCDate()}`, greeting, iso };
}

function asStatus(value: unknown): ShiftStatus {
  const raw = asString(value)
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-");
  if (raw === "open" || raw === "covered" || raw === "in-progress" || raw === "complete")
    return raw;
  if (raw === "completed" || raw === "done" || raw === "finished") return "complete";
  if (raw === "full" || raw === "filled" || raw === "assigned") return "covered";
  if (raw === "active" || raw === "running" || raw === "started") return "in-progress";
  return "open";
}

function normalizeAssignment(value: unknown): ShiftAssignment | null {
  const record = asRecord(value);
  const volunteerId = asString(record.volunteerId ?? record.id ?? record.value).trim();
  if (!volunteerId) return null;
  const volunteerName = asString(record.volunteerName ?? record.name ?? record.label).trim();
  const assignedAt = asString(record.assignedAt ?? record.createdAt).trim();
  return {
    volunteerId,
    ...(volunteerName ? { volunteerName } : {}),
    ...(assignedAt ? { assignedAt } : {}),
  };
}

function normalizeAssignments(record: Record<string, unknown>): ShiftAssignment[] {
  const raw = [
    ...asArray(record.assignments),
    ...asArray(record.assignedVolunteers),
    ...asArray(record.volunteers),
    ...asArray(record.assignedVolunteerIds).map((volunteerId) => ({ volunteerId })),
  ];
  const seen = new Set<string>();
  const assignments: ShiftAssignment[] = [];
  for (const entry of raw) {
    const assignment =
      typeof entry === "string"
        ? normalizeAssignment({ volunteerId: entry })
        : normalizeAssignment(entry);
    if (!assignment || seen.has(assignment.volunteerId)) continue;
    seen.add(assignment.volunteerId);
    assignments.push(assignment);
  }
  return assignments;
}

function normalizeShift(value: unknown): Shift {
  const record = asRecord(value);
  const title = asString(record.title ?? record.name).trim() || "Untitled shift";
  const date = asString(record.date ?? record.day).trim();
  const startTime = asString(record.startTime ?? record.start ?? record.from).trim();
  const endTime = asString(record.endTime ?? record.end ?? record.to).trim();
  const location = asString(record.location ?? record.place ?? record.venue).trim();
  const notes = asString(record.notes ?? record.note ?? record.description).trim();
  const needed = Math.max(
    1,
    Math.round(asNumber(record.needed ?? record.slots ?? record.required, 1)),
  );
  const assignments = normalizeAssignments(record);
  const explicitCount =
    record.assignedCount ??
    record.filled ??
    (typeof record.assigned === "number" ? record.assigned : undefined);
  const assignedCount = Math.max(assignments.length, clampCount(explicitCount));
  const status = asStatus(record.status ?? (assignedCount >= needed ? "covered" : "open"));
  const id =
    asString(record.id ?? record.shiftId ?? record.slug).trim() ||
    `${date || "shift"}-${startTime || "0000"}-${slugify(title) || "shift"}`;
  return {
    id,
    title,
    date,
    startTime,
    endTime,
    location,
    needed,
    ...(notes ? { notes } : {}),
    status,
    assignments,
    assignedCount,
  };
}

function normalizeShiftList(value: unknown): Shift[] {
  const list = Array.isArray(value) ? value : asArray(asRecord(value).shifts);
  return list.map(normalizeShift).sort((left, right) => {
    if (left.date !== right.date) return left.date < right.date ? -1 : 1;
    return left.startTime < right.startTime ? -1 : left.startTime > right.startTime ? 1 : 0;
  });
}

function normalizeSummary(value: unknown, fallback: Summary | null): Summary {
  const record = asRecord(value);
  if (Object.keys(record).length === 0) {
    return (
      fallback ?? {
        upcomingShifts: 0,
        openShifts: 0,
        volunteers: 0,
        coveragePercent: 0,
        nextShift: null,
      }
    );
  }
  const hasNextShiftKey = "nextShift" in record || "next" in record;
  const nextShiftValue = record.nextShift ?? record.next;
  const nextShift = nextShiftValue
    ? normalizeShift(nextShiftValue)
    : hasNextShiftKey
      ? null
      : (fallback?.nextShift ?? null);
  return {
    upcomingShifts: clampCount(
      record.upcomingShifts ?? record.upcoming ?? fallback?.upcomingShifts,
    ),
    openShifts: clampCount(record.openShifts ?? record.open ?? fallback?.openShifts),
    volunteers: clampCount(record.volunteers ?? record.volunteerCount ?? fallback?.volunteers),
    coveragePercent: clampPercent(
      record.coveragePercent ?? record.coverage ?? fallback?.coveragePercent,
    ),
    nextShift,
  };
}

function normalizeVolunteers(value: unknown): Volunteer[] {
  const list = Array.isArray(value) ? value : asArray(asRecord(value).volunteers);
  return list.map((entry, index) => {
    const record = asRecord(entry);
    const email = asString(record.email).trim();
    const name = asString(record.name ?? record.fullName ?? record.displayName).trim();
    const id = asString(record.id ?? record.volunteerId).trim() || `volunteer-${index + 1}`;
    const role = asString(record.role ?? record.title ?? record.skill).trim();
    const phone = asString(record.phone).trim();
    const notes = asString(record.notes).trim();
    const completed =
      record.shiftsCompleted ??
      record.completedShifts ??
      (typeof record.shifts === "number" ? record.shifts : undefined);
    return {
      id,
      name: name || email || `Volunteer ${index + 1}`,
      ...(email ? { email } : {}),
      ...(role ? { role } : {}),
      ...(phone ? { phone } : {}),
      ...(notes ? { notes } : {}),
      ...(completed === undefined ? {} : { shiftsCompleted: clampCount(completed) }),
    };
  });
}

function activityMessage(kind: string, volunteerName: string, shiftTitle: string): string {
  const who = volunteerName || "A volunteer";
  const shift = shiftTitle || "a shift";
  const normalized = kind.toLowerCase();
  if (normalized.includes("assign") || normalized.includes("signup"))
    return `${who} joined ${shift}`;
  if (normalized.includes("remove") || normalized.includes("cancel"))
    return `${who} was removed from ${shift}`;
  if (
    normalized.includes("status") ||
    normalized.includes("complete") ||
    normalized.includes("progress")
  )
    return `${shift} moved ${kind ? kind.replace(/[-_]+/g, " ") : "forward"}`;
  if (normalized.includes("shift") || normalized.includes("create"))
    return `${shift} was added to the board`;
  return "The rota was updated";
}

function normalizeActivity(value: unknown): ActivityEntry[] {
  const list = Array.isArray(value) ? value : asArray(asRecord(value).activity);
  return list.map((entry, index) => {
    const record = asRecord(entry);
    const kind = asString(record.kind ?? record.type ?? record.action).trim();
    const volunteerName = asString(record.volunteerName ?? record.volunteer).trim();
    const shiftTitle = asString(record.shiftTitle ?? record.shift ?? record.title).trim();
    const message = asString(
      record.message ?? record.text ?? record.description ?? record.summary,
    ).trim();
    const at = asString(record.at ?? record.createdAt ?? record.timestamp ?? record.time).trim();
    const shiftId = asString(record.shiftId).trim();
    return {
      id: asString(record.id).trim() || `activity-${index + 1}`,
      message: message || activityMessage(kind, volunteerName, shiftTitle),
      ...(kind ? { kind } : {}),
      ...(at ? { at } : {}),
      ...(shiftId ? { shiftId } : {}),
      ...(shiftTitle ? { shiftTitle } : {}),
      ...(volunteerName ? { volunteerName } : {}),
    };
  });
}

class ApiRequestError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
  }
}

function messageFor(error: unknown): string {
  if (error instanceof ApiRequestError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return "Something went wrong. Please try again.";
}

async function readJsonSafe(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

async function requestJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (init.body !== undefined) headers.set("Content-Type", "application/json");
  let response: Response;
  try {
    response = await fetch(path, { ...init, headers });
  } catch (error) {
    if (isAbortError(error)) throw error;
    throw new ApiRequestError(
      "Could not reach the Shiftwell API. Check your connection and try again.",
      0,
    );
  }
  if (!response.ok) {
    const payload = await readJsonSafe(response);
    const record = asRecord(payload);
    const detail = record.error ?? record.message ?? record.detail;
    throw new ApiRequestError(
      typeof detail === "string" && detail.trim()
        ? detail
        : `The server responded with ${response.status}. Please try again.`,
      response.status,
    );
  }
  if (response.status === 204) return undefined as T;
  return (await readJsonSafe(response)) as T;
}

function getFocusable(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (element) =>
      !element.hasAttribute("disabled") && element.getAttribute("aria-hidden") !== "true",
  );
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function assignmentName(
  assignment: ShiftAssignment,
  index: ReadonlyMap<string, Volunteer>,
): string {
  const explicit = assignment.volunteerName?.trim();
  if (explicit) return explicit;
  return index.get(assignment.volunteerId)?.name ?? "Volunteer";
}

function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0] ?? "";
  const last = parts.length > 1 ? (parts[parts.length - 1] ?? "") : "";
  if (!first) return "?";
  if (!last) return first.slice(0, 2).toUpperCase();
  return `${first.charAt(0)}${last.charAt(0)}`.toUpperCase();
}

function avatarTone(name: string): number {
  let hash = 0;
  for (let index = 0; index < name.length; index += 1) {
    hash = (hash * 31 + name.charCodeAt(index)) % 997;
  }
  return hash % 4;
}

function shiftMatches(shift: Shift, status: StatusFilter, query: string): boolean {
  if (status !== "all" && shift.status !== status) return false;
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return [shift.title, shift.location, shift.date, shift.notes ?? ""]
    .join(" ")
    .toLowerCase()
    .includes(needle);
}

function plural(count: number, singular: string, pluralForm: string): string {
  return count === 1 ? `${count} ${singular}` : `${count} ${pluralForm}`;
}

type IconProps = { className?: string };

function Svg({ className, children }: IconProps & { children: ReactNode }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

function IconDashboard(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3.5" y="3.5" width="7" height="7" rx="2.2" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="2.2" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="2.2" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="2.2" />
    </Svg>
  );
}

function IconBoard(props: IconProps) {
  return (
    <Svg {...props}>
      <rect x="3.5" y="5" width="17" height="15.5" rx="3" />
      <path d="M3.5 9.75h17M8 3.5v3M16 3.5v3" />
      <path d="M7.75 13.25h4.5M7.75 16.5h7.5" />
    </Svg>
  );
}

function IconUsers(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="9" cy="8.5" r="3.25" />
      <path d="M3.75 19.5c0-2.9 2.35-5.25 5.25-5.25s5.25 2.35 5.25 5.25" />
      <path d="M16 5.75a3 3 0 0 1 0 5.9M17.25 14.5c1.9.6 3.25 2.3 3.25 4.35" />
    </Svg>
  );
}

function IconActivity(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M3.5 12.5h3.2l2.1-6 3 12 2.3-7.2 1.6 3.2h5.3" />
    </Svg>
  );
}

function IconPlus(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12 5v14M5 12h14" />
    </Svg>
  );
}

function IconSearch(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="11" cy="11" r="6.25" />
      <path d="m15.6 15.6 4.15 4.15" />
    </Svg>
  );
}

function IconRefresh(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M20 12a8 8 0 1 1-2.6-5.9M20 4.5V10h-5.4" />
    </Svg>
  );
}

function IconClose(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="m6.5 6.5 11 11M17.5 6.5l-11 11" />
    </Svg>
  );
}

function IconMenu(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4 7h16M4 12h16M4 17h16" />
    </Svg>
  );
}

function IconClock(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="12" r="8.25" />
      <path d="M12 7.75V12l3 1.85" />
    </Svg>
  );
}

function IconPin(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12 21s6.25-5.6 6.25-10.2A6.25 6.25 0 0 0 5.75 10.8C5.75 15.4 12 21 12 21Z" />
      <circle cx="12" cy="10.6" r="2.35" />
    </Svg>
  );
}

function IconUser(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="12" cy="8.25" r="3.5" />
      <path d="M5.75 20c0-3.3 2.8-5.75 6.25-5.75s6.25 2.45 6.25 5.75" />
    </Svg>
  );
}

function IconCheck(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="m5.5 12.5 4.25 4.25L18.5 8" />
    </Svg>
  );
}

function IconTrash(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4.75 7.25h14.5M9.5 7.25V5.5a1.5 1.5 0 0 1 1.5-1.5h2a1.5 1.5 0 0 1 1.5 1.5v1.75" />
      <path d="M6.75 7.25 7.6 19a1.6 1.6 0 0 0 1.6 1.5h5.6a1.6 1.6 0 0 0 1.6-1.5l.85-11.75" />
      <path d="M10.5 11v6M13.5 11v6" />
    </Svg>
  );
}

function IconArrowRight(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4.75 12h14.5M13.5 6.5 19.25 12l-5.75 5.5" />
    </Svg>
  );
}

function IconAlert(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12 4.5 21 19.5H3L12 4.5Z" />
      <path d="M12 10v4.25M12 17.25h.01" />
    </Svg>
  );
}

function IconInbox(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M3.75 12.5 6.5 5h11l2.75 7.5v5a2 2 0 0 1-2 2h-12.5a2 2 0 0 1-2-2v-5Z" />
      <path d="M3.75 12.5H9a3 3 0 0 0 6 0h5.25" />
    </Svg>
  );
}

const NAV_ITEMS: ReadonlyArray<NavItem> = [
  { id: "dashboard", label: "Dashboard", icon: <IconDashboard className="nav-icon" /> },
  { id: "shifts", label: "Shift board", icon: <IconBoard className="nav-icon" /> },
  { id: "volunteers", label: "Volunteers", icon: <IconUsers className="nav-icon" /> },
  { id: "activity", label: "Activity", icon: <IconActivity className="nav-icon" /> },
];

function BrandMark({ className }: { className?: string }) {
  const gradientId = useId();
  return (
    <svg className={className} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#8b5cf6" />
          <stop offset="100%" stopColor="#3b3f7a" />
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="30" height="30" rx="10" fill={`url(#${gradientId})`} />
      <path
        d="M16 8.25c2 2.2 3.1 4.55 3.1 7.75S18 21.55 16 23.75c-2-2.2-3.1-4.55-3.1-7.75S14 10.45 16 8.25Z"
        fill="#ffffff"
        opacity="0.93"
      />
      <path
        d="M8.25 16c2.2-2 4.55-3.1 7.75-3.1S21.55 14 23.75 16c-2.2 2-4.55 3.1-7.75 3.1S10.45 18 8.25 16Z"
        fill="#ffffff"
        opacity="0.6"
      />
    </svg>
  );
}

function Avatar({ name, size = "md" }: { name: string; size?: "sm" | "md" }) {
  return (
    <span className={`avatar avatar-${size} avatar-tone-${avatarTone(name)}`} aria-hidden="true">
      {initialsFor(name)}
    </span>
  );
}

function AvatarStack({ names, emptyLabel }: { names: string[]; emptyLabel: string }) {
  if (names.length === 0) return <span className="avatar-empty">{emptyLabel}</span>;
  const shown = names.slice(0, 3);
  const extra = names.length - shown.length;
  return (
    <span className="avatar-stack">
      {shown.map((name, index) => (
        <Avatar key={`${name}-${index}`} name={name} size="sm" />
      ))}
      {extra > 0 ? <span className="avatar avatar-sm avatar-more">+{extra}</span> : null}
    </span>
  );
}

function StatusBadge({ status }: { status: ShiftStatus }) {
  return (
    <span className={`badge badge-${status}`}>
      <span className="badge-dot" aria-hidden="true" />
      {STATUS_LABELS[status]}
    </span>
  );
}

function ProgressBar({
  value,
  label,
  tone = "plum",
}: {
  value: number;
  label: string;
  tone?: "plum" | "mint" | "amber";
}) {
  const clamped = Math.min(100, Math.max(0, value));
  return (
    <div
      className={`progress progress-${tone}`}
      role="progressbar"
      aria-label={label}
      aria-valuenow={clamped}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <span className="progress-fill" style={{ width: `${clamped}%` }} />
    </div>
  );
}

function CoverageRing({
  percent,
  label,
  loading = false,
  size = 128,
}: {
  percent: number;
  label: string;
  loading?: boolean;
  size?: number;
}) {
  const gradientId = useId();
  const stroke = Math.round(size / 11);
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.min(100, Math.max(0, percent));
  const offset = circumference * (1 - clamped / 100);
  const center = size / 2;
  return (
    <div className="ring" style={{ width: size, height: size }}>
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        role="img"
        aria-label={`${label}: ${clamped} percent`}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="var(--plum-500)" />
            <stop offset="100%" stopColor="var(--navy-500)" />
          </linearGradient>
        </defs>
        <circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          stroke="var(--ring-track)"
          strokeWidth={stroke}
        />
        <circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          stroke={`url(#${gradientId})`}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          transform={`rotate(-90 ${center} ${center})`}
        />
      </svg>
      <span className="ring-center" aria-hidden="true">
        <span className="ring-value">{loading ? "—" : `${clamped}%`}</span>
        <span className="ring-label">covered</span>
      </span>
    </div>
  );
}

function MetricCard({
  icon,
  label,
  value,
  note,
  tone,
  loading,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  note: string;
  tone: "plum" | "mint" | "amber" | "navy";
  loading: boolean;
}) {
  return (
    <article className={`metric metric-${tone}`}>
      <span className="metric-icon" aria-hidden="true">
        {icon}
      </span>
      <div className="metric-body">
        <p className="metric-label">{label}</p>
        {loading ? (
          <span className="skeleton skeleton-value" />
        ) : (
          <p className="metric-value">{value}</p>
        )}
        <p className="metric-note">{note}</p>
      </div>
    </article>
  );
}

function ErrorNotice({
  message,
  onRetry,
  compact = false,
}: {
  message: string;
  onRetry?: () => void;
  compact?: boolean;
}) {
  return (
    <div className={`notice notice-error${compact ? " notice-compact" : ""}`} role="alert">
      <IconAlert className="notice-icon" />
      <p className="notice-text">{message}</p>
      {onRetry ? (
        <button type="button" className="btn btn-sm btn-ghost" onClick={onRetry}>
          Try again
        </button>
      ) : null}
    </div>
  );
}

function EmptyState({ title, body, action }: { title: string; body: string; action?: ReactNode }) {
  return (
    <div className="empty-state">
      <IconInbox className="empty-icon" />
      <h3 className="empty-title">{title}</h3>
      <p className="empty-body">{body}</p>
      {action}
    </div>
  );
}

function SkeletonRows({ rows = 3 }: { rows?: number }) {
  return (
    <ul className="shift-list" aria-hidden="true">
      {Array.from({ length: rows }, (_, index) => (
        <li className="shift-row is-skeleton" key={`skeleton-${index}`}>
          <span className="skeleton skeleton-block" />
          <span className="skeleton skeleton-line" />
          <span className="skeleton skeleton-chip" />
          <span className="skeleton skeleton-chip" />
        </li>
      ))}
    </ul>
  );
}

function Modal({
  title,
  subtitle,
  onClose,
  children,
  footer,
  size = "md",
  initialFocus,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  size?: "sm" | "md" | "lg";
  initialFocus?: FocusTarget;
}) {
  const titleId = useId();
  const subtitleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  const focusRef = useRef(initialFocus);

  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    focusRef.current = initialFocus;
  }, [initialFocus]);

  useEffect(() => {
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const panel = panelRef.current;
    const preferred = focusRef.current?.current;
    if (preferred && preferred.isConnected) preferred.focus();
    else panel?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== "Tab" || !panel) return;
      const items = getFocusable(panel);
      if (items.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || active === panel)) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first?.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      if (previouslyFocused && previouslyFocused.isConnected && previouslyFocused !== document.body)
        previouslyFocused.focus();
    };
  }, []);

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => (event.target === event.currentTarget ? onClose() : undefined)}
    >
      <div
        className={`modal-panel modal-${size}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={subtitle ? subtitleId : undefined}
        ref={panelRef}
        tabIndex={-1}
      >
        <header className="modal-head">
          <div className="modal-heading">
            <h2 className="modal-title" id={titleId}>
              {title}
            </h2>
            {subtitle ? (
              <p className="modal-subtitle" id={subtitleId}>
                {subtitle}
              </p>
            ) : null}
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close dialog">
            <IconClose className="icon" />
          </button>
        </header>
        <div className="modal-body">{children}</div>
        {footer ? <footer className="modal-foot">{footer}</footer> : null}
      </div>
    </div>
  );
}

function ToastViewport({
  toasts,
  onDismiss,
}: {
  toasts: Toast[];
  onDismiss: (id: number) => void;
}) {
  return (
    <div className="toast-viewport" role="region" aria-label="Notifications" aria-live="polite">
      {toasts.map((toast) => (
        <div
          className={`toast toast-${toast.tone}`}
          key={toast.id}
          role={toast.tone === "error" ? "alert" : "status"}
        >
          <span className="toast-symbol" aria-hidden="true">
            {toast.tone === "error" ? "!" : toast.tone === "success" ? "✓" : "i"}
          </span>
          <p className="toast-message">{toast.message}</p>
          <button
            type="button"
            className="toast-close"
            onClick={() => onDismiss(toast.id)}
            aria-label="Dismiss notification"
          >
            <IconClose className="icon" />
          </button>
        </div>
      ))}
    </div>
  );
}

function Sidebar({
  navOpen,
  activeSection,
  coverage,
  summary,
  shiftCount,
  volunteerCount,
  summaryLoading,
  onNavigate,
  onClose,
  onReviewOpen,
}: {
  navOpen: boolean;
  activeSection: string;
  coverage: number;
  summary: Summary | null;
  shiftCount: number | null;
  volunteerCount: number | null;
  summaryLoading: boolean;
  onNavigate: (id: string) => void;
  onClose: () => void;
  onReviewOpen: () => void;
}) {
  return (
    <aside
      id="primary-nav"
      className={`sidebar${navOpen ? " is-open" : ""}`}
      aria-label="Shiftwell navigation"
    >
      <div className="sidebar-top">
        <button
          type="button"
          className="brand"
          onClick={() => onNavigate("dashboard")}
          aria-label="Shiftwell — jump to dashboard"
        >
          <BrandMark className="brand-mark" />
          <span className="brand-copy">
            <span className="brand-name">Shiftwell</span>
            <span className="brand-tag">Volunteer rota</span>
          </span>
        </button>
        <button
          type="button"
          className="icon-btn sidebar-close"
          onClick={onClose}
          aria-label="Close navigation"
        >
          <IconClose className="icon" />
        </button>
      </div>

      <nav className="side-nav" aria-label="Sections">
        <ul className="side-nav-list">
          {NAV_ITEMS.map((item) => {
            const isActive = activeSection === item.id;
            const count =
              item.id === "shifts" ? shiftCount : item.id === "volunteers" ? volunteerCount : null;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  className={`nav-item${isActive ? " is-active" : ""}`}
                  onClick={() => onNavigate(item.id)}
                  aria-current={isActive ? "true" : undefined}
                >
                  {item.icon}
                  <span className="nav-label">{item.label}</span>
                  {count !== null ? <span className="nav-count">{count}</span> : null}
                </button>
              </li>
            );
          })}
        </ul>
      </nav>

      <section className="side-card" aria-labelledby="side-coverage-title">
        <div className="side-card-head">
          <h2 className="side-card-title" id="side-coverage-title">
            Coverage this week
          </h2>
          <span className="side-card-value">
            {summaryLoading && !summary ? "—" : `${coverage}%`}
          </span>
        </div>
        <ProgressBar value={coverage} label="Coverage this week" tone="mint" />
        <p className="side-card-note">
          {summary
            ? `${plural(summary.openShifts, "open spot", "open spots")} · ${plural(summary.upcomingShifts, "shift", "shifts")} ahead`
            : "Loading the week's rota…"}
        </p>
        <button type="button" className="btn btn-sm btn-ghost btn-block" onClick={onReviewOpen}>
          Review open shifts
        </button>
      </section>

      <p className="sidebar-foot">Local-first workspace · data stays in memory</p>
    </aside>
  );
}

interface ShiftBoardProps {
  shifts: Shift[];
  loading: boolean;
  error: string | null;
  statusFilter: StatusFilter;
  searchInput: string;
  volunteerIndex: ReadonlyMap<string, Volunteer>;
  statusBusyId: string | null;
  onSearchChange: (value: string) => void;
  onStatusFilterChange: (value: StatusFilter) => void;
  onRetry: () => void;
  onAdd: () => void;
  onClearFilters: () => void;
  onAssign: (shift: Shift) => void;
  onAdvance: (shift: Shift) => void;
  onOpenDetail: (shift: Shift) => void;
}

function ShiftBoard({
  shifts,
  loading,
  error,
  statusFilter,
  searchInput,
  volunteerIndex,
  statusBusyId,
  onSearchChange,
  onStatusFilterChange,
  onRetry,
  onAdd,
  onClearFilters,
  onAssign,
  onAdvance,
  onOpenDetail,
}: ShiftBoardProps) {
  const hasFilters = statusFilter !== "all" || searchInput.trim() !== "";
  const isRefreshing = loading && shifts.length > 0;

  let body: ReactNode;
  if (error && shifts.length === 0) {
    body = <ErrorNotice message={error} onRetry={onRetry} />;
  } else if (loading && shifts.length === 0) {
    body = <SkeletonRows rows={4} />;
  } else if (shifts.length === 0) {
    body = hasFilters ? (
      <EmptyState
        title="No shifts match this view"
        body="Try another status filter or a shorter search term — the rest of the board is still there."
        action={
          <button type="button" className="btn btn-ghost" onClick={onClearFilters}>
            Clear filters
          </button>
        }
      />
    ) : (
      <EmptyState
        title="Nothing on the board yet"
        body="Add the first shift and Shiftwell will track coverage, volunteers, and handoffs from there."
        action={
          <button type="button" className="btn btn-primary" onClick={onAdd}>
            <IconPlus className="icon" />
            Add shift
          </button>
        }
      />
    );
  } else {
    body = (
      <div className={`shift-table${isRefreshing ? " is-refreshing" : ""}`} aria-busy={loading}>
        <div className="shift-head" aria-hidden="true">
          <span>Date</span>
          <span>Shift</span>
          <span className="shift-head-actions">Actions</span>
        </div>
        <ul className="shift-list">
          {shifts.map((shift) => {
            const dateLabel = formatShiftDate(shift.date);
            const spotsLeft = Math.max(0, shift.needed - shift.assignedCount);
            const names = shift.assignments.map((assignment) =>
              assignmentName(assignment, volunteerIndex),
            );
            const busy = statusBusyId === shift.id;
            const isComplete = shift.status === "complete";
            return (
              <li className={`shift-row${busy ? " is-busy" : ""}`} key={shift.id}>
                <div className="shift-date">
                  {dateLabel ? (
                    <>
                      <span className="shift-weekday">{dateLabel.weekday}</span>
                      <span className="shift-day">{dateLabel.day}</span>
                      <span className="shift-month">{dateLabel.month}</span>
                    </>
                  ) : (
                    <>
                      <span className="shift-weekday">Date</span>
                      <span className="shift-day shift-day-raw">{shift.date || "TBD"}</span>
                    </>
                  )}
                </div>

                <div className="shift-main">
                  <button
                    type="button"
                    className="shift-title"
                    onClick={() => onOpenDetail(shift)}
                    aria-label={`Open details for ${shift.title}`}
                  >
                    {shift.title}
                  </button>
                  <p className="shift-meta">
                    <span className="shift-meta-item">
                      <IconClock className="inline-icon" />
                      {formatTimeRange(shift.startTime, shift.endTime)}
                    </span>
                    <span className="shift-meta-item">
                      <IconPin className="inline-icon" />
                      {shift.location || "Location to confirm"}
                    </span>
                  </p>
                  <div className="shift-badges">
                    <StatusBadge status={shift.status} />
                    <span className={`shift-spots${spotsLeft === 0 ? " is-full" : ""}`}>
                      {spotsLeft === 0
                        ? "Fully covered"
                        : `${plural(spotsLeft, "spot", "spots")} open`}
                    </span>
                    <span className="shift-team">
                      <AvatarStack names={names} emptyLabel="Unstaffed" />
                      <span className="shift-team-count">
                        {shift.assignedCount}/{shift.needed}
                      </span>
                    </span>
                  </div>
                </div>

                <div className="shift-actions">
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => onAssign(shift)}
                    disabled={spotsLeft === 0}
                    title={
                      spotsLeft === 0
                        ? "This shift already has all the volunteers it needs"
                        : undefined
                    }
                  >
                    {spotsLeft === 0 ? "Covered" : "Assign"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost btn-icon-only"
                    onClick={() => onAdvance(shift)}
                    disabled={busy || isComplete}
                    aria-label={`${ADVANCE_LABEL[shift.status]}: ${shift.title}`}
                    title={ADVANCE_LABEL[shift.status]}
                  >
                    {busy ? (
                      <span className="btn-spinner" aria-hidden="true" />
                    ) : isComplete ? (
                      <IconCheck className="icon" />
                    ) : (
                      <IconArrowRight className="icon" />
                    )}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-quiet"
                    onClick={() => onOpenDetail(shift)}
                  >
                    Details
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    );
  }

  return (
    <section className="card board" id="shifts" tabIndex={-1} aria-labelledby="board-title">
      <header className="board-head">
        <div className="board-heading">
          <h2 className="section-title" id="board-title">
            Shift board
          </h2>
          <p className="section-sub">
            {loading && shifts.length === 0
              ? "Loading shifts…"
              : `${plural(shifts.length, "shift", "shifts")} in this view`}
            {hasFilters ? " · filtered" : ""}
          </p>
        </div>
        <div className="board-controls">
          <div className="search-field">
            <IconSearch className="search-icon" />
            <label className="sr-only" htmlFor="shift-search">
              Search shifts by title, location, or date
            </label>
            <input
              id="shift-search"
              className="search-input"
              type="search"
              placeholder="Search shifts…"
              value={searchInput}
              onChange={(event) => onSearchChange(event.target.value)}
              autoComplete="off"
            />
            {searchInput ? (
              <button
                type="button"
                className="search-clear"
                onClick={() => onSearchChange("")}
                aria-label="Clear search"
              >
                <IconClose className="icon" />
              </button>
            ) : null}
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onRetry}
            aria-label="Refresh the shift board"
          >
            <IconRefresh className="icon" />
            <span className="btn-label">Refresh</span>
          </button>
        </div>
      </header>

      <div className="filter-row" role="group" aria-label="Filter shifts by status">
        {STATUS_FILTERS.map((filter) => (
          <button
            key={filter.value}
            type="button"
            className={`pill${statusFilter === filter.value ? " is-active" : ""}`}
            aria-pressed={statusFilter === filter.value}
            onClick={() => onStatusFilterChange(filter.value)}
          >
            {filter.label}
          </button>
        ))}
      </div>

      {error && shifts.length > 0 ? (
        <ErrorNotice message={error} onRetry={onRetry} compact />
      ) : null}
      {body}
    </section>
  );
}

function NextShiftPanel({
  shift,
  loading,
  volunteerIndex,
  statusBusyId,
  onAssign,
  onAdvance,
  onOpenDetail,
}: {
  shift: Shift | null;
  loading: boolean;
  volunteerIndex: ReadonlyMap<string, Volunteer>;
  statusBusyId: string | null;
  onAssign: (shift: Shift) => void;
  onAdvance: (shift: Shift) => void;
  onOpenDetail: (shift: Shift) => void;
}) {
  const dateLabel = shift ? formatShiftDate(shift.date) : null;
  const spotsLeft = shift ? Math.max(0, shift.needed - shift.assignedCount) : 0;
  const coverage = shift
    ? Math.min(100, Math.round((shift.assignedCount / Math.max(1, shift.needed)) * 100))
    : 0;
  const names = shift
    ? shift.assignments.map((assignment) => assignmentName(assignment, volunteerIndex))
    : [];

  return (
    <section className="card side-panel-card" id="next-shift" aria-labelledby="next-shift-title">
      <header className="side-panel-head">
        <h2 className="section-title" id="next-shift-title">
          Next shift
        </h2>
        {shift ? <StatusBadge status={shift.status} /> : null}
      </header>

      {loading && !shift ? (
        <div className="side-panel-body" aria-hidden="true">
          <span className="skeleton skeleton-line" />
          <span className="skeleton skeleton-line short" />
          <span className="skeleton skeleton-block" />
        </div>
      ) : !shift ? (
        <p className="side-panel-empty">
          Nothing scheduled yet. The next shift you add will appear here with its coverage.
        </p>
      ) : (
        <>
          <div className="next-shift-hero">
            <div className="next-shift-date">
              <span className="next-shift-weekday">{dateLabel?.weekday ?? "Date"}</span>
              <span className="next-shift-day">{dateLabel?.day ?? shift.date}</span>
              <span className="next-shift-month">{dateLabel?.month ?? ""}</span>
            </div>
            <div className="next-shift-copy">
              <h3 className="next-shift-title">{shift.title}</h3>
              <p className="next-shift-meta">
                <IconClock className="inline-icon" />
                {formatTimeRange(shift.startTime, shift.endTime)}
              </p>
              <p className="next-shift-meta">
                <IconPin className="inline-icon" />
                {shift.location || "Location to confirm"}
              </p>
            </div>
          </div>

          <div className="next-shift-coverage">
            <div className="next-shift-coverage-head">
              <span>Coverage</span>
              <span>
                {shift.assignedCount}/{shift.needed}
              </span>
            </div>
            <ProgressBar
              value={coverage}
              label={`Coverage for ${shift.title}`}
              tone={spotsLeft === 0 ? "mint" : "amber"}
            />
            <div className="next-shift-team">
              <AvatarStack names={names} emptyLabel="No one assigned yet" />
              <span className="next-shift-spots">
                {spotsLeft === 0 ? "Fully covered" : `${plural(spotsLeft, "spot", "spots")} open`}
              </span>
            </div>
          </div>

          <div className="next-shift-actions">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => onAssign(shift)}
              disabled={spotsLeft === 0}
            >
              Assign volunteer
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => onAdvance(shift)}
              disabled={statusBusyId === shift.id || shift.status === "complete"}
              title={shift.status === "complete" ? "Completed shifts are final" : undefined}
            >
              {statusBusyId === shift.id ? "Saving…" : ADVANCE_LABEL[shift.status]}
            </button>
            <button
              type="button"
              className="btn btn-quiet btn-sm"
              onClick={() => onOpenDetail(shift)}
            >
              Details
            </button>
          </div>
        </>
      )}
    </section>
  );
}

function ActivityPanel({
  entries,
  loading,
  error,
  onRetry,
}: {
  entries: ActivityEntry[] | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  let body: ReactNode;
  if (error && (!entries || entries.length === 0)) {
    body = <ErrorNotice message={error} onRetry={onRetry} compact />;
  } else if (loading && !entries) {
    body = (
      <ul className="activity-list" aria-hidden="true">
        {[0, 1, 2].map((index) => (
          <li className="activity-item" key={`activity-skeleton-${index}`}>
            <span className="skeleton skeleton-dot" />
            <span className="skeleton skeleton-line" />
          </li>
        ))}
      </ul>
    );
  } else if (!entries || entries.length === 0) {
    body = (
      <p className="side-panel-empty">
        No handoffs logged yet. Assignments and status changes show up here.
      </p>
    );
  } else {
    body = (
      <ul className="activity-list">
        {entries.map((entry) => {
          const kind = (entry.kind ?? "").toLowerCase();
          const stamp = formatTimestamp(entry.at);
          return (
            <li className="activity-item" key={entry.id}>
              <span
                className={`activity-dot${kind.includes("assign") ? " activity-dot-plum" : kind.includes("status") || kind.includes("complete") ? " activity-dot-mint" : ""}`}
                aria-hidden="true"
              >
                {kind.includes("assign") ? (
                  <IconUser className="activity-glyph" />
                ) : (
                  <IconCheck className="activity-glyph" />
                )}
              </span>
              <div className="activity-copy">
                <p className="activity-message">{entry.message}</p>
                {entry.shiftTitle && !entry.message.includes(entry.shiftTitle) ? (
                  <p className="activity-shift">{entry.shiftTitle}</p>
                ) : null}
                {stamp ? (
                  <time className="activity-time" dateTime={entry.at}>
                    {stamp}
                  </time>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <section
      className="card side-panel-card"
      id="activity"
      tabIndex={-1}
      aria-labelledby="activity-title"
    >
      <header className="side-panel-head">
        <h2 className="section-title" id="activity-title">
          Activity
        </h2>
        {entries ? <span className="count-chip">{entries.length}</span> : null}
        <button
          type="button"
          className="icon-btn icon-btn-sm side-panel-refresh"
          onClick={onRetry}
          aria-label="Refresh activity"
        >
          <IconRefresh className="icon" />
        </button>
      </header>
      {error && entries && entries.length > 0 ? (
        <ErrorNotice message={error} onRetry={onRetry} compact />
      ) : null}
      {body}
    </section>
  );
}

function VolunteersPanel({
  volunteers,
  loading,
  error,
  boardCounts,
  onRetry,
}: {
  volunteers: Volunteer[] | null;
  loading: boolean;
  error: string | null;
  boardCounts: ReadonlyMap<string, number>;
  onRetry: () => void;
}) {
  let body: ReactNode;
  if (error && (!volunteers || volunteers.length === 0)) {
    body = <ErrorNotice message={error} onRetry={onRetry} />;
  } else if (loading && !volunteers) {
    body = (
      <ul className="volunteer-grid" aria-hidden="true">
        {[0, 1, 2].map((index) => (
          <li className="volunteer-card" key={`volunteer-skeleton-${index}`}>
            <span className="skeleton skeleton-avatar" />
            <span className="skeleton skeleton-line" />
            <span className="skeleton skeleton-line short" />
          </li>
        ))}
      </ul>
    );
  } else if (!volunteers || volunteers.length === 0) {
    body = (
      <EmptyState
        title="No volunteers yet"
        body="Once volunteers join the workspace they appear here with their rota history."
      />
    );
  } else {
    body = (
      <ul className="volunteer-grid">
        {volunteers.map((volunteer) => {
          const onBoard = boardCounts.get(volunteer.id) ?? 0;
          return (
            <li className="volunteer-card" key={volunteer.id}>
              <div className="volunteer-head">
                <Avatar name={volunteer.name} />
                <div className="volunteer-identity">
                  <h3 className="volunteer-name">{volunteer.name}</h3>
                  <p className="volunteer-role">
                    {volunteer.role || volunteer.email || "Volunteer"}
                  </p>
                </div>
              </div>
              <div className="volunteer-tags">
                {volunteer.shiftsCompleted !== undefined ? (
                  <span className="tag tag-navy">
                    {plural(volunteer.shiftsCompleted, "shift done", "shifts done")}
                  </span>
                ) : null}
                {onBoard > 0 ? (
                  <span className="tag tag-mint">On {plural(onBoard, "shift", "shifts")} now</span>
                ) : null}
                {volunteer.phone ? <span className="tag">{volunteer.phone}</span> : null}
              </div>
              {volunteer.notes ? <p className="volunteer-notes">{volunteer.notes}</p> : null}
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <section
      className="card section-card"
      id="volunteers"
      tabIndex={-1}
      aria-labelledby="volunteers-title"
    >
      <header className="section-head">
        <div>
          <h2 className="section-title" id="volunteers-title">
            Volunteers
          </h2>
          <p className="section-sub">
            {volunteers
              ? plural(volunteers.length, "person", "people") + " in the workspace"
              : "Loading the roster…"}
          </p>
        </div>
        {error && volunteers && volunteers.length > 0 ? (
          <ErrorNotice message={error} onRetry={onRetry} compact />
        ) : null}
      </header>
      {body}
    </section>
  );
}

interface ShiftDraft {
  title: string;
  date: string;
  startTime: string;
  endTime: string;
  location: string;
  needed: string;
  notes: string;
}

function validateShiftDraft(draft: ShiftDraft): Partial<Record<keyof ShiftDraft, string>> {
  const errors: Partial<Record<keyof ShiftDraft, string>> = {};
  const title = draft.title.trim();
  if (!title) errors.title = "Give the shift a short, clear title.";
  else if (title.length > 80) errors.title = "Keep the title under 80 characters.";

  if (!draft.date.trim()) errors.date = "Choose a date for this shift.";
  else if (!parseDateParts(draft.date))
    errors.date = "Use a real calendar date in YYYY-MM-DD format.";

  if (!draft.startTime.trim()) errors.startTime = "Add a start time.";
  else if (!isClockInput(draft.startTime)) errors.startTime = "Use a 24-hour time such as 09:30.";

  if (!draft.endTime.trim()) errors.endTime = "Add an end time.";
  else if (!isClockInput(draft.endTime)) errors.endTime = "Use a 24-hour time such as 13:00.";
  else if (isClockInput(draft.startTime) && draft.endTime <= draft.startTime)
    errors.endTime = "The shift needs to end after it starts.";

  const location = draft.location.trim();
  if (!location) errors.location = "Where should volunteers meet?";
  else if (location.length > 80) errors.location = "Keep the location under 80 characters.";

  const needed = Number(draft.needed);
  if (draft.needed.trim() === "" || !Number.isFinite(needed) || !Number.isInteger(needed))
    errors.needed = "Enter a whole number of volunteers.";
  else if (needed < 1) errors.needed = "A shift needs at least one volunteer.";
  else if (needed > 99) errors.needed = "That is more volunteers than a single shift can hold.";

  if (draft.notes.trim().length > 280) errors.notes = "Keep notes under 280 characters.";

  return errors;
}

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p className="field-error" id={id}>
      {message}
    </p>
  );
}

function AddShiftModal({
  defaultDate,
  pending,
  error,
  onClose,
  onSubmit,
}: {
  defaultDate: string;
  pending: boolean;
  error: string | null;
  onClose: () => void;
  onSubmit: (input: CreateShiftInput) => void;
}) {
  const baseId = useId();
  const titleRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<ShiftDraft>({
    title: "",
    date: defaultDate,
    startTime: "09:00",
    endTime: "12:00",
    location: "",
    needed: "2",
    notes: "",
  });
  const [showErrors, setShowErrors] = useState(false);
  const errors = validateShiftDraft(draft);
  const hasErrors = Object.keys(errors).length > 0;
  const visible: Partial<Record<keyof ShiftDraft, string>> = showErrors ? errors : {};

  const update = (field: keyof ShiftDraft) => (event: { target: { value: string } }) => {
    const value = event.target.value;
    setDraft((current) => ({ ...current, [field]: value }));
  };

  const fieldId = (field: keyof ShiftDraft) => `${baseId}-${field}`;
  const errorId = (field: keyof ShiftDraft) => `${baseId}-${field}-error`;
  const describedBy = (field: keyof ShiftDraft, hasHint = false) => {
    const ids = [
      hasHint ? `${baseId}-${field}-hint` : null,
      errors[field] ? errorId(field) : null,
    ].filter(Boolean);
    return ids.length > 0 ? ids.join(" ") : undefined;
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setShowErrors(true);
    if (hasErrors) {
      const firstInvalid = (Object.keys(errors) as Array<keyof ShiftDraft>)[0];
      if (firstInvalid) {
        const node = document.getElementById(fieldId(firstInvalid));
        node?.focus();
      }
      return;
    }
    const notes = draft.notes.trim();
    onSubmit({
      title: draft.title.trim(),
      date: draft.date.trim(),
      startTime: draft.startTime.trim(),
      endTime: draft.endTime.trim(),
      location: draft.location.trim(),
      needed: Number(draft.needed),
      ...(notes ? { notes } : {}),
    });
  };

  return (
    <Modal
      title="Add a shift"
      subtitle="New shifts land on the board as open until volunteers sign up."
      onClose={onClose}
      size="lg"
      initialFocus={titleRef}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={pending}>
            Cancel
          </button>
          <button
            type="submit"
            form={`${baseId}-form`}
            className="btn btn-primary"
            disabled={pending}
          >
            {pending ? "Adding…" : "Add shift"}
          </button>
        </>
      }
    >
      <form className="form-grid" id={`${baseId}-form`} onSubmit={handleSubmit} noValidate>
        {error ? <ErrorNotice message={error} compact /> : null}

        <div className="field field-wide">
          <label className="field-label" htmlFor={fieldId("title")}>
            Shift title
          </label>
          <input
            id={fieldId("title")}
            ref={titleRef}
            className="input"
            value={draft.title}
            onChange={update("title")}
            aria-invalid={visible.title ? true : undefined}
            aria-describedby={describedBy("title")}
            placeholder="Community kitchen prep"
            autoComplete="off"
          />
          <FieldError id={errorId("title")} message={visible.title} />
        </div>

        <div className="field">
          <label className="field-label" htmlFor={fieldId("date")}>
            Date
          </label>
          <input
            id={fieldId("date")}
            className="input"
            type="date"
            value={draft.date}
            onChange={update("date")}
            aria-invalid={visible.date ? true : undefined}
            aria-describedby={describedBy("date", true)}
          />
          <p className="field-hint" id={`${baseId}-date-hint`}>
            Stored as YYYY-MM-DD
          </p>
          <FieldError id={errorId("date")} message={visible.date} />
        </div>

        <div className="field">
          <label className="field-label" htmlFor={fieldId("startTime")}>
            Starts
          </label>
          <input
            id={fieldId("startTime")}
            className="input"
            type="time"
            value={draft.startTime}
            onChange={update("startTime")}
            aria-invalid={visible.startTime ? true : undefined}
            aria-describedby={describedBy("startTime")}
          />
          <FieldError id={errorId("startTime")} message={visible.startTime} />
        </div>

        <div className="field">
          <label className="field-label" htmlFor={fieldId("endTime")}>
            Ends
          </label>
          <input
            id={fieldId("endTime")}
            className="input"
            type="time"
            value={draft.endTime}
            onChange={update("endTime")}
            aria-invalid={visible.endTime ? true : undefined}
            aria-describedby={describedBy("endTime")}
          />
          <FieldError id={errorId("endTime")} message={visible.endTime} />
        </div>

        <div className="field">
          <label className="field-label" htmlFor={fieldId("needed")}>
            Volunteers needed
          </label>
          <input
            id={fieldId("needed")}
            className="input"
            type="number"
            min={1}
            max={99}
            step={1}
            value={draft.needed}
            onChange={update("needed")}
            aria-invalid={visible.needed ? true : undefined}
            aria-describedby={describedBy("needed")}
          />
          <FieldError id={errorId("needed")} message={visible.needed} />
        </div>

        <div className="field field-wide">
          <label className="field-label" htmlFor={fieldId("location")}>
            Location
          </label>
          <input
            id={fieldId("location")}
            className="input"
            value={draft.location}
            onChange={update("location")}
            aria-invalid={visible.location ? true : undefined}
            aria-describedby={describedBy("location")}
            placeholder="Riverside Community Hall"
            autoComplete="off"
          />
          <FieldError id={errorId("location")} message={visible.location} />
        </div>

        <div className="field field-wide">
          <label className="field-label" htmlFor={fieldId("notes")}>
            Notes <span className="field-optional">optional</span>
          </label>
          <textarea
            id={fieldId("notes")}
            className="input textarea"
            rows={3}
            value={draft.notes}
            onChange={update("notes")}
            aria-invalid={visible.notes ? true : undefined}
            aria-describedby={describedBy("notes", true)}
            placeholder="Bring a water bottle; the loading bay door is on Mill Street."
          />
          <p className="field-hint" id={`${baseId}-notes-hint`}>
            {draft.notes.trim().length}/280 characters
          </p>
          <FieldError id={errorId("notes")} message={visible.notes} />
        </div>
      </form>
    </Modal>
  );
}

function AssignVolunteerModal({
  shift,
  volunteers,
  loading,
  error,
  pending,
  onRetry,
  onClose,
  onAssign,
}: {
  shift: Shift;
  volunteers: Volunteer[] | null;
  loading: boolean;
  error: string | null;
  pending: boolean;
  onRetry: () => void;
  onClose: () => void;
  onAssign: (volunteer: Volunteer) => void;
}) {
  const searchRef = useRef<HTMLInputElement>(null);
  const searchFieldId = useId();
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const assignedIds = useMemo(
    () => new Set(shift.assignments.map((assignment) => assignment.volunteerId)),
    [shift.assignments],
  );
  const roster = useMemo(() => volunteers ?? [], [volunteers]);
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return roster;
    return roster.filter((volunteer) =>
      [volunteer.name, volunteer.role ?? "", volunteer.email ?? ""]
        .join(" ")
        .toLowerCase()
        .includes(needle),
    );
  }, [roster, query]);
  const selected = roster.find((volunteer) => volunteer.id === selectedId) ?? null;
  const spotsLeft = Math.max(0, shift.needed - shift.assignedCount);

  return (
    <Modal
      title={`Assign a volunteer`}
      subtitle={`${shift.title} · ${formatTimeRange(shift.startTime, shift.endTime)} · ${spotsLeft === 0 ? "fully covered" : `${plural(spotsLeft, "spot", "spots")} open`}`}
      onClose={onClose}
      initialFocus={searchRef}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={pending}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => (selected ? onAssign(selected) : undefined)}
            disabled={!selected || pending}
          >
            {pending ? "Assigning…" : selected ? `Assign ${selected.name}` : "Assign volunteer"}
          </button>
        </>
      }
    >
      {error ? <ErrorNotice message={error} onRetry={onRetry} compact /> : null}

      <div className="search-field search-field-block">
        <IconSearch className="search-icon" />
        <label className="sr-only" htmlFor={searchFieldId}>
          Search volunteers
        </label>
        <input
          id={searchFieldId}
          ref={searchRef}
          className="search-input"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search by name, role, or email…"
          autoComplete="off"
        />
      </div>

      {loading && !volunteers ? (
        <ul className="picker-list" aria-hidden="true">
          {[0, 1, 2].map((index) => (
            <li className="picker-item is-static" key={`picker-skeleton-${index}`}>
              <span className="skeleton skeleton-avatar" />
              <span className="skeleton skeleton-line" />
            </li>
          ))}
        </ul>
      ) : filtered.length === 0 ? (
        <p className="picker-empty">
          {roster.length === 0
            ? "No volunteers are available yet."
            : `No volunteer matches “${query.trim()}”.`}
        </p>
      ) : (
        <ul className="picker-list" aria-label="Volunteers">
          {filtered.map((volunteer) => {
            const isAssigned = assignedIds.has(volunteer.id);
            const isSelected = volunteer.id === selectedId;
            return (
              <li key={volunteer.id}>
                <button
                  type="button"
                  className={`picker-item${isSelected ? " is-selected" : ""}`}
                  onClick={() => setSelectedId(volunteer.id)}
                  disabled={isAssigned}
                  aria-pressed={isSelected}
                >
                  <Avatar name={volunteer.name} size="sm" />
                  <span className="picker-copy">
                    <span className="picker-name">{volunteer.name}</span>
                    <span className="picker-meta">
                      {isAssigned
                        ? "Already on this shift"
                        : volunteer.role || volunteer.email || "Volunteer"}
                    </span>
                  </span>
                  {isSelected ? <IconCheck className="picker-check" /> : null}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Modal>
  );
}

function ShiftDetailModal({
  shift,
  volunteerIndex,
  statusBusy,
  removingId,
  onClose,
  onAssign,
  onStatusChange,
  onRemove,
}: {
  shift: Shift;
  volunteerIndex: ReadonlyMap<string, Volunteer>;
  statusBusy: boolean;
  removingId: string | null;
  onClose: () => void;
  onAssign: () => void;
  onStatusChange: (status: ShiftStatus) => void;
  onRemove: (assignment: ShiftAssignment) => void;
}) {
  const statusId = useId();
  const dateLabel = formatShiftDate(shift.date);
  const spotsLeft = Math.max(0, shift.needed - shift.assignedCount);
  const coverage = Math.min(
    100,
    Math.round((shift.assignedCount / Math.max(1, shift.needed)) * 100),
  );
  const isComplete = shift.status === "complete";
  const statusOptions: readonly ShiftStatus[] = isComplete ? [shift.status] : SHIFT_STATUSES;

  return (
    <Modal
      title={shift.title}
      subtitle={`${dateLabel ? dateLabel.full : shift.date} · ${formatTimeRange(shift.startTime, shift.endTime)}`}
      onClose={onClose}
      size="lg"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Close
          </button>
          <button type="button" className="btn btn-primary" onClick={onAssign}>
            <IconPlus className="icon" />
            Assign volunteer
          </button>
        </>
      }
    >
      <dl className="detail-facts">
        <div className="detail-fact">
          <dt>Location</dt>
          <dd>{shift.location || "To confirm"}</dd>
        </div>
        <div className="detail-fact">
          <dt>Coverage</dt>
          <dd>
            {shift.assignedCount} of {shift.needed} filled
          </dd>
        </div>
        <div className="detail-fact">
          <dt>Open spots</dt>
          <dd>{spotsLeft === 0 ? "None — fully covered" : plural(spotsLeft, "spot", "spots")}</dd>
        </div>
        <div className="detail-fact">
          <dt>Shift date</dt>
          <dd>{shift.date || "TBD"}</dd>
        </div>
      </dl>

      <div className="detail-progress">
        <ProgressBar
          value={coverage}
          label={`Coverage for ${shift.title}`}
          tone={spotsLeft === 0 ? "mint" : "amber"}
        />
      </div>

      {shift.notes ? (
        <div className="detail-notes">
          <h3 className="detail-subtitle">Notes</h3>
          <p>{shift.notes}</p>
        </div>
      ) : null}

      <div className="field">
        <label className="field-label" htmlFor={statusId}>
          Status
        </label>
        <select
          id={statusId}
          className="input select"
          value={shift.status}
          onChange={(event) => onStatusChange(event.target.value as ShiftStatus)}
          disabled={statusBusy || isComplete}
        >
          {statusOptions.map((status) => (
            <option key={status} value={status}>
              {STATUS_LABELS[status]}
            </option>
          ))}
        </select>
        <p className="field-hint">
          {statusBusy
            ? "Saving status…"
            : isComplete
              ? "Completed shifts are final."
              : "Changing this saves to the rota right away."}
        </p>
      </div>

      <div className="detail-team">
        <h3 className="detail-subtitle">Assigned volunteers</h3>
        {shift.assignments.length === 0 ? (
          <p className="picker-empty">
            No one is assigned yet. Use “Assign volunteer” to add the first person.
          </p>
        ) : (
          <ul className="assignment-list">
            {shift.assignments.map((assignment) => {
              const name = assignmentName(assignment, volunteerIndex);
              const role = volunteerIndex.get(assignment.volunteerId)?.role;
              return (
                <li className="assignment-row" key={assignment.volunteerId}>
                  <Avatar name={name} size="sm" />
                  <span className="assignment-copy">
                    <span className="assignment-name">{name}</span>
                    <span className="assignment-meta">{role || "Volunteer"}</span>
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm btn-quiet btn-danger"
                    onClick={() => onRemove(assignment)}
                    disabled={removingId === assignment.volunteerId}
                    aria-label={`Remove ${name} from ${shift.title}`}
                  >
                    <IconTrash className="icon" />
                    {removingId === assignment.volunteerId ? "Removing…" : "Remove"}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Modal>
  );
}

export default function App() {
  const dateContext = useMemo(() => currentDateContext(), []);

  const [summary, setSummary] = useState<Summary | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [summaryError, setSummaryError] = useState<string | null>(null);

  const [volunteers, setVolunteers] = useState<Volunteer[] | null>(null);
  const [volunteersLoading, setVolunteersLoading] = useState(true);
  const [volunteersError, setVolunteersError] = useState<string | null>(null);

  const [activity, setActivity] = useState<ActivityEntry[] | null>(null);
  const [activityLoading, setActivityLoading] = useState(true);
  const [activityError, setActivityError] = useState<string | null>(null);

  const [shifts, setShifts] = useState<Shift[] | null>(null);
  const [shiftsLoading, setShiftsLoading] = useState(true);
  const [shiftsError, setShiftsError] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [searchInput, setSearchInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");

  const [refreshKey, setRefreshKey] = useState(0);

  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastIdRef = useRef(0);
  const toastTimersRef = useRef<number[]>([]);

  const [modal, setModal] = useState<ModalState>(null);
  const [createPending, setCreatePending] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [assignPending, setAssignPending] = useState(false);
  const [assignError, setAssignError] = useState<string | null>(null);
  const [statusBusyId, setStatusBusyId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);

  const [navOpen, setNavOpen] = useState(false);
  const [activeSection, setActiveSection] = useState("dashboard");
  const navGuardRef = useRef(0);

  const refresh = useCallback(() => setRefreshKey((current) => current + 1), []);

  const dismissToast = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const pushToast = useCallback((tone: ToastTone, message: string) => {
    toastIdRef.current += 1;
    const id = toastIdRef.current;
    setToasts((current) => [...current, { id, tone, message }].slice(-3));
    const timer = window.setTimeout(
      () => {
        setToasts((current) => current.filter((toast) => toast.id !== id));
      },
      tone === "error" ? 7000 : 4200,
    );
    toastTimersRef.current.push(timer);
  }, []);

  useEffect(
    () => () => {
      toastTimersRef.current.forEach((timer) => window.clearTimeout(timer));
      toastTimersRef.current = [];
    },
    [],
  );

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    setSummaryLoading(true);
    setVolunteersLoading(true);
    setActivityLoading(true);

    void (async () => {
      const [summaryResult, volunteersResult, activityResult] = await Promise.allSettled([
        requestJson<unknown>("/api/summary", { signal: controller.signal }),
        requestJson<unknown>("/api/volunteers", { signal: controller.signal }),
        requestJson<unknown>("/api/activity", { signal: controller.signal }),
      ]);
      if (!active) return;

      if (summaryResult.status === "fulfilled") {
        setSummary((current) => normalizeSummary(summaryResult.value, current));
        setSummaryError(null);
      } else if (!isAbortError(summaryResult.reason)) {
        setSummaryError(messageFor(summaryResult.reason));
      }

      if (volunteersResult.status === "fulfilled") {
        setVolunteers(normalizeVolunteers(volunteersResult.value));
        setVolunteersError(null);
      } else if (!isAbortError(volunteersResult.reason)) {
        setVolunteersError(messageFor(volunteersResult.reason));
      }

      if (activityResult.status === "fulfilled") {
        setActivity(normalizeActivity(activityResult.value));
        setActivityError(null);
      } else if (!isAbortError(activityResult.reason)) {
        setActivityError(messageFor(activityResult.reason));
      }

      setSummaryLoading(false);
      setVolunteersLoading(false);
      setActivityLoading(false);
    })();

    return () => {
      active = false;
      controller.abort();
    };
  }, [refreshKey]);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const params = new URLSearchParams();
    params.set("status", statusFilter);
    const trimmed = searchQuery.trim();
    if (trimmed) params.set("search", trimmed);
    setShiftsLoading(true);

    void (async () => {
      try {
        const payload = await requestJson<unknown>(`/api/shifts?${params.toString()}`, {
          signal: controller.signal,
        });
        if (!active) return;
        setShifts(normalizeShiftList(payload));
        setShiftsError(null);
      } catch (error) {
        if (!active || isAbortError(error)) return;
        setShiftsError(messageFor(error));
      } finally {
        if (active) setShiftsLoading(false);
      }
    })();

    return () => {
      active = false;
      controller.abort();
    };
  }, [statusFilter, searchQuery, refreshKey]);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearchQuery(searchInput), 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    if (!navOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setNavOpen(false);
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [navOpen]);

  useEffect(() => {
    if (typeof IntersectionObserver !== "function") return;
    const sections = NAV_ITEMS.map((item) => document.getElementById(item.id)).filter(
      (node): node is HTMLElement => node !== null,
    );
    if (sections.length === 0) return;
    const documentTop = (section: HTMLElement) =>
      section.getBoundingClientRect().top + window.scrollY;
    const observer = new IntersectionObserver(
      (entries) => {
        if (Date.now() < navGuardRef.current) return;
        const reachedEnd =
          window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 8;
        if (reachedEnd) {
          let last = sections[0] ?? null;
          for (const section of sections) {
            if (!last || documentTop(section) > documentTop(last)) last = section;
          }
          if (last) setActiveSection(last.id);
          return;
        }
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((left, right) => right.intersectionRatio - left.intersectionRatio);
        const top = visible[0];
        if (top?.target.id) setActiveSection(top.target.id);
      },
      { rootMargin: "-15% 0px -60% 0px", threshold: [0.05, 0.3, 0.6] },
    );
    sections.forEach((section) => observer.observe(section));
    return () => observer.disconnect();
  }, []);

  const volunteerIndex = useMemo(() => {
    const index = new Map<string, Volunteer>();
    (volunteers ?? []).forEach((volunteer) => index.set(volunteer.id, volunteer));
    return index;
  }, [volunteers]);

  const boardCounts = useMemo(() => {
    const counts = new Map<string, number>();
    (shifts ?? []).forEach((shift) => {
      shift.assignments.forEach((assignment) => {
        counts.set(assignment.volunteerId, (counts.get(assignment.volunteerId) ?? 0) + 1);
      });
    });
    return counts;
  }, [shifts]);

  const shiftList = useMemo(() => shifts ?? [], [shifts]);
  const nextShift = summary?.nextShift ?? shiftList[0] ?? null;
  const coverage = summary?.coveragePercent ?? 0;
  const anyLoading = summaryLoading || shiftsLoading || volunteersLoading || activityLoading;

  const modalShift = useMemo(() => {
    if (!modal || modal.kind === "add") return null;
    const fromBoard = shiftList.find((shift) => shift.id === modal.shiftId);
    if (fromBoard) return fromBoard;
    if (summary?.nextShift && summary.nextShift.id === modal.shiftId) return summary.nextShift;
    return null;
  }, [modal, shiftList, summary]);

  useEffect(() => {
    if (modal && modal.kind !== "add" && !modalShift) setModal(null);
  }, [modal, modalShift]);

  const goToSection = useCallback((id: string) => {
    navGuardRef.current = Date.now() + 1000;
    setActiveSection(id);
    setNavOpen(false);
    const node = document.getElementById(id);
    if (!node) return;
    node.focus({ preventScroll: true });
    node.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
  }, []);

  const upsertShift = useCallback(
    (updated: Shift) => {
      setShifts((current) => {
        if (!current) return current;
        const exists = current.some((shift) => shift.id === updated.id);
        const matches = shiftMatches(updated, statusFilter, searchQuery);
        if (!exists && !matches) return current;
        const base = exists ? current.filter((shift) => shift.id !== updated.id) : current;
        return normalizeShiftList(matches ? [...base, updated] : base);
      });
    },
    [searchQuery, statusFilter],
  );

  const patchShiftStatus = useCallback(
    async (shift: Shift, status: ShiftStatus) => {
      const snapshot = shift;
      setStatusBusyId(shift.id);
      setShifts(
        (current) =>
          current?.map((entry) => (entry.id === shift.id ? { ...entry, status } : entry)) ??
          current,
      );
      try {
        const payload = await requestJson<unknown>(`/api/shifts/${encodeURIComponent(shift.id)}`, {
          method: "PATCH",
          body: JSON.stringify({ status }),
        });
        const updated = normalizeShift(asRecord(payload).shift ?? payload);
        upsertShift(updated);
        pushToast("success", `${shift.title} is now ${STATUS_LABELS[status].toLowerCase()}.`);
        setRefreshKey((current) => current + 1);
      } catch (error) {
        if (!isAbortError(error)) {
          setShifts(
            (current) =>
              current?.map((entry) => (entry.id === snapshot.id ? snapshot : entry)) ?? current,
          );
          pushToast("error", messageFor(error));
        }
      } finally {
        setStatusBusyId(null);
      }
    },
    [pushToast, upsertShift],
  );

  const assignVolunteer = useCallback(
    async (shift: Shift, volunteer: Volunteer, returnToDetail: boolean) => {
      const snapshot = shift;
      const alreadyAssigned = shift.assignments.some(
        (assignment) => assignment.volunteerId === volunteer.id,
      );
      setAssignPending(true);
      setAssignError(null);
      if (!alreadyAssigned) {
        upsertShift({
          ...shift,
          assignments: [
            ...shift.assignments,
            { volunteerId: volunteer.id, volunteerName: volunteer.name },
          ],
          assignedCount: shift.assignments.length + 1,
        });
      }
      try {
        const payload = await requestJson<unknown>(
          `/api/shifts/${encodeURIComponent(shift.id)}/assignments`,
          {
            method: "POST",
            body: JSON.stringify({ volunteerId: volunteer.id }),
          },
        );
        const updated = normalizeShift(asRecord(payload).shift ?? payload);
        upsertShift(updated);
        pushToast("success", `${volunteer.name} is now on ${shift.title}.`);
        setModal(returnToDetail ? { kind: "detail", shiftId: shift.id } : null);
        setRefreshKey((current) => current + 1);
      } catch (error) {
        if (!isAbortError(error)) {
          upsertShift(snapshot);
          setAssignError(messageFor(error));
          pushToast("error", messageFor(error));
        }
      } finally {
        setAssignPending(false);
      }
    },
    [pushToast, upsertShift],
  );

  const removeAssignment = useCallback(
    async (shift: Shift, assignment: ShiftAssignment) => {
      const snapshot = shift;
      const name = assignmentName(assignment, volunteerIndex);
      setRemovingId(assignment.volunteerId);
      setShifts(
        (current) =>
          current?.map((entry) =>
            entry.id === shift.id
              ? {
                  ...entry,
                  assignments: entry.assignments.filter(
                    (item) => item.volunteerId !== assignment.volunteerId,
                  ),
                  assignedCount: Math.max(0, entry.assignedCount - 1),
                }
              : entry,
          ) ?? current,
      );
      try {
        const payload = await requestJson<unknown>(
          `/api/shifts/${encodeURIComponent(shift.id)}/assignments/${encodeURIComponent(assignment.volunteerId)}`,
          { method: "DELETE" },
        );
        const updated = normalizeShift(asRecord(payload).shift ?? payload);
        upsertShift(updated);
        pushToast("success", `${name} was removed from ${shift.title}.`);
        setRefreshKey((current) => current + 1);
      } catch (error) {
        if (!isAbortError(error)) {
          upsertShift(snapshot);
          pushToast("error", messageFor(error));
        }
      } finally {
        setRemovingId(null);
      }
    },
    [pushToast, upsertShift, volunteerIndex],
  );

  const createShift = useCallback(
    async (input: CreateShiftInput) => {
      setCreatePending(true);
      setCreateError(null);
      try {
        const payload = await requestJson<unknown>("/api/shifts", {
          method: "POST",
          body: JSON.stringify(input),
        });
        const created = normalizeShift(asRecord(payload).shift ?? payload);
        upsertShift(created);
        setModal(null);
        pushToast("success", `${created.title} was added to the board.`);
        setRefreshKey((current) => current + 1);
      } catch (error) {
        setCreateError(messageFor(error));
      } finally {
        setCreatePending(false);
      }
    },
    [pushToast, upsertShift],
  );

  const openAddModal = useCallback(() => {
    setCreateError(null);
    setCreatePending(false);
    setModal({ kind: "add" });
  }, []);

  const openAssignModal = useCallback((shift: Shift, returnToDetail = false) => {
    setAssignError(null);
    setModal({ kind: "assign", shiftId: shift.id, returnToDetail });
  }, []);

  const openDetailModal = useCallback((shift: Shift) => {
    setModal({ kind: "detail", shiftId: shift.id });
  }, []);

  const advanceShift = useCallback(
    (shift: Shift) => {
      const nextStatus = NEXT_STATUS[shift.status];
      if (!nextStatus) return;
      void patchShiftStatus(shift, nextStatus);
    },
    [patchShiftStatus],
  );

  const clearFilters = useCallback(() => {
    setStatusFilter("all");
    setSearchInput("");
    setSearchQuery("");
  }, []);

  return (
    <div className="app-shell">
      <a className="skip-link" href="#shifts">
        Skip to shift board
      </a>

      <Sidebar
        navOpen={navOpen}
        activeSection={activeSection}
        coverage={coverage}
        summary={summary}
        shiftCount={shifts ? shifts.length : null}
        volunteerCount={volunteers ? volunteers.length : null}
        summaryLoading={summaryLoading}
        onNavigate={goToSection}
        onClose={() => setNavOpen(false)}
        onReviewOpen={() => {
          setStatusFilter("open");
          goToSection("shifts");
        }}
      />

      {navOpen ? (
        <button
          type="button"
          className="nav-scrim"
          onClick={() => setNavOpen(false)}
          aria-label="Close navigation"
        />
      ) : null}

      <div className="app-main">
        <header className="topbar">
          <button
            type="button"
            className="icon-btn nav-toggle"
            onClick={() => setNavOpen(true)}
            aria-label="Open navigation"
            aria-expanded={navOpen}
            aria-controls="primary-nav"
          >
            <IconMenu className="icon" />
          </button>
          <div className="topbar-copy">
            <p className="topbar-date">{dateContext.label}</p>
            <p className="topbar-greeting">{dateContext.greeting}</p>
          </div>
          <div className="topbar-actions">
            <p className="sync-note" role="status" aria-live="polite">
              {anyLoading ? "Updating…" : "Up to date"}
            </p>
            <button type="button" className="btn btn-ghost" onClick={refresh}>
              <IconRefresh className="icon" />
              <span className="btn-label">Refresh</span>
            </button>
            <button type="button" className="btn btn-primary" onClick={openAddModal}>
              <IconPlus className="icon" />
              Add shift
            </button>
          </div>
        </header>

        <main className="content">
          <section className="card hero" id="dashboard" tabIndex={-1} aria-labelledby="hero-title">
            <div className="hero-copy">
              <p className="eyebrow">Volunteer rota workspace</p>
              <h1 className="hero-title" id="hero-title">
                Make every hour count.
              </h1>
              <p className="hero-lede">
                Shiftwell keeps your community rota calm and legible: what is coming up, who is
                covering it, and exactly where the gaps are before they become fires.
              </p>
              <div className="hero-actions">
                <button type="button" className="btn btn-primary" onClick={openAddModal}>
                  <IconPlus className="icon" />
                  Add a shift
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => goToSection("shifts")}
                >
                  Review the board
                  <IconArrowRight className="icon" />
                </button>
              </div>
              <ul className="hero-facts">
                <li>
                  <IconBoard className="fact-icon" />
                  <span>
                    {summary
                      ? `${plural(summary.upcomingShifts, "shift", "shifts")} scheduled ahead`
                      : "Loading the week…"}
                  </span>
                </li>
                <li>
                  <IconUsers className="fact-icon" />
                  <span>
                    {summary
                      ? `${plural(summary.openShifts, "open spot", "open spots")} to fill`
                      : "Checking coverage…"}
                  </span>
                </li>
              </ul>
            </div>
            <div className="hero-ring">
              <CoverageRing
                percent={coverage}
                label="Coverage this week"
                loading={summaryLoading && !summary}
              />
              <p className="hero-ring-caption">Coverage this week</p>
              <p className="hero-ring-note">
                {summary && summary.openShifts > 0
                  ? `${plural(summary.openShifts, "spot", "spots")} still need a volunteer.`
                  : "Every spot is covered so far."}
              </p>
            </div>
          </section>

          {summaryError ? <ErrorNotice message={summaryError} onRetry={refresh} /> : null}

          <div className="metrics">
            <MetricCard
              icon={<IconBoard className="icon" />}
              label="Upcoming shifts"
              value={String(summary?.upcomingShifts ?? 0)}
              note="Scheduled ahead"
              tone="plum"
              loading={summaryLoading && !summary}
            />
            <MetricCard
              icon={<IconUser className="icon" />}
              label="Open spots"
              value={String(summary?.openShifts ?? 0)}
              note="Volunteers still needed"
              tone="amber"
              loading={summaryLoading && !summary}
            />
            <MetricCard
              icon={<IconUsers className="icon" />}
              label="Volunteers"
              value={String(summary?.volunteers ?? 0)}
              note="In the workspace"
              tone="mint"
              loading={summaryLoading && !summary}
            />
            <MetricCard
              icon={<IconActivity className="icon" />}
              label="Coverage"
              value={`${coverage}%`}
              note="Of this week's needs"
              tone="navy"
              loading={summaryLoading && !summary}
            />
          </div>

          <div className="board-layout">
            <ShiftBoard
              shifts={shiftList}
              loading={shiftsLoading}
              error={shiftsError}
              statusFilter={statusFilter}
              searchInput={searchInput}
              volunteerIndex={volunteerIndex}
              statusBusyId={statusBusyId}
              onSearchChange={setSearchInput}
              onStatusFilterChange={setStatusFilter}
              onRetry={refresh}
              onAdd={openAddModal}
              onClearFilters={clearFilters}
              onAssign={(shift) => openAssignModal(shift)}
              onAdvance={advanceShift}
              onOpenDetail={openDetailModal}
            />

            <aside className="side-column" aria-label="Next shift and recent activity">
              <NextShiftPanel
                shift={nextShift}
                loading={summaryLoading}
                volunteerIndex={volunteerIndex}
                statusBusyId={statusBusyId}
                onAssign={(shift) => openAssignModal(shift)}
                onAdvance={advanceShift}
                onOpenDetail={openDetailModal}
              />
              <ActivityPanel
                entries={activity}
                loading={activityLoading}
                error={activityError}
                onRetry={refresh}
              />
            </aside>
          </div>

          <VolunteersPanel
            volunteers={volunteers}
            loading={volunteersLoading}
            error={volunteersError}
            boardCounts={boardCounts}
            onRetry={refresh}
          />

          <footer className="page-foot">
            <p>Shiftwell · volunteer rota workspace · {dateContext.label}</p>
            <p>Coverage, assignments, and handoffs stay in sync with every action.</p>
          </footer>
        </main>
      </div>

      {modal?.kind === "add" ? (
        <AddShiftModal
          defaultDate={summary?.nextShift?.date ?? dateContext.iso}
          pending={createPending}
          error={createError}
          onClose={() => setModal(null)}
          onSubmit={(input) => {
            void createShift(input);
          }}
        />
      ) : null}

      {modal?.kind === "assign" && modalShift ? (
        <AssignVolunteerModal
          shift={modalShift}
          volunteers={volunteers}
          loading={volunteersLoading}
          error={assignError ?? volunteersError}
          pending={assignPending}
          onRetry={refresh}
          onClose={() => setModal(null)}
          onAssign={(volunteer) => {
            void assignVolunteer(modalShift, volunteer, modal.returnToDetail);
          }}
        />
      ) : null}

      {modal?.kind === "detail" && modalShift ? (
        <ShiftDetailModal
          shift={modalShift}
          volunteerIndex={volunteerIndex}
          statusBusy={statusBusyId === modalShift.id}
          removingId={removingId}
          onClose={() => setModal(null)}
          onAssign={() => openAssignModal(modalShift, true)}
          onStatusChange={(status) => {
            void patchShiftStatus(modalShift, status);
          }}
          onRemove={(assignment) => {
            void removeAssignment(modalShift, assignment);
          }}
        />
      ) : null}

      <ToastViewport toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
