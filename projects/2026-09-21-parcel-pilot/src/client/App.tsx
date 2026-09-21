import type { ComponentChildren } from 'preact';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  SHIPMENT_PRIORITIES,
  SHIPMENT_PRIORITY_LABELS,
  SHIPMENT_STATUSES,
  SHIPMENT_STATUS_LABELS,
  isIsoDateString,
  type ActivityEvent,
  type CreateShipmentInput,
  type DashboardResponse,
  type Shipment,
  type ShipmentPriority,
  type ShipmentStatus,
} from '../shared/types';
import {
  ApiError,
  createShipment,
  deleteShipment,
  describeError,
  fetchDashboard,
  isAbortError,
  updateShipment,
} from './api';

type StatusFilter = 'all' | ShipmentStatus;

type IconName =
  | 'box'
  | 'truck'
  | 'home'
  | 'clock'
  | 'alert'
  | 'check'
  | 'search'
  | 'plus'
  | 'trash'
  | 'refresh'
  | 'close'
  | 'chevron-down'
  | 'arrow-right'
  | 'bell'
  | 'note'
  | 'inbox'
  | 'filter';

const ICON_PATHS: Record<IconName, readonly string[]> = {
  box: ['M21 8.4 12 3 3 8.4v7.2L12 21l9-5.4V8.4Z', 'M3.4 8.6 12 13.6l8.6-5', 'M12 13.6V21'],
  truck: [
    'M2.5 6.5h11v9h-11z',
    'M13.5 9.8h3.7l3.3 3.3v2.4h-7z',
    'M7.4 18.5a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6Z',
    'M17.1 18.5a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6Z',
  ],
  home: ['m3.2 10.7 8.8-7 8.8 7', 'M5.8 9.6V20h12.4V9.6', 'M10 20v-5.4h4V20'],
  clock: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z', 'M12 7.4V12l3.1 1.9'],
  alert: [
    'M10.4 4.2 2.9 17.1A2 2 0 0 0 4.6 20.1h14.8a2 2 0 0 0 1.7-3L13.6 4.2a2 2 0 0 0-3.2 0Z',
    'M12 9.3v4.2',
    'M12 16.9h.01',
  ],
  check: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z', 'm8.2 12.3 2.4 2.4 5.2-5.4'],
  search: ['M11 18.5a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15Z', 'm20.5 20.5-4.2-4.2'],
  plus: ['M12 5.5v13', 'M5.5 12h13'],
  trash: [
    'M4.5 7h15',
    'M9.5 7V4.8h5V7',
    'M6.8 7l.7 12.1A1.9 1.9 0 0 0 9.4 21h5.2a1.9 1.9 0 0 0 1.9-1.9L17.2 7',
    'M10.4 11v6',
    'M13.6 11v6',
  ],
  refresh: [
    'M20.5 5.5v5h-5',
    'M4.2 12a7.8 7.8 0 0 1 13.1-5.6L20.4 9',
    'M3.5 18.5v-5h5',
    'M19.8 12a7.8 7.8 0 0 1-13.1 5.6L3.6 15',
  ],
  close: ['M6 6l12 12', 'M18 6 6 18'],
  'chevron-down': ['m6.5 9.5 5.5 5.5 5.5-5.5'],
  'arrow-right': ['M4.5 12h14', 'm13 6.5 5.5 5.5-5.5 5.5'],
  bell: ['M18 15.6V11a6 6 0 1 0-12 0v4.6L4.5 18h15z', 'M10 20.6a2.2 2.2 0 0 0 4 0'],
  note: ['M6.5 3.5H14l4 4V20.5H6.5z', 'M14 3.5V8h4', 'M9.5 12.5h5', 'M9.5 16h3.5'],
  inbox: ['M3.5 12.8 6.6 5h10.8l3.1 7.8V19h-17z', 'M3.5 12.8H9l1.1 2.4h3.8l1.1-2.4h5.5'],
  filter: ['M4 6h16', 'M7 12h10', 'M10 18h4'],
};

function Icon({
  name,
  size = 18,
  class: className,
}: {
  name: IconName;
  size?: number;
  class?: string;
}) {
  return (
    <svg
      class={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.7"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {ICON_PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

const STATUS_ORDER = SHIPMENT_STATUSES;
const STATUS_LABELS = SHIPMENT_STATUS_LABELS;
const PRIORITY_ORDER = SHIPMENT_PRIORITIES;
const PRIORITY_LABELS = SHIPMENT_PRIORITY_LABELS;

const PRIORITY_HINTS: Record<ShipmentPriority, string> = {
  standard: 'Normal handling',
  priority: 'Time critical',
};

const STATUS_ICONS: Record<ShipmentStatus, IconName> = {
  in_transit: 'truck',
  out_for_delivery: 'home',
  delivered: 'check',
  delayed: 'clock',
  exception: 'alert',
};

const STATUS_RANK: Record<ShipmentStatus, number> = {
  exception: 0,
  delayed: 1,
  out_for_delivery: 2,
  in_transit: 3,
  delivered: 4,
};

const STATUS_FILTERS: readonly { value: StatusFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  ...STATUS_ORDER.map((status) => ({ value: status, label: STATUS_LABELS[status] })),
];

const CARRIER_SUGGESTIONS = [
  'SwiftPost',
  'Northline Freight',
  'Copper Courier',
  'BlueHarbor Logistics',
  'Meridian Express',
  'Kite Logistics',
];

const EMPTY_SHIPMENTS: readonly Shipment[] = [];
const EMPTY_ACTIVITY: readonly ActivityEvent[] = [];

const dateTimeFormatter = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});
const timeFormatter = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
const shortDateFormatter = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });

