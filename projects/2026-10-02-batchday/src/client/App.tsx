import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import {
  ApiError,
  DAYS,
  DEFAULT_CATEGORIES,
  STATUS_ACTIONS,
  STATUS_LABELS,
  STATUS_WEIGHT,
  addShoppingItem,
  createMeal,
  deleteMeal,
  deleteShoppingItem,
  fetchOverview,
  formatRelativeTime,
  nextStatus,
  setShoppingItemChecked,
  updateMealStatus,
} from './api';
import type { ActivityEntry, DayKey, Meal, MealDraft, Overview, ShoppingItem } from './api';

/* -------------------------------------------------------------------------- */
/* Icons — inline SVG keeps Batchday dependency-free                          */
/* -------------------------------------------------------------------------- */

type IconProps = { className?: string };

function Svg({ children, className }: IconProps & { children: ReactNode }) {
  return (
    <svg
      className={className}
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

const IconCalendar = (props: IconProps) => (
  <Svg {...props}>
    <rect x="3" y="5" width="18" height="16" rx="3" />
    <path d="M8 3v4M16 3v4M3 10h18" />
  </Svg>
);

const IconPlus = (props: IconProps) => (
  <Svg {...props}>
    <path d="M12 5v14M5 12h14" />
  </Svg>
);

const IconTrash = (props: IconProps) => (
  <Svg {...props}>
    <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
  </Svg>
);

const IconClose = (props: IconProps) => (
  <Svg {...props}>
    <path d="M6 6l12 12M18 6L6 18" />
  </Svg>
);

const IconRefresh = (props: IconProps) => (
  <Svg {...props}>
    <path d="M20 11a8 8 0 1 0-2.3 5.7" />
    <path d="M20 5v6h-6" />
  </Svg>
);

const IconBowl = (props: IconProps) => (
  <Svg {...props}>
    <path d="M4 11h16a8 8 0 0 1-8 8 8 8 0 0 1-8-8Z" />
    <path d="M9 7c0-1.2 1-1.6 1-2.6M13 7.5c0-1 .8-1.4.8-2.3" />
  </Svg>
);

const IconUsers = (props: IconProps) => (
  <Svg {...props}>
    <circle cx="9" cy="8" r="3.2" />
    <path d="M3.5 20a5.5 5.5 0 0 1 11 0M16 5.5a3 3 0 0 1 0 5.6M17.5 20a5.6 5.6 0 0 0-1.7-4" />
  </Svg>
);

const IconClock = (props: IconProps) => (
  <Svg {...props}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </Svg>
);

const IconBasket = (props: IconProps) => (
  <Svg {...props}>
    <path d="M4 9h16l-1.4 9.3a2 2 0 0 1-2 1.7H7.4a2 2 0 0 1-2-1.7L4 9Z" />
    <path d="M8.5 9 12 4l3.5 5" />
  </Svg>
);

const IconCheck = (props: IconProps) => (
  <Svg {...props}>
    <path d="M5 12.5 10 17.5 19 7" />
  </Svg>
);

const IconSpark = (props: IconProps) => (
  <Svg {...props}>
    <path d="M12 4l1.6 4.4L18 10l-4.4 1.6L12 16l-1.6-4.4L6 10l4.4-1.6L12 4Z" />
  </Svg>
);

function BrandMark() {
  return (
    <span className="brand-mark" aria-hidden="true">
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
        <path
          d="M6.5 16.8c3.4-1.1 5.6-3.7 5.9-8.3 3.6.2 6.3 2 8.1 4.9-1 3-4 4.9-8 4.9-2.3 0-4.3-.5-6-1.5Z"
          fill="#fff6ec"
        />
        <path
          d="M12.4 8.5C12.6 5.9 11.3 4 8.7 3c-.6 2.6.3 4.6 2.6 5.6"
          stroke="#fff6ec"
          strokeWidth="1.4"
          strokeLinecap="round"
        />
      </svg>
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/* Small utilities                                                            */
/* -------------------------------------------------------------------------- */

const SLOT_OPTIONS = ['Breakfast', 'Lunch', 'Dinner', 'Snack', 'Prep batch'];
const EMOJI_PICKS = ['🍲', '🥗', '🍝', '🍛', '🌮', '🍜'];

function slotRank(slot: string): number {
  const index = SLOT_OPTIONS.findIndex((option) => option.toLowerCase() === slot.toLowerCase());
  return index === -1 ? SLOT_OPTIONS.length : index;
}

function todayKey(): DayKey {
  const index = (new Date().getDay() + 6) % 7;
  return DAYS[index]?.key ?? 'monday';
}

function fallbackWeekLabel(): string {
  const now = new Date();
  const start = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
  const end = new Date(start);
  end.setUTCDate(start.getUTCDate() + 6);
  const format = (date: Date) =>
    date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  return `Week of ${format(start)} – ${format(end)}`;
}

function describeError(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return 'Something went wrong. Please try again.';
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

/* -------------------------------------------------------------------------- */
/* Chrome                                                                     */
/* -------------------------------------------------------------------------- */

type ConnectionState = 'loading' | 'live' | 'offline';

const CONNECTION_COPY: Record<ConnectionState, string> = {
  loading: 'Syncing',
  live: 'Live',
  offline: 'Offline',
};

function Header({ weekLabel, connection }: { weekLabel: string; connection: ConnectionState }) {
  return (
    <header className="topbar">
      <div className="brand">
        <BrandMark />
        <span className="brand-text">
          <span className="brand-word">Batchday</span>
          <span className="brand-tag">Weekly meal prep</span>
        </span>
      </div>
      <div className="topbar-meta">
        <span className="chip">
          <IconCalendar />
          <span>{weekLabel}</span>
        </span>
        <span className={`conn conn--${connection}`}>
          <span className="conn-dot" aria-hidden="true" />
          <span>{CONNECTION_COPY[connection]}</span>
          <span className="sr-only">
            {connection === 'live'
              ? 'Connected to the Batchday server'
              : connection === 'loading'
                ? 'Loading data from the Batchday server'
                : 'The Batchday server could not be reached'}
          </span>
        </span>
      </div>
    </header>
  );
}

/* -------------------------------------------------------------------------- */
/* Hero                                                                       */
/* -------------------------------------------------------------------------- */

function Metric({
  icon,
  value,
  label,
}: {
  icon: ReactNode;
  value: string | number;
  label: string;
}) {
  return (
    <li className="metric">
      <span className="metric-icon" aria-hidden="true">
        {icon}
      </span>
      <span>
        <span className="metric-value">{value}</span>
        <span className="metric-label">{label}</span>
      </span>
    </li>
  );
}

function Hero({
  meals,
  shopping,
  onPlanMeal,
}: {
  meals: Meal[];
  shopping: ShoppingItem[];
  onPlanMeal: (trigger: HTMLElement) => void;
}) {
  const totals = useMemo(() => {
    const servings = meals.reduce((sum, meal) => sum + meal.servings, 0);
    const prepMinutes = meals.reduce((sum, meal) => sum + meal.prepMinutes, 0);
    const readyish = meals.filter(
      (meal) => meal.status === 'ready' || meal.status === 'served',
    ).length;
    const started = meals.filter((meal) => meal.status !== 'planned').length;
    const remaining = shopping.filter((item) => !item.checked).length;
    const progress =
      meals.length === 0
        ? 0
        : Math.round(
            (meals.reduce((sum, meal) => sum + STATUS_WEIGHT[meal.status], 0) / meals.length) * 100,
          );
    return { servings, prepMinutes, readyish, started, remaining, progress };
  }, [meals, shopping]);

  const headline = useMemo(() => {
    if (meals.length === 0) return 'A blank week, ready for a gentle plan.';
    if (totals.readyish === meals.length)
      return `All ${plural(meals.length, 'meal')} are ready to serve.`;
    if (totals.started === 0)
      return `${plural(meals.length, 'meal')} planned — prep starts whenever you are.`;
    return `${totals.readyish} of ${plural(meals.length, 'meal')} prepped for the week.`;
  }, [meals.length, totals.readyish, totals.started]);

  const subline = useMemo(() => {
    if (meals.length === 0) {
      return 'Plan a few batches, then move them from planned to served as the week unfolds.';
    }
    const parts = [
      plural(totals.servings, 'serving'),
      `${totals.prepMinutes} min of prep`,
      totals.remaining === 0 ? 'shopping done' : `${plural(totals.remaining, 'item')} left to shop`,
    ];
    return parts.join(' · ');
  }, [meals.length, totals.prepMinutes, totals.remaining, totals.servings]);

  return (
    <section className="hero" aria-labelledby="hero-title">
      <div className="hero-copy">
        <p className="eyebrow">
          <IconSpark className="eyebrow-icon" />
          This week&rsquo;s plan
        </p>
        <h1 id="hero-title">{headline}</h1>
        <p className="hero-sub">{subline}</p>
        <div className="hero-actions">
          <button
            type="button"
            className="btn btn--primary"
            onClick={(event) => onPlanMeal(event.currentTarget)}
          >
            <IconPlus />
            Plan a meal
          </button>
          <a className="btn btn--quiet" href="#shopping-title">
            Jump to shopping list
          </a>
        </div>
      </div>

      <div className="progress-card">
        <div className="progress-head">
          <span>Prep progress</span>
          <strong>{totals.progress}%</strong>
        </div>
        <div
          className="progress-track"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={totals.progress}
          aria-label="Share of this week's meals that are prepped"
        >
          <div className="progress-fill" style={{ width: `${totals.progress}%` }} />
        </div>
        <div className="progress-legend">
          {meals.length === 0 ? (
            <>
              <span>No meals planned yet</span>
              <span>Seven days open</span>
            </>
          ) : (
            <>
              <span>{plural(totals.readyish, 'meal')} ready or served</span>
              <span>{plural(Math.max(0, meals.length - totals.readyish), 'meal')} to go</span>
            </>
          )}
        </div>
        <p className="progress-note">
          {meals.length === 0
            ? 'Add your first meal to start tracking prep.'
            : totals.progress >= 100
              ? 'Everything is prepped. Enjoy the calm.'
              : 'Move meals along as you cook; progress updates here.'}
        </p>
      </div>

      <ul className="metrics">
        <Metric icon={<IconBowl />} value={meals.length} label="Meals planned" />
        <Metric icon={<IconUsers />} value={totals.servings} label="Servings" />
        <Metric icon={<IconClock />} value={totals.prepMinutes} label="Prep minutes" />
        <Metric icon={<IconBasket />} value={totals.remaining} label="Left to shop" />
      </ul>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* Meal cards and the weekly board                                            */
/* -------------------------------------------------------------------------- */

function ConfirmButton({
  onConfirm,
  label,
  confirmLabel,
  busy,
}: {
  onConfirm: () => void;
  label: string;
  confirmLabel: string;
  busy: boolean;
}) {
  const [armed, setArmed] = useState(false);
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!armed) return undefined;
    confirmRef.current?.focus();
    const timer = window.setTimeout(() => setArmed(false), 4500);
    return () => window.clearTimeout(timer);
  }, [armed]);

  if (armed) {
    return (
      <button
        type="button"
        className="btn btn--danger btn--sm"
        onClick={onConfirm}
        disabled={busy}
        ref={confirmRef}
      >
        {confirmLabel}
      </button>
    );
  }

  return (
    <button
      type="button"
      className="icon-btn"
      aria-label={label}
      onClick={() => setArmed(true)}
      disabled={busy}
    >
      <IconTrash />
    </button>
  );
}

function MealCard({
  meal,
  busy,
  onAdvance,
  onDelete,
}: {
  meal: Meal;
  busy: boolean;
  onAdvance: (meal: Meal) => void;
  onDelete: (meal: Meal) => void;
}) {
  const upcoming = nextStatus(meal.status);
  const action = STATUS_ACTIONS[meal.status];

  return (
    <article className={`meal-card${busy ? ' is-busy' : ''}`} aria-busy={busy || undefined}>
      <div className="meal-top">
        <span className="meal-emoji" aria-hidden="true">
          {meal.emoji}
        </span>
        <div className="meal-heading">
          <h4>{meal.title}</h4>
          <p className="meal-meta">
            {meal.slot} · {plural(meal.servings, 'serving')} · {meal.prepMinutes} min prep
          </p>
        </div>
      </div>

      {meal.tags.length > 0 && (
        <ul className="meal-tags" aria-label={`Tags for ${meal.title}`}>
          {meal.tags.map((tag) => (
            <li className="tag" key={tag}>
              {tag}
            </li>
          ))}
        </ul>
      )}

      <div className="meal-foot">
        <span className={`status-pill status-pill--${meal.status}`}>
          {STATUS_LABELS[meal.status]}
        </span>
        <ConfirmButton
          busy={busy}
          label={`Remove ${meal.title} from the plan`}
          confirmLabel="Remove?"
          onConfirm={() => onDelete(meal)}
        />
      </div>

      {action && upcoming ? (
        <button
          type="button"
          className="btn btn--ghost btn--block"
          onClick={() => onAdvance(meal)}
          disabled={busy}
          aria-label={`${action}: ${meal.title}`}
        >
          {action}
        </button>
      ) : (
        <p className="meal-meta meal-done">Prepped &amp; served</p>
      )}
    </article>
  );
}

function DayColumn({
  day,
  label,
  isToday,
  meals,
  busyIds,
  onAdd,
  onAdvance,
  onDelete,
}: {
  day: DayKey;
  label: string;
  isToday: boolean;
  meals: Meal[];
  busyIds: Set<string>;
  onAdd: (day: DayKey, trigger: HTMLElement) => void;
  onAdvance: (meal: Meal) => void;
  onDelete: (meal: Meal) => void;
}) {
  return (
    <section className={`day${isToday ? ' day--today' : ''}`} aria-labelledby={`day-${day}`}>
      <header className="day-head">
        <h3 id={`day-${day}`}>
          {label}
          {isToday && <span className="day-today-tag">Today</span>}
        </h3>
        <span className="day-count" aria-label={plural(meals.length, 'meal')}>
          {meals.length}
        </span>
      </header>

      {meals.length === 0 ? (
        <p className="day-empty">Nothing planned yet</p>
      ) : (
        <div className="day-list">
          {meals.map((meal) => (
            <MealCard
              key={meal.id}
              meal={meal}
              busy={busyIds.has(`meal-${meal.id}`)}
              onAdvance={onAdvance}
              onDelete={onDelete}
            />
          ))}
        </div>
      )}

      <button
        type="button"
        className="day-add"
        onClick={(event) => onAdd(day, event.currentTarget)}
        aria-label={`Add a meal on ${label}`}
      >
        <IconPlus />
        Add
      </button>
    </section>
  );
}

function WeekBoard({
  meals,
  busyIds,
  onAdd,
  onAdvance,
  onDelete,
}: {
  meals: Meal[];
  busyIds: Set<string>;
  onAdd: (day: DayKey, trigger: HTMLElement) => void;
  onAdvance: (meal: Meal) => void;
  onDelete: (meal: Meal) => void;
}) {
  const today = todayKey();

  const byDay = useMemo(() => {
    const groups = new Map<DayKey, Meal[]>();
    for (const day of DAYS) groups.set(day.key, []);
    for (const meal of meals) {
      groups.get(meal.day)?.push(meal);
    }
    for (const list of groups.values()) {
      list.sort((a, b) => slotRank(a.slot) - slotRank(b.slot) || a.title.localeCompare(b.title));
    }
    return groups;
  }, [meals]);

  return (
    <section className="board-section" aria-labelledby="board-title">
      <div className="section-head">
        <h2 id="board-title">Week board</h2>
        <p>Seven days, one calm prep list</p>
      </div>
      <div className="board-grid">
        {DAYS.map((day) => (
          <DayColumn
            key={day.key}
            day={day.key}
            label={day.label}
            isToday={day.key === today}
            meals={byDay.get(day.key) ?? []}
            busyIds={busyIds}
            onAdd={onAdd}
            onAdvance={onAdvance}
            onDelete={onDelete}
          />
        ))}
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* Shopping list                                                              */
/* -------------------------------------------------------------------------- */

function ShoppingPanel({
  items,
  busyIds,
  onAdd,
  onToggle,
  onDelete,
}: {
  items: ShoppingItem[];
  busyIds: Set<string>;
  onAdd: (draft: { name: string; category: string; quantity: string }) => Promise<boolean>;
  onToggle: (item: ShoppingItem) => void;
  onDelete: (item: ShoppingItem) => void;
}) {
  const [name, setName] = useState('');
  const [category, setCategory] = useState<string>(DEFAULT_CATEGORIES[0]);
  const [quantity, setQuantity] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const remaining = items.filter((item) => !item.checked).length;
  const adding = busyIds.has('shopping-add');

  const groups = useMemo(() => {
    const byCategory = new Map<string, ShoppingItem[]>();
    for (const item of items) {
      const list = byCategory.get(item.category);
      if (list) list.push(item);
      else byCategory.set(item.category, [item]);
    }
    return [...byCategory.entries()].sort(([a], [b]) => {
      const indexA = DEFAULT_CATEGORIES.indexOf(a as (typeof DEFAULT_CATEGORIES)[number]);
      const indexB = DEFAULT_CATEGORIES.indexOf(b as (typeof DEFAULT_CATEGORIES)[number]);
      const rankA = indexA === -1 ? DEFAULT_CATEGORIES.length : indexA;
      const rankB = indexB === -1 ? DEFAULT_CATEGORIES.length : indexB;
      return rankA - rankB || a.localeCompare(b);
    });
  }, [items]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed.length < 2) {
      setFormError('Add an item name with at least two characters.');
      return;
    }
    setFormError(null);
    const added = await onAdd({ name: trimmed, category, quantity: quantity.trim() });
    if (added) {
      setName('');
      setQuantity('');
    }
  }

  return (
    <section className="panel" aria-labelledby="shopping-title">
      <div className="panel-head">
        <h2 id="shopping-title">Shopping list</h2>
        <span className={`count-pill${remaining === 0 ? ' count-pill--done' : ''}`}>
          {remaining === 0 ? 'All checked' : `${remaining} left`}
        </span>
      </div>

      <form className="add-item" onSubmit={handleSubmit} noValidate>
        <label className="sr-only" htmlFor="shopping-name">
          New shopping item
        </label>
        <input
          id="shopping-name"
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            if (formError) setFormError(null);
          }}
          placeholder="Add an item…"
          autoComplete="off"
          aria-invalid={formError ? true : undefined}
          aria-describedby={formError ? 'shopping-name-error' : undefined}
        />
        <button type="submit" className="btn btn--primary" disabled={adding}>
          {adding ? 'Adding…' : 'Add'}
        </button>

        <div className="add-row add-category">
          <label className="sr-only" htmlFor="shopping-category">
            Category
          </label>
          <select
            id="shopping-category"
            value={category}
            onChange={(event) => setCategory(event.target.value)}
          >
            {DEFAULT_CATEGORIES.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
          <label className="sr-only" htmlFor="shopping-quantity">
            Quantity (optional)
          </label>
          <input
            id="shopping-quantity"
            value={quantity}
            onChange={(event) => setQuantity(event.target.value)}
            placeholder="Qty (optional)"
            autoComplete="off"
          />
        </div>

        {formError && (
          <p className="add-note field-error" id="shopping-name-error" role="alert">
            {formError}
          </p>
        )}
      </form>

      {items.length === 0 ? (
        <div className="empty-state">
          <span className="empty-emoji" aria-hidden="true">
            🧺
          </span>
          <p>Nothing on the list yet. Add your first ingredient above.</p>
        </div>
      ) : (
        <div>
          {groups.map(([groupName, groupItems]) => (
            <div className="shop-group" key={groupName}>
              <h3 className="shop-cat">
                {groupName}
                <span className="sr-only"> — {plural(groupItems.length, 'item')}</span>
              </h3>
              <ul>
                {groupItems.map((item) => {
                  const busy = busyIds.has(`item-${item.id}`);
                  return (
                    <li key={item.id} className={`shop-item${item.checked ? ' is-checked' : ''}`}>
                      <label className="shop-label">
                        <input
                          type="checkbox"
                          className="checkbox"
                          checked={item.checked}
                          disabled={busy}
                          onChange={() => onToggle(item)}
                        />
                        <span className="shop-name">{item.name}</span>
                      </label>
                      {item.quantity && <span className="shop-qty">{item.quantity}</span>}
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={`Remove ${item.name} from the shopping list`}
                        onClick={() => onDelete(item)}
                        disabled={busy}
                      >
                        <IconTrash />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* Activity rail                                                              */
/* -------------------------------------------------------------------------- */

function ActivityPanel({ entries }: { entries: ActivityEntry[] }) {
  return (
    <section className="panel" aria-labelledby="activity-title">
      <div className="panel-head">
        <h2 id="activity-title">Recent activity</h2>
      </div>
      {entries.length === 0 ? (
        <div className="empty-state">
          <span className="empty-emoji" aria-hidden="true">
            🌿
          </span>
          <p>Nothing has happened yet. Plan a meal or tick off a shopping item.</p>
        </div>
      ) : (
        <ol className="feed">
          {entries.map((entry) => (
            <li key={entry.id} data-kind={entry.kind}>
              <span className="feed-dot" aria-hidden="true" />
              <div className="feed-body">
                <p>{entry.message}</p>
                <time>{formatRelativeTime(entry.at)}</time>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* Plan-a-meal dialog                                                         */
/* -------------------------------------------------------------------------- */

interface FormState {
  title: string;
  emoji: string;
  day: DayKey;
  slot: string;
  servings: string;
  prepMinutes: string;
  tags: string;
  ingredients: string;
  notes: string;
}

type FormErrors = Partial<Record<'title' | 'servings' | 'prepMinutes', string>>;

function initialForm(day: DayKey): FormState {
  return {
    title: '',
    emoji: '🍲',
    day,
    slot: 'Dinner',
    servings: '4',
    prepMinutes: '30',
    tags: '',
    ingredients: '',
    notes: '',
  };
}

function validate(form: FormState): FormErrors {
  const errors: FormErrors = {};
  if (form.title.trim().length < 2)
    errors.title = 'Give the meal a name of at least two characters.';
  const servings = Number.parseInt(form.servings, 10);
  if (!Number.isFinite(servings) || servings < 1 || servings > 24) {
    errors.servings = 'Servings should be between 1 and 24.';
  }
  const minutes = Number.parseInt(form.prepMinutes, 10);
  if (!Number.isFinite(minutes) || minutes < 0 || minutes > 600) {
    errors.prepMinutes = 'Prep time should be between 0 and 600 minutes.';
  }
  return errors;
}

function splitList(value: string): string[] {
  return value
    .split(/[,\n]/)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function PlanMealDialog({
  defaultDay,
  submitting,
  onClose,
  onSubmit,
}: {
  defaultDay: DayKey;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (draft: MealDraft) => Promise<boolean>;
}) {
  const [form, setForm] = useState<FormState>(() => initialForm(defaultDay));
  const [errors, setErrors] = useState<FormErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    titleRef.current?.focus();
  }, []);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !submitting) {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const node = dialogRef.current;
      if (!node) return;
      const focusable = node.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href]',
      );
      const first = focusable.item(0);
      const last = focusable.item(focusable.length - 1);
      if (!first || !last) return;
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
  }, [onClose, submitting]);

  function update<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((previous) => ({ ...previous, [key]: value }));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextErrors = validate(form);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      setFormError('Please fix the highlighted fields before saving.');
      return;
    }

    setFormError(null);
    const draft: MealDraft = {
      title: form.title.trim(),
      emoji: form.emoji.trim() || '🍲',
      day: form.day,
      slot: form.slot,
      servings: Number.parseInt(form.servings, 10),
      prepMinutes: Number.parseInt(form.prepMinutes, 10),
      tags: splitList(form.tags),
      ingredients: splitList(form.ingredients),
      notes: form.notes.trim(),
    };
    const ok = await onSubmit(draft);
    if (!ok) setFormError('Batchday could not save that meal. Please try again.');
  }

  return (
    <div
      className="dialog-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !submitting) onClose();
      }}
    >
      <div
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="plan-meal-title"
        aria-describedby="plan-meal-subtitle"
        ref={dialogRef}
      >
        <header className="dialog-head">
          <div>
            <h2 id="plan-meal-title">Plan a meal</h2>
            <p id="plan-meal-subtitle">
              Add a batch to the week board. Everything can be edited later.
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close dialog">
            <IconClose />
          </button>
        </header>

        <form className="dialog-form" onSubmit={handleSubmit} noValidate>
          <div className="field field--wide">
            <label htmlFor="meal-title">Meal name</label>
            <input
              id="meal-title"
              ref={titleRef}
              value={form.title}
              onChange={(event) => update('title', event.target.value)}
              placeholder="Lemon chickpea traybake"
              autoComplete="off"
              aria-invalid={errors.title ? true : undefined}
              aria-describedby={errors.title ? 'meal-title-error' : undefined}
            />
            {errors.title && (
              <p className="field-error" id="meal-title-error">
                {errors.title}
              </p>
            )}
          </div>

          <div className="field">
            <label htmlFor="meal-emoji">Emoji</label>
            <input
              id="meal-emoji"
              value={form.emoji}
              onChange={(event) => update('emoji', event.target.value)}
              maxLength={4}
              autoComplete="off"
            />
            <div className="emoji-picks" role="group" aria-label="Emoji suggestions">
              {EMOJI_PICKS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  className="emoji-pick"
                  onClick={() => update('emoji', emoji)}
                  aria-label={`Use ${emoji} as the emoji`}
                  aria-pressed={form.emoji === emoji}
                >
                  {emoji}
                </button>
              ))}
            </div>
          </div>

          <div className="field">
            <label htmlFor="meal-day">Day</label>
            <select
              id="meal-day"
              value={form.day}
              onChange={(event) => update('day', event.target.value as DayKey)}
            >
              {DAYS.map((day) => (
                <option key={day.key} value={day.key}>
                  {day.label}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="meal-slot">Slot</label>
            <select
              id="meal-slot"
              value={form.slot}
              onChange={(event) => update('slot', event.target.value)}
            >
              {SLOT_OPTIONS.map((slot) => (
                <option key={slot} value={slot}>
                  {slot}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="meal-servings">Servings</label>
            <input
              id="meal-servings"
              type="number"
              inputMode="numeric"
              min={1}
              max={24}
              value={form.servings}
              onChange={(event) => update('servings', event.target.value)}
              aria-invalid={errors.servings ? true : undefined}
              aria-describedby={errors.servings ? 'meal-servings-error' : undefined}
            />
            {errors.servings && (
              <p className="field-error" id="meal-servings-error">
                {errors.servings}
              </p>
            )}
          </div>

          <div className="field">
            <label htmlFor="meal-prep">Prep minutes</label>
            <input
              id="meal-prep"
              type="number"
              inputMode="numeric"
              min={0}
              max={600}
              value={form.prepMinutes}
              onChange={(event) => update('prepMinutes', event.target.value)}
              aria-invalid={errors.prepMinutes ? true : undefined}
              aria-describedby={errors.prepMinutes ? 'meal-prep-error' : undefined}
            />
            {errors.prepMinutes && (
              <p className="field-error" id="meal-prep-error">
                {errors.prepMinutes}
              </p>
            )}
          </div>

          <div className="field field--wide">
            <label htmlFor="meal-tags">
              Tags <span className="hint">(optional, comma separated)</span>
            </label>
            <input
              id="meal-tags"
              value={form.tags}
              onChange={(event) => update('tags', event.target.value)}
              placeholder="vegetarian, freezer-friendly"
              autoComplete="off"
            />
          </div>

          <div className="field field--wide">
            <label htmlFor="meal-ingredients">
              Ingredients <span className="hint">(optional, one per line)</span>
            </label>
            <textarea
              id="meal-ingredients"
              value={form.ingredients}
              onChange={(event) => update('ingredients', event.target.value)}
              placeholder={'2 cans chickpeas\n1 lemon\n500 g carrots'}
            />
          </div>

          <div className="field field--wide">
            <label htmlFor="meal-notes">
              Notes <span className="hint">(optional)</span>
            </label>
            <textarea
              id="meal-notes"
              value={form.notes}
              onChange={(event) => update('notes', event.target.value)}
              placeholder="Double the dressing, freeze half for Friday."
            />
          </div>

          {formError && (
            <p className="form-error" role="alert">
              {formError}
            </p>
          )}

          <footer className="dialog-foot field--wide">
            <button
              type="button"
              className="btn btn--quiet"
              onClick={onClose}
              disabled={submitting}
            >
              Cancel
            </button>
            <button type="submit" className="btn btn--primary" disabled={submitting}>
              {submitting ? 'Adding meal…' : 'Add to the week'}
            </button>
          </footer>
        </form>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Toast                                                                      */
/* -------------------------------------------------------------------------- */

function Toast({
  tone,
  message,
  onDismiss,
}: {
  tone: 'success' | 'error';
  message: string;
  onDismiss: () => void;
}) {
  return (
    <div className={`toast toast--${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      <span className="toast-icon" aria-hidden="true">
        {tone === 'error' ? <IconClose /> : <IconCheck />}
      </span>
      <span>{message}</span>
      <button
        type="button"
        className="btn btn--quiet"
        onClick={onDismiss}
        aria-label="Dismiss message"
      >
        Dismiss
      </button>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Loading / error states                                                     */
/* -------------------------------------------------------------------------- */

function LoadingState() {
  return (
    <div aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading your Batchday week…</span>
      <div className="skeleton skeleton-hero" />
      <div className="workspace">
        <div className="board-grid" style={{ marginTop: 26 }}>
          {DAYS.map((day) => (
            <div className="skeleton skeleton-day" key={day.key} />
          ))}
        </div>
        <div className="side">
          <div className="skeleton skeleton-panel" />
          <div className="skeleton skeleton-panel" />
        </div>
      </div>
    </div>
  );
}

function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="status-banner" role="alert">
      <span aria-hidden="true">🍅</span>
      <span>
        <strong>Batchday could not load this week.</strong> {message}
      </span>
      <button type="button" className="btn btn--ghost" onClick={onRetry}>
        <IconRefresh />
        Try again
      </button>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* App                                                                        */
/* -------------------------------------------------------------------------- */

export default function App() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [busyIds, setBusyIds] = useState<Set<string>>(() => new Set());
  const [toast, setToast] = useState<{ tone: 'success' | 'error'; message: string } | null>(null);
  const [dialog, setDialog] = useState<{ open: boolean; day: DayKey }>({
    open: false,
    day: 'monday',
  });

  const toastTimer = useRef<number | null>(null);
  const requestId = useRef(0);
  const triggerRef = useRef<HTMLElement | null>(null);

  const showToast = useCallback((tone: 'success' | 'error', message: string) => {
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    setToast({ tone, message });
    toastTimer.current = window.setTimeout(() => setToast(null), tone === 'error' ? 6000 : 3600);
  }, []);

  useEffect(
    () => () => {
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    },
    [],
  );

  const load = useCallback(
    async (options: { silent?: boolean } = {}) => {
      const id = ++requestId.current;
      if (!options.silent) {
        setPhase('loading');
        setError(null);
      }
      try {
        const data = await fetchOverview();
        if (id !== requestId.current) return;
        setOverview(data);
        setPhase('ready');
        setError(null);
        setBanner(null);
      } catch (caught) {
        if (id !== requestId.current) return;
        const message = describeError(caught);
        if (options.silent) {
          setBanner(message);
          showToast('error', message);
        } else {
          setError(message);
          setPhase('error');
        }
      }
    },
    [showToast],
  );

  useEffect(() => {
    void load();
  }, [load]);

  const markBusy = useCallback((key: string, busy: boolean) => {
    setBusyIds((previous) => {
      const next = new Set(previous);
      if (busy) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);

  const runAction = useCallback(
    async (key: string, action: () => Promise<unknown>, successMessage: string) => {
      markBusy(key, true);
      try {
        await action();
        await load({ silent: true });
        showToast('success', successMessage);
        return true;
      } catch (caught) {
        showToast('error', describeError(caught));
        return false;
      } finally {
        markBusy(key, false);
      }
    },
    [load, markBusy, showToast],
  );

  const openDialog = useCallback((day: DayKey, trigger?: HTMLElement) => {
    triggerRef.current = trigger ?? (document.activeElement as HTMLElement | null);
    setDialog({ open: true, day });
  }, []);

  const closeDialog = useCallback(() => {
    setDialog((previous) => ({ ...previous, open: false }));
    const trigger = triggerRef.current;
    if (trigger && typeof trigger.focus === 'function') {
      window.setTimeout(() => trigger.focus(), 0);
    }
  }, []);

  const handlePlanMeal = useCallback(
    async (draft: MealDraft) => {
      markBusy('meal-create', true);
      try {
        await createMeal(draft);
        await load({ silent: true });
        const dayLabel = DAYS.find((day) => day.key === draft.day)?.label ?? draft.day;
        showToast('success', `${draft.title} added to ${dayLabel}.`);
        closeDialog();
        return true;
      } catch (caught) {
        showToast('error', describeError(caught));
        return false;
      } finally {
        markBusy('meal-create', false);
      }
    },
    [closeDialog, load, markBusy, showToast],
  );

  const handleAdvance = useCallback(
    async (meal: Meal) => {
      const upcoming = nextStatus(meal.status);
      if (!upcoming) return;
      setOverview((previous) =>
        previous
          ? {
              ...previous,
              meals: previous.meals.map((entry) =>
                entry.id === meal.id ? { ...entry, status: upcoming } : entry,
              ),
            }
          : previous,
      );
      await runAction(
        `meal-${meal.id}`,
        () => updateMealStatus(meal.id, upcoming),
        `${meal.title} moved to ${STATUS_LABELS[upcoming].toLowerCase()}.`,
      );
    },
    [runAction],
  );

  const handleDeleteMeal = useCallback(
    async (meal: Meal) => {
      await runAction(
        `meal-${meal.id}`,
        () => deleteMeal(meal.id),
        `${meal.title} removed from the plan.`,
      );
    },
    [runAction],
  );

  const handleAddShoppingItem = useCallback(
    async (draft: { name: string; category: string; quantity: string }) => {
      markBusy('shopping-add', true);
      try {
        await addShoppingItem(draft);
        await load({ silent: true });
        showToast('success', `${draft.name} added to the shopping list.`);
        return true;
      } catch (caught) {
        showToast('error', describeError(caught));
        return false;
      } finally {
        markBusy('shopping-add', false);
      }
    },
    [load, markBusy, showToast],
  );

  const handleToggleShoppingItem = useCallback(
    async (item: ShoppingItem) => {
      const nextChecked = !item.checked;
      setOverview((previous) =>
        previous
          ? {
              ...previous,
              shopping: previous.shopping.map((entry) =>
                entry.id === item.id ? { ...entry, checked: nextChecked } : entry,
              ),
            }
          : previous,
      );
      markBusy(`item-${item.id}`, true);
      try {
        await setShoppingItemChecked(item.id, nextChecked);
        await load({ silent: true });
      } catch (caught) {
        setOverview((previous) =>
          previous
            ? {
                ...previous,
                shopping: previous.shopping.map((entry) =>
                  entry.id === item.id ? { ...entry, checked: item.checked } : entry,
                ),
              }
            : previous,
        );
        showToast('error', describeError(caught));
      } finally {
        markBusy(`item-${item.id}`, false);
      }
    },
    [load, markBusy, showToast],
  );

  const handleDeleteShoppingItem = useCallback(
    async (item: ShoppingItem) => {
      await runAction(
        `item-${item.id}`,
        () => deleteShoppingItem(item.id),
        `${item.name} removed from the shopping list.`,
      );
    },
    [runAction],
  );

  const weekLabel = overview?.weekLabel ?? fallbackWeekLabel();
  const connection: ConnectionState =
    phase === 'loading' ? 'loading' : phase === 'error' ? 'offline' : 'live';
  const dialogSubmitting = busyIds.has('meal-create');

  return (
    <div className="app">
      <a className="skip-link" href="#main">
        Skip to the week board
      </a>

      <Header weekLabel={weekLabel} connection={connection} />

      <main id="main">
        {phase === 'loading' && !overview ? (
          <LoadingState />
        ) : phase === 'error' && !overview ? (
          <ErrorState message={error ?? 'Please try again.'} onRetry={() => void load()} />
        ) : (
          <>
            <Hero
              meals={overview?.meals ?? []}
              shopping={overview?.shopping ?? []}
              onPlanMeal={(trigger) => openDialog(todayKey(), trigger)}
            />

            {banner && (
              <div className="status-banner" role="status" style={{ marginTop: 18 }}>
                <span aria-hidden="true">⚠️</span>
                <span>
                  <strong>Showing the last loaded week.</strong> {banner}
                </span>
                <button type="button" className="btn btn--ghost" onClick={() => void load()}>
                  <IconRefresh />
                  Refresh
                </button>
              </div>
            )}

            <div className="workspace">
              <WeekBoard
                meals={overview?.meals ?? []}
                busyIds={busyIds}
                onAdd={openDialog}
                onAdvance={handleAdvance}
                onDelete={handleDeleteMeal}
              />

              <aside className="side">
                <ShoppingPanel
                  items={overview?.shopping ?? []}
                  busyIds={busyIds}
                  onAdd={handleAddShoppingItem}
                  onToggle={handleToggleShoppingItem}
                  onDelete={handleDeleteShoppingItem}
                />
                <ActivityPanel entries={overview?.activity ?? []} />
              </aside>
            </div>
          </>
        )}
      </main>

      {dialog.open && (
        <PlanMealDialog
          defaultDay={dialog.day}
          submitting={dialogSubmitting}
          onClose={closeDialog}
          onSubmit={handlePlanMeal}
        />
      )}

      {toast && (
        <Toast tone={toast.tone} message={toast.message} onDismiss={() => setToast(null)} />
      )}
    </div>
  );
}
