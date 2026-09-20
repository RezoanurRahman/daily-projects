import { LitElement, css, html, nothing, type TemplateResult } from 'lit';
import { customElement, property } from 'lit/decorators.js';

import type { DashboardView, NavigateViewDetail } from '../types.js';

interface RailLink {
  readonly view: DashboardView;
  readonly label: string;
  readonly hint: string;
}

interface RailEntry extends RailLink {
  readonly count: number;
}

const RAIL_LINKS: readonly RailLink[] = [
  { view: 'overview', label: 'All decisions', hint: 'The full register' },
  { view: 'review', label: 'Due for review', hint: 'Reviews that have arrived' },
  { view: 'actions', label: 'Open actions', hint: 'Follow-ups still waiting' },
];

function isView(value: unknown): value is DashboardView {
  return value === 'overview' || value === 'review' || value === 'actions';
}

function readCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0;
}

/**
 * Primary navigation for the dashboard shell.
 *
 * @fires navigate-view - `{ view }`; a nav item was activated.
 */
@customElement('signal-side-rail')
export class SideRail extends LitElement {
  @property({ type: String }) currentView: DashboardView = 'overview';

  @property({ type: Number }) dueCount = 0;

  @property({ type: Number }) actionCount = 0;

  static override styles = css`
    :host {
      display: block;
      height: 100%;
      background: linear-gradient(180deg, #14304b 0%, var(--sl-navy) 58%, #091827 100%);
      border-right: 1px solid var(--sl-border);
      color: var(--sl-ink);
    }

    .sl-rail {
      display: flex;
      flex-direction: column;
      gap: 1.6rem;
      min-height: 100%;
      padding: 1.5rem 1.1rem 1.25rem;
    }

    .sl-rail__brand {
      display: flex;
      align-items: center;
      gap: 0.7rem;
      padding: 0.15rem 0.35rem;
    }

    .sl-rail__mark {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex: none;
      width: 2.3rem;
      height: 2.3rem;
      border-radius: 12px;
      background: linear-gradient(140deg, var(--sl-mint), var(--sl-mint-strong));
      color: #06251c;
      font-size: 0.78rem;
      font-weight: 800;
      letter-spacing: 0.04em;
    }

    .sl-rail__names {
      display: grid;
      gap: 0.05rem;
      min-width: 0;
    }

    .sl-rail__name {
      font-family: var(--sl-font-display);
      font-size: 1.12rem;
      line-height: 1.15;
      color: var(--sl-ink);
    }

    .sl-rail__tag {
      font-size: 0.66rem;
      font-weight: 750;
      letter-spacing: 0.16em;
      text-transform: uppercase;
      color: var(--sl-ink-faint);
    }

    .sl-rail__nav {
      flex: 1 1 auto;
    }

    .sl-rail__list {
      display: grid;
      gap: 0.3rem;
      margin: 0;
      padding: 0;
      list-style: none;
    }

    .sl-rail__link {
      display: grid;
      grid-template-columns: auto minmax(0, 1fr) auto;
      align-items: center;
      gap: 0.7rem;
      width: 100%;
      padding: 0.7rem 0.75rem;
      border: 1px solid transparent;
      border-radius: var(--sl-radius);
      background: transparent;
      color: var(--sl-ink-soft);
      font: inherit;
      text-align: left;
      cursor: pointer;
      transition:
        background-color 0.15s ease,
        border-color 0.15s ease,
        color 0.15s ease;
    }

    .sl-rail__link:hover {
      background: var(--sl-surface-2);
      color: var(--sl-ink);
    }

    .sl-rail__link:focus-visible {
      outline: 2px solid var(--sl-mint);
      outline-offset: 1px;
    }

    .sl-rail__link[aria-current='page'] {
      background: var(--sl-accent-soft);
      border-color: var(--sl-accent-border);
      color: var(--sl-accent-ink);
    }

    .sl-rail__dot {
      width: 0.55rem;
      height: 0.55rem;
      border-radius: 50%;
      background: currentColor;
      opacity: 0.5;
    }

    .sl-rail__link[aria-current='page'] .sl-rail__dot {
      opacity: 1;
    }

    .sl-rail__copy {
      display: grid;
      gap: 0.05rem;
      min-width: 0;
    }

    .sl-rail__label {
      font-size: 0.92rem;
      font-weight: 650;
      line-height: 1.2;
    }

    .sl-rail__hint {
      font-size: 0.72rem;
      color: var(--sl-ink-faint);
    }

    .sl-rail__link[aria-current='page'] .sl-rail__hint {
      color: var(--sl-accent-ink);
      opacity: 0.78;
    }

    .sl-rail__badge {
      min-width: 1.55rem;
      padding: 0.1rem 0.45rem;
      border-radius: 999px;
      background: var(--sl-warn-soft);
      color: var(--sl-warn-ink);
      font-size: 0.74rem;
      font-weight: 750;
      font-variant-numeric: tabular-nums;
      text-align: center;
    }

    .sl-rail__foot {
      margin: 0;
      padding: 0.15rem 0.35rem;
      font-size: 0.72rem;
      line-height: 1.5;
      color: var(--sl-ink-faint);
    }
  `;

  private get activeView(): DashboardView {
    return isView(this.currentView) ? this.currentView : 'overview';
  }

  private get links(): RailEntry[] {
    const counts: Partial<Record<DashboardView, number>> = {
      review: readCount(this.dueCount),
      actions: readCount(this.actionCount),
    };

    return RAIL_LINKS.map((link) => ({ ...link, count: counts[link.view] ?? 0 }));
  }

  private readonly onNavigate = (event: Event): void => {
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
    const active = this.activeView;

    return html`
      <div class="sl-rail">
        <header class="sl-rail__brand">
          <span class="sl-rail__mark" aria-hidden="true">SL</span>
          <span class="sl-rail__names">
            <span class="sl-rail__name">Signal Ledger</span>
            <span class="sl-rail__tag">Decision register</span>
          </span>
        </header>

        <nav class="sl-rail__nav" aria-label="Register views">
          <ul class="sl-rail__list">
            ${this.links.map(
              (link) => html`
                <li class="sl-rail__item">
                  <button
                    class="sl-rail__link"
                    type="button"
                    data-view=${link.view}
                    aria-current=${link.view === active ? 'page' : nothing}
                    @click=${this.onNavigate}
                  >
                    <span class="sl-rail__dot" aria-hidden="true"></span>
                    <span class="sl-rail__copy">
                      <span class="sl-rail__label">${link.label}</span>
                      <span class="sl-rail__hint">${link.hint}</span>
                    </span>
                    ${
                      link.count > 0
                        ? html`
                            <span class="sl-rail__badge" aria-label="Waiting: ${link.count}">
                              ${link.count}
                            </span>
                          `
                        : nothing
                    }
                  </button>
                </li>
              `,
            )}
          </ul>
        </nav>

        <p class="sl-rail__foot">
          Local-first workspace. Everything here resets when the server restarts.
        </p>
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'signal-side-rail': SideRail;
  }
}
