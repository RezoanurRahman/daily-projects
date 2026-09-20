import { LitElement, html, nothing, type TemplateResult } from 'lit';
import { customElement, state } from 'lit/decorators.js';

import {
  addAction,
  createDecision,
  deleteDecision,
  getActivity,
  getDecisions,
  getOverview,
  updateAction,
  updateDecision,
} from './api.js';
import {
  isConfidence,
  isDashboardView,
  isDecisionStatus,
  isRecord,
  type ActionInput,
  type ActivityItem,
  type DashboardView,
  type Decision,
  type DecisionFilters,
  type DecisionInput,
  type DecisionPatch,
  type LoadPhase,
  type Overview,
  type StatusFilter,
} from './types.js';

import './components/activity-feed.js';
import './components/decision-card.js';
import './components/decision-detail.js';
import './components/decision-form.js';
import './components/metric-strip.js';
import './components/side-rail.js';
import './components/status-pill.js';

const STATUS_OPTIONS: ReadonlyArray<{ value: StatusFilter; label: string }> = [
  { value: 'all', label: 'All statuses' },
  { value: 'proposed', label: 'Proposed' },
  { value: 'decided', label: 'Decided' },
  { value: 'deferred', label: 'Deferred' },
  { value: 'archived', label: 'Archived' },
];

interface ViewCopy {
  label: string;
  subtitle: string;
  emptyTitle: string;
  emptyBody: string;
}

const VIEW_COPY: Record<DashboardView, ViewCopy> = {
  overview: {
    label: 'All decisions',
    subtitle:
      'Every decision on the register, with the signal, the call, and the follow-ups attached.',
    emptyTitle: 'The register is empty',
    emptyBody: 'Capture the first decision so your team has one place to revisit the reasoning.',
  },
  review: {
    label: 'Due for review',
    subtitle: 'Non-archived decisions whose review date has arrived or passed.',
    emptyTitle: 'Nothing is due for review',
    emptyBody: 'Every active decision is still inside its review window.',
  },
  actions: {
    label: 'Open actions',
    subtitle: 'Decisions that still have follow-ups waiting to be finished.',
    emptyTitle: 'No open actions',
    emptyBody: 'Every follow-up is complete. Add actions from a decision to track new work here.',
  },
};

const NOTICE_DURATION_MS = 4000;
const SEARCH_DEBOUNCE_MS = 250;

function describeError(
  error: unknown,
  fallback = 'Something went wrong. Please try again.',
): string {
  if (error instanceof Error && error.message.trim() !== '') return error.message.trim();
  return fallback;
}

function detailOf(event: Event): Record<string, unknown> {
  const detail = (event as CustomEvent<unknown>).detail;
  return isRecord(detail) ? detail : {};
}

