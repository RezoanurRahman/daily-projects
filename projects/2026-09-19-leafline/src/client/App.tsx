import {
  For,
  Show,
  createEffect,
  createMemo,
  createSignal,
  on,
  onCleanup,
  onMount,
} from 'solid-js';
import type {
  Activity,
  CareType,
  CreatePlantInput,
  HealthStatus,
  Overview,
  PlantView,
} from '../shared/types';

import {
  ApiError,
  createPlant as createPlantRequest,
  deletePlant as deletePlantRequest,
  getActivity,
  getOverview,
  getPlants,
  logCare as logCareRequest,
} from './api';

type View = 'overview' | 'collection';
type ToastKind = 'success' | 'error';
type CareState = 'due' | 'soon' | 'on-track';

interface Toast {
  kind: ToastKind;
  message: string;
}

const ICONS = {
  leaf: ['M4.5 19.5C4.5 11 11 4.5 19.5 4.5c0 8.5-6.5 15-15 15Z', 'M4.5 19.5C8.5 15 12.5 11 17 7.5'],
  grid: [
    'M4 6.5A2.5 2.5 0 0 1 6.5 4h2A2.5 2.5 0 0 1 11 6.5v2A2.5 2.5 0 0 1 8.5 11h-2A2.5 2.5 0 0 1 4 8.5v-2Z',
    'M13 6.5A2.5 2.5 0 0 1 15.5 4h2A2.5 2.5 0 0 1 20 6.5v2A2.5 2.5 0 0 1 17.5 11h-2A2.5 2.5 0 0 1 13 8.5v-2Z',
    'M4 15.5A2.5 2.5 0 0 1 6.5 13h2A2.5 2.5 0 0 1 11 15.5v2A2.5 2.5 0 0 1 8.5 20h-2A2.5 2.5 0 0 1 4 17.5v-2Z',
    'M13 15.5A2.5 2.5 0 0 1 15.5 13h2a2.5 2.5 0 0 1 2.5 2.5v2a2.5 2.5 0 0 1-2.5 2.5h-2a2.5 2.5 0 0 1-2.5-2.5v-2Z',
  ],
  sprout: [
    'M12 21v-7.5',
    'M12 13.5C12 10 9.5 7.5 6 7.5c0 3.5 2.5 6 6 6Z',
    'M12 11c0-2.8 2.2-5 5-5 0 2.8-2.2 5-5 5Z',
    'M8 21h8',
  ],
  droplet: ['M12 3.5 6.8 9.2a7.2 7.2 0 1 0 10.4 0L12 3.5Z'],
  mist: [
    'M9 21h6a1 1 0 0 0 1-1V9H8v11a1 1 0 0 0 1 1Z',
    'M9 9V6.5h6V9',
    'M10.2 6.5V4.2h3.6v2.3',
    'M4 12h2.4',
    'M4 16h2.4',
    'M17.6 12H20',
    'M17.6 16H20',
  ],
  fertilize: [
    'M7.6 8.5h8.8l.9 11a1.5 1.5 0 0 1-1.5 1.5H8.2a1.5 1.5 0 0 1-1.5-1.5l.9-11Z',
    'M7.6 8.5 9.4 3h5.2l1.8 5.5',
    'M12 12.5v5',
    'M9.6 15h4.8',
  ],
  prune: [
    'M6.5 4.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z',
    'M6.5 14.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z',
    'M8.9 9.6 19 19',
    'M19 5 8.9 14.4',
  ],
  search: ['M11 4.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13Z', 'M15.9 15.9 20.5 20.5'],
  plus: ['M12 5v14', 'M5 12h14'],
  trash: [
    'M4.5 7h15',
    'M9.5 7V4.5h5V7',
    'M6.6 7l.8 12.1a1.5 1.5 0 0 0 1.5 1.4h6.2a1.5 1.5 0 0 0 1.5-1.4L17.4 7',
    'M10.4 11v6.2',
    'M13.6 11v6.2',
  ],
  close: ['M6 6l12 12', 'M18 6 6 18'],
  refresh: [
    'M4.5 12a7.5 7.5 0 0 1 12.7-5.3',
    'M20.4 4.8v4.5h-4.5',
    'M19.5 12a7.5 7.5 0 0 1-12.7 5.3',
    'M3.6 19.2v-4.5h4.5',
  ],
  alert: ['M12 4.5 2.9 20h18.2L12 4.5Z', 'M12 10v4.4', 'M12 17.2v.1'],
  pin: [
    'M12 21c4.3-4.1 6.5-7.7 6.5-10.8a6.5 6.5 0 1 0-13 0C5.5 13.3 7.7 16.9 12 21Z',
    'M12 12.6a2.4 2.4 0 1 0 0-4.8 2.4 2.4 0 0 0 0 4.8Z',
  ],
  sun: [
    'M12 16.4a4.4 4.4 0 1 0 0-8.8 4.4 4.4 0 0 0 0 8.8Z',
    'M12 2.8v2.4',
    'M12 18.8v2.4',
    'M2.8 12h2.4',
    'M18.8 12h2.4',
    'M5.4 5.4 7.1 7.1',
    'M16.9 16.9l1.7 1.7',
    'M18.6 5.4l-1.7 1.7',
    'M7.1 16.9l-1.7 1.7',
  ],
  calendar: [
    'M5 5.5h14A1.5 1.5 0 0 1 20.5 7v12a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19V7A1.5 1.5 0 0 1 5 5.5Z',
    'M3.5 10h17',
    'M8 3.5v4',
    'M16 3.5v4',
  ],
  check: ['M5 12.6 10 17.5 19 6.6'],
  clock: ['M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17Z', 'M12 7.6V12l3.1 2'],
} as const;

