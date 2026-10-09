import { For, Show, type JSX } from 'solid-js';
import type { FormFailure } from '../errors';
import { toasts, dismissToast } from '../state';

export interface FieldProps {
  id: string;
  label: string;
  hint?: string;
  error?: string | undefined;
  children: JSX.Element;
}

export function Field(props: FieldProps): JSX.Element {
  return (
    <div class="field" classList={{ 'field--invalid': Boolean(props.error) }}>
      <label class="field__label" for={props.id}>
        {props.label}
      </label>
      {props.children}
      <Show when={props.hint}>{(hint) => <p class="field__hint">{hint()}</p>}</Show>
      <Show when={props.error}>
        {(error) => (
          <p class="field__error" role="alert">
            {error()}
          </p>
        )}
      </Show>
    </div>
  );
}

export type BadgeTone =
  'neutral' | 'planned' | 'active' | 'completed' | 'cancelled' | 'observed' | 'skipped' | 'queued';

export function badgeTone(value: string): BadgeTone {
  const normalized = value.trim().toLowerCase();
  if (
    normalized === 'active' ||
    normalized === 'in-progress' ||
    normalized === 'inprogress' ||
    normalized === 'in_progress'
  ) {
    return 'active';
  }
  if (normalized === 'completed' || normalized === 'complete' || normalized === 'done')
    return 'completed';
  if (normalized === 'cancelled' || normalized === 'canceled') return 'cancelled';
  if (normalized === 'planned' || normalized === 'scheduled') return 'planned';
  if (normalized === 'observed') return 'observed';
  if (normalized === 'skipped') return 'skipped';
  if (normalized === 'queued') return 'queued';
  return 'neutral';
}

export interface StatusBadgeProps {
  value: string;
  label?: string;
  testId?: string;
}

export function StatusBadge(props: StatusBadgeProps): JSX.Element {
  return (
    <span class={`badge badge--${badgeTone(props.value)}`} data-testid={props.testId}>
      <span class="badge__dot" aria-hidden="true" />
      {props.label ?? props.value}
    </span>
  );
}

export interface ProgressBarProps {
  value: number;
  label: string;
  testId?: string;
  showValue?: boolean;
}

export function ProgressBar(props: ProgressBarProps): JSX.Element {
  return (
    <div
      class="progress"
      role="progressbar"
      aria-label={props.label}
      aria-valuemin="0"
      aria-valuemax="100"
      aria-valuenow={props.value}
      data-testid={props.testId}
    >
      <div class="progress__track">
        <div class="progress__fill" style={{ width: `${props.value}%` }} />
      </div>
      <Show when={props.showValue !== false}>
        <span class="progress__value">{props.value}%</span>
      </Show>
    </div>
  );
}

export interface MetricCardProps {
  testId: string;
  label: string;
  value: string;
  hint?: string;
  progress?: number;
}

export function MetricCard(props: MetricCardProps): JSX.Element {
  return (
    <article class="metric" data-testid={props.testId}>
      <p class="metric__label">{props.label}</p>
      <p class="metric__value">{props.value}</p>
      <Show when={props.progress !== undefined}>
        <ProgressBar
          value={props.progress ?? 0}
          label={`${props.label} progress`}
          showValue={false}
        />
      </Show>
      <Show when={props.hint}>{(hint) => <p class="metric__hint">{hint()}</p>}</Show>
    </article>
  );
}

export function LoadingState(props: { label: string }): JSX.Element {
  return (
    <div class="state state--loading" role="status" aria-live="polite">
      <span class="spinner" aria-hidden="true" />
      <p class="state__title">{props.label}</p>
    </div>
  );
}

export interface EmptyStateProps {
  title: string;
  hint?: string;
  testId?: string;
  children?: JSX.Element;
}

export function EmptyState(props: EmptyStateProps): JSX.Element {
  return (
    <div class="state state--empty" data-testid={props.testId}>
      <div class="empty-art" aria-hidden="true">
        <span class="empty-art__star empty-art__star--a" />
        <span class="empty-art__star empty-art__star--b" />
        <span class="empty-art__star empty-art__star--c" />
        <span class="empty-art__moon" />
        <span class="empty-art__horizon" />
      </div>
      <h3 class="state__title">{props.title}</h3>
      <Show when={props.hint}>{(hint) => <p class="state__hint">{hint()}</p>}</Show>
      <Show when={props.children}>
        <div class="state__actions">{props.children}</div>
      </Show>
    </div>
  );
}

export interface ErrorStateProps {
  title?: string;
  message: string;
  details?: readonly string[];
  onRetry: () => void;
  testId?: string;
}

export function ErrorState(props: ErrorStateProps): JSX.Element {
  return (
    <div class="state state--error" role="alert" data-testid={props.testId}>
      <h3 class="state__title">{props.title ?? 'We could not load this view'}</h3>
      <p class="state__message">{props.message}</p>
      <Show when={(props.details ?? []).length > 0}>
        <ul class="state__details">
          <For each={props.details ?? []}>{(detail) => <li>{detail}</li>}</For>
        </ul>
      </Show>
      <div class="state__actions">
        <button type="button" class="button" onClick={() => props.onRetry()}>
          Try again
        </button>
      </div>
    </div>
  );
}

export interface FormErrorAlertProps {
  failure: FormFailure | null;
  testId?: string;
}

export function FormErrorAlert(props: FormErrorAlertProps): JSX.Element {
  return (
    <Show when={props.failure}>
      {(failure) => (
        <div class="alert alert--error" role="alert" data-testid={props.testId ?? 'form-error'}>
          <p class="alert__message">{failure().message}</p>
          <Show when={failure().details.length > 0}>
            <ul class="alert__details">
              <For each={failure().details}>
                {(detail) => (
                  <li>
                    {detail.field ? <strong>{detail.field}: </strong> : null}
                    {detail.message}
                  </li>
                )}
              </For>
            </ul>
          </Show>
        </div>
      )}
    </Show>
  );
}

export function ToastHost(): JSX.Element {
  return (
    <div class="toast-host" data-testid="toast" role="status" aria-live="polite">
      <For each={toasts()}>
        {(toast) => (
          <div class={`toast toast--${toast.tone}`} data-testid="toast-message">
            <span class="toast__message">{toast.message}</span>
            <button
              type="button"
              class="toast__dismiss"
              aria-label={`Dismiss notification: ${toast.message}`}
              onClick={() => dismissToast(toast.id)}
            >
              ✕
            </button>
          </div>
        )}
      </For>
    </div>
  );
}
