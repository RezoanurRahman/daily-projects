/** @jsxImportSource preact */
import type { ComponentChildren } from 'preact';

export type ShellPage =
  'dashboard' | 'schedule' | 'members' | 'machines' | 'inventory' | 'activity';

export interface ShellNavItem {
  id: ShellPage;
  label: string;
  hint: string;
  mark: string;
}

export const SHELL_NAV_ITEMS: readonly ShellNavItem[] = [
  { id: 'dashboard', label: 'Dashboard', hint: 'Today at a glance', mark: 'DB' },
  { id: 'schedule', label: 'Schedule', hint: 'Bookings and blackouts', mark: 'SC' },
  { id: 'members', label: 'Members', hint: 'Certifications and status', mark: 'MB' },
  { id: 'machines', label: 'Machines', hint: 'Fleet and maintenance', mark: 'MC' },
  { id: 'inventory', label: 'Inventory', hint: 'Materials and stock', mark: 'IV' },
  { id: 'activity', label: 'Activity', hint: 'Audit timeline', mark: 'AC' },
];

export const SHELL_PAGE_META: Record<ShellPage, { title: string; eyebrow: string }> = {
  dashboard: { title: 'Workspace dashboard', eyebrow: 'Benchflow · live overview' },
  schedule: { title: 'Booking schedule', eyebrow: 'Benchflow · reservations' },
  members: { title: 'Members and certifications', eyebrow: 'Benchflow · people' },
  machines: { title: 'Machines and maintenance', eyebrow: 'Benchflow · equipment' },
  inventory: { title: 'Inventory and materials', eyebrow: 'Benchflow · stock' },
  activity: { title: 'Activity history', eyebrow: 'Benchflow · audit trail' },
};

export interface ShellProps {
  page: ShellPage;
  onNavigate: (page: ShellPage) => void;
  onRefresh: () => void;
  refreshing?: boolean;
  children: ComponentChildren;
}

export function Shell({ page, onNavigate, onRefresh, refreshing = false, children }: ShellProps) {
  const meta = SHELL_PAGE_META[page];

  const renderNavItem = (item: ShellNavItem, compact: boolean) => {
    const active = item.id === page;
    return (
      <li key={item.id}>
        <button
          type="button"
          class="nav-button"
          data-page={item.id}
          data-testid={compact ? `mobile-nav-${item.id}` : `nav-${item.id}`}
          aria-current={active ? 'page' : undefined}
          onClick={() => onNavigate(item.id)}
        >
          <span class="nav-mark" aria-hidden="true">
            {item.mark}
          </span>
          <span class="nav-copy">
            <span class="nav-label">{item.label}</span>
            {compact ? null : <span class="nav-hint">{item.hint}</span>}
          </span>
        </button>
      </li>
    );
  };

  return (
    <div class="app-shell">
      <a class="skip-link" href="#main-content">
        Skip to main content
      </a>
      <aside class="sidebar" aria-label="Workspace and environment">
        <div class="sidebar-top">
          <div class="brand">
            <span class="brand-mark" aria-hidden="true">
              BF
            </span>
            <div class="brand-copy">
              <p class="brand-name">Benchflow</p>
              <p class="brand-tagline">Makerspace operations desk</p>
            </div>
          </div>
          <p class="env-badge" title="Data is stored in a local SQLite database">
            LOCAL SQLITE
          </p>
        </div>
        <nav class="sidebar-nav" aria-label="Primary">
          <ul class="nav-list">{SHELL_NAV_ITEMS.map((item) => renderNavItem(item, false))}</ul>
        </nav>
        <p class="sidebar-foot">Durable locally. No cloud sync.</p>
      </aside>
      <div class="main-content">
        <header class="topbar">
          <div class="topbar-heading">
            <p class="eyebrow">{meta.eyebrow}</p>
            <h1 class="page-heading" data-testid="page-heading">
              {meta.title}
            </h1>
          </div>
          <div class="topbar-actions">
            <button
              type="button"
              class="button button-secondary"
              data-testid="refresh-button"
              onClick={onRefresh}
              disabled={refreshing}
              aria-busy={refreshing ? 'true' : undefined}
            >
              {refreshing ? 'Refreshing…' : 'Refresh'}
            </button>
          </div>
        </header>
        <main class="page-body" id="main-content" tabIndex={-1}>
          {children}
        </main>
      </div>
      <nav class="mobile-nav" aria-label="Primary compact">
        <ul class="nav-list">{SHELL_NAV_ITEMS.map((item) => renderNavItem(item, true))}</ul>
      </nav>
    </div>
  );
}

export default Shell;
