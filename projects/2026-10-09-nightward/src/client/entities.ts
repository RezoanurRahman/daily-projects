import type { Member, Session, Target } from "../shared/contracts";
import { isRecord, labelFromSlug, readBoolean, readId, readNumber, readText, uniqueStrings } from "./guards";
import { formatWindow, parseDate } from "./format";

export type Entity = Session | Target | Member;

export type SessionStatusValue = "planned" | "active" | "completed" | "cancelled";
export type AssignmentStatusValue = "queued" | "observed" | "skipped";

export const SESSION_STATUS_VALUES: readonly SessionStatusValue[] = [
  "planned",
  "active",
  "completed",
  "cancelled",
];
export const DEFAULT_TARGET_KINDS: readonly string[] = [
  "galaxy",
  "nebula",
  "open-cluster",
  "globular-cluster",
  "double-star",
  "planet",
  "moon",
];
export const DEFAULT_PRIORITIES: readonly string[] = ["low", "medium", "high"];

export function normalizeSessionStatus(value: unknown): SessionStatusValue {
  const raw =
    typeof value === "string"
      ? value
          .trim()
          .toLowerCase()
          .replace(/[\s_]+/g, "-")
      : "";
  if (
    raw === "active" ||
    raw === "in-progress" ||
    raw === "inprogress" ||
    raw === "started" ||
    raw === "ongoing"
  ) {
    return "active";
  }
  if (raw === "completed" || raw === "complete" || raw === "done" || raw === "finished") return "completed";
  if (raw === "cancelled" || raw === "canceled" || raw === "aborted") return "cancelled";
  return "planned";
}

export function normalizeAssignmentStatus(value: unknown): AssignmentStatusValue {
  const raw =
    typeof value === "string"
      ? value
          .trim()
          .toLowerCase()
          .replace(/[\s_]+/g, "-")
      : "";
  if (raw === "observed" || raw === "done" || raw === "completed" || raw === "complete" || raw === "logged") {
    return "observed";
  }
  if (raw === "skipped" || raw === "skip" || raw === "cancelled" || raw === "canceled" || raw === "missed") {
    return "skipped";
  }
  return "queued";
}

export function sessionStatusLabel(status: SessionStatusValue): string {
  switch (status) {
    case "active":
      return "In progress";
    case "completed":
      return "Completed";
    case "cancelled":
      return "Cancelled";
    default:
      return "Planned";
  }
}

export function assignmentStatusLabel(status: AssignmentStatusValue): string {
  switch (status) {
    case "observed":
      return "Observed";
    case "skipped":
      return "Skipped";
    default:
      return "Queued";
  }
}

export function entityIdOf(entity: Entity): number {
  return readId(entity, ["id", "sessionId", "targetId", "memberId"]) ?? 0;
}

export function sessionTitleOf(session: unknown): string {
  return readText(session, ["title", "name", "label"]) ?? "Untitled session";
}

export function sessionSiteOf(session: unknown): string {
  return readText(session, ["site", "location", "venue"]) ?? "Site to be confirmed";
}

export function sessionStartOf(session: unknown): string {
  return readText(session, ["startsAt", "startAt", "start", "startsat"]) ?? "";
}

export function sessionEndOf(session: unknown): string {
  return readText(session, ["endsAt", "endAt", "end", "endsat"]) ?? "";
}

export function sessionNotesOf(session: unknown): string {
  return readText(session, ["notes", "note", "description", "summary"]) ?? "";
}

export function sessionStatusOf(session: unknown): SessionStatusValue {
  return normalizeSessionStatus(readText(session, ["status", "state"]));
}

export function targetNameOf(target: unknown): string {
  return readText(target, ["name", "designation", "title"]) ?? "Unnamed target";
}

export function targetKindOf(target: unknown): string {
  return readText(target, ["kind", "type", "category"]) ?? "unclassified";
}

export function targetMagnitudeOf(target: unknown): number | null {
  return readNumber(target, ["magnitude", "visualMagnitude", "mag"]);
}

export function targetSeasonOf(target: unknown): string {
  return readText(target, ["bestSeason", "bestSeasonWindow", "season", "bestViewingSeason"]) ?? "";
}