type IconName = keyof typeof ICONS;

function Icon(props: { name: IconName; size?: number }) {
  return (
    <svg
      width={props.size ?? 18}
      height={props.size ?? 18}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.7"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      {ICONS[props.name].map((path) => (
        <path d={path} />
      ))}
    </svg>
  );
}

const DATE_FORMAT = new Intl.DateTimeFormat(undefined, {
  weekday: 'long',
  month: 'long',
  day: 'numeric',
});

const SHORT_DATE_FORMAT = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
});

const LIGHT_OPTIONS = [
  'Bright indirect',
  'Direct sun',
  'Medium light',
  'Low light',
  'Shade tolerant',
];

const CARE_STATE_LABELS: Record<CareState, string> = {
  due: 'Due now',
  soon: 'Due soon',
  'on-track': 'On track',
};

const HEALTH_LABELS: Record<string, string> = {
  thriving: 'Thriving',
  watch: 'Watch',
  'needs-care': 'Needs care',
};

const CARE_TYPES: ReadonlyArray<{
  type: CareType;
  label: string;
  icon: IconName;
}> = [
  { type: 'water', label: 'Water', icon: 'droplet' },
  { type: 'mist', label: 'Mist', icon: 'mist' },
  { type: 'fertilize', label: 'Feed', icon: 'fertilize' },
  { type: 'prune', label: 'Prune', icon: 'prune' },
];

const DAY_MS = 86_400_000;

function toDate(value: string | number | null | undefined): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function daysUntil(plant: PlantView): number | null {
  const explicit = Number(plant.daysUntilWatering);
  if (Number.isFinite(explicit)) return Math.trunc(explicit);

  const target = toDate(plant.nextWatering);
  if (!target) return null;

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const due = new Date(target);
  due.setHours(0, 0, 0, 0);
  return Math.round((due.getTime() - today.getTime()) / DAY_MS);
}

function careStateOf(plant: PlantView): CareState {
  const declared = String(plant.careState ?? '');
  if (declared === 'due' || declared === 'soon' || declared === 'on-track') return declared;

  const days = daysUntil(plant);
  if (days === null) return 'on-track';
  if (days <= 0) return 'due';
  return days <= 3 ? 'soon' : 'on-track';
}

function nextWateringLabel(plant: PlantView): string {
  const days = daysUntil(plant);
  if (days === null) return 'No schedule yet';
  if (days < -1) return `${Math.abs(days)} days overdue`;
  if (days === -1) return 'Overdue by a day';
  if (days === 0) return 'Due today';
  if (days === 1) return 'Due tomorrow';
  return `Due in ${days} days`;
}

function cadenceDays(plant: PlantView): number {
  const value = Number(plant.waterEvery);
  return Number.isFinite(value) && value > 0 ? Math.round(value) : 7;
}

function healthKey(health: HealthStatus): string {
  const normalized = String(health)
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-');
  if (normalized === 'thriving') return 'thriving';
  if (normalized === 'needs-care' || normalized === 'needscare') return 'needs-care';
  return 'watch';
}

function healthLabel(health: HealthStatus): string {
  return HEALTH_LABELS[healthKey(health)] ?? 'Watch';
}

function careMeta(type: CareType): { label: string; icon: IconName } {
  return (
    CARE_TYPES.find((entry) => entry.type === type) ?? {
      label: 'Care',
      icon: 'leaf',
    }
  );
}

function activityLabel(type: CareType): string {
  switch (type) {
    case 'water':
      return 'Watered';
    case 'mist':
      return 'Misted';
    case 'fertilize':
      return 'Fed';
    case 'prune':
      return 'Pruned';
    default:
      return 'Cared for';
  }
}

