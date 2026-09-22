import { CommonModule, DOCUMENT } from "@angular/common";
import { HttpErrorResponse } from "@angular/common/http";
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  Injector,
  OnDestroy,
  OnInit,
  Signal,
  afterNextRender,
  computed,
  inject,
  signal,
  viewChild,
} from "@angular/core";
import { FormsModule, NgForm } from "@angular/forms";

import { BriefwellApiService } from "./briefwell-api.service";
import {
  ACTIVITY_LABELS,
  ActivityItem,
  ActivityType,
  BRIEF_PRIORITIES,
  Brief,
  BriefNote,
  BriefPriority,
  BriefStatus,
  CreateBriefInput,
  PRIORITY_LABELS,
  PRIORITY_RANK,
  PriorityFilter,
  STATUS_LABELS,
  StatusFilter,
  isBriefPriority,
} from "./briefwell.models";

type ApiState = "connecting" | "online" | "offline";
type FlashTone = "success" | "error" | "info";
type NavView = "inbox" | "review" | "approved" | "activity" | null;

interface FlashMessage {
  readonly tone: FlashTone;
  readonly message: string;
}

interface BriefDraft {
  title: string;
  requester: string;
  team: string;
  dueDate: string;
  priority: BriefPriority;
  summary: string;
  tags: string;
}

interface StatusPill {
  readonly value: StatusFilter;
  readonly label: string;
}

const STATUS_PILLS: readonly StatusPill[] = [
  { value: "all", label: "All" },
  { value: "inbox", label: "Inbox" },
  { value: "review", label: "In review" },
  { value: "approved", label: "Approved" },
  { value: "archived", label: "Archived" },
];