function cx(...values: ReadonlyArray<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ');
}

function parseDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

function formatDateTime(value: string | null | undefined): string {
  const date = parseDate(value);
  return date ? dateTimeFormatter.format(date) : 'Time unknown';
}

function formatTime(value: string | null | undefined): string {
  const date = parseDate(value);
  return date ? timeFormatter.format(date) : 'unknown time';
}

interface EtaDisplay {
  label: string;
  relative: string | null;
  tone: 'neutral' | 'soon' | 'late';
  exact: string | null;
}

function formatEta(value: string | null | undefined): EtaDisplay {
  const date = parseDate(value);
  if (!date) {
    return { label: 'No ETA yet', relative: null, tone: 'neutral', exact: null };
  }
  const today = startOfDay(new Date());
  const target = startOfDay(date);
  const days = Math.round((target - today) / 86_400_000);

  let relative: string;
  let tone: EtaDisplay['tone'];
  if (days === 0) {
    relative = 'Today';
    tone = 'soon';
  } else if (days === 1) {
    relative = 'Tomorrow';
    tone = 'soon';
  } else if (days === -1) {
    relative = '1 day late';
    tone = 'late';
  } else if (days < -1) {
    relative = `${Math.abs(days)} days late`;
    tone = 'late';
  } else if (days <= 7) {
    relative = `In ${days} days`;
    tone = 'neutral';
  } else if (days <= 35) {
    relative = `In ${Math.round(days / 7)} weeks`;
    tone = 'neutral';
  } else {
    relative = 'Later this season';
    tone = 'neutral';
  }

  return {
    label: `${shortDateFormatter.format(date)}, ${timeFormatter.format(date)}`,
    relative,
    tone,
    exact: dateTimeFormatter.format(date),
  };
}

