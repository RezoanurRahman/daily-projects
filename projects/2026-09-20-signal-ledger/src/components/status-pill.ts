import { LitElement, css, html, type TemplateResult } from 'lit';
import { customElement, property } from 'lit/decorators.js';

import type { DecisionStatus } from '../types.js';

const STATUS_LABELS: Record<DecisionStatus, string> = {
  proposed: 'Proposed',
  decided: 'Decided',
  deferred: 'Deferred',
  archived: 'Archived',
};

function normalizeStatus(value: unknown): DecisionStatus {
  return value === 'decided' || value === 'deferred' || value === 'archived' ? value : 'proposed';
}

/**
 * Compact label for a decision lifecycle state.
 *
 * Unknown or missing values fall back to `proposed` so a malformed payload can
 * never break the register.
 */
@customElement('signal-status-pill')
export class StatusPill extends LitElement {
  @property({ type: String }) status: DecisionStatus = 'proposed';

  static override styles = css`
    :host {
      display: inline-block;
    }

    .sl-pill {
      display: inline-flex;
      align-items: center;
      gap: 0.4rem;
      padding: 0.18rem 0.6rem 0.18rem 0.5rem;
      border: 1px solid var(--sl-border-strong);
      border-radius: 999px;
      background: var(--sl-chip-bg);
      color: var(--sl-ink-muted);
      font-size: 0.72rem;
      font-weight: 750;
      letter-spacing: 0.05em;
      line-height: 1.5;
      text-transform: uppercase;
      white-space: nowrap;
    }

    .sl-pill__dot {
      width: 0.42rem;
      height: 0.42rem;
      border-radius: 50%;
      background: currentColor;
      flex: none;
    }

    .sl-pill--proposed {
      border-color: var(--sl-warn-line);
      background: var(--sl-warn-soft);
      color: var(--sl-warn-ink);
    }

    .sl-pill--decided {
      border-color: var(--sl-mint-line);
      background: var(--sl-mint-soft);
      color: var(--sl-mint-ink);
    }

    .sl-pill--deferred {
      border-color: #d9cdf8;
      background: var(--sl-deferred-soft);
      color: var(--sl-deferred-ink);
    }

    .sl-pill--archived {
      border-color: var(--sl-border);
      background: var(--sl-surface-2);
      color: var(--sl-ink-faint);
    }
  `;

  public override render(): TemplateResult {
    const status = normalizeStatus(this.status);

    return html`
      <span class="sl-pill sl-pill--${status}" part="pill">
        <span class="sl-pill__dot" aria-hidden="true"></span>
        <span class="sl-pill__label">${STATUS_LABELS[status]}</span>
      </span>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'signal-status-pill': StatusPill;
  }
}