function relativeTime(value: string | number, nowMs: number): string {
  const date = toDate(value);
  if (!date) return 'just now';

  const minutes = Math.round((nowMs - date.getTime()) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;

  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;

  const days = Math.round(hours / 24);
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  return SHORT_DATE_FORMAT.format(date);
}

function seasonFor(month: number): string {
  if (month === 11 || month <= 1) return 'winter';
  if (month <= 4) return 'spring';
  if (month <= 7) return 'summer';
  return 'autumn';
}

function greetingFor(hour: number): string {
  if (hour < 5) return 'Good night';
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

function plural(count: number, singular: string, pluralForm?: string): string {
  if (count === 1) return singular;
  return pluralForm ?? `${singular}s`;
}

function initialOf(name: string): string {
  const trimmed = name.trim();
  return trimmed ? trimmed.charAt(0).toUpperCase() : '?';
}

function preview(text: string, limit = 120): string {
  const clean = text.trim();
  return clean.length > limit ? `${clean.slice(0, limit - 1).trimEnd()}…` : clean;
}

function paletteClass(index: number): string {
  return `plant-${index % 6}`;
}

function byUrgency(a: PlantView, b: PlantView): number {
  return (daysUntil(a) ?? 999) - (daysUntil(b) ?? 999);
}

function StatCard(props: { icon: IconName; label: string; value: number; meta: string }) {
  return (
    <article class="stat-card">
      <span class="stat-icon" aria-hidden="true">
        <Icon name={props.icon} size={20} />
      </span>
      <p class="stat-value">{props.value}</p>
      <p class="stat-label">{props.label}</p>
      <p class="stat-meta">{props.meta}</p>
    </article>
  );
}

function QueueItem(props: {
  plant: PlantView;
  index: number;
  pending: boolean;
  onWater: (plant: PlantView) => void;
}) {
  const state = () => careStateOf(props.plant);

  return (
    <li class="queue-item">
      <div class="plant-mini">
        <span
          class="plant-avatar"
          classList={{ [paletteClass(props.index)]: true }}
          aria-hidden="true"
        >
          {initialOf(props.plant.name)}
        </span>
        <div class="plant-info">
          <p class="plant-name">{props.plant.name}</p>
          <p class="plant-species">{props.plant.species}</p>
        </div>
      </div>

      <div class="queue-detail">
        <span>{props.plant.location}</span>
        <span>{nextWateringLabel(props.plant)}</span>
        <span class="tag">{healthLabel(props.plant.health)}</span>
      </div>

      <span
        class="care-tag"
        classList={{
          due: state() === 'due',
          soon: state() === 'soon',
          'on-track': state() === 'on-track',
        }}
      >
        {CARE_STATE_LABELS[state()]}
      </span>

      <button
        class="queue-action"
        type="button"
        disabled={props.pending}
        aria-busy={props.pending}
        aria-label={`Water ${props.plant.name}`}
        onClick={() => props.onWater(props.plant)}
      >
        <Show when={props.pending} fallback={<Icon name="droplet" size={15} />}>
          <span class="spinner" aria-hidden="true" />
        </Show>
        <span>Water</span>
      </button>
    </li>
  );
}

function ActivityItem(props: { entry: Activity; nowMs: number }) {
  const meta = () => careMeta(props.entry.type);

  return (
    <li class="activity-item">
      <span class="activity-dot" aria-hidden="true" />
      <div class="activity-copy">
        <p>
          <Icon name={meta().icon} size={14} /> <strong>{activityLabel(props.entry.type)}</strong>{' '}
          {props.entry.plantName}
        </p>
        <Show when={props.entry.note}>
          <p>{props.entry.note}</p>
        </Show>
      </div>
      <time class="activity-time" datetime={props.entry.occurredAt}>
        {relativeTime(props.entry.occurredAt, props.nowMs)}
      </time>
    </li>
  );
}

function CareDialog(props: {
  plant: PlantView;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onSubmit: (type: CareType, note: string) => void;
}) {
  const [type, setType] = createSignal<CareType>('water');
  const [note, setNote] = createSignal('');

  onMount(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') props.onCancel();
    };
    document.addEventListener('keydown', handleKeyDown);
    onCleanup(() => document.removeEventListener('keydown', handleKeyDown));
  });

  return (
    <div
      class="modal-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) props.onCancel();
      }}
    >
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="care-dialog-title">
        <div class="modal-header">
          <div>
            <h2 class="modal-title" id="care-dialog-title">
              Log care for {props.plant.name}
            </h2>
            <p class="page-subtitle">
              Water, mist, feed, or prune — then add a note worth remembering.
            </p>
          </div>
          <button
            class="close-button"
            type="button"
            aria-label="Close dialog"
            onClick={() => props.onCancel()}
          >
            <Icon name="close" size={18} />
          </button>
        </div>

        <div class="field">
          <span class="field-label" id="care-type-label">
            Care type
          </span>
          <div class="plant-tags" role="radiogroup" aria-labelledby="care-type-label">
            <For each={CARE_TYPES}>
              {(entry) => (
                <button
                  class="button"
                  classList={{ secondary: type() === entry.type, ghost: type() !== entry.type }}
                  type="button"
                  role="radio"
                  aria-checked={type() === entry.type}
                  disabled={props.busy}
                  ref={
                    entry.type === 'water'
                      ? (element) => window.setTimeout(() => element.focus(), 20)
                      : undefined
                  }
                  onClick={() => setType(entry.type)}
                >
                  <Icon name={entry.icon} size={15} />
                  <span>{entry.label}</span>
                </button>
              )}
            </For>
          </div>
        </div>

        <div class="field">
          <label class="field-label" for="care-note">
            Note
          </label>
          <textarea
            class="textarea"
            id="care-note"
            rows="3"
            placeholder="Optional — how does the plant look?"
            value={note()}
            disabled={props.busy}
            onInput={(event) => setNote(event.currentTarget.value)}
          />
        </div>

        <Show when={props.error}>
          <p class="field-hint" role="alert">
            {props.error}
          </p>
        </Show>

        <div class="form-actions">
          <button
            class="button ghost"
            type="button"
            disabled={props.busy}
            onClick={() => props.onCancel()}
          >
            Cancel
          </button>
          <button
            class="button primary"
            type="button"
            disabled={props.busy}
            aria-busy={props.busy}
            onClick={() => props.onSubmit(type(), note().trim())}
          >
            <Show when={props.busy} fallback={<Icon name={careMeta(type()).icon} size={16} />}>
              <span class="spinner" aria-hidden="true" />
            </Show>
            <span>{props.busy ? 'Saving…' : 'Log care'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

function PlantCard(props: {
  plant: PlantView;
  index: number;
  nowMs: number;
  pending: boolean;
  onWater: (plant: PlantView) => void;
  onCare: (plant: PlantView) => void;
  onDelete: (plant: PlantView) => void;
}) {
  const state = () => careStateOf(props.plant);

  return (
    <article class="plant-card">
      <div class="plant-art" classList={{ [paletteClass(props.index)]: true }} aria-hidden="true">
        <Icon name="leaf" size={72} />
      </div>

      <div class="plant-card-body">
        <div class="plant-card-top">
          <div>
            <h3 class="plant-name">{props.plant.name}</h3>
            <p class="plant-species">{props.plant.species}</p>
          </div>
          <span
            class="care-tag"
            classList={{
              due: state() === 'due',
              soon: state() === 'soon',
              'on-track': state() === 'on-track',
            }}
          >
            {CARE_STATE_LABELS[state()]}
          </span>
        </div>

        <div class="plant-meta">
          <span>
            <Icon name="pin" size={14} /> {props.plant.location}
          </span>
          <span>
            <Icon name="sun" size={14} /> {props.plant.light}
          </span>
          <span>
            <Icon name="calendar" size={14} /> {nextWateringLabel(props.plant)}
          </span>
        </div>

        <Show when={props.plant.notes}>
          <p>{preview(props.plant.notes)}</p>
        </Show>

        <div class="plant-tags">
          <span class="tag">{`Every ${cadenceDays(props.plant)} days`}</span>
          <span class="tag">{healthLabel(props.plant.health)}</span>
        </div>

        <div class="plant-footer">
          <span>
            {props.plant.lastWatered
              ? `Watered ${relativeTime(props.plant.lastWatered, props.nowMs)}`
              : 'Not watered yet'}
          </span>
          <div class="card-actions">
            <button
              class="button secondary"
              type="button"
              disabled={props.pending}
              aria-busy={props.pending}
              aria-label={`Water ${props.plant.name}`}
              onClick={() => props.onWater(props.plant)}
            >
              <Show when={props.pending} fallback={<Icon name="droplet" size={16} />}>
                <span class="spinner" aria-hidden="true" />
              </Show>
              <span>Water</span>
            </button>
            <button
              class="button ghost"
              type="button"
              disabled={props.pending}
              aria-label={`Log another kind of care for ${props.plant.name}`}
              onClick={() => props.onCare(props.plant)}
            >
              <Icon name="sprout" size={16} />
              <span>Care</span>
            </button>
            <button
              class="icon-button"
              type="button"
              aria-label={`Remove ${props.plant.name}`}
              title={`Remove ${props.plant.name}`}
              onClick={() => props.onDelete(props.plant)}
            >
              <Icon name="trash" size={17} />
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}

function AddPlantDialog(props: {
  submitting: boolean;
  error: string | null;
  onClose: () => void;
  onSubmit: (input: CreatePlantInput) => void;
}) {
  const [name, setName] = createSignal('');
  const [species, setSpecies] = createSignal('');
  const [location, setLocation] = createSignal('');
  const [light, setLight] = createSignal(LIGHT_OPTIONS[0] ?? 'Bright indirect');
  const [waterEvery, setWaterEvery] = createSignal('7');
  const [health, setHealth] = createSignal<HealthStatus>('thriving');
  const [notes, setNotes] = createSignal('');
  const [errors, setErrors] = createSignal<Record<string, string>>({});

  onMount(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') props.onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    onCleanup(() => document.removeEventListener('keydown', handleKeyDown));
  });

  function validate(): Record<string, string> {
    const found: Record<string, string> = {};
    if (!name().trim()) found.name = 'Give your plant a name.';
    if (!species().trim()) found.species = 'Add the species or variety.';
    if (!location().trim()) found.location = 'Where does this plant live?';

    const cadence = Number(waterEvery());
    if (!waterEvery().trim() || !Number.isFinite(cadence) || cadence < 1 || cadence > 60) {
      found.waterEvery = 'Choose a cadence between 1 and 60 days.';
    }
    return found;
  }

  function handleSubmit(event: SubmitEvent) {
    event.preventDefault();
    const found = validate();
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    props.onSubmit({
      name: name().trim(),
      species: species().trim(),
      location: location().trim(),
      light: light(),
      waterEvery: Math.round(Number(waterEvery())),
      health: health(),
      notes: notes().trim(),
    });
  }

  return (
    <div
      class="modal-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) props.onClose();
      }}
    >
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="add-plant-title">
        <div class="modal-header">
          <div>
            <h2 class="modal-title" id="add-plant-title">
              Add a plant
            </h2>
            <p class="page-subtitle">A few details and Leafline keeps the watering schedule.</p>
          </div>
          <button
            class="close-button"
            type="button"
            aria-label="Close dialog"
            onClick={() => props.onClose()}
          >
            <Icon name="close" size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate>
          <div class="form-grid">
            <div class="field">
              <label class="field-label" for="plant-name">
                Name
              </label>
              <input
                class="input"
                id="plant-name"
                name="name"
                type="text"
                placeholder="Monstera"
                value={name()}
                disabled={props.submitting}
                aria-invalid={Boolean(errors().name)}
                aria-describedby={errors().name ? 'plant-name-error' : undefined}
                ref={(element) => window.setTimeout(() => element.focus(), 20)}
                onInput={(event) => setName(event.currentTarget.value)}
              />
              <Show when={errors().name}>
                <p class="field-hint" id="plant-name-error">
                  {errors().name}
                </p>
              </Show>
            </div>

            <div class="field">
              <label class="field-label" for="plant-species">
                Species
              </label>
              <input
                class="input"
                id="plant-species"
                name="species"
                type="text"
                placeholder="Monstera deliciosa"
                value={species()}
                disabled={props.submitting}
                aria-invalid={Boolean(errors().species)}
                aria-describedby={errors().species ? 'plant-species-error' : undefined}
                onInput={(event) => setSpecies(event.currentTarget.value)}
              />
              <Show when={errors().species}>
                <p class="field-hint" id="plant-species-error">
                  {errors().species}
                </p>
              </Show>
            </div>

            <div class="field">
              <label class="field-label" for="plant-location">
                Location
              </label>
              <input
                class="input"
                id="plant-location"
                name="location"
                type="text"
                placeholder="Living room"
                value={location()}
                disabled={props.submitting}
                aria-invalid={Boolean(errors().location)}
                aria-describedby={errors().location ? 'plant-location-error' : undefined}
                onInput={(event) => setLocation(event.currentTarget.value)}
              />
              <Show when={errors().location}>
                <p class="field-hint" id="plant-location-error">
                  {errors().location}
                </p>
              </Show>
            </div>

            <div class="field">
              <label class="field-label" for="plant-light">
                Light
              </label>
              <select
                class="input"
                id="plant-light"
                name="light"
                value={light()}
                disabled={props.submitting}
                onChange={(event) => setLight(event.currentTarget.value)}
              >
                <For each={LIGHT_OPTIONS}>
                  {(option) => <option value={option}>{option}</option>}
                </For>
              </select>
            </div>

            <div class="field">
              <label class="field-label" for="plant-water-every">
                Watering cadence
              </label>
              <input
                class="input"
                id="plant-water-every"
                name="waterEvery"
                type="number"
                min="1"
                max="60"
                step="1"
                inputmode="numeric"
                value={waterEvery()}
                disabled={props.submitting}
                aria-invalid={Boolean(errors().waterEvery)}
                aria-describedby={
                  errors().waterEvery ? 'plant-water-every-error' : 'plant-water-every-hint'
                }
                onInput={(event) => setWaterEvery(event.currentTarget.value)}
              />
              <Show
                when={errors().waterEvery}
                fallback={
                  <p class="field-hint" id="plant-water-every-hint">
                    Days between waterings, from 1 to 60.
                  </p>
                }
              >
                <p class="field-hint" id="plant-water-every-error">
                  {errors().waterEvery}
                </p>
              </Show>
            </div>

            <div class="field">
              <label class="field-label" for="plant-health">
                Health
              </label>
              <select
                class="input"
                id="plant-health"
                name="health"
                value={health()}
                disabled={props.submitting}
                onChange={(event) => setHealth(event.currentTarget.value as HealthStatus)}
              >
                <option value="thriving">Thriving</option>
                <option value="watch">Watch</option>
                <option value="needs-care">Needs care</option>
              </select>
            </div>

            <div class="field">
              <label class="field-label" for="plant-notes">
                Notes
              </label>
              <textarea
                class="textarea"
                id="plant-notes"
                name="notes"
                rows="3"
                placeholder="Likes to dry out between waterings."
                value={notes()}
                disabled={props.submitting}
                onInput={(event) => setNotes(event.currentTarget.value)}
              />
            </div>
          </div>

          <Show when={props.error}>
            <p class="field-hint" role="alert">
              {props.error}
            </p>
          </Show>

          <div class="form-actions">
            <button
              class="button ghost"
              type="button"
              disabled={props.submitting}
              onClick={() => props.onClose()}
            >
              Cancel
            </button>
            <button
              class="button primary"
              type="submit"
              disabled={props.submitting}
              aria-busy={props.submitting}
            >
              <Show when={props.submitting} fallback={<Icon name="plus" size={16} />}>
                <span class="spinner" aria-hidden="true" />
              </Show>
              <span>{props.submitting ? 'Adding…' : 'Add plant'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function DeleteDialog(props: {
  plant: PlantView;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  onMount(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') props.onCancel();
    };
    document.addEventListener('keydown', handleKeyDown);
    onCleanup(() => document.removeEventListener('keydown', handleKeyDown));
  });

  return (
    <div
      class="modal-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) props.onCancel();
      }}
    >
      <div
        class="modal"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="delete-plant-title"
        aria-describedby="delete-plant-copy"
      >
        <div class="modal-header">
          <h2 class="modal-title" id="delete-plant-title">
            Remove {props.plant.name}?
          </h2>
          <button
            class="close-button"
            type="button"
            aria-label="Close dialog"
            onClick={() => props.onCancel()}
          >
            <Icon name="close" size={18} />
          </button>
        </div>

        <p id="delete-plant-copy">
          {props.plant.name} leaves your collection and its care history disappears from the
          dashboard. This cannot be undone.
        </p>

        <div class="form-actions">
          <button
            class="button ghost"
            type="button"
            disabled={props.busy}
            ref={(element) => window.setTimeout(() => element.focus(), 20)}
            onClick={() => props.onCancel()}
          >
            Keep plant
          </button>
          <button
            class="button danger"
            type="button"
            disabled={props.busy}
            aria-busy={props.busy}
            onClick={() => props.onConfirm()}
          >
            <Show when={props.busy} fallback={<Icon name="trash" size={16} />}>
              <span class="spinner" aria-hidden="true" />
            </Show>
            <span>Remove plant</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export default function App() {
  const [view, setView] = createSignal<View>('overview');
  const [overview, setOverview] = createSignal<Overview | null>(null);
  const [plants, setPlants] = createSignal<PlantView[]>([]);
  const [activity, setActivity] = createSignal<Activity[]>([]);
  const [searchResults, setSearchResults] = createSignal<PlantView[] | null>(null);
  const [query, setQuery] = createSignal('');
  const [statusFilter, setStatusFilter] = createSignal('all');
  const [loading, setLoading] = createSignal(true);
  const [refreshing, setRefreshing] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [pending, setPending] = createSignal<ReadonlySet<string>>(new Set<string>());
  const [toast, setToast] = createSignal<Toast | null>(null);
  const [composerOpen, setComposerOpen] = createSignal(false);
  const [submitting, setSubmitting] = createSignal(false);
  const [formError, setFormError] = createSignal<string | null>(null);
  const [pendingDelete, setPendingDelete] = createSignal<PlantView | null>(null);
  const [deleting, setDeleting] = createSignal(false);
  const [careTarget, setCareTarget] = createSignal<PlantView | null>(null);
  const [careBusy, setCareBusy] = createSignal(false);
  const [careError, setCareError] = createSignal<string | null>(null);
  const [lastSynced, setLastSynced] = createSignal<number | null>(null);
  const [now, setNow] = createSignal(Date.now());

  let toastTimer: number | undefined;
  let searchTimer: number | undefined;

  const allPlants = createMemo(() => {
    const list = plants();
    return list.length > 0 ? list : (overview()?.plants ?? []);
  });

  const stats = createMemo(() => {
    const data = overview();
    const list = allPlants();

    if (data) {
      return {
        total: data.total ?? list.length,
        thriving: data.thriving ?? 0,
        needsCare: data.needsCare ?? 0,
        dueSoon: data.dueSoon ?? 0,
        careToday: data.careToday ?? 0,
      };
    }

    const thriving = list.filter((plant) => healthKey(plant.health) === 'thriving').length;
    const needsCare = list.filter((plant) => healthKey(plant.health) === 'needs-care').length;
    const dueSoon = list.filter((plant) => careStateOf(plant) !== 'on-track').length;
    return { total: list.length, thriving, needsCare, dueSoon, careToday: 0 };
  });

  const collection = createMemo(() => {
    const needle = query().trim().toLowerCase();
    const filter = statusFilter();
    const source = searchResults() ?? allPlants();

    return source.filter((plant) => {
      if (filter !== 'all' && healthKey(plant.health) !== filter) return false;
      if (!needle) return true;
      const haystack = `${plant.name} ${plant.species} ${plant.location} ${plant.notes ?? ''}`;
      return haystack.toLowerCase().includes(needle);
    });
  });

  const queue = createMemo(() =>
    allPlants()
      .filter((plant) => careStateOf(plant) !== 'on-track')
      .sort(byUrgency)
      .slice(0, 6),
  );

  const activityFeed = createMemo(() => {
    const items = activity();
    return items.length > 0 ? items : (overview()?.recentActivity ?? []);
  });

  const eyebrow = createMemo(() => {
    const date = new Date(now());
    return `${DATE_FORMAT.format(date)} · ${seasonFor(date.getMonth())} care`;
  });

  const greeting = createMemo(() => `${greetingFor(new Date(now()).getHours())}, plant parent`);

  const overviewSubtitle = createMemo(() => {
    const { needsCare, careToday } = stats();
    if (loading() && allPlants().length === 0) {
      return 'Gathering the latest from your collection…';
    }
    if (needsCare > 0) {
      const needing = `${needsCare} ${plural(needsCare, 'plant')} ${
        needsCare === 1 ? 'needs' : 'need'
      } attention`;
      if (careToday > 0) {
        return `${needing} · ${careToday} ${plural(careToday, 'task')} queued for today.`;
      }
      return `${needing}.`;
    }
    return 'Everything looks on track. Enjoy the calm.';
  });

  const syncLabel = createMemo(() => {
    if (refreshing()) return 'Syncing…';
    const stamp = lastSynced();
    return stamp === null ? 'Ready' : `Synced ${relativeTime(stamp, now())}`;
  });

  const emptyMessage = createMemo(() => {
    if (allPlants().length === 0) {
      return 'Your collection is empty. Add your first plant to start a watering schedule.';
    }
    if (query().trim() || statusFilter() !== 'all') {
      return 'No plants match this search. Try another name or clear the filters.';
    }
    return 'Nothing to show here yet.';
  });

  function errorText(cause: unknown): string {
    if (cause instanceof ApiError) return cause.message;
    if (cause instanceof Error) return cause.message;
    return 'Something went wrong. Please try again.';
  }

  function markPending(id: string, value: boolean) {
    setPending((current) => {
      const next = new Set(current);
      if (value) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function showToast(kind: ToastKind, message: string) {
    setToast({ kind, message });
    if (toastTimer !== undefined) window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => setToast(null), kind === 'error' ? 6000 : 3600);
  }

  function statusQuery(filter: string): string | undefined {
    if (filter === 'all') return undefined;
    if (filter === 'thriving' || filter === 'watch') return filter;
    const sample = allPlants().find((plant) => healthKey(plant.health) === 'needs-care');
    return sample ? String(sample.health) : 'needs-care';
  }

  async function loadFiltered(filter: string, search: string): Promise<void> {
    if (!search && filter === 'all') {
      setSearchResults(null);
      return;
    }

    try {
      const results = await getPlants({
        search: search || undefined,
        status: statusQuery(filter),
      });
      setSearchResults(results);
      setError(null);
    } catch (cause) {
      setError(errorText(cause));
    }
  }

  async function refresh(options: { quiet?: boolean } = {}): Promise<void> {
    if (!options.quiet) setRefreshing(true);

    try {
      const [nextOverview, nextPlants, nextActivity] = await Promise.all([
        getOverview(),
        getPlants(),
        getActivity(),
      ]);
      setOverview(nextOverview);
      setPlants(nextPlants);
      setActivity(nextActivity);
      setLastSynced(Date.now());
      setError(null);
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setRefreshing(false);
      setLoading(false);
    }
  }

  async function careFor(plant: PlantView, type: CareType = 'water'): Promise<void> {
    if (pending().has(plant.id)) return;

    markPending(plant.id, true);
    try {
      const result = await logCareRequest(plant.id, { type });
      await refresh({ quiet: true });
      const name = result?.plant?.name ?? plant.name;
      showToast('success', `${activityLabel(type)} ${name}.`);
    } catch (cause) {
      showToast('error', errorText(cause));
    } finally {
      markPending(plant.id, false);
    }
  }

  async function submitCare(type: CareType, note: string): Promise<void> {
    const plant = careTarget();
    if (!plant || careBusy()) return;

    setCareBusy(true);
    setCareError(null);
    try {
      const result = await logCareRequest(plant.id, note ? { type, note } : { type });
      setCareTarget(null);
      await refresh({ quiet: true });
      showToast('success', `${activityLabel(type)} ${result?.plant?.name ?? plant.name}.`);
    } catch (cause) {
      setCareError(errorText(cause));
    } finally {
      setCareBusy(false);
    }
  }

  async function handleCreate(input: CreatePlantInput): Promise<void> {
    setSubmitting(true);
    setFormError(null);
    try {
      const created = await createPlantRequest(input);
      setComposerOpen(false);
      showToast('success', `${created?.name ?? input.name} added to your collection.`);
      await refresh({ quiet: true });
    } catch (cause) {
      setFormError(errorText(cause));
    } finally {
      setSubmitting(false);
    }
  }

  async function confirmDelete(): Promise<void> {
    const plant = pendingDelete();
    if (!plant) return;

    setDeleting(true);
    try {
      await deletePlantRequest(plant.id);
      setPendingDelete(null);
      showToast('success', `${plant.name} removed from your collection.`);
      await refresh({ quiet: true });
    } catch (cause) {
      showToast('error', errorText(cause));
    } finally {
      setDeleting(false);
    }
  }

  function clearFilters() {
    setQuery('');
    setStatusFilter('all');
    setSearchResults(null);
  }

  onMount(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    onCleanup(() => window.clearInterval(timer));
    void refresh();
  });

  onCleanup(() => {
    if (toastTimer !== undefined) window.clearTimeout(toastTimer);
    if (searchTimer !== undefined) window.clearTimeout(searchTimer);
  });

  createEffect(
    on(
      [query, statusFilter],
      ([nextQuery, nextFilter]) => {
        if (searchTimer !== undefined) window.clearTimeout(searchTimer);
        searchTimer = window.setTimeout(() => {
          void loadFiltered(nextFilter, nextQuery.trim());
        }, 250);
      },
      { defer: true },
    ),
  );

  const OverviewSection = () => (
    <>
      <p class="eyebrow">{eyebrow()}</p>
      <div class="title-row">
        <h1 class="page-title">{greeting()}</h1>
        <p class="page-subtitle">{overviewSubtitle()}</p>
      </div>

      <div class="overview-grid">
        <StatCard
          icon="sprout"
          label="Total plants"
          value={stats().total}
          meta={`${stats().dueSoon} due soon`}
        />
        <StatCard
          icon="check"
          label="Thriving"
          value={stats().thriving}
          meta={
            stats().total > 0
              ? `${Math.round((stats().thriving / stats().total) * 100)}% of your collection`
              : 'Ready when you are'
          }
        />
        <StatCard
          icon="alert"
          label="Needs attention"
          value={stats().needsCare}
          meta={stats().careToday > 0 ? `${stats().careToday} care tasks today` : 'All caught up'}
        />
      </div>

      <div class="dashboard-grid">
        <section class="panel" aria-labelledby="care-queue-title">
          <div class="panel-heading">
            <h2 class="panel-title" id="care-queue-title">
              Care queue
            </h2>
            <a
              class="panel-link"
              href="#collection"
              onClick={(event) => {
                event.preventDefault();
                setView('collection');
              }}
            >
              View collection
            </a>
          </div>
          <Show
            when={queue().length > 0}
            fallback={
              <div class="empty-state">
                <p>Nothing is due right now</p>
                <p>Every plant is on its schedule. Check back tomorrow.</p>
              </div>
            }
          >
            <ul class="queue-list">
              <For each={queue()}>
                {(plant, index) => (
                  <QueueItem
                    plant={plant}
                    index={index()}
                    pending={pending().has(plant.id)}
                    onWater={(item) => void careFor(item)}
                  />
                )}
              </For>
            </ul>
          </Show>
        </section>

        <section class="panel" aria-labelledby="activity-title">
          <div class="panel-heading">
            <h2 class="panel-title" id="activity-title">
              Recent activity
            </h2>
            <a
              class="panel-link"
              href="#collection"
              onClick={(event) => {
                event.preventDefault();
                setView('collection');
              }}
            >
              Log care
            </a>
          </div>
          <Show
            when={activityFeed().length > 0}
            fallback={
              <div class="empty-state">
                <p>No care logged yet</p>
                <p>Water a plant and the history lands here.</p>
              </div>
            }
          >
            <ul class="activity-list">
              <For each={activityFeed().slice(0, 6)}>
                {(entry) => <ActivityItem entry={entry} nowMs={now()} />}
              </For>
            </ul>
          </Show>
        </section>
      </div>
    </>
  );

  const CollectionSection = () => (
    <>
      <div class="title-row">
        <h1 class="page-title">Your collection</h1>
        <p class="page-subtitle">
          {collection().length} of {stats().total} plants shown
        </p>
      </div>

      <div class="collection-toolbar">
        <div class="search-wrap">
          <span class="search-icon" aria-hidden="true">
            <Icon name="search" size={16} />
          </span>
          <input
            class="search-input"
            type="search"
            value={query()}
            placeholder="Search by name, species, or room"
            aria-label="Search plants"
            onInput={(event) => setQuery(event.currentTarget.value)}
          />
        </div>
        <select
          class="filter-select"
          value={statusFilter()}
          aria-label="Filter plants by health"
          onChange={(event) => setStatusFilter(event.currentTarget.value)}
        >
          <option value="all">All plants</option>
          <option value="thriving">Thriving</option>
          <option value="watch">Watch</option>
          <option value="needs-care">Needs care</option>
        </select>
      </div>

      <Show
        when={collection().length > 0}
        fallback={
          <div class="empty-state">
            <p>{emptyMessage()}</p>
            <Show when={query().trim() || statusFilter() !== 'all'}>
              <button class="button secondary" type="button" onClick={clearFilters}>
                Clear filters
              </button>
            </Show>
            <Show when={!query().trim() && statusFilter() === 'all'}>
              <button class="button primary" type="button" onClick={() => setComposerOpen(true)}>
                <Icon name="plus" size={16} />
                <span>Add your first plant</span>
              </button>
            </Show>
          </div>
        }
      >
        <div class="plant-grid">
          <For each={collection()}>
            {(plant, index) => (
              <PlantCard
                plant={plant}
                index={index()}
                nowMs={now()}
                pending={pending().has(plant.id)}
                onWater={(item) => void careFor(item)}
                onCare={(item) => setCareTarget(item)}
                onDelete={(item) => setPendingDelete(item)}
              />
            )}
          </For>
        </div>
      </Show>
    </>
  );

  return (
    <div class="shell">
      <aside class="sidebar">
        <div class="brand">
          <span class="brand-mark" aria-hidden="true">
            <Icon name="leaf" size={22} />
          </span>
          <div>
            <div class="brand-name">Leafline</div>
            <div class="brand-caption">Plant care studio</div>
          </div>
        </div>

        <nav class="nav" aria-label="Sections">
          <button
            class="nav-item"
            classList={{ active: view() === 'overview' }}
            type="button"
            aria-current={view() === 'overview' ? 'page' : undefined}
            onClick={() => setView('overview')}
          >
            <Icon name="grid" size={17} />
            <span>Overview</span>
          </button>
          <button
            class="nav-item"
            classList={{ active: view() === 'collection' }}
            type="button"
            aria-current={view() === 'collection' ? 'page' : undefined}
            onClick={() => setView('collection')}
          >
            <Icon name="sprout" size={17} />
            <span>Collection</span>
            <span class="tag">{allPlants().length}</span>
          </button>
        </nav>
      </aside>

      <main class="main" aria-busy={refreshing() || loading()}>
        <header class="topbar">
          <nav aria-label="Breadcrumb">
            <ol class="breadcrumb">
              <li>Leafline</li>
              <li aria-current="page">{view() === 'overview' ? 'Overview' : 'Collection'}</li>
            </ol>
          </nav>

          <div class="top-actions">
            <span class="status-pill">{syncLabel()}</span>
            <button class="button primary" type="button" onClick={() => setComposerOpen(true)}>
              <Icon name="plus" size={16} />
              <span>Add plant</span>
            </button>
            <button
              class="icon-button"
              type="button"
              title="Refresh plants"
              aria-label="Refresh plants"
              disabled={refreshing()}
              onClick={() => void refresh()}
            >
              <Show when={refreshing()} fallback={<Icon name="refresh" size={17} />}>
                <span class="spinner" aria-hidden="true" />
              </Show>
            </button>
          </div>
        </header>

        <Show when={error()}>
          <div class="empty-state" role="alert">
            <p>{error()}</p>
            <button class="button secondary" type="button" onClick={() => void refresh()}>
              Try again
            </button>
          </div>
        </Show>

        <Show
          when={loading() && allPlants().length === 0 && overview() === null}
          fallback={view() === 'overview' ? <OverviewSection /> : <CollectionSection />}
        >
          <div class="empty-state" role="status" aria-live="polite">
            <span class="spinner" aria-hidden="true" />
            <p>Gathering your plants…</p>
          </div>
        </Show>
      </main>

      <Show when={composerOpen()}>
        <AddPlantDialog
          submitting={submitting()}
          error={formError()}
          onClose={() => {
            setComposerOpen(false);
            setFormError(null);
          }}
          onSubmit={(input) => void handleCreate(input)}
        />
      </Show>

      <Show when={pendingDelete()}>
        {(plant) => (
          <DeleteDialog
            plant={plant()}
            busy={deleting()}
            onCancel={() => setPendingDelete(null)}
            onConfirm={() => void confirmDelete()}
          />
        )}
      </Show>

      <Show when={careTarget()}>
        {(plant) => (
          <CareDialog
            plant={plant()}
            busy={careBusy()}
            error={careError()}
            onCancel={() => {
              setCareTarget(null);
              setCareError(null);
            }}
            onSubmit={(type, note) => void submitCare(type, note)}
          />
        )}
      </Show>

      <Show when={toast()}>
        {(current) => (
          <div
            class="toast"
            classList={{
              'toast-success': current().kind === 'success',
              'toast-error': current().kind === 'error',
            }}
            role={current().kind === 'error' ? 'alert' : 'status'}
            aria-live={current().kind === 'error' ? 'assertive' : 'polite'}
          >
            <Icon name={current().kind === 'error' ? 'alert' : 'check'} size={16} />
            <span>{current().message}</span>
            <button
              class="icon-button"
              type="button"
              aria-label="Dismiss notification"
              onClick={() => setToast(null)}
            >
              <Icon name="close" size={14} />
            </button>
          </div>
        )}
      </Show>
    </div>
  );
}
