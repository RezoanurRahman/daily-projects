/** @jsxImportSource preact */
import type { Booking, BookingStatus, DashboardData } from '../api';
import { bookingStatuses } from '../../shared/contracts';
import { MetricCard } from '../components/MetricCard';
import type { MetricTone } from '../components/MetricCard';
import type { ShellPage } from '../components/Shell';
import StatusBadge from '../components/StatusBadge';

export interface DashboardViewProps {
  data: DashboardData | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onNavigate: (page: ShellPage) => void;
  onRefresh: () => void;
}

const NUMBER_FORMAT = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const DATE_FORMAT = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});
const TIME_FORMAT = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });

function formatNumber(value: number): string {
  return Number.isFinite(value) ? NUMBER_FORMAT.format(value) : '–';
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, Math.round(value)));
}

function formatBookingWindow(startsAt: string, endsAt: string): string {
  const start = new Date(startsAt);
  const end = new Date(endsAt);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return `${startsAt} – ${endsAt}`;
  }
  const startLabel = `${DATE_FORMAT.format(start)} · ${TIME_FORMAT.format(start)}`;
  if (start.toDateString() === end.toDateString()) {
    return `${startLabel} – ${TIME_FORMAT.format(end)}`;
  }
  return `${startLabel} – ${DATE_FORMAT.format(end)} · ${TIME_FORMAT.format(end)}`;
}

function lowStockTone(count: number): MetricTone {
  return count > 0 ? 'warning' : 'success';
}