export function targetNotesOf(target: unknown): string {
  return readText(target, ["notes", "note", "description"]) ?? "";
}

export function memberNameOf(member: unknown): string {
  return readText(member, ["name", "fullName", "displayName"]) ?? "Unnamed member";
}

export function memberCallsignOf(member: unknown): string {
  return readText(member, ["callsign", "callSign", "handle"]) ?? "";
}

export function memberRoleOf(member: unknown): string {
  return readText(member, ["role", "title", "position"]) ?? "member";
}

export function memberActiveOf(member: unknown): boolean {
  const explicit = readBoolean(member, ["active", "isActive"]);
  if (explicit !== null) return explicit;
  const status = readText(member, ["status", "state", "membershipStatus"]);
  if (status === null) return true;
  const normalized = status.trim().toLowerCase();
  return normalized !== "inactive" && normalized !== "retired" && normalized !== "archived";
}

export function memberLoadOf(member: unknown): { assignments: number; observations: number } {
  return {
    assignments:
      readNumber(member, ["assignments", "assignmentCount", "assignedCount", "totalAssignments"]) ?? 0,
    observations:
      readNumber(member, ["observations", "observedCount", "observationCount", "loggedCount"]) ?? 0,
  };
}

export function sessionProgressOf(session: unknown): number | null {
  const observed = readNumber(session, [
    "observedCount",
    "observedAssignments",
    "observationsLogged",
    "completedAssignments",
  ]);
  const total = readNumber(session, [
    "totalAssignments",
    "assignmentCount",
    "assignmentsTotal",
    "plannedAssignments",
  ]);
  if (observed !== null && total !== null && total > 0) {
    return Math.min(100, Math.round((observed / total) * 100));
  }
  const direct = readNumber(session, ["progress", "completion", "completionPercentage", "percentComplete"]);
  if (direct !== null) return Math.min(100, Math.max(0, Math.round(direct)));
  return null;
}

export interface AssignmentItem {
  id: number;
  sessionId: number | null;
  targetId: number | null;
  memberId: number | null;
  plannedStart: string;
  plannedEnd: string;
  priority: string;
  priorityRank: number;
  status: AssignmentStatusValue;
  notes: string;
  rating: number | null;
  targetName: string;
  targetKind: string;
  memberName: string;
  memberCallsign: string;
}

function priorityRank(priority: string): number {
  const normalized = priority.trim().toLowerCase();
  if (normalized === "high" || normalized === "urgent" || normalized === "critical") return 3;
  if (normalized === "low" || normalized === "later") return 1;
  const numeric = Number(normalized);
  if (Number.isFinite(numeric)) return Math.min(3, Math.max(1, Math.round(numeric)));
  return 2;
}

export function priorityLabelOf(priority: string): string {
  const trimmed = priority.trim();
  if (!trimmed) return "Normal";
  return labelFromSlug(trimmed);
}

export function priorityRankOf(priority: string): number {
  return priorityRank(priority);
}

/**
 * Assignments arrive either flat (`targetId`, `memberId`) or with nested `target`/`member`
 * objects, and either shape may carry the display names. Both are accepted.
 */