function readId(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function readRecordId(value: unknown): string | null {
  return isRecord(value) ? readId(value.id) : null;
}

function readText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function todayIso(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

function normalizeActionInput(value: unknown): ActionInput | null {
  if (!isRecord(value)) return null;

  const label = readText(value.label);
  if (label === '') return null;

  const input: ActionInput = { label };
  if (typeof value.assignee === 'string') input.assignee = value.assignee.trim();
  if (value.dueDate === null) input.dueDate = null;
  else if (typeof value.dueDate === 'string' && value.dueDate.trim() !== '') {
    input.dueDate = value.dueDate.trim();
  }
  if (typeof value.completed === 'boolean') input.completed = value.completed;
  return input;
}

function normalizeActionList(value: unknown): ActionInput[] {
  if (!Array.isArray(value)) return [];

  const actions: ActionInput[] = [];
  for (const entry of value) {
    const action = normalizeActionInput(entry);
    if (action !== null) actions.push(action);
  }
  return actions;
}

function normalizeDecisionInput(value: unknown): DecisionInput | null {
  if (!isRecord(value)) return null;

  const title = readText(value.title);
  if (title === '') return null;

  const input: DecisionInput = { title };
  if (typeof value.question === 'string') input.question = value.question.trim();
  if (typeof value.context === 'string') input.context = value.context.trim();
  if (typeof value.outcome === 'string') input.outcome = value.outcome.trim();
  if (typeof value.owner === 'string') input.owner = value.owner.trim();
  if (isDecisionStatus(value.status)) input.status = value.status;
  if (isConfidence(value.confidence)) input.confidence = value.confidence;
  if (value.reviewDate === null) input.reviewDate = null;
  else if (typeof value.reviewDate === 'string') {
    const reviewDate = value.reviewDate.trim();
    input.reviewDate = reviewDate === '' ? null : reviewDate;
  }
  if (Array.isArray(value.tags)) {
    input.tags = value.tags
      .filter((tag): tag is string => typeof tag === 'string')
      .map((tag) => tag.trim())
      .filter((tag) => tag !== '');
  }

  const actions = normalizeActionList(value.actions);
  if (actions.length > 0) input.actions = actions;
  return input;
}

/** The update endpoint deliberately ignores `actions`; they go through their own endpoints. */
function toDecisionPatch(input: DecisionInput): DecisionPatch {
  const patch: DecisionPatch = { title: input.title };
  if (input.question !== undefined) patch.question = input.question;
  if (input.context !== undefined) patch.context = input.context;
  if (input.outcome !== undefined) patch.outcome = input.outcome;
  if (input.owner !== undefined) patch.owner = input.owner;
  if (input.status !== undefined) patch.status = input.status;
  if (input.confidence !== undefined) patch.confidence = input.confidence;
  if (input.reviewDate !== undefined) patch.reviewDate = input.reviewDate;
  if (input.tags !== undefined) patch.tags = input.tags;
  return patch;
}

/**
 * The dashboard shell: navigation, filters, the decision register, the selected
 * decision, recent activity, and the create/edit form.
 *
 * Renders into light DOM so the global stylesheet in `src/styles.css` can lay
 * out the shell while each child component keeps its own shadow styles.
 *
 * @fires navigate-view - `{ view }`; the shell updates its active view.
 * @fires select-decision - `{ id }`; the shell selects a decision.
 * @fires save-decision - `{ input, id? }`; creates or updates a decision.
 * @fires add-action - `{ input }`; adds a follow-up to the selected decision.
 * @fires toggle-action - `{ actionId, completed }`; completes or reopens an action.
 * @fires delete-decision - `{ id }`; deletes a decision after confirmation.
 */
@customElement('signal-ledger-app')
export class SignalLedgerApp extends LitElement {
  @state() private view: DashboardView = 'overview';

  @state() private overview: Overview | null = null;

  @state() private decisions: Decision[] = [];

  @state() private activity: ActivityItem[] = [];

  @state() private phase: LoadPhase = 'loading';

  @state() private errorMessage = '';

  @state() private notice = '';

  @state() private refreshing = false;

  @state() private mutating = false;

  @state() private query = '';

  @state() private statusFilter: StatusFilter = 'all';

  @state() private tagFilter = '';

  @state() private tagOptions: string[] = [];

  @state() private selectedId: string | null = null;

  @state() private selectedSnapshot: Decision | null = null;

  @state() private formOpen = false;

  @state() private editingId: string | null = null;

  @state() private formError = '';

  private fetchToken = 0;

  private searchTimer: ReturnType<typeof setTimeout> | undefined;

  private noticeTimer: ReturnType<typeof setTimeout> | undefined;

  public override createRenderRoot(): HTMLElement {
    return this;
  }

  public override connectedCallback(): void {
    super.connectedCallback();
    window.addEventListener('keydown', this.onWindowKeyDown);
    void this.load({ initial: true });
  }

  public override disconnectedCallback(): void {
    window.removeEventListener('keydown', this.onWindowKeyDown);
    if (this.searchTimer !== undefined) clearTimeout(this.searchTimer);
    if (this.noticeTimer !== undefined) clearTimeout(this.noticeTimer);
    super.disconnectedCallback();
  }

  protected override updated(): void {
    // `<select>` values are only reliable once their options exist, so the
    // controls are synced imperatively after each render.
    const statusSelect = this.querySelector<HTMLSelectElement>('#sl-status');
    if (statusSelect !== null && statusSelect.value !== this.statusFilter) {
      statusSelect.value = this.statusFilter;
    }

    const tagSelect = this.querySelector<HTMLSelectElement>('#sl-tag');
    if (tagSelect !== null && tagSelect.value !== this.tagFilter) {
      tagSelect.value = this.tagFilter;
    }
  }

  /* ------------------------------------------------------------------ state */

  private get listFilters(): DecisionFilters {
    const filters: DecisionFilters = {};
    if (this.statusFilter !== 'all') filters.status = this.statusFilter;

    const query = this.query.trim();
    if (query !== '') filters.query = query;

    const tag = this.tagFilter.trim();
    if (tag !== '') filters.tag = tag;
    return filters;
  }

  private get hasActiveFilters(): boolean {
    return this.statusFilter !== 'all' || this.query.trim() !== '' || this.tagFilter !== '';
  }

  private get visibleDecisions(): Decision[] {
    switch (this.view) {
      case 'review': {
        const today = todayIso();
        return this.decisions.filter(
          (decision) =>
            decision.status !== 'archived' &&
            decision.reviewDate !== null &&
            decision.reviewDate.slice(0, 10) <= today,
        );
      }
      case 'actions':
        return this.decisions.filter(
          (decision) =>
            decision.status !== 'archived' && decision.actions.some((action) => !action.completed),
        );
      default:
        return this.decisions;
    }
  }

  private get selectedDecision(): Decision | null {
    if (this.selectedId === null) return null;
    const match = this.decisions.find((decision) => decision.id === this.selectedId);
    return match ?? this.selectedSnapshot;
  }

  private get editingDecision(): Decision | null {
    if (this.editingId === null) return null;
    const match = this.decisions.find((decision) => decision.id === this.editingId);
    if (match !== undefined) return match;
    return this.selectedSnapshot?.id === this.editingId ? this.selectedSnapshot : null;
  }

  /* ------------------------------------------------------------------- data */

  private async load(options: { initial?: boolean } = {}): Promise<void> {
    const initial = options.initial === true;
    const token = ++this.fetchToken;
    if (initial) this.phase = 'loading';
    this.refreshing = !initial;

    try {
      const [overview, decisions, activity] = await Promise.all([
        getOverview(),
        getDecisions(this.listFilters),
        getActivity(),
      ]);
      if (token !== this.fetchToken) return;

      this.overview = overview;
      this.decisions = decisions;
      this.activity = activity;
      this.mergeTags(decisions);
      this.syncSelection(decisions);
      this.errorMessage = '';
      this.phase = 'ready';
    } catch (error) {
      if (token !== this.fetchToken) return;
      this.errorMessage = describeError(error);
      if (this.overview === null) this.phase = 'error';
    } finally {
      if (token === this.fetchToken) this.refreshing = false;
    }
  }

  private async loadDecisions(): Promise<void> {
    const token = ++this.fetchToken;
    this.refreshing = true;

    try {
      const decisions = await getDecisions(this.listFilters);
      if (token !== this.fetchToken) return;

      this.decisions = decisions;
      this.mergeTags(decisions);
      this.syncSelection(decisions);
      this.errorMessage = '';
    } catch (error) {
      if (token !== this.fetchToken) return;
      this.errorMessage = describeError(error, 'The register could not be filtered.');
    } finally {
      if (token === this.fetchToken) this.refreshing = false;
    }
  }

  private mergeTags(decisions: readonly Decision[]): void {
    const merged = new Set(this.tagOptions);
    for (const decision of decisions) {
      for (const tag of decision.tags) {
        const trimmed = readText(tag);
        if (trimmed !== '') merged.add(trimmed);
      }
    }

    const next = [...merged].sort((left, right) => left.localeCompare(right));
    const changed =
      next.length !== this.tagOptions.length ||
      next.some((tag, index) => tag !== this.tagOptions[index]);
    if (changed) this.tagOptions = next;
  }

  private syncSelection(decisions: readonly Decision[]): void {
    if (this.selectedId === null) return;

    const match = decisions.find((decision) => decision.id === this.selectedId);
    if (match !== undefined) {
      this.selectedSnapshot = match;
      return;
    }

    // While a filter or the active view hides the selection the detail stays
    // readable; an unfiltered miss means the decision is really gone.
    if (!this.hasActiveFilters && this.view === 'overview') {
      this.selectedId = null;
      this.selectedSnapshot = null;
    }
  }

  /* -------------------------------------------------------------- mutations */

  private async perform(work: () => Promise<void>, fallbackMessage: string): Promise<void> {
    if (this.mutating) return;

    this.mutating = true;
    this.errorMessage = '';
    try {
      await work();
    } catch (error) {
      const message = describeError(error, fallbackMessage);
      this.errorMessage = message;
      if (this.formOpen) this.formError = message;
    } finally {
      this.mutating = false;
    }
  }

  private async saveDecision(event: Event): Promise<void> {
    const detail = detailOf(event);
    const input = normalizeDecisionInput(detail.input ?? detail);
    if (input === null) {
      this.formError = 'Give the decision a title before saving it.';
      return;
    }

    const editingId = readId(detail.id) ?? this.editingId;
    this.formError = '';

    await this.perform(async () => {
      const saved =
        editingId === null
          ? await createDecision(input)
          : await updateDecision(editingId, toDecisionPatch(input));

      this.closeForm();
      // A brand-new decision belongs in the full register view, not in the
      // filtered view the user happened to be looking at.
      if (editingId === null) this.view = 'overview';
      this.selectedId = saved.id;
      this.selectedSnapshot = saved;
      this.showNotice(editingId === null ? `Saved “${saved.title}”.` : `Updated “${saved.title}”.`);
      await this.load();
    }, 'The decision could not be saved.');
  }

  private async addActionToSelection(event: Event): Promise<void> {
    const decisionId = this.selectedId;
    if (decisionId === null) return;

    const input = normalizeActionInput(detailOf(event).input);
    if (input === null) return;

    await this.perform(async () => {
      await addAction(decisionId, input);
      this.showNotice(`Added “${input.label}”.`);
      await this.load();
    }, 'The action could not be added.');
  }

  private async toggleActionOnSelection(event: Event): Promise<void> {
    const decisionId = this.selectedId;
    const detail = detailOf(event);
    const actionId = readId(detail.actionId) ?? readRecordId(detail.action);
    const completed = typeof detail.completed === 'boolean' ? detail.completed : null;

    if (decisionId === null || actionId === null || completed === null) return;

    await this.perform(async () => {
      await updateAction(decisionId, actionId, { completed });
      await this.load();
    }, 'The action could not be updated.');
  }

  private async deleteDecisionById(id: string | null): Promise<void> {
    if (id === null) return;

    const decision = this.decisions.find((item) => item.id === id) ?? this.selectedSnapshot;
    const title = decision?.title ?? 'this decision';
    const confirmed =
      typeof window.confirm !== 'function' ||
      window.confirm(`Delete “${title}”? This cannot be undone.`);
    if (!confirmed) return;

    await this.perform(async () => {
      await deleteDecision(id);
      if (this.selectedId === id) {
        this.selectedId = null;
        this.selectedSnapshot = null;
      }
      if (this.editingId === id) this.closeForm();
      this.showNotice(`Deleted “${title}”.`);
      await this.load();
    }, 'The decision could not be deleted.');
  }

  /* --------------------------------------------------------------- handlers */

  private readonly onWindowKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || this.formOpen) return;
    if (this.selectedId !== null) this.closeDetail();
  };

  private readonly onNavigateView = (event: Event): void => {
    const view = detailOf(event).view;
    if (isDashboardView(view)) this.view = view;
  };

  private readonly onSelectDecision = (event: Event): void => {
    const detail = detailOf(event);
    const id = readId(detail.id) ?? readRecordId(detail.decision);
    if (id === null) return;

    this.selectedId = id;
    const match = this.decisions.find((decision) => decision.id === id);
    if (match !== undefined) this.selectedSnapshot = match;
    void this.updateComplete.then(() => this.revealAside());
  };

  private readonly onEditDecision = (event: Event): void => {
    const detail = detailOf(event);
    const id = readId(detail.id) ?? readRecordId(detail.decision) ?? this.selectedId;
    if (id === null) return;

    this.editingId = id;
    this.formError = '';
    this.formOpen = true;
  };

  private readonly onSaveDecision = (event: Event): void => {
    void this.saveDecision(event);
  };

  private readonly onAddAction = (event: Event): void => {
    void this.addActionToSelection(event);
  };

  private readonly onToggleAction = (event: Event): void => {
    void this.toggleActionOnSelection(event);
  };

  private readonly onDeleteDecision = (event: Event): void => {
    const detail = detailOf(event);
    void this.deleteDecisionById(readId(detail.id) ?? readRecordId(detail.decision));
  };

  private readonly onDeleteSelectedClick = (): void => {
    void this.deleteDecisionById(this.selectedId);
  };

  private readonly onCloseDetail = (): void => {
    this.closeDetail();
  };

  private readonly onCloseForm = (): void => {
    this.closeForm();
  };

  private readonly onCreateClick = (): void => {
    this.editingId = null;
    this.formError = '';
    this.formOpen = true;
  };

  private readonly onRefreshClick = (): void => {
    void this.load({ initial: this.phase !== 'ready' });
  };

  private readonly onSearchInput = (event: Event): void => {
    const target = event.target;
    this.query = target instanceof HTMLInputElement ? target.value : '';

    if (this.searchTimer !== undefined) clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => {
      this.searchTimer = undefined;
      void this.loadDecisions();
    }, SEARCH_DEBOUNCE_MS);
  };

  private readonly onStatusChange = (event: Event): void => {
    const target = event.target;
    const value = target instanceof HTMLSelectElement ? target.value : 'all';
    this.statusFilter = isDecisionStatus(value) ? value : 'all';
    void this.loadDecisions();
  };

  private readonly onTagChange = (event: Event): void => {
    const target = event.target;
    this.tagFilter = target instanceof HTMLSelectElement ? target.value : '';
    void this.loadDecisions();
  };

  private readonly onClearFilters = (): void => {
    this.query = '';
    this.statusFilter = 'all';
    this.tagFilter = '';
    void this.loadDecisions();
  };

  private readonly onShowOverview = (): void => {
    this.view = 'overview';
  };

  private readonly onDismissError = (): void => {
    this.errorMessage = '';
  };

  private closeForm(): void {
    this.formOpen = false;
    this.editingId = null;
    this.formError = '';
  }

  private closeDetail(): void {
    this.selectedId = null;
    this.selectedSnapshot = null;
  }

  private showNotice(message: string): void {
    this.notice = message;
    if (this.noticeTimer !== undefined) clearTimeout(this.noticeTimer);
    this.noticeTimer = setTimeout(() => {
      this.notice = '';
      this.noticeTimer = undefined;
    }, NOTICE_DURATION_MS);
  }

  private revealAside(): void {
    if (typeof window.matchMedia !== 'function') return;
    if (!window.matchMedia('(max-width: 1180px)').matches) return;
    this.querySelector<HTMLElement>('.sl-aside')?.scrollIntoView?.({ block: 'start' });
  }

  /* ---------------------------------------------------------------- render */

  public override render(): TemplateResult {
    return html`
      <a class="sl-skip-link" href="#sl-main">Skip to the register</a>
      <div class="sl-shell">
        <signal-side-rail
          class="sl-rail"
          .currentView=${this.view}
          .dueCount=${this.overview?.dueForReview ?? 0}
          .actionCount=${this.overview?.openActions ?? 0}
          @navigate-view=${this.onNavigateView}
        ></signal-side-rail>

        <main class="sl-main" id="sl-main" tabindex="-1">
          ${this.renderHero()} ${this.renderMetrics()} ${this.renderToolbar()} ${this.renderAlert()}
          ${this.renderBoard()}
        </main>
      </div>

      ${this.renderToasts()} ${this.renderForm()}
    `;
  }

  private renderHero(): TemplateResult {
    const selected = this.selectedDecision;
    return html`
      <header class="sl-hero" aria-labelledby="sl-hero-title">
        <div class="sl-hero__copy">
          <p class="sl-eyebrow">Decision register · ${VIEW_COPY[this.view].label}</p>
          <h1 class="sl-hero__title" id="sl-hero-title">Signal Ledger</h1>
          <p class="sl-hero__subtitle">${VIEW_COPY[this.view].subtitle}</p>
        </div>
        <div class="sl-hero__actions">
          <button
            class="sl-button sl-button--ghost"
            type="button"
            ?disabled=${this.refreshing}
            aria-label="Refresh the register"
            @click=${this.onRefreshClick}
          >
            ${this.refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
          ${
            selected === null
              ? nothing
              : html`
                  <button
                    class="sl-button sl-button--danger"
                    type="button"
                    ?disabled=${this.mutating}
                    aria-label=${`Delete ${selected.title}`}
                    @click=${this.onDeleteSelectedClick}
                  >
                    Delete
                  </button>
                `
          }
          <button
            class="sl-button sl-button--primary"
            type="button"
            aria-label="Create a new decision"
            @click=${this.onCreateClick}
          >
            New decision
          </button>
        </div>
      </header>
    `;
  }

  private renderMetrics(): TemplateResult {
    return html`
      <signal-metric-strip
        class="sl-metrics"
        .overview=${this.overview}
        @navigate-view=${this.onNavigateView}
      ></signal-metric-strip>
    `;
  }

  private renderToolbar(): TemplateResult {
    const shown = this.visibleDecisions.length;
    const total = this.decisions.length;
    const summary =
      shown === total
        ? `${total} ${total === 1 ? 'decision' : 'decisions'}`
        : `${shown} of ${total} decisions`;

    return html`
      <section class="sl-toolbar" aria-label="Search and filter decisions">
        <div class="sl-field sl-field--search">
          <label class="sl-label" for="sl-search">Search</label>
          <input
            class="sl-input"
            id="sl-search"
            type="search"
            name="search"
            placeholder="Title, question, owner, or tag"
            autocomplete="off"
            aria-describedby="sl-result-count"
            .value=${this.query}
            @input=${this.onSearchInput}
          />
        </div>

        <div class="sl-field">
          <label class="sl-label" for="sl-status">Status</label>
          <select class="sl-select" id="sl-status" name="status" @change=${this.onStatusChange}>
            ${STATUS_OPTIONS.map(
              (option) => html`
                <option value=${option.value} ?selected=${option.value === this.statusFilter}>
                  ${option.label}
                </option>
              `,
            )}
          </select>
        </div>

        <div class="sl-field">
          <label class="sl-label" for="sl-tag">Tag</label>
          <select class="sl-select" id="sl-tag" name="tag" @change=${this.onTagChange}>
            <option value="" ?selected=${this.tagFilter === ''}>All tags</option>
            ${this.tagOptions.map(
              (tag) => html`
                <option value=${tag} ?selected=${tag === this.tagFilter}>${tag}</option>
              `,
            )}
          </select>
        </div>

        <div class="sl-toolbar__meta">
          <p class="sl-result-count" id="sl-result-count" role="status">${summary}</p>
          ${
            this.hasActiveFilters
              ? html`
                  <button
                    class="sl-button sl-button--subtle"
                    type="button"
                    @click=${this.onClearFilters}
                  >
                    Clear filters
                  </button>
                `
              : nothing
          }
        </div>
      </section>
    `;
  }

  private renderAlert(): TemplateResult | typeof nothing {
    if (this.phase === 'error' || this.errorMessage === '') return nothing;

    return html`
      <div class="sl-alert" role="alert">
        <span class="sl-alert__text">${this.errorMessage}</span>
        <button class="sl-button sl-button--subtle" type="button" @click=${this.onDismissError}>
          Dismiss
        </button>
      </div>
    `;
  }

  private renderBoard(): TemplateResult {
    if (this.phase === 'loading') return this.renderSkeleton();
    if (this.phase === 'error') return this.renderError();

    const decisions = this.visibleDecisions;
    return html`
      <div class="sl-board" aria-busy=${this.mutating ? 'true' : 'false'}>
        <section
          class="sl-list"
          aria-label=${VIEW_COPY[this.view].label}
          aria-busy=${this.refreshing ? 'true' : 'false'}
        >
          <div class="sl-list-head">
            <h2 class="sl-list-title">${VIEW_COPY[this.view].label}</h2>
            <span class="sl-list-count">${decisions.length}</span>
          </div>
          ${
            decisions.length === 0
              ? this.renderEmpty()
              : decisions.map((decision) => this.renderCard(decision))
          }
        </section>

        <aside class="sl-aside" aria-label="Selected decision and recent activity">
          <signal-decision-detail
            class="sl-detail"
            .decision=${this.selectedDecision}
            @close-detail=${this.onCloseDetail}
            @edit-decision=${this.onEditDecision}
            @add-action=${this.onAddAction}
            @toggle-action=${this.onToggleAction}
            @delete-decision=${this.onDeleteDecision}
          ></signal-decision-detail>

          <signal-activity-feed
            class="sl-activity"
            .items=${this.activity}
            @select-decision=${this.onSelectDecision}
          ></signal-activity-feed>
        </aside>
      </div>
    `;
  }

  private renderCard(decision: Decision): TemplateResult {
    return html`
      <signal-decision-card
        class="sl-card"
        .decision=${decision}
        @select-decision=${this.onSelectDecision}
        @edit-decision=${this.onEditDecision}
        @delete-decision=${this.onDeleteDecision}
      ></signal-decision-card>
    `;
  }

  private renderEmpty(): TemplateResult {
    const copy = VIEW_COPY[this.view];

    if (this.decisions.length > 0) {
      return html`
        <div class="sl-empty">
          <h3>No decisions match</h3>
          <p>Change the search or filters to bring decisions back into view.</p>
          <button class="sl-button sl-button--ghost" type="button" @click=${this.onClearFilters}>
            Clear filters
          </button>
        </div>
      `;
    }

    return html`
      <div class="sl-empty">
        <h3>${copy.emptyTitle}</h3>
        <p>${copy.emptyBody}</p>
        ${
          this.view === 'overview'
            ? html`
                <button
                  class="sl-button sl-button--primary"
                  type="button"
                  @click=${this.onCreateClick}
                >
                  New decision
                </button>
              `
            : html`
                <button
                  class="sl-button sl-button--ghost"
                  type="button"
                  @click=${this.onShowOverview}
                >
                  Show all decisions
                </button>
              `
        }
      </div>
    `;
  }

  private renderSkeleton(): TemplateResult {
    return html`
      <div class="sl-board" aria-hidden="true">
        <section class="sl-list">
          <div class="sl-list-head">
            <span class="sl-skeleton sl-skeleton--pill"></span>
          </div>
          ${[0, 1, 2].map(
            () => html`
              <div class="sl-skeleton">
                <span class="sl-skeleton__line sl-skeleton__line--title"></span>
                <span class="sl-skeleton__line"></span>
                <span class="sl-skeleton__line sl-skeleton__line--short"></span>
              </div>
            `,
          )}
        </section>
        <aside class="sl-aside">
          <div class="sl-skeleton sl-skeleton--panel"></div>
          <div class="sl-skeleton"></div>
        </aside>
      </div>
      <p class="sl-visually-hidden" role="status">Loading the decision register…</p>
    `;
  }

  private renderError(): TemplateResult {
    return html`
      <div class="sl-error" role="alert">
        <h3>We could not load the register</h3>
        <p>${this.errorMessage || 'The Signal Ledger API did not respond.'}</p>
        <button class="sl-button sl-button--primary" type="button" @click=${this.onRefreshClick}>
          Try again
        </button>
      </div>
    `;
  }

  private renderToasts(): TemplateResult | typeof nothing {
    const showFormError = this.formOpen && this.formError !== '';
    if (this.notice === '' && !showFormError) return nothing;

    return html`
      <div class="sl-toasts" aria-live="polite">
        ${this.notice === '' ? nothing : html`<p class="sl-toast" role="status">${this.notice}</p>`}
        ${
          showFormError
            ? html`<p class="sl-toast sl-toast--error" role="alert">${this.formError}</p>`
            : nothing
        }
      </div>
    `;
  }

  private renderForm(): TemplateResult | typeof nothing {
    if (!this.formOpen) return nothing;

    return html`
      <signal-decision-form
        .decision=${this.editingDecision}
        @save-decision=${this.onSaveDecision}
        @close-form=${this.onCloseForm}
      ></signal-decision-form>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'signal-ledger-app': SignalLedgerApp;
  }
}