export function DashboardView({
  data,
  loading,
  error,
  onRetry,
  onNavigate,
  onRefresh,
}: DashboardViewProps) {
  if (data === null) {
    return (
      <section class="view-stack" data-testid="dashboard-view">
        {loading ? (
          <div class="panel">
            <div class="loading-block" role="status" data-testid="dashboard-loading">
              <span class="spinner" aria-hidden="true"></span>
              Loading the Benchflow dashboard…
            </div>
          </div>
        ) : null}
        {!loading && error !== null ? (
          <div class="alert alert-error" role="alert" data-testid="dashboard-error">
            <strong class="alert-title">Dashboard unavailable</strong>
            <p>{error}</p>
            <div class="alert-actions">
              <button type="button" class="button button-secondary" onClick={onRetry}>
                Try again
              </button>
            </div>
          </div>
        ) : null}
        {!loading && error === null ? (
          <div class="empty-state" data-testid="dashboard-empty">
            <h3>No dashboard data yet</h3>
            <p>
              The workspace has not returned any totals. Load the dashboard again to read the local
              SQLite workspace.
            </p>
            <button type="button" class="button button-primary" onClick={onRetry}>
              Load dashboard
            </button>
          </div>
        ) : null}
      </section>
    );
  }

  const { metrics, analytics, upcomingBookings, alerts } = data;
  const utilizationPercent = clampPercent(analytics.utilizationPercent);
  const breakdownTotal = bookingStatuses.reduce(
    (total, status) => total + (analytics.statusBreakdown[status] ?? 0),
    0,
  );
  const topMachines = analytics.topMachines;
  const maxMachineHours = topMachines.reduce(
    (maximum, machine) => Math.max(maximum, machine.hours),
    0,
  );

  return (
    <section class="view-stack" data-testid="dashboard-view">
      {error !== null ? (
        <div class="alert alert-warning" role="alert" data-testid="dashboard-stale-error">
          <strong class="alert-title">Showing the last loaded snapshot</strong>
          <p>{error}</p>
          <div class="alert-actions">
            <button type="button" class="button button-secondary" onClick={onRetry}>
              Retry loading
            </button>
          </div>
        </div>
      ) : null}

      <div class="section">
        <div class="section-header">
          <div>
            <h2 id="dashboard-overview-heading">Workspace overview</h2>
            <p class="section-note">Totals from the local SQLite workspace.</p>
          </div>
          <div class="panel-actions">
            <button
              type="button"
              class="button button-secondary button-small"
              data-testid="dashboard-refresh"
              onClick={onRefresh}
              disabled={loading}
              aria-busy={loading ? 'true' : undefined}
            >
              {loading ? 'Refreshing…' : 'Refresh data'}
            </button>
          </div>
        </div>
        <div class="metric-grid" data-testid="dashboard-metrics">
          <MetricCard
            label="Active members"
            value={formatNumber(metrics.activeMembers)}
            helper="Certified and in good standing"
            tone="accent"
          />
          <MetricCard
            label="Available machines"
            value={formatNumber(metrics.availableMachines)}
            helper="Ready to book right now"
            tone="success"
          />
          <MetricCard
            label="Upcoming bookings"
            value={formatNumber(metrics.upcomingBookings)}
            helper="Requested, confirmed, or checked in"
            tone="neutral"
          />
          <MetricCard
            label="Low stock materials"
            value={formatNumber(metrics.lowStockMaterials)}
            helper={
              metrics.lowStockMaterials > 0
                ? 'At or below the reorder point'
                : 'All materials above reorder points'
            }
            tone={lowStockTone(metrics.lowStockMaterials)}
          />
        </div>
      </div>

      <div class="dashboard-columns">
        <section class="panel" aria-labelledby="dashboard-utilization-heading">
          <div class="panel-header">
            <h2 id="dashboard-utilization-heading">Utilization</h2>
            <p class="panel-meta">
              {formatNumber(analytics.bookingCount)} bookings ·{' '}
              {formatNumber(analytics.completedHours)} completed hours
            </p>
          </div>
          <div class="panel-body">
            <div class="progress">
              <div class="progress-head">
                <p class="progress-value">{utilizationPercent}%</p>
                <p class="progress-meta">Bookable machine hours in use</p>
              </div>
              <div
                class="progress-bar"
                role="progressbar"
                aria-label="Machine utilization"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={utilizationPercent}
                aria-valuetext={`${utilizationPercent} percent of bookable machine hours used`}
              >
                <span class="progress-fill" style={{ width: `${utilizationPercent}%` }} />
              </div>
            </div>
            {topMachines.length > 0 ? (
              <dl class="stat-list" data-testid="dashboard-top-machines">
                {topMachines.map((machine) => (
                  <div class="stat-row" key={machine.machineId}>
                    <dt>
                      <span class="stat-label">{machine.machineName}</span>
                      <span class="stat-bar" aria-hidden="true">
                        <span
                          style={{
                            width: `${
                              maxMachineHours > 0 ? (machine.hours / maxMachineHours) * 100 : 0
                            }%`,
                          }}
                        />
                      </span>
                    </dt>
                    <dd>{formatNumber(machine.hours)} h</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p class="text-muted">No machine hours recorded yet.</p>
            )}
          </div>
        </section>

        <section class="panel" aria-labelledby="dashboard-breakdown-heading">
          <div class="panel-header">
            <h2 id="dashboard-breakdown-heading">Booking pipeline</h2>
            <p class="panel-meta">All-time booking statuses</p>
          </div>
          <div class="panel-body">
            {breakdownTotal > 0 ? (
              <dl class="stat-list" data-testid="dashboard-status-breakdown">
                {bookingStatuses.map((status: BookingStatus) => {
                  const count = analytics.statusBreakdown[status] ?? 0;
                  return (
                    <div class="stat-row" key={status}>
                      <dt>
                        <StatusBadge status={status} />
                        <span class="stat-bar" aria-hidden="true">
                          <span
                            style={{
                              width: `${breakdownTotal > 0 ? (count / breakdownTotal) * 100 : 0}%`,
                            }}
                          />
                        </span>
                      </dt>
                      <dd>{formatNumber(count)}</dd>
                    </div>
                  );
                })}
              </dl>
            ) : (
              <p class="text-muted">No bookings recorded yet.</p>
            )}
          </div>
        </section>

        <section class="panel" aria-labelledby="dashboard-bookings-heading">
          <div class="panel-header">
            <h2 id="dashboard-bookings-heading">Upcoming bookings</h2>
            <div class="panel-actions">
              <button
                type="button"
                class="button button-ghost button-small"
                onClick={() => onNavigate('schedule')}
              >
                Open schedule
              </button>
            </div>
          </div>
          <div class="panel-body">
            {upcomingBookings.length > 0 ? (
              <ul class="list-stack" data-testid="dashboard-bookings">
                {upcomingBookings.map((booking: Booking) => (
                  <li class="list-card" key={booking.id}>
                    <div class="list-card-main">
                      <h3>{booking.purpose}</h3>
                      <p>
                        {booking.memberName} on {booking.machineName}
                      </p>
                      <p class="list-card-meta">
                        <time dateTime={booking.startsAt}>
                          {formatBookingWindow(booking.startsAt, booking.endsAt)}
                        </time>
                      </p>
                    </div>
                    <StatusBadge status={booking.status} />
                  </li>
                ))}
              </ul>
            ) : (
              <div class="empty-state" data-testid="dashboard-bookings-empty">
                <h3>No upcoming bookings</h3>
                <p>The schedule is clear. New requests will appear here as members book time.</p>
                <button
                  type="button"
                  class="button button-secondary"
                  onClick={() => onNavigate('schedule')}
                >
                  Review the schedule
                </button>
              </div>
            )}
          </div>
        </section>

        <section class="panel" aria-labelledby="dashboard-alerts-heading">
          <div class="panel-header">
            <h2 id="dashboard-alerts-heading">Alerts</h2>
            <div class="panel-actions">
              {metrics.lowStockMaterials > 0 ? (
                <button
                  type="button"
                  class="button button-ghost button-small"
                  onClick={() => onNavigate('inventory')}
                >
                  Review inventory
                </button>
              ) : null}
            </div>
          </div>
          <div class="panel-body">
            {alerts.length > 0 ? (
              <ul class="list-stack" data-testid="dashboard-alerts">
                {alerts.map((alert, index) => (
                  <li
                    class={`alert alert-${alert.type === 'warning' ? 'warning' : 'info'}`}
                    key={`${alert.type}-${index}`}
                  >
                    <p>{alert.message}</p>
                  </li>
                ))}
              </ul>
            ) : (
              <div class="empty-state" data-testid="dashboard-alerts-empty">
                <h3>No alerts</h3>
                <p>Stock levels, certifications, and maintenance windows are all in order.</p>
              </div>
            )}
          </div>
        </section>
      </div>
    </section>
  );
}

export default DashboardView;
