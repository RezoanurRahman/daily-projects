import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

import type {
  Action,
  ActionInput,
  AddActionDetail,
  Confidence,
  Decision,
  DecisionStatus,
  DeleteDecisionDetail,
  EditDecisionDetail,
  ToggleActionDetail,
} from '../types.js';

import './status-pill.js';

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

const STATUS_LABELS: Record<DecisionStatus, string> = {
  proposed: 'Proposed',
  decided: 'Decided',
  deferred: 'Deferred',
  archived: 'Archived',
};

const CONFIDENCE_LABELS: Record<Confidence, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
};

function readText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function textOr(value: unknown, fallback: string): string {
  const text = readText(value);
  return text === '' ? fallback : text;
}

function normalizeStatus(value: unknown): DecisionStatus {
  return value === 'decided' || value === 'deferred' || value === 'archived' ? value : 'proposed';
}

function normalizeConfidence(value: unknown): Confidence {
  return value === 'low' || value === 'high' ? value : 'medium';
}

function parseDate(value: unknown): Date | null {
  const text = readText(value);
  if (text === '') return null;

  const dateOnly = DATE_ONLY.exec(text);
  if (dateOnly !== null) {
    const year = Number(dateOnly[1]);
    const month = Number(dateOnly[2]);
    const day = Number(dateOnly[3]);
    const date = new Date(year, month - 1, day);
    const valid =
      date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
    return valid ? date : null;
  }

  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function formatDate(value: unknown): string {
  const date = parseDate(value);
  if (date === null) return '';

  try {
    return new Intl.DateTimeFormat(undefined, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

function formatDateTime(value: unknown): string {
  const date = parseDate(value);
  if (date === null) return '';

  try {
    return new Intl.DateTimeFormat(undefined, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(date);
  } catch {
    return date.toISOString();
  }
}

function dateKey(value: unknown): string {
  const text = readText(value);
  return text.length >= 10 ? text.slice(0, 10) : '';
}

function todayKey(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

/**
 * Inspector for the selected decision: metadata, narrative sections, the
 * follow-up checklist, and an inline form for adding actions.
 *
 * @fires close-detail - clears the current selection.
 * @fires edit-decision - `{ id }`; the edit control was activated.
 * @fires delete-decision - `{ id }`; the delete control was activated.
 * @fires add-action - `{ input }`; a follow-up should be created.
 * @fires toggle-action - `{ actionId, completed }`; a follow-up changed state.
 */
@customElement('signal-decision-detail')
export class DecisionDetail extends LitElement {
  @property({ attribute: false }) decision: Decision | null = null;

  @state() private draftLabel = '';

  @state() private draftAssignee = '';

  @state() private draftDueDate = '';

  @state() private addError = '';

  static override styles = css`
    :host {
      display: block;
      min-width: 0;
    }

    .sl-detail {
      display: grid;
      gap: 1rem;
      padding: 1.1rem 1.15rem 1.2rem;
      border: 1px solid var(--sl-border);
      border-radius: var(--sl-radius);
      background: var(--sl-card);
      box-shadow: var(--sl-shadow-card);
    }

    .sl-detail--empty {
      justify-items: start;
      gap: 0.4rem;
      padding: 1.4rem 1.25rem;
      color: var(--sl-ink-muted);
    }

    .sl-detail__empty-title {
      font-family: var(--sl-font-display);
      font-size: 1.1rem;
      color: var(--sl-ink);
    }

    .sl-detail__empty-body {
      max-width: 46ch;
      font-size: 0.88rem;
    }

    .sl-detail__head {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 0.75rem;
    }

    .sl-detail__head-main {
      display: grid;
      gap: 0.35rem;
      min-width: 0;
    }

    .sl-detail__title {
      font-family: var(--sl-font-display);
      font-size: 1.2rem;
      line-height: 1.2;
      color: var(--sl-navy);
      overflow-wrap: anywhere;
    }

    .sl-detail__owner {
      font-size: 0.82rem;
      color: var(--sl-ink-muted);
    }

    .sl-detail__controls {
      display: inline-flex;
      flex-wrap: wrap;
      gap: 0.35rem;
      flex: none;
    }

    .sl-icon-button {
      padding: 0.32rem 0.7rem;
      border: 1px solid var(--sl-border-strong);
      border-radius: 999px;
      background: transparent;
      color: var(--sl-ink-soft);
      font: inherit;
      font-size: 0.78rem;
      font-weight: 650;
      line-height: 1.4;
      cursor: pointer;
      transition:
        background-color 0.15s ease,
        border-color 0.15s ease,
        color 0.15s ease;
    }

    .sl-icon-button:hover {
      border-color: var(--sl-mint);
      color: var(--sl-accent-ink);
    }

    .sl-icon-button:focus-visible {
      outline: 2px solid var(--sl-mint);
      outline-offset: 1px;
    }

    .sl-icon-button--close {
      padding-inline: 0.6rem;
      font-size: 0.9rem;
      line-height: 1.2;
    }

    .sl-detail__meta {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(6.5rem, 1fr));
      gap: 0.55rem 0.8rem;
      margin: 0;
      padding: 0.7rem 0.8rem;
      border: 1px solid var(--sl-border-soft);
      border-radius: var(--sl-radius-sm);
      background: var(--sl-surface-2);
    }

    .sl-detail__meta-item {
      display: grid;
      gap: 0.05rem;
      min-width: 0;
    }

    .sl-detail__meta dt {
      font-size: 0.62rem;
      font-weight: 750;
      letter-spacing: 0.1em;
      text-transform: uppercase;
      color: var(--sl-ink-faint);
    }

    .sl-detail__meta dd {
      margin: 0;
      font-size: 0.84rem;
      color: var(--sl-ink-soft);
      overflow-wrap: anywhere;
    }

    .sl-detail__meta .sl-detail__due {
      color: var(--sl-warn-ink);
      font-weight: 700;
    }

    .sl-detail__section {
      display: grid;
      gap: 0.25rem;
    }

    .sl-detail__section-title {
      font-size: 0.68rem;
      font-weight: 750;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      color: var(--sl-ink-faint);
    }

    .sl-detail__body {
      font-size: 0.9rem;
      color: var(--sl-ink-soft);
      overflow-wrap: anywhere;
      white-space: pre-line;
    }

    .sl-detail__tags {
      display: flex;
      flex-wrap: wrap;
      gap: 0.35rem;
      margin: 0;
      padding: 0;
      list-style: none;
    }

    .sl-detail__tag {
      padding: 0.12rem 0.5rem;
      border: 1px solid var(--sl-accent-border);
      border-radius: 999px;
      background: var(--sl-accent-wash);
      color: var(--sl-accent-ink);
      font-size: 0.72rem;
      font-weight: 650;
    }

    .sl-detail__actions {
      display: grid;
      gap: 0.65rem;
      padding-top: 0.85rem;
      border-top: 1px solid var(--sl-border-soft);
    }

    .sl-detail__actions-head {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 0.75rem;
    }

    .sl-detail__actions-title {
      font-size: 0.68rem;
      font-weight: 750;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      color: var(--sl-ink-faint);
    }

    .sl-detail__actions-count {
      font-size: 0.74rem;
      font-weight: 650;
      color: var(--sl-ink-muted);
      font-variant-numeric: tabular-nums;
    }

    .sl-detail__note {
      font-size: 0.85rem;
      color: var(--sl-ink-faint);
    }

    .sl-checklist {
      display: grid;
      gap: 0.4rem;
      margin: 0;
      padding: 0;
      list-style: none;
    }

    .sl-checklist__item {
      display: grid;
      gap: 0.15rem;
      padding: 0.5rem 0.6rem;
      border: 1px solid var(--sl-border-soft);
      border-radius: var(--sl-radius-sm);
      background: var(--sl-surface-2);
    }

    .sl-checklist__item--done {
      opacity: 0.72;
    }

    .sl-checklist__label {
      display: flex;
      align-items: flex-start;
      gap: 0.5rem;
      cursor: pointer;
    }

    .sl-checklist__box {
      width: 1rem;
      height: 1rem;
      margin: 0.15rem 0 0;
      accent-color: var(--sl-accent);
      flex: none;
    }

    .sl-checklist__box:focus-visible {
      outline: 2px solid var(--sl-mint);
      outline-offset: 2px;
    }

    .sl-checklist__text {
      font-size: 0.88rem;
      color: var(--sl-ink);
      overflow-wrap: anywhere;
    }

    .sl-checklist__item--done .sl-checklist__text {
      color: var(--sl-ink-muted);
      text-decoration: line-through;
    }

    .sl-checklist__meta {
      display: flex;
      flex-wrap: wrap;
      gap: 0.2rem 0.7rem;
      margin: 0 0 0 1.5rem;
      font-size: 0.74rem;
      color: var(--sl-ink-muted);
    }

    .sl-checklist__due--overdue {
      color: var(--sl-warn-ink);
      font-weight: 700;
    }

    .sl-add {
      display: grid;
      grid-template-columns: minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr);
      gap: 0.5rem;
      align-items: end;
      padding: 0.7rem 0.75rem;
      border: 1px dashed var(--sl-border-strong);
      border-radius: var(--sl-radius-sm);
      background: var(--sl-surface-2);
    }

    .sl-add__error {
      grid-column: 1 / -1;
      font-size: 0.78rem;
      color: var(--sl-danger-ink);
    }

    .sl-add__submit {
      grid-column: 1 / -1;
      justify-self: start;
    }

    .sl-field {
      display: grid;
      gap: 0.25rem;
      min-width: 0;
    }

    .sl-label {
      font-size: 0.66rem;
      font-weight: 750;
      letter-spacing: 0.09em;
      text-transform: uppercase;
      color: var(--sl-ink-muted);
    }

    .sl-input {
      width: 100%;
      padding: 0.5rem 0.65rem;
      border: 1px solid var(--sl-border-strong);
      border-radius: var(--sl-radius-sm);
      background: #ffffff;
      color: var(--sl-ink);
      font: inherit;
      font-size: 0.88rem;
    }

    .sl-input:focus-visible {
      border-color: var(--sl-mint);
      outline: 2px solid var(--sl-mint);
      outline-offset: 1px;
    }

    .sl-button {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 0.4rem;
      padding: 0.55rem 1rem;
      border: 1px solid transparent;
      border-radius: 999px;
      background: transparent;
      font: inherit;
      font-size: 0.86rem;
      font-weight: 650;
      line-height: 1;
      cursor: pointer;
      transition:
        background-color 0.15s ease,
        border-color 0.15s ease,
        color 0.15s ease;
    }

    .sl-button--primary {
      background: var(--sl-accent);
      color: #ffffff;
    }

    .sl-button--primary:hover {
      background: var(--sl-accent-strong);
    }

    .sl-button:focus-visible {
      outline: 2px solid var(--sl-mint);
      outline-offset: 2px;
    }

    @media (max-width: 620px) {
      .sl-add {
        grid-template-columns: minmax(0, 1fr);
      }
    }
  `;

  protected override willUpdate(changed: PropertyValues<this>): void {
    if (changed.has('decision')) {
      this.draftLabel = '';
      this.draftAssignee = '';
      this.draftDueDate = '';
      this.addError = '';
    }
  }

  private get actions(): readonly Action[] {
    const actions = this.decision?.actions;
    if (!Array.isArray(actions)) return [];

    return actions.filter(
      (action): action is Action =>
        action !== null && typeof action === 'object' && typeof action.id === 'string',
    );
  }

  private get tags(): string[] {
    const tags = this.decision?.tags;
    if (!Array.isArray(tags)) return [];

    return tags
      .filter((tag): tag is string => typeof tag === 'string')
      .map((tag) => tag.trim())
      .filter((tag) => tag !== '');
  }

  private dispatch<T>(name: string, detail?: T): void {
    const init: CustomEventInit<T> = { bubbles: true, composed: true };
    if (detail !== undefined) init.detail = detail;
    this.dispatchEvent(new CustomEvent<T>(name, init));
  }

  private readonly onClose = (): void => {
    this.dispatch('close-detail');
  };

  private readonly onEdit = (): void => {
    const id = readText(this.decision?.id);
    if (id === '') return;
    this.dispatch<EditDecisionDetail>('edit-decision', { id });
  };

  private readonly onDelete = (): void => {
    const id = readText(this.decision?.id);
    if (id === '') return;
    this.dispatch<DeleteDecisionDetail>('delete-decision', { id });
  };

  private readonly onToggle = (action: Action, event: Event): void => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;

    const actionId = readText(action.id);
    if (actionId === '') return;

    this.dispatch<ToggleActionDetail>('toggle-action', {
      actionId,
      completed: target.checked,
    });
  };

  private readonly onDraftInput = (event: Event): void => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;

    switch (target.name) {
      case 'label':
        this.draftLabel = target.value;
        break;
      case 'assignee':
        this.draftAssignee = target.value;
        break;
      case 'dueDate':
        this.draftDueDate = target.value;
        break;
      default:
        break;
    }

    if (this.addError !== '') this.addError = '';
  };

  private readonly onAddSubmit = (event: Event): void => {
    event.preventDefault();

    const label = this.draftLabel.trim();
    if (label === '') {
      this.addError = 'An action needs a label before it can be added.';
      return;
    }

    const input: ActionInput = {
      label,
      dueDate: this.draftDueDate.trim() === '' ? null : this.draftDueDate.trim(),
    };
    const assignee = this.draftAssignee.trim();
    if (assignee !== '') input.assignee = assignee;

    this.addError = '';
    this.dispatch<AddActionDetail>('add-action', { input });
    this.draftLabel = '';
    this.draftAssignee = '';
    this.draftDueDate = '';
  };

  private readonly onAddFormKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      this.draftLabel = '';
      this.draftAssignee = '';
      this.draftDueDate = '';
      this.addError = '';
    }
  };

  protected override render(): TemplateResult {
    const decision = this.decision;
    if (decision === null || decision === undefined) {
      return html`
        <section class="sl-detail sl-detail--empty" aria-label="Decision details">
          <h2 class="sl-detail__empty-title">No decision selected</h2>
          <p class="sl-detail__empty-body">
            Choose a card from the register to see its signal, context, outcome, and follow-ups.
          </p>
        </section>
      `;
    }

    const title = textOr(decision.title, 'Untitled decision');
    const owner = textOr(decision.owner, 'Unassigned');
    const question = readText(decision.question);
    const context = readText(decision.context);
    const outcome = readText(decision.outcome);
    const status = normalizeStatus(decision.status);
    const confidence = normalizeConfidence(decision.confidence);
    const tags = this.tags;

    const reviewDate = formatDate(decision.reviewDate);
    const reviewKey = dateKey(decision.reviewDate);
    const reviewDue = reviewKey !== '' && reviewKey <= todayKey();
    const createdAt = formatDateTime(decision.createdAt);
    const updatedAt = formatDateTime(decision.updatedAt);

    const actions = this.actions;
    const openCount = actions.filter((action) => action.completed !== true).length;

    return html`
      <section class="sl-detail" aria-label="Decision details">
        <header class="sl-detail__head">
          <div class="sl-detail__head-main">
            <signal-status-pill .status=${status}></signal-status-pill>
            <h2 class="sl-detail__title">${title}</h2>
            <p class="sl-detail__owner">Owned by ${owner}</p>
          </div>
          <div class="sl-detail__controls">
            <button
              class="sl-icon-button"
              type="button"
              aria-label="Edit decision"
              @click=${this.onEdit}
            >
              Edit
            </button>
            <button
              class="sl-icon-button"
              type="button"
              aria-label="Delete decision"
              @click=${this.onDelete}
            >
              Delete
            </button>
            <button
              class="sl-icon-button sl-icon-button--close"
              type="button"
              aria-label="Close details"
              @click=${this.onClose}
            >
              ✕
            </button>
          </div>
        </header>

        <dl class="sl-detail__meta">
          <div class="sl-detail__meta-item">
            <dt>Status</dt>
            <dd>${STATUS_LABELS[status]}</dd>
          </div>
          <div class="sl-detail__meta-item">
            <dt>Confidence</dt>
            <dd>${CONFIDENCE_LABELS[confidence]}</dd>
          </div>
          <div class="sl-detail__meta-item">
            <dt>Review</dt>
            <dd class=${reviewDue ? 'sl-detail__due' : ''}>
              ${reviewDate === '' ? 'Not scheduled' : reviewDue ? `Due ${reviewDate}` : reviewDate}
            </dd>
          </div>
          <div class="sl-detail__meta-item">
            <dt>Created</dt>
            <dd>${createdAt === '' ? 'Unknown' : createdAt}</dd>
          </div>
          <div class="sl-detail__meta-item">
            <dt>Updated</dt>
            <dd>${updatedAt === '' ? 'Unknown' : updatedAt}</dd>
          </div>
        </dl>

        <div class="sl-detail__section">
          <h3 class="sl-detail__section-title">The signal</h3>
          <p class="sl-detail__body">${question === '' ? 'Not captured yet.' : question}</p>
        </div>

        <div class="sl-detail__section">
          <h3 class="sl-detail__section-title">Context</h3>
          <p class="sl-detail__body">${context === '' ? 'Not captured yet.' : context}</p>
        </div>

        <div class="sl-detail__section">
          <h3 class="sl-detail__section-title">Outcome</h3>
          <p class="sl-detail__body">${outcome === '' ? 'Not decided yet.' : outcome}</p>
        </div>

        ${
          tags.length > 0
            ? html`
                <ul class="sl-detail__tags" aria-label="Tags">
                  ${tags.map((tag) => html`<li class="sl-detail__tag">${tag}</li>`)}
                </ul>
              `
            : nothing
        }

        <section class="sl-detail__actions" aria-label="Follow-up actions">
          <header class="sl-detail__actions-head">
            <h3 class="sl-detail__actions-title">Follow-ups</h3>
            <span class="sl-detail__actions-count">
              ${actions.length === 0 ? 'None yet' : `${openCount} of ${actions.length} open`}
            </span>
          </header>

          ${
            actions.length === 0
              ? html`<p class="sl-detail__note">No follow-ups yet. Add the first one below.</p>`
              : html`
                  <ul class="sl-checklist">
                    ${actions.map((action) => {
                      const completed = action.completed === true;
                      const label = textOr(action.label, 'Untitled action');
                      const assignee = readText(action.assignee);
                      const due = formatDate(action.dueDate);
                      const dueKey = dateKey(action.dueDate);
                      const overdue = dueKey !== '' && dueKey <= todayKey() && !completed;
                      const dueClass = overdue
                        ? 'sl-checklist__due sl-checklist__due--overdue'
                        : 'sl-checklist__due';
                      const itemClass = completed
                        ? 'sl-checklist__item sl-checklist__item--done'
                        : 'sl-checklist__item';
                      const toggleLabel = completed ? `Reopen ${label}` : `Complete ${label}`;

                      return html`
                        <li class=${itemClass}>
                          <label class="sl-checklist__label">
                            <input
                              class="sl-checklist__box"
                              type="checkbox"
                              .checked=${completed}
                              aria-label=${toggleLabel}
                              @change=${(event: Event) => this.onToggle(action, event)}
                            />
                            <span class="sl-checklist__text">${label}</span>
                          </label>
                          <p class="sl-checklist__meta">
                            <span>${assignee === '' ? 'Unassigned' : assignee}</span>
                            ${
                              due === ''
                                ? nothing
                                : html`
                                    <span class=${dueClass}>
                                      ${overdue ? 'Overdue' : 'Due'} ${due}
                                    </span>
                                  `
                            }
                          </p>
                        </li>
                      `;
                    })}
                  </ul>
                `
          }

          <form
            class="sl-add"
            novalidate
            @submit=${this.onAddSubmit}
            @keydown=${this.onAddFormKeyDown}
          >
            <div class="sl-field">
              <label class="sl-label" for="sl-action-label">New action</label>
              <input
                class="sl-input"
                id="sl-action-label"
                name="label"
                type="text"
                autocomplete="off"
                placeholder="e.g. Draft the rollout plan"
                .value=${this.draftLabel}
                @input=${this.onDraftInput}
              />
            </div>
            <div class="sl-field">
              <label class="sl-label" for="sl-action-assignee">Assignee</label>
              <input
                class="sl-input"
                id="sl-action-assignee"
                name="assignee"
                type="text"
                autocomplete="off"
                placeholder="Optional"
                .value=${this.draftAssignee}
                @input=${this.onDraftInput}
              />
            </div>
            <div class="sl-field">
              <label class="sl-label" for="sl-action-due">Due date</label>
              <input
                class="sl-input"
                id="sl-action-due"
                name="dueDate"
                type="date"
                .value=${this.draftDueDate}
                @input=${this.onDraftInput}
              />
            </div>
            ${
              this.addError === ''
                ? nothing
                : html`<p class="sl-add__error" role="alert">${this.addError}</p>`
            }
            <button class="sl-button sl-button--primary sl-add__submit" type="submit">
              Add action
            </button>
          </form>
        </section>
      </section>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'signal-decision-detail': DecisionDetail;
  }
}