export function parseAssignment(
  value: unknown,
  fallbackSessionId: number | null = null,
): AssignmentItem | null {
  if (!isRecord(value)) return null;
  const target = isRecord(value.target) ? value.target : null;
  const member = isRecord(value.member) ? value.member : isRecord(value.observer) ? value.observer : null;
  const id = readId(value, ["id", "assignmentId"]);
  if (id === null) return null;
  const priority = readText(value, ["priority", "priorityLevel", "urgency"]) ?? "medium";
  return {
    id,
    sessionId: readId(value, ["sessionId", "session_id"]) ?? fallbackSessionId,
    targetId: readId(value, ["targetId", "target_id"]) ?? readId(target, ["id"]),
    memberId: readId(value, ["memberId", "member_id", "observerId", "observer_id"]) ?? readId(member, ["id"]),
    plannedStart:
      readText(value, ["plannedStart", "plannedStartAt", "plannedStartTime", "startsAt", "start"]) ?? "",
    plannedEnd: readText(value, ["plannedEnd", "plannedEndAt", "plannedEndTime", "endsAt", "end"]) ?? "",
    priority,
    priorityRank: priorityRank(priority),
    status: normalizeAssignmentStatus(readText(value, ["status", "state"])),
    notes: readText(value, ["notes", "note", "comment", "observationNotes"]) ?? "",
    rating: readNumber(value, ["rating", "score", "stars"]),
    targetName: readText(value, ["targetName"]) ?? readText(target, ["name", "designation", "title"]) ?? "",
    targetKind: readText(value, ["targetKind"]) ?? readText(target, ["kind", "type", "category"]) ?? "",
    memberName:
      readText(value, ["memberName", "observerName"]) ??
      readText(member, ["name", "fullName", "displayName"]) ??
      "",
    memberCallsign:
      readText(value, ["memberCallsign", "observerCallsign"]) ??
      readText(member, ["callsign", "callSign"]) ??
      "",
  };
}

export interface ActivityItem {
  id: number;
  message: string;
  action: string;
  entityType: string;
  entityId: number | null;
  entityLabel: string;
  createdAt: string;
}

const ACTIVITY_ENTITY_KEYS = ["session", "target", "member", "assignment"] as const;

function activityEntityType(record: Record<string, unknown>): string {
  const explicit = readText(record, ["entityType", "entity", "subjectType", "resource", "resourceType"]);
  if (explicit) return explicit.trim().toLowerCase();
  for (const key of ACTIVITY_ENTITY_KEYS) {
    if (isRecord(record[key]) || typeof record[key] === "number") return key;
  }
  return "";
}

function activityEntityLabel(record: Record<string, unknown>): string {
  const explicit = readText(record, ["entityLabel", "entityName", "label"]);
  if (explicit) return explicit;
  for (const key of ACTIVITY_ENTITY_KEYS) {
    const nested = record[key];
    if (isRecord(nested)) {
      const label = readText(nested, ["title", "name", "callsign", "designation"]);
      if (label) return label;
    }
  }
  const type = activityEntityType(record);
  const id = readId(record, ["entityId", "subjectId", "recordId"]);
  if (type && id !== null) return `${labelFromSlug(type)} #${id}`;
  if (type) return labelFromSlug(type);
  return "Nightward";
}

export function parseActivity(value: unknown): ActivityItem | null {
  if (!isRecord(value)) return null;
  const id = readId(value, ["id", "eventId", "activityId"]);
  const createdAt = readText(value, ["createdAt", "created_at", "timestamp", "at", "time", "date"]) ?? "";
  const action = readText(value, ["action", "event", "type", "kind"]) ?? "updated";
  const entityType = activityEntityType(value);
  const entityLabel = activityEntityLabel(value);
  const message =
    readText(value, ["message", "description", "summary", "text"]) ??
    `${labelFromSlug(action)} · ${entityLabel}`;
  if (id === null && !createdAt && !message) return null;
  return {
    id: id ?? 0,
    message,
    action,
    entityType,
    entityId: readId(value, ["entityId", "subjectId", "recordId"]) ?? readId(value[entityType], ["id"]),
    entityLabel,
    createdAt,
  };
}

export function sortActivityNewestFirst(items: readonly ActivityItem[]): ActivityItem[] {
  return [...items].sort((left, right) => {
    const leftTime = parseDate(left.createdAt);
    const rightTime = parseDate(right.createdAt);
    if (!leftTime && !rightTime) return right.id - left.id;
    if (!leftTime) return 1;
    if (!rightTime) return -1;
    return rightTime.getTime() - leftTime.getTime();
  });
}

export function filterActivity(items: readonly ActivityItem[], entityType: string): ActivityItem[] {
  if (!entityType || entityType === "all") return [...items];
  return items.filter((item) => item.entityType === entityType);
}

export function activityTypes(items: readonly ActivityItem[]): string[] {
  return uniqueStrings(items.map((item) => item.entityType).filter((value) => value !== ""));
}

