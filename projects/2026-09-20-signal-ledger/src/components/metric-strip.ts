import { LitElement, css, html, type TemplateResult } from 'lit';
import { customElement, property } from 'lit/decorators.js';

import type { DashboardView, NavigateViewDetail, Overview } from '../types.js';

interface Metric {
  readonly key: string;
  readonly label: string;
  readonly hint: string;
  readonly view: DashboardView;
  readonly value: number;
  readonly alert: boolean;
}

function isView(value: unknown): value is DashboardView {
  return value === 'overview' || value === 'review' || value === 'actions';
}

function readCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0;
}

/**
 * Five headline numbers for the register; every tile doubles as a shortcut
 * into the view it summarises.
 *
 * @fires navigate-view - `{ view }`; a tile was activated.
 */
@customElement('signal-metric-strip')
export class MetricStrip extends LitElement {
  @property({ attribute: false }) overview: Overview | null = null;

  static override styles = css`
    :host {
      display: block;
    }

    .sl-metrics {
      display: grid;
      grid-template-columns: repeat(5, minmax(0, 1fr));
      gap: 0.8rem;
    }

    .sl-metric {
      display: grid;
      gap: 0.15rem;
      align-content: start;
      padding: 0.85rem 0.95rem;
      border: 1px solid var(--sl-border);
      border-radius: var(--sl-radius);
      background: linear-gradient(165deg, var(--sl-card), var(--sl-surface-2));
      box-shadow: var(--sl-shadow-metric);
      color: var(--sl-ink);
      font: inherit;
      text-align: left;
      cursor: pointer;
      min-width: 0;
      transition:
        border-color 0.15s ease,
        box-shadow 0.15s ease,
        transform 0.15s ease;
    }

    .sl-metric:hover {
      border-color: var(--sl-accent-border);
      box-shadow: var(--sl-shadow-soft);
      transform: translateY(-1px);
    }

    .sl-metric:focus-visible {
      outline: 2px solid var(--sl-mint);
      outline-offset: 2px;
    }

    .sl-metric__value {
      font-family: var(--sl-font-display);
      font-size: 1.7rem;
      line-height: 1.05;
      color: var(--sl-navy);
      font-variant-numeric: tabular-nums;
    }

    .sl-metric__label {
      font-size: 0.82rem;
      font-weight: 700;
      color: var(--sl-ink-soft);
    }

    .sl-metric__hint {
      font-size: 0.72rem;
      color: var(--sl-ink-faint);
    }

    .sl-metric--alert {
      border-color: var(--sl-warn-line);
      background: linear-gradient(165deg, var(--sl-warn-wash), var(--sl-warn-soft));
    }

    .sl-metric--alert .sl-metric__value {
      color: var(--sl-warn-ink);
    }

    .sl-metric--alert .sl-metric__hint {
      color: var(--sl-warn-ink);
      opacity: 0.82;
    }

    @media (max-width: 1080px) {
      .sl-metrics {
        grid-template-columns: repeat(3, minmax(0, 1fr));
      }
    }

    @media (max-width: 620px) {
      .sl-metrics {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
    }
  `;

  private get metrics(): Metric[] {
    const overview = this.overview;
    const total = readCount(overview?.total);
    const active = readCount(overview?.active);
    const due = readCount(overview?.dueForReview);
    const open = readCount(overview?.openActions);
    const decided = readCount(overview?.decidedThisMonth);

    return [
      {
        key: 'total',
        label: 'Total decisions',
        hint: 'Everything on the register',
        view: 'overview',
        value: total,
        alert: false,
      },
      {
        key: 'active',
        label: 'Active',
        hint: 'Not archived',
        view: 'overview',
        value: active,
        alert: false,
      },
      {
        key: 'due',
        label: 'Due for review',
        hint: 'Reviews that have arrived',
        view: 'review',
        value: due,
        alert: due > 0,
      },
      {
        key: 'open',
        label: 'Open actions',
        hint: 'Follow-ups still waiting',
        view: 'actions',
        value: open,
        alert: open > 0,
      },
      {
        key: 'decided',
        label: 'Decided this month',
        hint: 'Calls closed this month',
        view: 'overview',
        value: decided,
        alert: false,
      },
    ];
  }

  private readonly onSelect = (event: Event): void => {
    const button = event.currentTarget;
    if (!(button instanceof HTMLElement)) return;

    const view = button.dataset.view;
    if (!isView(view)) return;

    this.dispatchEvent(
      new CustomEvent<NavigateViewDetail>('navigate-view', {
        detail: { view },
        bubbles: true,
        composed: true,
      }),
    );
  };

  public override render(): TemplateResult {
    return html`
      <section class="sl-metrics" aria-label="Register overview">
        ${this.metrics.map(
          (metric) => html`
            <button
              class="sl-metric ${metric.alert ? 'sl-metric--alert' : ''}"
              type="button"
              data-view=${metric.view}
              aria-label="View ${metric.label}: ${metric.value}"
              @click=${this.onSelect}
            >
              <span class="sl-metric__value">${metric.value}</span>
              <span class="sl-metric__label">${metric.label}</span>
              <span class="sl-metric__hint">${metric.hint}</span>
            </button>
          `,
        )}
      </section>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'signal-metric-strip': MetricStrip;
  }
}
