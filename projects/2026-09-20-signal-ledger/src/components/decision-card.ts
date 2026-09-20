import { LitElement, css, html, nothing, type TemplateResult } from 'lit';
import { customElement, property } from 'lit/decorators.js';

import type {
  Action,
  Confidence,
  Decision,
  DecisionStatus,
  DeleteDecisionDetail,
  EditDecisionDetail,
  SelectDecisionDetail,
} from '../types.js';

import './status-pill.js';

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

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
 * Register card for a single decision.
 *
 * @fires select-decision - `{ id }`; the card headline was activated.
 * @fires edit-decision - `{ id }`; the edit control was activated.
 * @fires delete-decision - `{ id }`; the delete control was activated.
 */
@customElement('signal-decision-card')
export class DecisionCard extends LitElement {
  @property({ attribute: false }) decision: Decision | null = null;

  static override styles = css`
    :host {
      display: block;
      min-width: 0;
    }

    .sl-card {
      display: flex;
      flex-direction: column;
      gap: 0.7rem;
      height: 100%;
      min-width: 0;
      padding: 1.05rem 1.1rem 1rem;
      border: 1px solid var(--sl-border);
      border-radius: var(--sl-radius);
      background: var(--sl-card);
      box-shadow: var(--sl-shadow-card);
      transition:
        border-color 0.15s ease,
        box-shadow 0.15s ease;
    }

    .sl-card:hover {
      border-color: var(--sl-accent-border);
      box-shadow: var(--sl-shadow-soft);
    }

    .sl-card--empty {
      align-items: center;
      justify-content: center;
      color: var(--sl-ink-faint);
      font-size: 0.9rem;
      text-align: center;
    }

    .sl-card__head {
      display: flex;
      flex-wrap: wrap;
      align-items: flex-start;
      justify-content: space-between;
      gap: 0.5rem;
    }

    .sl-card__select {
      flex: 1 1 12rem;
      min-width: 0;
      padding: 0;
      border: 0;
      background: none;
      color: inherit;
      font: inherit;
      text-align: left;
      cursor: pointer;
    }

    .sl-card__select:focus-visible {
      outline: 2px solid var(--sl-mint);
      outline-offset: 3px;
      border-radius: 6px;
    }

    .sl-card__title {
      display: block;
      font-family: var(--sl-font-display);
      font-size: 1.12rem;
      line-height: 1.2;
      color: var(--sl-navy);
    }

    .sl-card__select:hover .sl-card__title {
      color: var(--sl-accent-ink);
    }

    .sl-card__pills {
      display: inline-flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.4rem;
    }

    .sl-card__confidence {
      padding: 0.18rem 0.55rem;
      border: 1px solid var(--sl-border);
      border-radius: 999px;
      background: var(--sl-surface-2);
      color: var(--sl-ink-muted);
      font-size: 0.7rem;
      font-weight: 750;
      letter-spacing: 0.05em;
      text-transform: uppercase;
      white-space: nowrap;
    }

    .sl-card__confidence--high {
      border-color: var(--sl-mint-line);
      background: var(--sl-mint-soft);
      color: var(--sl-mint-ink);
    }

    .sl-card__confidence--low {
      border-color: var(--sl-border-strong);
      background: var(--sl-chip-bg);
      color: var(--sl-ink-faint);
    }

    .sl-card__excerpt {
      display: -webkit-box;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 3;
      overflow: hidden;
      color: var(--sl-ink-soft);
      font-size: 0.9rem;
    }

    .sl-card__excerpt--outcome {
      -webkit-line-clamp: 2;
      padding-left: 0.6rem;
      border-left: 2px solid var(--sl-accent-border);
      color: var(--sl-ink-muted);
      font-size: 0.85rem;
    }

    .sl-card__kick {
      display: block;
      margin-bottom: 0.1rem;
      font-size: 0.64rem;
      font-weight: 750;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      color: var(--sl-ink-faint);
    }

    .sl-card__tags {
      display: flex;
      flex-wrap: wrap;
      gap: 0.35rem;
      margin: 0;
      padding: 0;
      list-style: none;
    }

    .sl-card__tag {
      padding: 0.12rem 0.5rem;
      border: 1px solid var(--sl-accent-border);
      border-radius: 999px;
      background: var(--sl-accent-wash);
      color: var(--sl-accent-ink);
      font-size: 0.72rem;
      font-weight: 650;
    }

    .sl-card__foot {
      display: grid;
      gap: 0.6rem;
      margin-top: auto;
      padding-top: 0.65rem;
      border-top: 1px solid var(--sl-border-soft);
    }

    .sl-card__meta {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(7.5rem, 1fr));
      gap: 0.5rem 0.8rem;
      margin: 0;
    }

    .sl-card__meta-item {
      display: grid;
      gap: 0.05rem;
      min-width: 0;
    }

    .sl-card__meta dt {
      font-size: 0.64rem;
      font-weight: 750;
      letter-spacing: 0.1em;
      text-transform: uppercase;
      color: var(--sl-ink-faint);
    }

    .sl-card__meta dd {
      margin: 0;
      font-size: 0.85rem;
      color: var(--sl-ink-soft);
      overflow-wrap: anywhere;
    }

    .sl-card__due {
      color: var(--sl-warn-ink);
      font-weight: 700;
    }

    .sl-card__controls {
      display: flex;
      flex-wrap: wrap;
      gap: 0.4rem;
    }

    .sl-card__action {
      padding: 0.32rem 0.75rem;
      border: 1px solid var(--sl-border-strong);
      border-radius: 999px;
      background: transparent;
      color: var(--sl-ink-soft);
      font: inherit;
      font-size: 0.78rem;
      font-weight: 650;
      cursor: pointer;
      transition:
        background-color 0.15s ease,
        border-color 0.15s ease,
        color 0.15s ease;
    }

    .sl-card__action:hover {
      border-color: var(--sl-mint);
      color: var(--sl-accent-ink);
    }

    .sl-card__action:focus-visible {
      outline: 2px solid var(--sl-mint);
      outline-offset: 1px;
    }

    .sl-card__action--danger:hover {
      border-color: rgba(179, 38, 30, 0.4);
      background: var(--sl-danger-soft);
      color: var(--sl-danger-ink);
    }
  `;

