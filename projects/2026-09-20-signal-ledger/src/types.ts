/**
 * Browser-facing types for the Signal Ledger dashboard.
 *
 * Everything in `shared/types.ts` is re-exported so the Lit shell and the Hapi
 * API share one vocabulary. The additions below describe shell-only concepts:
 * top-level views, filter state, and the details carried by the bubbling
 * custom events the dashboard components dispatch.
 */

import type { ActionInput, DecisionFilters, DecisionInput, DecisionStatus } from '../shared/types';

export * from '../shared/types';

/** Top-level views the dashboard shell can render. */
export const DASHBOARD_VIEWS = ['overview', 'review', 'actions'] as const;

export type DashboardView = (typeof DASHBOARD_VIEWS)[number];

export function isDashboardView(value: unknown): value is DashboardView {
  return typeof value === 'string' && (DASHBOARD_VIEWS as readonly string[]).includes(value);
}

/** Status filter value used by the toolbar; `all` disables status filtering. */
export type StatusFilter = DecisionStatus | 'all';

/** Lifecycle of the initial dashboard fetch. */
export type LoadPhase = 'loading' | 'ready' | 'error';

/** Wire query accepted by the decisions collection endpoint. */
export interface DecisionQuery {
  status?: DecisionStatus;
  q?: string;
  tag?: string;
}

/** Filters accepted by the API client list call: shared filters or wire query. */
export type DecisionListQuery = DecisionFilters | DecisionQuery;

export interface NavigateViewDetail {
  view: DashboardView;
}

export interface SelectDecisionDetail {
  id: string;
}

export interface EditDecisionDetail {
  id: string;
}

export interface DeleteDecisionDetail {
  id: string;
}

export interface CloseDecisionDetail {
  id?: string;
}

export interface SaveDecisionDetail {
  input: DecisionInput;
  id?: string;
}

export interface AddActionDetail {
  input: ActionInput;
}

export interface ToggleActionDetail {
  actionId: string;
  completed: boolean;
}

/** Custom events the shell listens for, mapped to their `detail` payloads. */
export interface DashboardEventMap {
  'navigate-view': NavigateViewDetail;
  'select-decision': SelectDecisionDetail;
  'save-decision': SaveDecisionDetail;
  'close-form': undefined;
  'close-detail': undefined;
  'edit-decision': EditDecisionDetail;
  'add-action': AddActionDetail;
  'toggle-action': ToggleActionDetail;
  'delete-decision': DeleteDecisionDetail;
}