function formatRelative(value: string | null | undefined): string {
  const date = parseDate(value);
  if (!date) return 'Time unknown';
  const diff = Date.now() - date.getTime();
  const past = diff >= 0;
  const abs = Math.abs(diff);
  if (abs < 45_000) return 'Just now';
  const minutes = Math.round(abs / 60_000);
  if (minutes < 60) return past ? `${minutes} min ago` : `in ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return past ? `${hours} h ago` : `in ${hours} h`;
  const days = Math.round(hours / 24);
  if (days < 14) return past ? `${days} d ago` : `in ${days} d`;
  const weeks = Math.round(days / 7);
  return past ? `${weeks} w ago` : `in ${weeks} w`;
}

function isSameDay(left: Date, right: Date): boolean {
  return startOfDay(left) === startOfDay(right);
}

function searchText(shipment: Shipment): string {
  return [
    shipment.trackingNumber,
    shipment.recipient,
    shipment.carrier,
    shipment.origin,
    shipment.destination,
  ]
    .join(' ')
    .toLowerCase();
}

function compareShipments(left: Shipment, right: Shipment): number {
  const byStatus = STATUS_RANK[left.status] - STATUS_RANK[right.status];
  if (byStatus !== 0) return byStatus;
  const leftEta = parseDate(left.eta)?.getTime() ?? Number.POSITIVE_INFINITY;
  const rightEta = parseDate(right.eta)?.getTime() ?? Number.POSITIVE_INFINITY;
  if (leftEta !== rightEta) return leftEta - rightEta;
  return left.trackingNumber.localeCompare(right.trackingNumber);
}

function StatusPill({ status }: { status: ShipmentStatus }) {
  return <span class={cx('status-pill', `status-pill--${status}`)}>{STATUS_LABELS[status]}</span>;
}

function MetricCard({
  label,
  value,
  hint,
  tone,
  icon,
}: {
  label: string;
  value: number;
  hint: string;
  tone: 'blue' | 'mint' | 'amber' | 'coral';
  icon: IconName;
}) {
  return (
    <li class={cx('metric', `metric--${tone}`)}>
      <div class="metric__head">
        <span class="metric__label">{label}</span>
        <span class="metric__icon">
          <Icon name={icon} size={16} />
        </span>
      </div>
      <span class="metric__value">{value}</span>
      <span class="metric__hint">{hint}</span>
    </li>
  );
}

function EmptyState({
  icon,
  title,
  text,
  tone = 'blue',
  compact = false,
  action,
}: {
  icon: IconName;
  title: string;
  text: string;
  tone?: 'blue' | 'mint';
  compact?: boolean;
  action?: { label: string; onClick: () => void };
}) {
  return (
    <div
      class={cx(
        'empty-state',
        compact && 'empty-state--compact',
        tone === 'mint' && 'empty-state--mint',
      )}
    >
      <span class="empty-state__icon">
        <Icon name={icon} size={24} />
      </span>
      <p class="empty-state__title">{title}</p>
      <p class="empty-state__text">{text}</p>
      {action ? (
        <button
          type="button"
          class="btn btn--ghost btn--sm empty-state__action"
          onClick={action.onClick}
        >
          {action.label}
        </button>
      ) : null}
    </div>
  );
}

const SKELETON_KEYS = ['first', 'second', 'third', 'fourth'] as const;

function LoadingGrid() {
  return (
    <ul class="shipment-grid" aria-hidden="true">
      {SKELETON_KEYS.map((key) => (
        <li key={key} class="skeleton-card">
          <div class="skeleton skeleton--pill" />
          <div class="skeleton skeleton--title" />
          <div class="skeleton skeleton--line skeleton--short" />
          <div class="skeleton skeleton--block" />
          <div class="skeleton skeleton--line" />
        </li>
      ))}
    </ul>
  );
}

function ShipmentCard({
  shipment,
  busy,
  deleting,
  onStatusChange,
  onDelete,
}: {
  shipment: Shipment;
  busy: boolean;
  deleting: boolean;
  onStatusChange: (shipment: Shipment, status: ShipmentStatus) => void;
  onDelete: (shipment: Shipment) => void;
}) {
  const eta = formatEta(shipment.eta);
  const note = shipment.note.trim();
  const isAttention = shipment.status === 'delayed' || shipment.status === 'exception';

  return (
    <li
      class={cx(
        'shipment-card',
        isAttention && `shipment-card--${shipment.status}`,
        (busy || deleting) && 'shipment-card--busy',
      )}
      aria-busy={busy || deleting}
    >
      <div class="shipment-card__top">
        <span class="carrier-badge">
          <span class="carrier-badge__mark" aria-hidden="true">
            <Icon name="truck" size={15} />
          </span>
          <span class="carrier-badge__name">{shipment.carrier}</span>
        </span>
        <StatusPill status={shipment.status} />
      </div>

      <div class="shipment-card__headline">
        <h3 class="shipment-card__recipient">{shipment.recipient}</h3>
        <p class="shipment-card__tracking">{shipment.trackingNumber}</p>
      </div>

      <p class="route">
        <span class="route__node">{shipment.origin}</span>
        <span class="route__arrow" aria-hidden="true">
          <Icon name="arrow-right" size={14} />
        </span>
        <span class="visually-hidden">to</span>
        <span class="route__node">{shipment.destination}</span>
      </p>

      <dl class="shipment-card__facts">
        <div class="fact">
          <dt>ETA</dt>
          <dd>
            <time dateTime={eta.exact ?? undefined}>{eta.label}</time>
            {eta.relative ? (
              <span
                class={cx(
                  'fact__relative',
                  eta.tone === 'soon' && 'fact__relative--soon',
                  eta.tone === 'late' && 'fact__relative--late',
                )}
              >
                {eta.relative}
              </span>
            ) : null}
          </dd>
        </div>
        <div class="fact">
          <dt>Priority</dt>
          <dd>
            <span class={cx('priority', `priority--${shipment.priority}`)}>
              <span class="priority__bar" aria-hidden="true" />
              {PRIORITY_LABELS[shipment.priority]}
            </span>
          </dd>
        </div>
      </dl>

      {note ? (
        <p class="shipment-card__note">
          <Icon name="note" size={15} />
          <span>{note}</span>
        </p>
      ) : null}

      <div class="shipment-card__foot">
        <label class="select-field">
          <span class="visually-hidden">{`Status for ${shipment.trackingNumber}`}</span>
          <select
            class="select"
            value={shipment.status}
            disabled={busy || deleting}
            onChange={(event) => {
              const next = STATUS_ORDER.find((status) => status === event.currentTarget.value);
              if (next) onStatusChange(shipment, next);
            }}
          >
            {STATUS_ORDER.map((status) => (
              <option key={status} value={status}>
                {STATUS_LABELS[status]}
              </option>
            ))}
          </select>
          <span class="select-field__chevron" aria-hidden="true">
            <Icon name="chevron-down" size={13} />
          </span>
        </label>
        <button
          type="button"
          class="btn btn--danger-ghost btn--sm"
          disabled={busy || deleting}
          onClick={() => onDelete(shipment)}
          aria-label={`Archive shipment ${shipment.trackingNumber} for ${shipment.recipient}`}
        >
          <Icon name="trash" size={14} />
          {deleting ? 'Archiving…' : 'Archive'}
        </button>
      </div>
    </li>
  );
}

function activityIcon(action: string): IconName {
  if (action === 'created') return 'box';
  if (action === 'deleted') return 'trash';
  if (action === 'eta_updated') return 'clock';
  if (action === 'picked_up') return 'truck';
  if (action === 'status_changed' || action === 'updated') return 'refresh';
  const known = STATUS_ORDER.find((status) => status === action);
  return known ? STATUS_ICONS[known] : 'bell';
}

function ActivityFeed({
  events,
  shipments,
}: {
  events: readonly ActivityEvent[];
  shipments: readonly Shipment[];
}) {
  const trackingById = useMemo(() => {
    const map = new Map<string, string>();
    for (const shipment of shipments) {
      map.set(shipment.id, shipment.trackingNumber);
    }
    return map;
  }, [shipments]);

  if (events.length === 0) {
    return (
      <EmptyState
        icon="bell"
        title="Nothing has moved yet"
        text="Status changes and new shipments will show up here as they happen."
        compact
      />
    );
  }

  return (
    <ul class="activity-feed">
      {events.map((event) => {
        const tracking = trackingById.get(event.shipmentId);
        return (
          <li key={event.id} class="activity">
            <span
              class={cx('activity__icon', `activity__icon--${event.action}`)}
              aria-hidden="true"
            >
              <Icon name={activityIcon(event.action)} size={16} />
            </span>
            <div class="activity__body">
              <p class="activity__message">{event.detail}</p>
              <p class="activity__meta">
                <span>{formatRelative(event.timestamp)}</span>
                {tracking ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span class="activity__tracking">{tracking}</span>
                  </>
                ) : null}
              </p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

interface FormValues {
  trackingNumber: string;
  carrier: string;
  recipient: string;
  origin: string;
  destination: string;
  eta: string;
  status: ShipmentStatus;
  priority: ShipmentPriority;
  note: string;
}

type FormErrors = Partial<Record<keyof FormValues, string>>;

const FIELD_ORDER: readonly (keyof FormValues)[] = [
  'trackingNumber',
  'carrier',
  'recipient',
  'origin',
  'destination',
];

const FIELD_IDS: Record<keyof FormValues, string> = {
  trackingNumber: 'new-shipment-tracking',
  carrier: 'new-shipment-carrier',
  recipient: 'new-shipment-recipient',
  origin: 'new-shipment-origin',
  destination: 'new-shipment-destination',
  eta: 'new-shipment-eta',
  status: 'new-shipment-status',
  priority: 'new-shipment-priority',
  note: 'new-shipment-note',
};

const MAX_FIELD_LENGTH = 200;
const MAX_NOTE_LENGTH = 600;

function validate(values: FormValues): FormErrors {
  const errors: FormErrors = {};
  if (!values.trackingNumber.trim()) {
    errors.trackingNumber = 'Enter the tracking number from the label.';
  } else if (values.trackingNumber.trim().length < 3) {
    errors.trackingNumber = 'Tracking numbers need at least 3 characters.';
  }
  if (!values.carrier.trim()) {
    errors.carrier = 'Enter or pick the carrier.';
  }
  if (!values.recipient.trim()) {
    errors.recipient = 'Say who this parcel is for.';
  }
  if (!values.origin.trim()) {
    errors.origin = 'Add where the parcel is coming from.';
  }
  if (!values.destination.trim()) {
    errors.destination = 'Add where the parcel is heading.';
  }
  if (values.eta.trim() && Number.isNaN(new Date(values.eta).getTime())) {
    errors.eta = 'That date could not be read. Pick a date and time again.';
  }
  if (values.note.length > MAX_NOTE_LENGTH) {
    errors.note = `Keep the note under ${MAX_NOTE_LENGTH} characters.`;
  }
  return errors;
}

function firstInvalidField(errors: FormErrors): keyof FormValues | null {
  for (const field of FIELD_ORDER) {
    if (errors[field]) return field;
  }
  if (errors.eta) return 'eta';
  if (errors.note) return 'note';
  return null;
}

function toCreateInput(values: FormValues): CreateShipmentInput {
  const etaDate = values.eta.trim() ? new Date(values.eta) : null;
  const etaValue = etaDate && !Number.isNaN(etaDate.getTime()) ? etaDate.toISOString() : null;
  return {
    trackingNumber: values.trackingNumber.trim(),
    carrier: values.carrier.trim(),
    recipient: values.recipient.trim(),
    origin: values.origin.trim(),
    destination: values.destination.trim(),
    status: values.status,
    priority: values.priority,
    eta: etaValue && isIsoDateString(etaValue) ? etaValue : null,
    note: values.note.trim(),
  };
}

function focusField(field: keyof FormValues): void {
  document.getElementById(FIELD_IDS[field])?.focus();
}

function ShipmentFormDialog({
  carriers,
  onClose,
  onSubmit,
}: {
  carriers: readonly string[];
  onClose: () => void;
  onSubmit: (input: CreateShipmentInput) => Promise<void>;
}) {
  const dialogRef = useRef<HTMLFormElement | null>(null);
  const [values, setValues] = useState<FormValues>({
    trackingNumber: '',
    carrier: '',
    recipient: '',
    origin: '',
    destination: '',
    eta: '',
    status: 'in_transit',
    priority: 'standard',
    note: '',
  });
  const [errors, setErrors] = useState<FormErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function clearFieldError(key: keyof FormValues): void {
    setErrors((current) => {
      if (current[key] === undefined) return current;
      const next: FormErrors = { ...current };
      next[key] = undefined;
      return next;
    });
  }

  function setField<K extends keyof FormValues>(key: K, value: FormValues[K]): void {
    setValues((current) => {
      const next: FormValues = { ...current };
      next[key] = value;
      return next;
    });
    clearFieldError(key);
    if (submitError) setSubmitError(null);
  }

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    focusField('trackingNumber');
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab' || !dialogRef.current) return;
      const focusable = dialogRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href]',
      );
      const first = focusable.item(0);
      const last = focusable.item(focusable.length - 1);
      if (first === null || last === null) return;
      if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      }
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  async function submit(): Promise<void> {
    setSubmitting(true);
    setSubmitError(null);
    try {
      await onSubmit(toCreateInput(values));
      onClose();
    } catch (error) {
      setSubmitError(describeError(error));
    } finally {
      setSubmitting(false);
    }
  }

  function handleSubmit(event: Event): void {
    event.preventDefault();
    const nextErrors = validate(values);
    const firstInvalid = firstInvalidField(nextErrors);
    if (firstInvalid) {
      setErrors(nextErrors);
      setSubmitError(null);
      focusField(firstInvalid);
      return;
    }
    setErrors({});
    void submit();
  }

  const carrierListId = 'new-shipment-carrier-options';

  return (
    <div
      class="modal-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <form
        ref={dialogRef}
        class="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-shipment-title"
        noValidate
        onSubmit={handleSubmit}
      >
        <div class="modal__head">
          <div class="modal__heading">
            <h2 class="modal__title" id="new-shipment-title">
              Add a shipment
            </h2>
            <p class="modal__subtitle">Track something new heading to the household.</p>
          </div>
          <button
            type="button"
            class="btn btn--ghost btn--sm"
            onClick={onClose}
            aria-label="Close add shipment dialog"
          >
            <Icon name="close" size={15} />
          </button>
        </div>

        <div class="modal__body">
          {submitError ? (
            <p class="banner banner--error banner__text modal__form-error" role="alert">
              {submitError}
            </p>
          ) : null}

          <div class="field">
            <label class="field__label" for={FIELD_IDS.trackingNumber}>
              Tracking number{' '}
              <span class="field__required" aria-hidden="true">
                *
              </span>
            </label>
            <input
              id={FIELD_IDS.trackingNumber}
              class="field__control"
              type="text"
              value={values.trackingNumber}
              required
              maxLength={MAX_FIELD_LENGTH}
              aria-required="true"
              aria-invalid={errors.trackingNumber ? 'true' : undefined}
              aria-describedby={errors.trackingNumber ? 'new-shipment-tracking-error' : undefined}
              placeholder="SP-0000-0000"
              autoComplete="off"
              onInput={(event) => setField('trackingNumber', event.currentTarget.value)}
            />
            {errors.trackingNumber ? (
              <p class="field__error" id="new-shipment-tracking-error">
                {errors.trackingNumber}
              </p>
            ) : null}
          </div>

          <div class="field">
            <label class="field__label" for={FIELD_IDS.carrier}>
              Carrier{' '}
              <span class="field__required" aria-hidden="true">
                *
              </span>
            </label>
            <input
              id={FIELD_IDS.carrier}
              class="field__control"
              type="text"
              value={values.carrier}
              required
              maxLength={MAX_FIELD_LENGTH}
              aria-required="true"
              aria-invalid={errors.carrier ? 'true' : undefined}
              aria-describedby={errors.carrier ? 'new-shipment-carrier-error' : undefined}
              placeholder="SwiftPost, DHL, …"
              autoComplete="off"
              list={carrierListId}
              onInput={(event) => setField('carrier', event.currentTarget.value)}
            />
            <datalist id={carrierListId}>
              {carriers.map((carrier) => (
                <option key={carrier} value={carrier} />
              ))}
            </datalist>
            {errors.carrier ? (
              <p class="field__error" id="new-shipment-carrier-error">
                {errors.carrier}
              </p>
            ) : null}
          </div>

          <div class="field">
            <label class="field__label" for={FIELD_IDS.recipient}>
              Recipient{' '}
              <span class="field__required" aria-hidden="true">
                *
              </span>
            </label>
            <input
              id={FIELD_IDS.recipient}
              class="field__control"
              type="text"
              value={values.recipient}
              required
              maxLength={MAX_FIELD_LENGTH}
              aria-required="true"
              aria-invalid={errors.recipient ? 'true' : undefined}
              aria-describedby={errors.recipient ? 'new-shipment-recipient-error' : undefined}
              placeholder="Who is it for?"
              autoComplete="off"
              onInput={(event) => setField('recipient', event.currentTarget.value)}
            />
            {errors.recipient ? (
              <p class="field__error" id="new-shipment-recipient-error">
                {errors.recipient}
              </p>
            ) : null}
          </div>

          <div class="field">
            <label class="field__label" for={FIELD_IDS.eta}>
              Expected arrival
            </label>
            <input
              id={FIELD_IDS.eta}
              class="field__control"
              type="datetime-local"
              value={values.eta}
              aria-invalid={errors.eta ? 'true' : undefined}
              aria-describedby={errors.eta ? 'new-shipment-eta-error' : undefined}
              onInput={(event) => setField('eta', event.currentTarget.value)}
            />
            <p class="field__hint">Optional — leave blank if the carrier has not said yet.</p>
            {errors.eta ? (
              <p class="field__error" id="new-shipment-eta-error">
                {errors.eta}
              </p>
            ) : null}
          </div>

          <div class="field">
            <label class="field__label" for={FIELD_IDS.origin}>
              From{' '}
              <span class="field__required" aria-hidden="true">
                *
              </span>
            </label>
            <input
              id={FIELD_IDS.origin}
              class="field__control"
              type="text"
              value={values.origin}
              required
              maxLength={MAX_FIELD_LENGTH}
              aria-required="true"
              aria-invalid={errors.origin ? 'true' : undefined}
              aria-describedby={errors.origin ? 'new-shipment-origin-error' : undefined}
              placeholder="City or hub"
              autoComplete="off"
              onInput={(event) => setField('origin', event.currentTarget.value)}
            />
            {errors.origin ? (
              <p class="field__error" id="new-shipment-origin-error">
                {errors.origin}
              </p>
            ) : null}
          </div>

          <div class="field">
            <label class="field__label" for={FIELD_IDS.destination}>
              To{' '}
              <span class="field__required" aria-hidden="true">
                *
              </span>
            </label>
            <input
              id={FIELD_IDS.destination}
              class="field__control"
              type="text"
              value={values.destination}
              required
              maxLength={MAX_FIELD_LENGTH}
              aria-required="true"
              aria-invalid={errors.destination ? 'true' : undefined}
              aria-describedby={errors.destination ? 'new-shipment-destination-error' : undefined}
              placeholder="Home, neighbour, pickup point…"
              autoComplete="off"
              onInput={(event) => setField('destination', event.currentTarget.value)}
            />
            {errors.destination ? (
              <p class="field__error" id="new-shipment-destination-error">
                {errors.destination}
              </p>
            ) : null}
          </div>

          <div class="field">
            <label class="field__label" for={FIELD_IDS.priority}>
              Priority
            </label>
            <select
              id={FIELD_IDS.priority}
              class="field__control"
              value={values.priority}
              onChange={(event) => {
                const next = PRIORITY_ORDER.find(
                  (priority) => priority === event.currentTarget.value,
                );
                if (next) setField('priority', next);
              }}
            >
              {PRIORITY_ORDER.map((priority) => (
                <option key={priority} value={priority}>
                  {`${PRIORITY_LABELS[priority]} — ${PRIORITY_HINTS[priority]}`}
                </option>
              ))}
            </select>
          </div>

          <div class="field">
            <label class="field__label" for={FIELD_IDS.status}>
              Current status
            </label>
            <select
              id={FIELD_IDS.status}
              class="field__control"
              value={values.status}
              onChange={(event) => {
                const next = STATUS_ORDER.find((status) => status === event.currentTarget.value);
                if (next) setField('status', next);
              }}
            >
              {STATUS_ORDER.map((status) => (
                <option key={status} value={status}>
                  {STATUS_LABELS[status]}
                </option>
              ))}
            </select>
          </div>

          <div class="field field--wide">
            <label class="field__label" for={FIELD_IDS.note}>
              Note
            </label>
            <textarea
              id={FIELD_IDS.note}
              class="field__control"
              value={values.note}
              maxLength={MAX_NOTE_LENGTH}
              aria-invalid={errors.note ? 'true' : undefined}
              aria-describedby={errors.note ? 'new-shipment-note-error' : undefined}
              placeholder="Leave with the neighbour, gate code, fragile…"
              onInput={(event) => setField('note', event.currentTarget.value)}
            />
            {errors.note ? (
              <p class="field__error" id="new-shipment-note-error">
                {errors.note}
              </p>
            ) : null}
          </div>
        </div>

        <div class="modal__foot">
          <button type="button" class="btn btn--ghost" onClick={onClose} disabled={submitting}>
            Cancel
          </button>
          <button type="submit" class="btn btn--primary" disabled={submitting}>
            {submitting ? 'Adding…' : 'Add shipment'}
          </button>
        </div>
      </form>
    </div>
  );
}

export default function App() {
  const [dashboard, setDashboard] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [busyShipmentId, setBusyShipmentId] = useState<string | null>(null);
  const [deletingShipmentId, setDeletingShipmentId] = useState<string | null>(null);
  const [isCreateOpen, setCreateOpen] = useState(false);
  const openCreate = useCallback(() => setCreateOpen(true), []);
  const closeCreate = useCallback(() => setCreateOpen(false), []);

  const loadDashboard = useCallback(
    async (signal?: AbortSignal, options?: { background?: boolean }): Promise<void> => {
      const background = options?.background === true;
      if (background) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setLoadError(null);
      try {
        const payload = await fetchDashboard(signal);
        setDashboard(payload);
      } catch (error) {
        if (isAbortError(error)) return;
        setLoadError(describeError(error));
      } finally {
        if (background) {
          setRefreshing(false);
        } else {
          setLoading(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadDashboard(controller.signal);
    return () => controller.abort();
  }, [loadDashboard]);

  const shipments: readonly Shipment[] = dashboard ? dashboard.shipments : EMPTY_SHIPMENTS;
  const activity: readonly ActivityEvent[] = dashboard ? dashboard.activity : EMPTY_ACTIVITY;

  const statusCounts = useMemo(() => {
    const counts: Record<ShipmentStatus, number> = {
      in_transit: 0,
      out_for_delivery: 0,
      delivered: 0,
      delayed: 0,
      exception: 0,
    };
    for (const shipment of shipments) {
      counts[shipment.status] += 1;
    }
    return counts;
  }, [shipments]);

  const metrics = useMemo(() => {
    const now = new Date();
    let active = 0;
    let arrivingToday = 0;
    let attention = 0;
    let delivered = 0;
    for (const shipment of shipments) {
      if (shipment.status === 'delivered') {
        delivered += 1;
        continue;
      }
      active += 1;
      if (shipment.status === 'delayed' || shipment.status === 'exception') {
        attention += 1;
      }
      const eta = parseDate(shipment.eta);
      if (eta && isSameDay(eta, now)) {
        arrivingToday += 1;
      }
    }
    return { active, arrivingToday, attention, delivered };
  }, [shipments]);

  const visibleShipments = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return shipments
      .filter((shipment) => statusFilter === 'all' || shipment.status === statusFilter)
      .filter((shipment) => (needle ? searchText(shipment).includes(needle) : true))
      .slice()
      .sort(compareShipments);
  }, [shipments, statusFilter, query]);

  const carrierOptions = useMemo(() => {
    const names = new Set<string>(CARRIER_SUGGESTIONS);
    for (const shipment of shipments) {
      if (shipment.carrier.trim()) names.add(shipment.carrier.trim());
    }
    return Array.from(names).sort((left, right) => left.localeCompare(right));
  }, [shipments]);

  const hasFilters = query.trim().length > 0 || statusFilter !== 'all';

  const handleStatusChange = useCallback(
    (shipment: Shipment, status: ShipmentStatus): void => {
      if (status === shipment.status) return;
      setBusyShipmentId(shipment.id);
      setActionError(null);
      void (async () => {
        try {
          const updated = await updateShipment(shipment.id, { status });
          setDashboard((current) =>
            current
              ? {
                  ...current,
                  shipments: current.shipments.map((item) =>
                    item.id === updated.id ? updated : item,
                  ),
                }
              : current,
          );
          await loadDashboard(undefined, { background: true });
        } catch (error) {
          setActionError(describeError(error));
          if (error instanceof ApiError && error.status === 404) {
            await loadDashboard(undefined, { background: true });
          }
        } finally {
          setBusyShipmentId(null);
        }
      })();
    },
    [loadDashboard],
  );

  const handleDelete = useCallback(
    (shipment: Shipment): void => {
      const confirmed = window.confirm(
        `Archive shipment ${shipment.trackingNumber} for ${shipment.recipient}? This removes it from the dashboard.`,
      );
      if (!confirmed) return;
      setDeletingShipmentId(shipment.id);
      setActionError(null);
      void (async () => {
        try {
          await deleteShipment(shipment.id);
          await loadDashboard(undefined, { background: true });
        } catch (error) {
          setActionError(describeError(error));
        } finally {
          setDeletingShipmentId(null);
        }
      })();
    },
    [loadDashboard],
  );

  const handleCreate = useCallback(
    async (input: CreateShipmentInput): Promise<void> => {
      const created = await createShipment(input);
      setDashboard((current) =>
        current ? { ...current, shipments: [created, ...current.shipments] } : current,
      );
      await loadDashboard(undefined, { background: true });
    },
    [loadDashboard],
  );

  const countFor = (filter: StatusFilter): number =>
    filter === 'all' ? shipments.length : statusCounts[filter];

  let shipmentsContent: ComponentChildren;
  if (loading && !dashboard) {
    shipmentsContent = <LoadingGrid />;
  } else if (loadError && !dashboard) {
    shipmentsContent = (
      <EmptyState
        icon="alert"
        title="The dashboard is out of reach"
        text={loadError}
        action={{ label: 'Try again', onClick: () => void loadDashboard() }}
      />
    );
  } else if (shipments.length === 0) {
    shipmentsContent = (
      <EmptyState
        icon="inbox"
        title="No parcels in flight"
        text="Add the first shipment and Parcel Pilot will keep an eye on it for you."
        tone="mint"
        action={{ label: 'Add shipment', onClick: openCreate }}
      />
    );
  } else if (visibleShipments.length === 0) {
    shipmentsContent = (
      <EmptyState
        icon="filter"
        title="Nothing matches those filters"
        text="Try another status or clear the search to see every parcel again."
        action={{
          label: 'Clear filters',
          onClick: () => {
            setQuery('');
            setStatusFilter('all');
          },
        }}
      />
    );
  } else {
    shipmentsContent = (
      <ul class="shipment-grid">
        {visibleShipments.map((shipment) => (
          <ShipmentCard
            key={shipment.id}
            shipment={shipment}
            busy={busyShipmentId === shipment.id}
            deleting={deletingShipmentId === shipment.id}
            onStatusChange={handleStatusChange}
            onDelete={handleDelete}
          />
        ))}
      </ul>
    );
  }

  return (
    <div class="app-shell">
      <a class="skip-link" href="#main">
        Skip to shipments
      </a>

      <header class="topbar">
        <div class="brand">
          <span class="brand__mark" aria-hidden="true">
            <Icon name="box" size={24} />
          </span>
          <div class="brand__text">
            <h1 class="brand__title">Parcel Pilot</h1>
            <p class="brand__tagline">Household delivery control</p>
          </div>
        </div>
        <div class="topbar__actions">
          <span class="topbar__updated">
            <span class="pulse-dot" aria-hidden="true" />
            {dashboard
              ? `Updated ${formatTime(dashboard.generatedAt)}`
              : loading
                ? 'Loading dashboard…'
                : 'Not connected'}
          </span>
          <button
            type="button"
            class="btn btn--ghost"
            onClick={() => void loadDashboard()}
            disabled={loading || refreshing}
          >
            <Icon name="refresh" size={15} />
            {refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
          <button type="button" class="btn btn--primary" onClick={openCreate}>
            <Icon name="plus" size={16} />
            Add shipment
          </button>
        </div>
      </header>

      <section aria-labelledby="summary-heading">
        <h2 class="visually-hidden" id="summary-heading">
          Delivery summary
        </h2>
        <ul class="metrics__grid">
          <MetricCard
            label="Active deliveries"
            value={metrics.active}
            hint="Still moving or waiting"
            tone="blue"
            icon="truck"
          />
          <MetricCard
            label="Arriving today"
            value={metrics.arrivingToday}
            hint="Expected before midnight"
            tone="mint"
            icon="home"
          />
          <MetricCard
            label="Needs attention"
            value={metrics.attention}
            hint="Delayed or exception"
            tone="amber"
            icon="alert"
          />
          <MetricCard
            label="Delivered"
            value={metrics.delivered}
            hint="Signed off and stored"
            tone="coral"
            icon="check"
          />
        </ul>
      </section>

      <section class="toolbar" aria-label="Find shipments">
        <div class="search">
          <label class="visually-hidden" for="shipment-search">
            Search shipments
          </label>
          <Icon name="search" size={17} class="search__icon" />
          <input
            id="shipment-search"
            class="search__input"
            type="search"
            value={query}
            placeholder="Search tracking number, recipient, carrier, or location"
            onInput={(event) => setQuery(event.currentTarget.value)}
          />
          {query ? (
            <button
              type="button"
              class="search__clear"
              onClick={() => setQuery('')}
              aria-label="Clear search"
            >
              <Icon name="close" size={13} />
            </button>
          ) : null}
        </div>
        <div class="chips" role="group" aria-label="Filter shipments by status">
          {STATUS_FILTERS.map((filter) => {
            const active = statusFilter === filter.value;
            return (
              <button
                key={filter.value}
                type="button"
                class={cx(
                  'chip',
                  filter.value !== 'all' && `chip--${filter.value}`,
                  active && 'chip--active',
                )}
                aria-pressed={active}
                onClick={() => setStatusFilter(filter.value)}
              >
                {filter.value !== 'all' ? <span class="chip__dot" aria-hidden="true" /> : null}
                {filter.label}
                <span class="chip__count">{countFor(filter.value)}</span>
              </button>
            );
          })}
        </div>
      </section>

      {loadError && dashboard ? (
        <div class="banner banner--error" role="alert">
          <Icon name="alert" size={18} class="banner__icon" />
          <div class="banner__body">
            <p class="banner__title">Could not refresh the dashboard</p>
            <p class="banner__text">{loadError}</p>
          </div>
          <button
            type="button"
            class="btn btn--ghost btn--sm banner__action"
            onClick={() => void loadDashboard()}
          >
            Retry
          </button>
        </div>
      ) : null}

      {actionError ? (
        <div class="banner banner--error" role="alert">
          <Icon name="alert" size={18} class="banner__icon" />
          <div class="banner__body">
            <p class="banner__title">That change did not go through</p>
            <p class="banner__text">{actionError}</p>
          </div>
          <button
            type="button"
            class="btn btn--ghost btn--sm banner__action"
            onClick={() => setActionError(null)}
          >
            Dismiss
          </button>
        </div>
      ) : null}

      <main class="layout" id="main">
        <section class="panel" aria-labelledby="shipments-heading" aria-busy={loading}>
          <div class="panel__head">
            <h2 class="panel__title" id="shipments-heading">
              Shipments
            </h2>
            <span class="panel__meta" aria-live="polite">
              {visibleShipments.length} of {shipments.length}
              {hasFilters ? ' shown' : ''}
            </span>
          </div>
          {shipmentsContent}
        </section>

        <aside class="panel panel--activity" aria-labelledby="activity-heading">
          <div class="panel__head">
            <h2 class="panel__title" id="activity-heading">
              Activity
            </h2>
            <span class="panel__meta">{activity.length} events</span>
          </div>
          <ActivityFeed events={activity} shipments={shipments} />
        </aside>
      </main>

      <footer class="footer">
        <span>Seeded local data — nothing leaves this machine.</span>
        <span>
          {dashboard ? `Snapshot ${formatDateTime(dashboard.generatedAt)}` : 'Parcel Pilot'}
        </span>
      </footer>

      {isCreateOpen ? (
        <ShipmentFormDialog
          carriers={carrierOptions}
          onClose={closeCreate}
          onSubmit={handleCreate}
        />
      ) : null}
    </div>
  );
}
