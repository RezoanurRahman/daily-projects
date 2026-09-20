import { LitElement, css, html, nothing, type PropertyValues, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

import type {
  Confidence,
  Decision,
  DecisionInput,
  DecisionStatus,
  SaveDecisionDetail,
} from '../types.js';

const STATUS_OPTIONS: ReadonlyArray<{ value: DecisionStatus; label: string }> = [
  { value: 'proposed', label: 'Proposed' },
  { value: 'decided', label: 'Decided' },
  { value: 'deferred', label: 'Deferred' },
  { value: 'archived', label: 'Archived' },
];

const CONFIDENCE_OPTIONS: ReadonlyArray<{ value: Confidence; label: string }> = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
];

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

const DEFAULT_REVIEW_DAYS = 30;

function readText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function isStatus(value: unknown): value is DecisionStatus {
  return (
    value === 'proposed' || value === 'decided' || value === 'deferred' || value === 'archived'
  );
}

function isConfidence(value: unknown): value is Confidence {
  return value === 'low' || value === 'medium' || value === 'high';
}

function toDateInputValue(value: unknown): string {
  const text = readText(value);
  if (text === '') return '';
  if (DATE_ONLY.test(text)) return text;

  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return '';

  const month = String(parsed.getMonth() + 1).padStart(2, '0');
  const day = String(parsed.getDate()).padStart(2, '0');
  return `${parsed.getFullYear()}-${month}-${day}`;
}

