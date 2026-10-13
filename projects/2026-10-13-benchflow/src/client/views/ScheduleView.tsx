import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Booking, BookingStatus, Machine, Material, Member } from '../../shared/contracts';
import {
  bookingTransitions,
  getBookings,
  getMachines,
  getMaterials,
  getMembers,
  isAbortError,
  readErrorMessage,
  transitionBooking,
  type OperationalViewProps,
} from '../api';
import BookingForm from '../components/BookingForm';
import Modal from '../components/Modal';
import StatusBadge, { statusLabel } from '../components/StatusBadge';

type StatusFilter = 'all' | BookingStatus;

const STATUS_FILTER_OPTIONS: ReadonlyArray<{ value: StatusFilter; label: string }> = [
  { value: 'all', label: 'All statuses' },
  { value: 'requested', label: 'Requested' },
  { value: 'confirmed', label: 'Confirmed' },
  { value: 'checked_in', label: 'Checked in' },
  { value: 'completed', label: 'Completed' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'no_show', label: 'No-show' },
];

const dayFormatter = new Intl.DateTimeFormat('en-US', {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
});
const timeFormatter = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' });
const fullFormatter = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

function parseTime(iso: string): number | null {
  const time = new Date(iso).getTime();
  return Number.isNaN(time) ? null : time;
}

function formatWindow(startsAt: string, endsAt: string): string {
  const start = parseTime(startsAt);
  const end = parseTime(endsAt);
  if (start === null || end === null) return `${startsAt} – ${endsAt}`;
  const startDate = new Date(start);
  const endDate = new Date(end);
  if (startDate.toDateString() === endDate.toDateString()) {
    return `${dayFormatter.format(startDate)} · ${timeFormatter.format(startDate)} – ${timeFormatter.format(
      endDate,
    )}`;
  }
  return `${fullFormatter.format(startDate)} – ${fullFormatter.format(endDate)}`;
}

function formatCurrency(value: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value);
}

