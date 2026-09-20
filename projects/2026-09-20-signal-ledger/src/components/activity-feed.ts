import { LitElement, css, html, nothing, type TemplateResult } from 'lit';
import { customElement, property } from 'lit/decorators.js';

import type { ActivityItem, ActivityType, SelectDecisionDetail } from '../types.js';

const MARKERS: Record<ActivityType, string> = {
  'decision-created': '✚',
  'decision-updated': '✎',
  'status-changed': '⇄',
  'action-added': '＋',
  'action-completed': '✓',
};

const RELATIVE_UNITS: ReadonlyArray<readonly [Intl.RelativeTimeFormatUnit, number]> = [
  ['year', 31_536_000_000],
  ['month', 2_592_000_000],
  ['week', 604_800_000],
  ['day', 86_400_000],
  ['hour', 3_600_000],
  ['minute', 60_000],
];

function readText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function textOr(value: unknown, fallback: string): string {
  const text = readText(value);
  return text === '' ? fallback : text;
}

function normalizeType(value: unknown): ActivityType {
  switch (value) {
    case 'decision-created':
    case 'decision-updated':
    case 'status-changed':
    case 'action-added':
    case 'action-completed':
      return value;
    default:
      return 'decision-updated';
  }
}

function safeFormat(date: Date, options: Intl.DateTimeFormatOptions): string {
  try {
    return new Intl.DateTimeFormat(undefined, options).format(date);
  } catch {
    return date.toISOString();
  }
}

function formatRelative(date: Date): string {
  const difference = date.getTime() - Date.now();
  const absolute = Math.abs(difference);

  if (absolute < 45_000) return 'Just now';

  if (typeof Intl.RelativeTimeFormat === 'function') {
    try {
      const formatter = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
      for (const [unit, milliseconds] of RELATIVE_UNITS) {
        if (absolute >= milliseconds) {
          return formatter.format(Math.round(difference / milliseconds), unit);
        }
      }
    } catch {
      return safeFormat(date, { dateStyle: 'medium', timeStyle: 'short' });
    }
  }

  return safeFormat(date, { dateStyle: 'medium', timeStyle: 'short' });
}

interface TimeLabel {
  readonly label: string;
  readonly iso: string;
  readonly full: string;
}

function describeTime(value: unknown): TimeLabel {
  const text = readText(value);
  if (text === '') {
    return { label: 'Time unknown', iso: '', full: 'No timestamp recorded' };
  }

  const date = new Date(text);
  if (Number.isNaN(date.getTime())) {
    return { label: text, iso: '', full: 'Unrecognized timestamp' };
  }

  return {
    label: formatRelative(date),
    iso: date.toISOString(),
    full: safeFormat(date, { dateStyle: 'full', timeStyle: 'short' }),
  };
}

/**
 * Recent register events. Each entry links back to the decision it belongs to.
 *
 * @fires select-decision - `{ id }`; an activity entry was activated.
 */
@customElement('signal-activity-feed')
export class ActivityFeed extends LitElement {
  @property({ attribute: false }) items: ActivityItem[] = [];