export function sortSessionsByStart<T>(items: readonly T[], direction: "asc" | "desc" = "desc"): T[] {
  const sorted = [...items].sort((left, right) => {
    const leftTime = parseDate(sessionStartOf(left));
    const rightTime = parseDate(sessionStartOf(right));
    if (!leftTime || !rightTime) return sessionTitleOf(left).localeCompare(sessionTitleOf(right));
    return direction === "asc"
      ? leftTime.getTime() - rightTime.getTime()
      : rightTime.getTime() - leftTime.getTime();
  });
  return sorted;
}

export function sessionWindowLabel(session: unknown): string {
  return formatWindow(sessionStartOf(session), sessionEndOf(session));
}

export function targetKindsOf<T>(targets: readonly T[]): string[] {
  const kinds = uniqueStrings(
    targets.map((target) => targetKindOf(target)).filter((kind) => kind !== "unclassified"),
  );
  return kinds.length > 0 ? kinds : [...DEFAULT_TARGET_KINDS];
}

export function prioritiesOf(assignments: readonly AssignmentItem[]): string[] {
  const priorities = uniqueStrings(
    assignments.map((assignment) => assignment.priority).filter((value) => value !== ""),
  );
  const options = priorities.length > 0 ? priorities : [...DEFAULT_PRIORITIES];
  return options.sort((left, right) => priorityRank(left) - priorityRank(right));
}

export function sessionStatusOptions(): { value: SessionStatusValue | "all"; label: string }[] {
  return [
    { value: "all", label: "All statuses" },
    ...SESSION_STATUS_VALUES.map((value) => ({ value, label: sessionStatusLabel(value) })),
  ];
}

export function filterSessions<T>(
  items: readonly T[],
  query: string,
  status: SessionStatusValue | "all",
): T[] {
  const needle = query.trim().toLowerCase();
  return items.filter((session) => {
    if (status !== "all" && sessionStatusOf(session) !== status) return false;
    if (needle === "") return true;
    const haystack = [sessionTitleOf(session), sessionSiteOf(session), sessionNotesOf(session)]
      .join(" ")
      .toLowerCase();
    return haystack.includes(needle);
  });
}

export function filterTargets<T>(items: readonly T[], query: string, kind: string): T[] {
  const needle = query.trim().toLowerCase();
  return items.filter((target) => {
    if (kind !== "all" && targetKindOf(target) !== kind) return false;
    if (needle === "") return true;
    const haystack = [
      targetNameOf(target),
      targetKindOf(target),
      targetSeasonOf(target),
      targetNotesOf(target),
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(needle);
  });
}

export function filterMembers<T>(
  items: readonly T[],
  query: string,
  activity: "all" | "active" | "inactive",
): T[] {
  const needle = query.trim().toLowerCase();
  return items.filter((member) => {
    const active = memberActiveOf(member);
    if (activity === "active" && !active) return false;
    if (activity === "inactive" && active) return false;
    if (needle === "") return true;
    const haystack = [memberNameOf(member), memberCallsignOf(member), memberRoleOf(member)]
      .join(" ")
      .toLowerCase();
    return haystack.includes(needle);
  });
}

export interface SessionActionAvailability {
  start: boolean;
  complete: boolean;
  cancel: boolean;
}

export function sessionActionAvailability(status: SessionStatusValue): SessionActionAvailability {
  return {
    start: status === "planned",
    complete: status === "active",
    cancel: status === "planned" || status === "active",
  };
}

export interface AssignmentCounts {
  total: number;
  observed: number;
  queued: number;
  skipped: number;
}

export function assignmentCounts<T>(items: readonly T[]): AssignmentCounts {
  let observed = 0;
  let queued = 0;
  let skipped = 0;
  for (const item of items) {
    const status = normalizeAssignmentStatus(readText(item, ["status", "state"]));
    if (status === "observed") observed += 1;
    else if (status === "skipped") skipped += 1;
    else queued += 1;
  }
  return { total: items.length, observed, queued, skipped };
}

export function progressFromCounts(observed: number, total: number): number {
  if (total <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((observed / total) * 100)));
}

export function toStatusFilter(value: string): SessionStatusValue | "all" {
  return SESSION_STATUS_VALUES.find((candidate) => candidate === value) ?? "all";
}