export default function ScheduleView({
  refreshToken = 0,
  onChanged,
  onNotify,
}: OperationalViewProps) {
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [machines, setMachines] = useState<Machine[]>([]);
  const [materials, setMaterials] = useState<Material[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [reloadKey, setReloadKey] = useState(0);
  const [formOpen, setFormOpen] = useState(false);
  const [pendingTransition, setPendingTransition] = useState<string | null>(null);
  const [transitionErrors, setTransitionErrors] = useState<Record<string, string>>({});
  const hasLoaded = useRef(false);

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      if (!hasLoaded.current) setLoading(true);
      setLoadError(null);
      try {
        const filters = statusFilter === 'all' ? {} : { status: statusFilter };
        const [nextBookings, nextMembers, nextMachines, nextMaterials] = await Promise.all([
          getBookings(filters, controller.signal),
          getMembers({}, controller.signal),
          getMachines(controller.signal),
          getMaterials(controller.signal),
        ]);
        hasLoaded.current = true;
        setBookings(nextBookings);
        setMembers(nextMembers);
        setMachines(nextMachines);
        setMaterials(nextMaterials);
      } catch (error) {
        if (isAbortError(error)) return;
        setLoadError(readErrorMessage(error));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    void load();
    return () => {
      controller.abort();
    };
  }, [refreshToken, statusFilter, reloadKey]);

  const sortedBookings = useMemo(
    () => [...bookings].sort((a, b) => (a.startsAt ?? '').localeCompare(b.startsAt ?? '')),
    [bookings],
  );

  async function handleTransition(booking: Booking, status: BookingStatus) {
    const key = `${booking.id}:${status}`;
    setPendingTransition(key);
    setTransitionErrors((current) => {
      const next = { ...current };
      delete next[booking.id];
      return next;
    });
    try {
      const updated = await transitionBooking(booking.id, status);
      setBookings((current) => current.map((item) => (item.id === updated.id ? updated : item)));
      onNotify?.(
        'success',
        `Booking for ${updated.memberName} is now ${statusLabel(status).toLowerCase()}.`,
      );
      onChanged?.();
    } catch (error) {
      const message = readErrorMessage(error);
      setTransitionErrors((current) => ({ ...current, [booking.id]: message }));
      onNotify?.('error', message);
    } finally {
      setPendingTransition(null);
    }
  }

  function handleCreated(booking: Booking) {
    setFormOpen(false);
    setBookings((current) => {
      const others = current.filter((item) => item.id !== booking.id);
      const matchesFilter = statusFilter === 'all' || booking.status === statusFilter;
      return matchesFilter ? [...others, booking] : others;
    });
    onChanged?.();
  }

  return (
    <section class="view-stack" data-testid="view-bookings" aria-label="Booking schedule">
      <div class="section">
        <div class="section-header">
          <div>
            <h2>Reserve machine time</h2>
            <p class="section-note">
              Conflict-aware bookings for certified members. Only valid status transitions are
              offered, and material reservations are checked against live stock.
            </p>
          </div>
          <div class="cluster">
            <button type="button" class="button button-primary" onClick={() => setFormOpen(true)}>
              New booking
            </button>
          </div>
        </div>

        <div class="panel">
          <div class="panel-header">
            <h2>Bookings</h2>
            <div class="panel-actions">
              <div class="field">
                <label for="schedule-status-filter">Filter by status</label>
                <select
                  id="schedule-status-filter"
                  value={statusFilter}
                  onChange={(event) => setStatusFilter(event.currentTarget.value as StatusFilter)}
                >
                  {STATUS_FILTER_OPTIONS.map((option) => (
                    <option value={option.value} key={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {loading ? (
            <div class="loading-block" role="status">
              <span class="spinner" aria-hidden="true" />
              <span>Loading bookings, members, machines and materials…</span>
            </div>
          ) : null}

          {!loading && loadError ? (
            <div class="panel-body">
              <div class="alert alert-error" role="alert">
                <p class="alert-title">The schedule could not be loaded</p>
                <p>{loadError}</p>
                <div class="alert-actions">
                  <button
                    type="button"
                    class="button button-secondary"
                    onClick={() => setReloadKey((key) => key + 1)}
                  >
                    Try again
                  </button>
                </div>
              </div>
            </div>
          ) : null}

          {!loading && !loadError && sortedBookings.length === 0 ? (
            <div class="panel-body">
              <div class="empty-state">
                <h3>No bookings to show</h3>
                <p>
                  {statusFilter === 'all'
                    ? 'The workshop calendar is clear. Create the first booking to reserve a machine.'
                    : 'No bookings match the selected status. Choose another filter or create a booking.'}
                </p>
                <button
                  type="button"
                  class="button button-primary"
                  onClick={() => setFormOpen(true)}
                >
                  New booking
                </button>
              </div>
            </div>
          ) : null}

          {!loading && !loadError && sortedBookings.length > 0 ? (
            <div class="table-wrap">
              <table class="data-table">
                <caption>
                  Bookings with member, machine, reserved materials and live status.
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Member</th>
                    <th scope="col">Machine</th>
                    <th scope="col">Date and time</th>
                    <th scope="col">Purpose</th>
                    <th scope="col">Materials</th>
                    <th scope="col" class="num">
                      Estimated cost
                    </th>
                    <th scope="col">Status</th>
                    <th scope="col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedBookings.map((booking) => {
                    const transitions = bookingTransitions(booking.status);
                    const pending = pendingTransition?.startsWith(`${booking.id}:`) ?? false;
                    return (
                      <tr key={booking.id} data-booking-id={booking.id} data-testid="booking-row">
                        <td>
                          <strong>{booking.memberName}</strong>
                        </td>
                        <td>
                          {booking.machineName}
                          <br />
                          <span class="text-muted mono">{booking.id}</span>
                        </td>
                        <td>
                          <time dateTime={`${booking.startsAt}/${booking.endsAt}`}>
                            {formatWindow(booking.startsAt, booking.endsAt)}
                          </time>
                        </td>
                        <td>{booking.purpose}</td>
                        <td>
                          {booking.materials.length === 0 ? (
                            <span class="text-muted">None reserved</span>
                          ) : (
                            <ul class="stat-list">
                              {booking.materials.map((material) => (
                                <li class="stat-row" key={material.materialId}>
                                  <span class="stat-label">
                                    {material.name} ({material.unit})
                                  </span>
                                  <span class="stat-value">×{material.quantity}</span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </td>
                        <td class="num">{formatCurrency(booking.estimatedCost)}</td>
                        <td>
                          <StatusBadge status={booking.status} />
                        </td>
                        <td>
                          {transitions.length === 0 ? (
                            <span class="text-muted">No further actions</span>
                          ) : (
                            <div class="cluster">
                              {transitions.map((option) => (
                                <button
                                  type="button"
                                  key={option.status}
                                  class={
                                    option.status === 'cancelled' || option.status === 'no_show'
                                      ? 'button button-ghost button-small'
                                      : 'button button-secondary button-small'
                                  }
                                  disabled={pending}
                                  aria-busy={pending ? 'true' : 'false'}
                                  onClick={() => {
                                    void handleTransition(booking, option.status);
                                  }}
                                >
                                  {pending && pendingTransition === `${booking.id}:${option.status}`
                                    ? 'Working…'
                                    : option.label}
                                </button>
                              ))}
                            </div>
                          )}
                          {transitionErrors[booking.id] ? (
                            <p class="form-error" role="alert">
                              {transitionErrors[booking.id]}
                            </p>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      </div>

      {formOpen ? (
        <Modal
          title="New booking"
          description="Reserve machine time for an active member. Conflicts, certification gaps and stock limits are checked when you submit."
          wide
          onClose={() => setFormOpen(false)}
        >
          <BookingForm
            members={members}
            machines={machines}
            materials={materials}
            onCancel={() => setFormOpen(false)}
            onCreated={handleCreated}
            onChanged={onChanged}
            onNotify={onNotify}
          />
        </Modal>
      ) : null}
    </section>
  );
}