  static override styles = css`
    :host {
      display: block;
      min-width: 0;
    }

    .sl-activity {
      display: grid;
      gap: 0.7rem;
      padding: 1rem 1.05rem 1.05rem;
      border: 1px solid var(--sl-border);
      border-radius: var(--sl-radius);
      background: var(--sl-card);
      box-shadow: var(--sl-shadow-card);
    }

    .sl-activity__head {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 0.75rem;
    }

    .sl-activity__title {
      font-size: 0.72rem;
      font-weight: 750;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      color: var(--sl-ink-muted);
    }

    .sl-activity__count {
      padding: 0.06rem 0.5rem;
      border: 1px solid var(--sl-border);
      border-radius: 999px;
      background: var(--sl-surface-2);
      color: var(--sl-ink-muted);
      font-size: 0.74rem;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
    }

    .sl-activity__list {
      display: grid;
      gap: 0.15rem;
      margin: 0;
      padding: 0;
      list-style: none;
    }

    .sl-activity__button {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr);
      gap: 0.6rem;
      width: 100%;
      padding: 0.5rem 0.55rem;
      border: 1px solid transparent;
      border-radius: var(--sl-radius-sm);
      background: transparent;
      color: inherit;
      font: inherit;
      text-align: left;
      cursor: pointer;
      transition:
        background-color 0.15s ease,
        border-color 0.15s ease;
    }

    .sl-activity__button:hover:not(:disabled) {
      background: var(--sl-surface-2);
      border-color: var(--sl-border-soft);
    }

    .sl-activity__button:focus-visible {
      outline: 2px solid var(--sl-mint);
      outline-offset: 1px;
    }

    .sl-activity__button:disabled {
      cursor: default;
    }

    .sl-activity__marker {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 1.6rem;
      height: 1.6rem;
      margin-top: 0.05rem;
      border-radius: 50%;
      border: 1px solid var(--sl-border);
      background: var(--sl-surface-2);
      color: var(--sl-ink-muted);
      font-size: 0.8rem;
      line-height: 1;
      flex: none;
    }

    .sl-activity__marker--decision-created {
      border-color: var(--sl-mint-line);
      background: var(--sl-mint-soft);
      color: var(--sl-mint-ink);
    }

    .sl-activity__marker--decision-updated {
      border-color: var(--sl-accent-border);
      background: var(--sl-accent-wash);
      color: var(--sl-accent-ink);
    }

    .sl-activity__marker--status-changed {
      border-color: var(--sl-warn-line);
      background: var(--sl-warn-soft);
      color: var(--sl-warn-ink);
    }

    .sl-activity__marker--action-added {
      border-color: var(--sl-accent-border);
      background: var(--sl-accent-soft);
      color: var(--sl-accent-ink);
    }

    .sl-activity__marker--action-completed {
      border-color: #cfe4d5;
      background: var(--sl-success-soft);
      color: var(--sl-success-ink);
    }

    .sl-activity__content {
      display: grid;
      gap: 0.1rem;
      min-width: 0;
    }

    .sl-activity__entry-title {
      font-size: 0.88rem;
      font-weight: 650;
      color: var(--sl-ink);
      overflow-wrap: anywhere;
    }

    .sl-activity__detail {
      font-size: 0.8rem;
      color: var(--sl-ink-soft);
      overflow-wrap: anywhere;
    }

    .sl-activity__time {
      font-size: 0.72rem;
      color: var(--sl-ink-faint);
    }

    .sl-activity__empty {
      display: grid;
      gap: 0.3rem;
      padding: 0.85rem 0.6rem;
      border: 1px dashed var(--sl-border-strong);
      border-radius: var(--sl-radius-sm);
      color: var(--sl-ink-muted);
    }

    .sl-activity__empty-title {
      font-family: var(--sl-font-display);
      font-size: 1rem;
      color: var(--sl-ink);
    }

    .sl-activity__empty-body {
      font-size: 0.84rem;
    }
  `;

  private get entries(): ActivityItem[] {
    const items = this.items;
    if (!Array.isArray(items)) return [];

    return items.filter((item): item is ActivityItem => item !== null && typeof item === 'object');
  }

  private readonly onSelect = (event: Event): void => {
    const button = event.currentTarget;
    if (!(button instanceof HTMLElement)) return;

    const id = readText(button.dataset.decisionId);
    if (id === '') return;

    this.dispatchEvent(
      new CustomEvent<SelectDecisionDetail>('select-decision', {
        detail: { id },
        bubbles: true,
        composed: true,
      }),
    );
  };

  public override render(): TemplateResult {
    const entries = this.entries;

    return html`
      <section class="sl-activity" aria-label="Recent activity">
        <header class="sl-activity__head">
          <h2 class="sl-activity__title">Recent activity</h2>
          <span class="sl-activity__count">${entries.length}</span>
        </header>

        ${
          entries.length === 0
            ? html`
                <div class="sl-activity__empty">
                  <h3 class="sl-activity__empty-title">No activity yet</h3>
                  <p class="sl-activity__empty-body">
                    Decision changes and finished follow-ups will appear here as the team works.
                  </p>
                </div>
              `
            : html`
                <ol class="sl-activity__list">
                  ${entries.map((item) => {
                    const type = normalizeType(item.type);
                    const decisionId = readText(item.decisionId);
                    const title = textOr(
                      item.title,
                      textOr(item.decisionTitle, 'Untitled decision'),
                    );
                    const detail =
                      readText(item.message) === ''
                        ? readText(item.detail)
                        : readText(item.message);
                    const time = describeTime(
                      readText(item.createdAt) === '' ? item.timestamp : item.createdAt,
                    );

                    return html`
                      <li class="sl-activity__item">
                        <button
                          class="sl-activity__button"
                          type="button"
                          data-decision-id=${decisionId}
                          ?disabled=${decisionId === ''}
                          aria-label="Open ${title}"
                          @click=${this.onSelect}
                        >
                          <span
                            class="sl-activity__marker sl-activity__marker--${type}"
                            aria-hidden="true"
                          >
                            ${MARKERS[type]}
                          </span>
                          <span class="sl-activity__content">
                            <span class="sl-activity__entry-title">${title}</span>
                            ${
                              detail === ''
                                ? nothing
                                : html`<span class="sl-activity__detail">${detail}</span>`
                            }
                            <time
                              class="sl-activity__time"
                              datetime=${time.iso === '' ? nothing : time.iso}
                              title=${time.full}
                            >
                              ${time.label}
                            </time>
                          </span>
                        </button>
                      </li>
                    `;
                  })}
                </ol>
              `
        }
      </section>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'signal-activity-feed': ActivityFeed;
  }
}