  private get actions(): readonly Action[] {
    const actions = this.decision?.actions;
    if (!Array.isArray(actions)) return [];

    return actions.filter(
      (action): action is Action =>
        action !== null && typeof action === 'object' && typeof action.id === 'string',
    );
  }

  private get openActionCount(): number {
    return this.actions.filter((action) => action.completed !== true).length;
  }

  private get openActionLabel(): string {
    const open = this.openActionCount;
    if (this.actions.length === 0) return 'No actions yet';
    if (open === 0) return 'All actions complete';
    return `${open} open action${open === 1 ? '' : 's'}`;
  }

  private get tags(): string[] {
    const tags = this.decision?.tags;
    if (!Array.isArray(tags)) return [];

    return tags
      .filter((tag): tag is string => typeof tag === 'string')
      .map((tag) => tag.trim())
      .filter((tag) => tag !== '');
  }

  private dispatch<T>(name: string, detail: T): void {
    this.dispatchEvent(new CustomEvent<T>(name, { detail, bubbles: true, composed: true }));
  }

  private get decisionId(): string {
    return readText(this.decision?.id);
  }

  private readonly onSelect = (): void => {
    const id = this.decisionId;
    if (id === '') return;
    this.dispatch<SelectDecisionDetail>('select-decision', { id });
  };

  private readonly onEdit = (): void => {
    const id = this.decisionId;
    if (id === '') return;
    this.dispatch<EditDecisionDetail>('edit-decision', { id });
  };

  private readonly onDelete = (): void => {
    const id = this.decisionId;
    if (id === '') return;
    this.dispatch<DeleteDecisionDetail>('delete-decision', { id });
  };

  public override render(): TemplateResult {
    const decision = this.decision;
    if (decision === null || decision === undefined) {
      return html`<article class="sl-card sl-card--empty">No decision selected.</article>`;
    }

    const title = textOr(decision.title, 'Untitled decision');
    const question = readText(decision.question);
    const outcome = readText(decision.outcome);
    const owner = textOr(decision.owner, 'Unassigned');
    const status = normalizeStatus(decision.status);
    const confidence = normalizeConfidence(decision.confidence);
    const tags = this.tags;

    const reviewDate = formatDate(decision.reviewDate);
    const reviewKey = dateKey(decision.reviewDate);
    const reviewDue = reviewKey !== '' && reviewKey <= todayKey();
    const reviewLabel =
      reviewDate === '' ? 'Not scheduled' : reviewDue ? `Due ${reviewDate}` : reviewDate;

    const excerpt =
      question !== '' ? question : outcome !== '' ? outcome : 'No signal captured yet.';

    return html`
      <article class="sl-card">
        <header class="sl-card__head">
          <button
            class="sl-card__select"
            type="button"
            aria-label="Open decision: ${title}"
            @click=${this.onSelect}
          >
            <span class="sl-card__title">${title}</span>
          </button>
          <span class="sl-card__pills">
            <signal-status-pill .status=${status}></signal-status-pill>
            <span class="sl-card__confidence sl-card__confidence--${confidence}">
              ${CONFIDENCE_LABELS[confidence]} confidence
            </span>
          </span>
        </header>

        <p class="sl-card__excerpt">
          <span class="sl-card__kick">${question !== '' ? 'Signal' : 'Outcome'}</span>
          ${excerpt}
        </p>

        ${
          question !== '' && outcome !== ''
            ? html`
                <p class="sl-card__excerpt sl-card__excerpt--outcome">
                  <span class="sl-card__kick">Outcome</span>
                  ${outcome}
                </p>
              `
            : nothing
        }
        ${
          tags.length > 0
            ? html`
                <ul class="sl-card__tags" aria-label="Tags">
                  ${tags.map((tag) => html`<li class="sl-card__tag">${tag}</li>`)}
                </ul>
              `
            : nothing
        }

        <footer class="sl-card__foot">
          <dl class="sl-card__meta">
            <div class="sl-card__meta-item">
              <dt>Owner</dt>
              <dd>${owner}</dd>
            </div>
            <div class="sl-card__meta-item">
              <dt>Review</dt>
              <dd class=${reviewDue ? 'sl-card__due' : ''}>${reviewLabel}</dd>
            </div>
            <div class="sl-card__meta-item">
              <dt>Follow-ups</dt>
              <dd>${this.openActionLabel}</dd>
            </div>
          </dl>

          <div class="sl-card__controls">
            <button
              class="sl-card__action"
              type="button"
              aria-label="Edit ${title}"
              @click=${this.onEdit}
            >
              Edit
            </button>
            <button
              class="sl-card__action sl-card__action--danger"
              type="button"
              aria-label="Delete ${title}"
              @click=${this.onDelete}
            >
              Delete
            </button>
          </div>
        </footer>
      </article>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'signal-decision-card': DecisionCard;
  }
}