function defaultReviewDate(): string {
  const date = new Date();
  date.setDate(date.getDate() + DEFAULT_REVIEW_DAYS);

  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function parseTags(value: unknown): string[] {
  if (typeof value !== 'string') return [];

  const seen = new Set<string>();
  const tags: string[] = [];

  for (const raw of value.split(',')) {
    const tag = raw.trim();
    if (tag === '') continue;

    const key = tag.toLowerCase();
    if (seen.has(key)) continue;

    seen.add(key);
    tags.push(tag);
  }

  return tags;
}

/**
 * Modal form used to capture a new decision or edit the selected one.
 *
 * @fires save-decision - `{ input, id? }`; the form was submitted.
 * @fires close-form - the modal should be dismissed.
 */
@customElement('signal-decision-form')
export class DecisionForm extends LitElement {
  @property({ attribute: false }) decision: Decision | null = null;

  @state() private titleValue = '';

  @state() private question = '';

  @state() private context = '';

  @state() private outcome = '';

  @state() private owner = '';

  @state() private status: DecisionStatus = 'proposed';

  @state() private confidence: Confidence = 'medium';

  @state() private reviewDate = defaultReviewDate();

  @state() private tagsText = '';

  @state() private formError = '';

  static override styles = css`
    :host {
      position: fixed;
      inset: 0;
      z-index: 70;
      display: block;
    }

    .sl-form-overlay {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: flex-start;
      justify-content: center;
      padding: clamp(1rem, 4vh, 2.6rem) 1rem;
      overflow: auto;
      background: var(--sl-overlay);
      backdrop-filter: blur(2px);
    }

    .sl-dialog {
      display: grid;
      gap: 1rem;
      width: min(720px, 100%);
      margin: 0 auto;
      padding: clamp(1.1rem, 2.4vw, 1.6rem);
      border: 1px solid var(--sl-border);
      border-radius: var(--sl-radius-lg);
      background: var(--sl-card);
      box-shadow: var(--sl-shadow);
    }

    .sl-dialog__head {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 1rem;
    }

    .sl-dialog__eyebrow {
      font-size: 0.68rem;
      font-weight: 750;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      color: var(--sl-accent-ink);
    }

    .sl-dialog__title {
      font-family: var(--sl-font-display);
      font-size: 1.4rem;
      line-height: 1.15;
      color: var(--sl-navy);
    }

    .sl-dialog__close {
      padding: 0.35rem 0.65rem;
      border: 1px solid var(--sl-border-strong);
      border-radius: 999px;
      background: transparent;
      color: var(--sl-ink-soft);
      font: inherit;
      font-size: 0.9rem;
      line-height: 1.2;
      cursor: pointer;
    }

    .sl-dialog__close:hover {
      border-color: var(--sl-mint);
      color: var(--sl-accent-ink);
    }

    .sl-dialog__close:focus-visible {
      outline: 2px solid var(--sl-mint);
      outline-offset: 1px;
    }

    .sl-form {
      display: grid;
      gap: 0.85rem;
    }

    .sl-form__grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 0.85rem;
    }

    .sl-field {
      display: grid;
      gap: 0.3rem;
      min-width: 0;
    }

    .sl-label {
      display: flex;
      align-items: baseline;
      gap: 0.4rem;
      font-size: 0.7rem;
      font-weight: 750;
      letter-spacing: 0.09em;
      text-transform: uppercase;
      color: var(--sl-ink-muted);
    }

    .sl-label__required {
      font-size: 0.62rem;
      letter-spacing: 0.06em;
      color: var(--sl-danger-ink);
    }

    .sl-input,
    .sl-select,
    .sl-textarea {
      width: 100%;
      padding: 0.55rem 0.7rem;
      border: 1px solid var(--sl-border-strong);
      border-radius: var(--sl-radius-sm);
      background: #ffffff;
      color: var(--sl-ink);
      font: inherit;
      font-size: 0.92rem;
    }

    .sl-textarea {
      min-height: 4.4rem;
      resize: vertical;
    }

    .sl-input::placeholder,
    .sl-textarea::placeholder {
      color: var(--sl-ink-faint);
    }

    .sl-input:focus-visible,
    .sl-select:focus-visible,
    .sl-textarea:focus-visible {
      border-color: var(--sl-mint);
      outline: 2px solid var(--sl-mint);
      outline-offset: 1px;
    }

    .sl-input[aria-invalid='true'],
    .sl-textarea[aria-invalid='true'] {
      border-color: var(--sl-danger);
    }

    .sl-form__error {
      padding: 0.55rem 0.75rem;
      border: 1px solid rgba(179, 38, 30, 0.3);
      border-radius: var(--sl-radius-sm);
      background: var(--sl-danger-soft);
      color: var(--sl-danger-ink);
      font-size: 0.85rem;
      font-weight: 650;
    }

    .sl-form__foot {
      display: flex;
      flex-wrap: wrap;
      justify-content: flex-end;
      gap: 0.5rem;
      padding-top: 0.85rem;
      border-top: 1px solid var(--sl-border-soft);
    }

    .sl-button {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 0.4rem;
      padding: 0.6rem 1.05rem;
      border: 1px solid transparent;
      border-radius: 999px;
      background: transparent;
      color: var(--sl-ink);
      font: inherit;
      font-size: 0.9rem;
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

    .sl-button--subtle {
      background: var(--sl-surface-2);
      color: var(--sl-ink-soft);
    }

    .sl-button--subtle:hover {
      background: var(--sl-chip-bg);
    }

    .sl-button:focus-visible {
      outline: 2px solid var(--sl-mint);
      outline-offset: 2px;
    }

    @media (max-width: 560px) {
      .sl-form__grid {
        grid-template-columns: minmax(0, 1fr);
      }
    }
  `;

  public override connectedCallback(): void {
    super.connectedCallback();
    window.addEventListener('keydown', this.onWindowKeyDown);
  }

  public override disconnectedCallback(): void {
    window.removeEventListener('keydown', this.onWindowKeyDown);
    super.disconnectedCallback();
  }

  protected override willUpdate(changed: PropertyValues<this>): void {
    if (changed.has('decision')) {
      this.applyDecision(this.decision);
    }
  }

  protected override firstUpdated(): void {
    this.focusField('title');
  }

  protected override updated(): void {
    // `<select>` values are only reliable once their options exist, so the
    // controls are synced imperatively after each render.
    const statusSelect = this.renderRoot.querySelector<HTMLSelectElement>('#sl-field-status');
    if (statusSelect !== null && statusSelect.value !== this.status) {
      statusSelect.value = this.status;
    }

    const confidenceSelect =
      this.renderRoot.querySelector<HTMLSelectElement>('#sl-field-confidence');
    if (confidenceSelect !== null && confidenceSelect.value !== this.confidence) {
      confidenceSelect.value = this.confidence;
    }
  }

  private applyDecision(decision: Decision | null | undefined): void {
    if (decision === null || decision === undefined) {
      this.titleValue = '';
      this.question = '';
      this.context = '';
      this.outcome = '';
      this.owner = '';
      this.status = 'proposed';
      this.confidence = 'medium';
      this.reviewDate = defaultReviewDate();
      this.tagsText = '';
    } else {
      this.titleValue = readText(decision.title);
      this.question = readText(decision.question);
      this.context = readText(decision.context);
      this.outcome = readText(decision.outcome);
      this.owner = readText(decision.owner);
      this.status = isStatus(decision.status) ? decision.status : 'proposed';
      this.confidence = isConfidence(decision.confidence) ? decision.confidence : 'medium';
      this.reviewDate = toDateInputValue(decision.reviewDate);
      this.tagsText = Array.isArray(decision.tags)
        ? decision.tags
            .filter((tag): tag is string => typeof tag === 'string')
            .map((tag) => tag.trim())
            .filter((tag) => tag !== '')
            .join(', ')
        : '';
    }

    this.formError = '';
  }

  private get editingId(): string {
    return readText(this.decision?.id);
  }

  private get isEditing(): boolean {
    return this.editingId !== '';
  }

  private focusField(name: string): void {
    this.renderRoot.querySelector<HTMLElement>(`#sl-field-${name}`)?.focus();
  }

  private readonly onWindowKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') return;
    this.close();
  };

  private readonly close = (): void => {
    this.dispatchEvent(new CustomEvent('close-form', { bubbles: true, composed: true }));
  };

  private readonly onOverlayClick = (event: MouseEvent): void => {
    if (event.target !== event.currentTarget) return;
    this.close();
  };

  private readonly onInput = (event: Event): void => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) return;

    switch (target.name) {
      case 'title':
        this.titleValue = target.value;
        break;
      case 'question':
        this.question = target.value;
        break;
      case 'context':
        this.context = target.value;
        break;
      case 'outcome':
        this.outcome = target.value;
        break;
      case 'owner':
        this.owner = target.value;
        break;
      case 'reviewDate':
        this.reviewDate = target.value;
        break;
      case 'tags':
        this.tagsText = target.value;
        break;
      default:
        break;
    }

    if (this.formError !== '') this.formError = '';
  };

  private readonly onStatusChange = (event: Event): void => {
    const target = event.target;
    if (target instanceof HTMLSelectElement && isStatus(target.value)) {
      this.status = target.value;
    }
  };

  private readonly onConfidenceChange = (event: Event): void => {
    const target = event.target;
    if (target instanceof HTMLSelectElement && isConfidence(target.value)) {
      this.confidence = target.value;
    }
  };

  private readonly onSubmit = (event: Event): void => {
    event.preventDefault();

    const title = this.titleValue.trim();
    const question = this.question.trim();
    const outcome = this.outcome.trim();
    const owner = this.owner.trim();

    const missing: string[] = [];
    if (title === '') missing.push('title');
    if (question === '') missing.push('question');
    if (outcome === '') missing.push('outcome');
    if (owner === '') missing.push('owner');

    if (missing.length > 0) {
      this.formError = `Required: ${missing.join(', ')}.`;
      this.focusField(missing[0] ?? 'title');
      return;
    }

    this.formError = '';

    const input: DecisionInput = {
      title,
      question,
      context: this.context.trim(),
      outcome,
      owner,
      status: this.status,
      confidence: this.confidence,
      reviewDate: this.reviewDate.trim() === '' ? null : this.reviewDate.trim(),
      tags: parseTags(this.tagsText),
    };

    const detail: SaveDecisionDetail = { input };
    const id = this.editingId;
    if (id !== '') detail.id = id;

    this.dispatchEvent(
      new CustomEvent<SaveDecisionDetail>('save-decision', {
        detail,
        bubbles: true,
        composed: true,
      }),
    );
  };

  public override render(): TemplateResult {
    const isEditing = this.isEditing;
    const invalid = (value: string): string | typeof nothing =>
      this.formError !== '' && value.trim() === '' ? 'true' : nothing;

    return html`
      <div class="sl-form-overlay" @click=${this.onOverlayClick}>
        <section
          class="sl-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="sl-form-heading"
        >
          <header class="sl-dialog__head">
            <div>
              <p class="sl-dialog__eyebrow">${isEditing ? 'Editing decision' : 'New decision'}</p>
              <h2 class="sl-dialog__title" id="sl-form-heading">
                ${isEditing ? 'Edit decision' : 'Capture a decision'}
              </h2>
            </div>
            <button
              class="sl-dialog__close"
              type="button"
              aria-label="Close form"
              @click=${this.close}
            >
              ✕
            </button>
          </header>

          <form class="sl-form" novalidate @submit=${this.onSubmit}>
            <div class="sl-field">
              <label class="sl-label" for="sl-field-title">
                Title <span class="sl-label__required">Required</span>
              </label>
              <input
                class="sl-input"
                id="sl-field-title"
                name="title"
                type="text"
                autocomplete="off"
                placeholder="What did the team decide?"
                required
                aria-invalid=${invalid(this.titleValue)}
                .value=${this.titleValue}
                @input=${this.onInput}
              />
            </div>

            <div class="sl-field">
              <label class="sl-label" for="sl-field-question">
                Question <span class="sl-label__required">Required</span>
              </label>
              <textarea
                class="sl-textarea"
                id="sl-field-question"
                name="question"
                rows="2"
                placeholder="What question was the team answering?"
                required
                aria-invalid=${invalid(this.question)}
                .value=${this.question}
                @input=${this.onInput}
              ></textarea>
            </div>

            <div class="sl-form__grid">
              <div class="sl-field">
                <label class="sl-label" for="sl-field-owner">
                  Owner <span class="sl-label__required">Required</span>
                </label>
                <input
                  class="sl-input"
                  id="sl-field-owner"
                  name="owner"
                  type="text"
                  autocomplete="off"
                  placeholder="Who owns this call?"
                  required
                  aria-invalid=${invalid(this.owner)}
                  .value=${this.owner}
                  @input=${this.onInput}
                />
              </div>

              <div class="sl-field">
                <label class="sl-label" for="sl-field-status">Status</label>
                <select
                  class="sl-select"
                  id="sl-field-status"
                  name="status"
                  @change=${this.onStatusChange}
                >
                  ${STATUS_OPTIONS.map(
                    (option) => html`<option value=${option.value}>${option.label}</option>`,
                  )}
                </select>
              </div>

              <div class="sl-field">
                <label class="sl-label" for="sl-field-confidence">Confidence</label>
                <select
                  class="sl-select"
                  id="sl-field-confidence"
                  name="confidence"
                  @change=${this.onConfidenceChange}
                >
                  ${CONFIDENCE_OPTIONS.map(
                    (option) => html`<option value=${option.value}>${option.label}</option>`,
                  )}
                </select>
              </div>

              <div class="sl-field">
                <label class="sl-label" for="sl-field-reviewDate">Review date</label>
                <input
                  class="sl-input"
                  id="sl-field-reviewDate"
                  name="reviewDate"
                  type="date"
                  .value=${this.reviewDate}
                  @input=${this.onInput}
                />
              </div>
            </div>

            <div class="sl-field">
              <label class="sl-label" for="sl-field-context">Context</label>
              <textarea
                class="sl-textarea"
                id="sl-field-context"
                name="context"
                rows="3"
                placeholder="What background should a future reader know?"
                .value=${this.context}
                @input=${this.onInput}
              ></textarea>
            </div>

            <div class="sl-field">
              <label class="sl-label" for="sl-field-outcome">
                Outcome <span class="sl-label__required">Required</span>
              </label>
              <textarea
                class="sl-textarea"
                id="sl-field-outcome"
                name="outcome"
                rows="3"
                placeholder="What was decided, and why?"
                required
                aria-invalid=${invalid(this.outcome)}
                .value=${this.outcome}
                @input=${this.onInput}
              ></textarea>
            </div>

            <div class="sl-field">
              <label class="sl-label" for="sl-field-tags">Tags</label>
              <input
                class="sl-input"
                id="sl-field-tags"
                name="tags"
                type="text"
                autocomplete="off"
                placeholder="engineering, architecture, audit"
                .value=${this.tagsText}
                @input=${this.onInput}
              />
            </div>

            ${
              this.formError === ''
                ? nothing
                : html`<p class="sl-form__error" role="alert">${this.formError}</p>`
            }

            <footer class="sl-form__foot">
              <button class="sl-button sl-button--subtle" type="button" @click=${this.close}>
                Cancel
              </button>
              <button class="sl-button sl-button--primary" type="submit">
                ${isEditing ? 'Save changes' : 'Create decision'}
              </button>
            </footer>
          </form>
        </section>
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'signal-decision-form': DecisionForm;
  }
}