const ACTIVITY_PREVIEW_COUNT = 6;
const NOTE_LIMIT = 600;
const DAY_MS = 86_400_000;
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseDate(value: string | null | undefined): Date | null {
  if (typeof value !== "string" || value.length === 0) {
    return null;
  }
  const match = DATE_ONLY.exec(value);
  if (match !== null) {
    const date = new Date(
      Number(match[1]),
      Number(match[2]) - 1,
      Number(match[3]),
    );
    return Number.isNaN(date.getTime()) ? null : date;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function startOfDay(date: Date): Date {
  const copy = new Date(date);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

/** Monday to Sunday window that contains `date`, used for "due this week". */
function weekWindow(date: Date): { start: Date; end: Date } {
  const start = startOfDay(date);
  const offset = (start.getDay() + 6) % 7;
  start.setDate(start.getDate() - offset);
  const end = new Date(start);
  end.setDate(end.getDate() + 6);
  end.setHours(23, 59, 59, 999);
  return { start, end };
}

function formatDayShort(date: Date): string {
  return date.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

function formatFullDate(date: Date): string {
  return date.toLocaleDateString(undefined, {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

function isoDateOffset(from: Date, days: number): string {
  const date = new Date(from);
  date.setDate(date.getDate() + days);
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function emptyDraft(from: Date): BriefDraft {
  return {
    title: "",
    requester: "",
    team: "",
    dueDate: isoDateOffset(from, 7),
    priority: "normal",
    summary: "",
    tags: "",
  };
}

function parseTags(value: string): string[] {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const raw of value.split(",")) {
    const tag = raw.trim().replace(/^#+/, "");
    const key = tag.toLowerCase();
    if (tag.length === 0 || seen.has(key)) {
      continue;
    }
    seen.add(key);
    tags.push(tag);
  }
  return tags.slice(0, 8);
}

function initialsFor(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter((part) => part.length > 0);
  const first = parts[0]?.charAt(0) ?? "";
  const last =
    parts.length > 1 ? (parts[parts.length - 1]?.charAt(0) ?? "") : "";
  const initials = `${first}${last}`.toUpperCase();
  return initials.length > 0 ? initials : "?";
}

function readServerMessage(body: unknown): string | null {
  if (typeof body !== "object" || body === null) {
    return null;
  }
  const raw = (body as Record<string, unknown>)["message"];
  if (typeof raw === "string" && raw.trim().length > 0) {
    return raw;
  }
  if (Array.isArray(raw)) {
    const parts = raw.filter(
      (entry): entry is string => typeof entry === "string" && entry.length > 0,
    );
    if (parts.length > 0) {
      return parts.join(" ");
    }
  }
  return null;
}

function compareBriefs(a: Brief, b: Brief): number {
  const aArchived = a.status === "archived" ? 1 : 0;
  const bArchived = b.status === "archived" ? 1 : 0;
  if (aArchived !== bArchived) {
    return aArchived - bArchived;
  }
  const priority = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
  if (priority !== 0) {
    return priority;
  }
  const aDue = parseDate(a.dueDate)?.getTime() ?? Number.MAX_SAFE_INTEGER;
  const bDue = parseDate(b.dueDate)?.getTime() ?? Number.MAX_SAFE_INTEGER;
  if (aDue !== bDue) {
    return aDue - bDue;
  }
  return a.title.localeCompare(b.title);
}

@Component({
  selector: "app-root",
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: "./app.component.html",
  styleUrls: ["./app.component.css"],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AppComponent implements OnInit, OnDestroy {
  private readonly api = inject(BriefwellApiService);
  private readonly injector = inject(Injector);
  private readonly document = inject(DOCUMENT);

  /** Captured once so metrics and relative labels stay stable for the session. */
  private readonly now = new Date();
  private readonly week = weekWindow(this.now);
  private flashTimer: ReturnType<typeof setTimeout> | null = null;

  private readonly detailHeading =
    viewChild<ElementRef<HTMLElement>>("detailHeading");
  private readonly createTitleInput =
    viewChild<ElementRef<HTMLElement>>("createTitleInput");
  private readonly createTrigger =
    viewChild<ElementRef<HTMLElement>>("createTrigger");
  private readonly activitySection =
    viewChild<ElementRef<HTMLElement>>("activitySection");

  readonly statusPills = STATUS_PILLS;
  readonly priorities = BRIEF_PRIORITIES;
  readonly skeletonRows: readonly number[] = [0, 1, 2, 3, 4];
  readonly noteLimit = NOTE_LIMIT;
  readonly activityPreviewCount = ACTIVITY_PREVIEW_COUNT;
  readonly todayLabel = formatFullDate(this.now);
  readonly weekLabel = `${formatDayShort(this.week.start)} – ${formatDayShort(
    this.week.end,
  )}`;

  readonly briefs = signal<readonly Brief[]>([]);
  readonly activity = signal<readonly ActivityItem[]>([]);
  readonly loading = signal(true);
  readonly loadError = signal<string | null>(null);
  readonly activityLoading = signal(false);
  readonly activityError = signal<string | null>(null);
  readonly activityExpanded = signal(false);
  readonly apiState = signal<ApiState>("connecting");
  readonly flashMessage = signal<FlashMessage | null>(null);

  readonly apiStateLabel = computed(() => {
    switch (this.apiState()) {
      case "online":
        return "Local API connected";
      case "offline":
        return "Local API unreachable";
      case "connecting":
        return "Connecting to local API";
    }
  });

  readonly query = signal("");
  readonly statusFilter = signal<StatusFilter>("all");
  readonly priorityFilter = signal<PriorityFilter>("all");
  readonly navView = signal<NavView>("inbox");

  readonly selectedId = signal<string | null>(null);
  readonly noteDraft = signal("");
  readonly pendingId = signal<string | null>(null);
  readonly confirmDeleteId = signal<string | null>(null);

  readonly createOpen = signal(false);
  readonly createSubmitting = signal(false);
  readonly createError = signal<string | null>(null);
  readonly createModel = signal<BriefDraft>(emptyDraft(this.now));

  readonly sortedBriefs = computed(() =>
    [...this.briefs()].sort(compareBriefs),
  );

  readonly visibleBriefs = computed(() => {
    const terms = this.query()
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    const status = this.statusFilter();
    const priority = this.priorityFilter();
    return this.sortedBriefs().filter((brief) => {
      if (status !== "all" && brief.status !== status) {
        return false;
      }
      if (priority !== "all" && brief.priority !== priority) {
        return false;
      }
      if (terms.length === 0) {
        return true;
      }
      const haystack = [
        brief.title,
        brief.requester,
        brief.team,
        brief.summary,
        ...this.tagsOf(brief),
      ]
        .join(" ")
        .toLowerCase();
      return terms.every((term) => haystack.includes(term));
    });
  });

  readonly selectedBrief = computed<Brief | null>(
    () => this.briefs().find((brief) => brief.id === this.selectedId()) ?? null,
  );

  readonly visibleActivity = computed(() =>
    this.activityExpanded()
      ? this.activity()
      : this.activity().slice(0, ACTIVITY_PREVIEW_COUNT),
  );

  readonly metrics = computed(() => {
    const briefs = this.briefs();
    const open = briefs.filter((brief) => brief.status !== "archived");
    const dueThisWeek = open.filter((brief) => {
      const due = parseDate(brief.dueDate);
      return due !== null && due >= this.week.start && due <= this.week.end;
    });
    return {
      open: open.length,
      dueThisWeek: dueThisWeek.length,
      needsReview: briefs.filter((brief) => brief.status === "review").length,
      approved: briefs.filter((brief) => brief.status === "approved").length,
      total: briefs.length,
    };
  });

  readonly queueSummary = computed(() => {
    if (this.loading()) {
      return "Loading the queue";
    }
    const { open, total } = this.metrics();
    if (total === 0) {
      return "Nothing captured yet";
    }
    return `${open} open of ${total} briefs`;
  });

  readonly canSubmitNote = computed(() => this.noteDraft().trim().length > 0);

  ngOnInit(): void {
    this.reload();
  }

  ngOnDestroy(): void {
    if (this.flashTimer !== null) {
      clearTimeout(this.flashTimer);
      this.flashTimer = null;
    }
    this.setScrollLock(false);
  }

  @HostListener("document:keydown.escape")
  handleEscape(): void {
    if (this.createOpen()) {
      this.closeCreate();
      return;
    }
    if (this.selectedId() !== null) {
      this.closeDetail();
    }
  }

  // ---------------------------------------------------------------- data flow

  reload(): void {
    this.loading.set(true);
    this.loadError.set(null);
    this.apiState.set("connecting");
    this.api.listBriefs().subscribe({
      next: (briefs) => {
        this.briefs.set(briefs ?? []);
        this.loading.set(false);
        this.apiState.set("online");
        const selected = this.selectedId();
        if (
          selected !== null &&
          !briefs.some((brief) => brief.id === selected)
        ) {
          this.selectedId.set(null);
        }
      },
      error: (error: unknown) => {
        this.loading.set(false);
        this.apiState.set("offline");
        this.loadError.set(
          this.describeError(error, "We couldn't load the brief queue."),
        );
      },
    });
    this.fetchActivity(true);
  }

  fetchActivity(showSpinner = false): void {
    if (showSpinner) {
      this.activityLoading.set(true);
    }
    this.api.listActivity().subscribe({
      next: (items) => {
        this.activity.set(items ?? []);
        this.activityLoading.set(false);
        this.activityError.set(null);
        if (this.apiState() === "connecting") {
          this.apiState.set("online");
        }
      },
      error: (error: unknown) => {
        this.activityLoading.set(false);
        this.activityError.set(
          this.describeError(error, "The activity feed is unavailable."),
        );
      },
    });
  }

  onQueryInput(value: string): void {
    this.query.set(value);
  }

  onPriorityChange(value: string): void {
    this.priorityFilter.set(
      value === "all" || isBriefPriority(value) ? value : "all",
    );
  }

  setStatusFilter(filter: StatusFilter): void {
    this.statusFilter.set(filter);
    this.navView.set(
      filter === "inbox" || filter === "review" || filter === "approved"
        ? filter
        : null,
    );
  }

  clearFilters(): void {
    this.query.set("");
    this.statusFilter.set("all");
    this.priorityFilter.set("all");
    this.navView.set(null);
  }

  selectView(view: "inbox" | "review" | "approved" | "activity"): void {
    this.navView.set(view);
    if (view === "activity") {
      this.statusFilter.set("all");
      this.scrollToActivity();
      return;
    }
    this.statusFilter.set(view);
  }

  // ------------------------------------------------------------- detail panel

  selectBrief(id: string): void {
    const brief = this.briefs().find((item) => item.id === id);
    if (brief === undefined) {
      this.flash("info", "That brief is no longer in this workspace.");
      return;
    }
    this.selectedId.set(id);
    this.confirmDeleteId.set(null);
    this.noteDraft.set("");
    this.focusAfterRender(this.detailHeading);
  }

  closeDetail(): void {
    this.selectedId.set(null);
    this.confirmDeleteId.set(null);
    this.noteDraft.set("");
  }

  setStatus(brief: Brief, status: BriefStatus): void {
    if (brief.status === status || this.pendingId() !== null) {
      return;
    }
    this.pendingId.set(brief.id);
    this.api.updateBrief(brief.id, { status }).subscribe({
      next: (updated) => {
        this.pendingId.set(null);
        this.applyBrief(updated);
        this.flash(
          "success",
          `${updated.title} ${this.statusMessage(status)}.`,
        );
        this.fetchActivity();
      },
      error: (error: unknown) => {
        this.pendingId.set(null);
        this.flash(
          "error",
          this.describeError(error, "We couldn't move that brief."),
        );
      },
    });
  }

  submitNote(brief: Brief): void {
    const body = this.noteDraft().trim();
    if (body.length === 0 || this.pendingId() !== null) {
      return;
    }
    this.pendingId.set(brief.id);
    this.api.addNote(brief.id, body).subscribe({
      next: (updated) => {
        this.pendingId.set(null);
        this.noteDraft.set("");
        this.applyBrief(updated);
        this.flash("success", `Note added to ${updated.title}.`);
        this.fetchActivity();
      },
      error: (error: unknown) => {
        this.pendingId.set(null);
        this.flash(
          "error",
          this.describeError(error, "We couldn't save that note."),
        );
      },
    });
  }

  requestDelete(briefId: string): void {
    this.confirmDeleteId.set(briefId);
  }

  cancelDelete(): void {
    this.confirmDeleteId.set(null);
  }

  confirmDelete(brief: Brief): void {
    if (this.pendingId() !== null) {
      return;
    }
    this.pendingId.set(brief.id);
    this.api.deleteBrief(brief.id).subscribe({
      next: () => {
        this.pendingId.set(null);
        this.confirmDeleteId.set(null);
        this.briefs.update((list) =>
          list.filter((item) => item.id !== brief.id),
        );
        if (this.selectedId() === brief.id) {
          this.selectedId.set(null);
        }
        this.flash("success", `${brief.title} was deleted.`);
        this.fetchActivity();
      },
      error: (error: unknown) => {
        this.pendingId.set(null);
        this.flash(
          "error",
          this.describeError(error, "We couldn't delete that brief."),
        );
      },
    });
  }

  isPending(briefId: string): boolean {
    return this.pendingId() === briefId;
  }

  // ----------------------------------------------------------- create drawer

  openCreate(): void {
    this.createModel.set(emptyDraft(this.now));
    this.createError.set(null);
    this.createOpen.set(true);
    this.setScrollLock(true);
    this.focusAfterRender(this.createTitleInput);
  }

  closeCreate(restoreFocus = true): void {
    if (this.createSubmitting()) {
      return;
    }
    this.createOpen.set(false);
    this.setScrollLock(false);
    if (restoreFocus) {
      this.focusAfterRender(this.createTrigger);
    }
  }

  updateCreateField<K extends keyof BriefDraft>(
    field: K,
    value: BriefDraft[K],
  ): void {
    this.createModel.update((model) => ({ ...model, [field]: value }));
  }

  submitCreate(form: NgForm): void {
    if (this.createSubmitting()) {
      return;
    }
    if (form.invalid) {
      form.control.markAllAsTouched();
      this.createError.set("Add the highlighted details before saving.");
      return;
    }
    const draft = this.createModel();
    const input: CreateBriefInput = {
      title: draft.title.trim(),
      requester: draft.requester.trim(),
      team: draft.team.trim(),
      dueDate: draft.dueDate,
      priority: draft.priority,
      summary: draft.summary.trim(),
      tags: parseTags(draft.tags),
    };
    this.createSubmitting.set(true);
    this.createError.set(null);
    this.api.createBrief(input).subscribe({
      next: (created) => {
        this.createSubmitting.set(false);
        this.createOpen.set(false);
        this.setScrollLock(false);
        this.briefs.update((list) => [created, ...list]);
        this.statusFilter.set("all");
        this.navView.set(null);
        this.query.set("");
        this.selectedId.set(created.id);
        this.confirmDeleteId.set(null);
        this.flash("success", `${created.title} was added to the queue.`);
        this.fetchActivity();
        this.focusAfterRender(this.detailHeading);
      },
      error: (error: unknown) => {
        this.createSubmitting.set(false);
        this.createError.set(
          this.describeError(error, "We couldn't create that brief."),
        );
      },
    });
  }

  // ---------------------------------------------------------------- helpers

  statusLabel(status: BriefStatus): string {
    return STATUS_LABELS[status];
  }

  priorityLabel(priority: BriefPriority): string {
    return PRIORITY_LABELS[priority];
  }

  activityLabel(type: ActivityType): string {
    return ACTIVITY_LABELS[type];
  }

  statusClass(status: BriefStatus): string {
    return `bw-badge bw-badge--${status}`;
  }

  priorityClass(priority: BriefPriority): string {
    return `bw-badge bw-badge--${priority}`;
  }

  activityClass(type: ActivityType): string {
    return `bw-activity__mark bw-activity__mark--${type}`;
  }

  tagsOf(brief: Brief): readonly string[] {
    return Array.isArray(brief.tags) ? brief.tags : [];
  }

  notesOf(brief: Brief): readonly BriefNote[] {
    return Array.isArray(brief.notes) ? brief.notes : [];
  }

  initials(name: string): string {
    return initialsFor(name);
  }

  statusCount(filter: StatusFilter): number {
    if (filter === "all") {
      return this.briefs().length;
    }
    return this.briefs().reduce(
      (count, brief) => (brief.status === filter ? count + 1 : count),
      0,
    );
  }

  dueLabel(brief: Brief): string {
    const due = parseDate(brief.dueDate);
    if (due === null) {
      return "No due date";
    }
    const days = Math.round(
      (startOfDay(due).getTime() - startOfDay(this.now).getTime()) / DAY_MS,
    );
    if (days === 0) {
      return "Due today";
    }
    if (days === 1) {
      return "Due tomorrow";
    }
    if (days === -1) {
      return "1 day late";
    }
    if (days < 0) {
      return `${Math.abs(days)} days late`;
    }
    if (days <= 7) {
      return `Due in ${days} days`;
    }
    return `Due ${formatDayShort(due)}`;
  }

  dueHint(brief: Brief): string {
    const due = parseDate(brief.dueDate);
    if (due === null) {
      return "No due date recorded";
    }
    return `${formatFullDate(due)} · ${this.dueLabel(brief).toLowerCase()}`;
  }

  isOverdue(brief: Brief): boolean {
    const due = parseDate(brief.dueDate);
    if (due === null || brief.status === "archived") {
      return false;
    }
    if (brief.status === "approved") {
      return false;
    }
    return startOfDay(due).getTime() < startOfDay(this.now).getTime();
  }

  formatDateTime(value: string): string {
    const date = parseDate(value);
    if (date === null) {
      return "—";
    }
    return date.toLocaleString(undefined, {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  relativeTime(value: string): string {
    const date = parseDate(value);
    if (date === null) {
      return "—";
    }
    const elapsed = this.now.getTime() - date.getTime();
    if (elapsed < 60_000) {
      return "just now";
    }
    const minutes = Math.round(elapsed / 60_000);
    if (minutes < 60) {
      return `${minutes}m ago`;
    }
    const hours = Math.round(minutes / 60);
    if (hours < 24) {
      return `${hours}h ago`;
    }
    const days = Math.round(hours / 24);
    if (days <= 6) {
      return `${days}d ago`;
    }
    return formatDayShort(date);
  }

  rowLabel(brief: Brief): string {
    const notes = this.notesOf(brief).length;
    const noteText = notes === 1 ? "1 note" : `${notes} notes`;
    return [
      brief.title,
      this.statusLabel(brief.status),
      `${this.priorityLabel(brief.priority)} priority`,
      this.dueLabel(brief),
      `${brief.requester}, ${brief.team}`,
      noteText,
    ].join(". ");
  }

  dismissFlash(): void {
    if (this.flashTimer !== null) {
      clearTimeout(this.flashTimer);
      this.flashTimer = null;
    }
    this.flashMessage.set(null);
  }

  private applyBrief(brief: Brief): void {
    this.briefs.update((list) => {
      const index = list.findIndex((item) => item.id === brief.id);
      if (index === -1) {
        return [brief, ...list];
      }
      const next = list.slice();
      next[index] = brief;
      return next;
    });
  }

  private statusMessage(status: BriefStatus): string {
    switch (status) {
      case "review":
        return "moved to the review queue";
      case "approved":
        return "is approved";
      case "archived":
        return "is archived";
      case "inbox":
        return "is back in the inbox";
    }
  }

  private flash(tone: FlashTone, message: string): void {
    if (this.flashTimer !== null) {
      clearTimeout(this.flashTimer);
    }
    this.flashMessage.set({ tone, message });
    this.flashTimer = setTimeout(() => {
      this.flashMessage.set(null);
      this.flashTimer = null;
    }, 5_000);
  }

  private describeError(error: unknown, fallback: string): string {
    if (error instanceof HttpErrorResponse) {
      if (error.status === 0) {
        return "We can't reach the Briefwell API. Start the local server, then try again.";
      }
      const detail = readServerMessage(error.error);
      if (detail !== null) {
        return detail;
      }
      if (error.status === 404) {
        return "That brief is no longer available.";
      }
      return `${fallback} (HTTP ${error.status})`;
    }
    return fallback;
  }

  private scrollToActivity(): void {
    afterNextRender(
      () => {
        const section = this.activitySection()?.nativeElement;
        if (
          section !== undefined &&
          typeof section.scrollIntoView === "function"
        ) {
          section.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      },
      { injector: this.injector },
    );
  }

  private focusAfterRender(
    target: Signal<ElementRef<HTMLElement> | undefined>,
  ): void {
    afterNextRender(
      () => {
        target()?.nativeElement.focus({ preventScroll: true });
      },
      { injector: this.injector },
    );
  }

  private setScrollLock(locked: boolean): void {
    if (typeof this.document === "undefined") {
      return;
    }
    this.document.body.style.overflow = locked ? "hidden" : "";
  }
}
