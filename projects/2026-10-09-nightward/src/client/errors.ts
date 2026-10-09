import { isRecord, isUnknownArray, type JsonRecord } from './guards';

export type ApiErrorKind = 'http' | 'network' | 'parse';

export interface ApiDetail {
  field: string | null;
  message: string;
}

export interface ApiErrorOptions {
  status?: number;
  details?: ApiDetail[];
  kind?: ApiErrorKind;
}

export class ApiError extends Error {
  readonly status: number;
  readonly details: ApiDetail[];
  readonly kind: ApiErrorKind;

  constructor(message: string, options: ApiErrorOptions = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = options.status ?? 0;
    this.details = options.details ?? [];
    this.kind = options.kind ?? 'http';
  }

  detailFor(field: string): string | null {
    const match = this.details.find((detail) => detail.field === field);
    return match ? match.message : null;
  }
}

export interface FormFailure {
  message: string;
  details: ApiDetail[];
}

export function failureForField(failure: FormFailure | null, field: string): string | undefined {
  if (!failure) return undefined;
  const match = failure.details.find((detail) => detail.field === field);
  return match ? match.message : undefined;
}

export function failureFrom(error: unknown): FormFailure {
  if (error instanceof ApiError) return { message: error.message, details: error.details };
  if (error instanceof Error) return { message: error.message, details: [] };
  return { message: 'Something went wrong. Try again in a moment.', details: [] };
}

export interface ErrorSummary {
  message: string;
  details: string[];
}

export function describeError(error: unknown): ErrorSummary {
  const failure = failureFrom(error);
  return {
    message: failure.message,
    details: failure.details.map((detail) =>
      detail.field ? `${detail.field}: ${detail.message}` : detail.message,
    ),
  };
}

function messageOf(source: unknown): string {
  if (typeof source === 'string') return source.trim();
  if (!isRecord(source)) return '';
  const direct = source.message;
  if (typeof direct === 'string' && direct.trim() !== '') return direct.trim();
  const error = source.error;
  if (typeof error === 'string' && error.trim() !== '') return error.trim();
  if (isRecord(error)) {
    const nested = error.message;
    if (typeof nested === 'string' && nested.trim() !== '') return nested.trim();
  }
  const detail = source.detail;
  if (typeof detail === 'string' && detail.trim() !== '') return detail.trim();
  return '';
}

function toDetail(entry: unknown): ApiDetail {
  if (typeof entry === 'string') return { field: null, message: entry };
  if (isRecord(entry)) {
    const messageEntry = entry.message ?? entry.detail ?? entry.error ?? entry.msg;
    const message =
      typeof messageEntry === 'string' && messageEntry.trim() !== ''
        ? messageEntry.trim()
        : 'Invalid value.';
    const fieldEntry = entry.field ?? entry.path ?? entry.param ?? entry.name;
    const field =
      typeof fieldEntry === 'string' && fieldEntry.trim() !== '' ? fieldEntry.trim() : null;
    return { field, message };
  }
  return { field: null, message: String(entry) };
}

const DETAIL_MESSAGE_KEYS = ['message', 'detail', 'error', 'msg'] as const;

/**
 * True when a record reads as one field-level detail instead of a `{ field: message }` map.
 * A map such as `{ name: "Name is required." }` has no message key and is kept as a map.
 */
function isDetailRecord(record: JsonRecord): boolean {
  return DETAIL_MESSAGE_KEYS.some((key) => record[key] !== undefined);
}

function messageFromValue(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() === '' ? null : value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (isUnknownArray(value)) {
    const parts = value.map(messageFromValue).filter((part): part is string => part !== null);
    return parts.length > 0 ? parts.join(', ') : null;
  }
  if (isRecord(value)) {
    const nested = messageOf(value);
    return nested === '' ? null : nested;
  }
  return null;
}

/**
 * The API envelope carries `details` as `Record<string, string>` (field -> message); arrays of
 * `{ field, message }` objects and nested `errors` arrays are still accepted for older shapes.
 */
function collectDetails(payload: unknown): ApiDetail[] {
  const sources: unknown[] = [];
  if (isRecord(payload)) {
    sources.push(payload.details, payload.errors);
    if (isRecord(payload.error)) sources.push(payload.error.details, payload.error.errors);
  }
  const details: ApiDetail[] = [];
  for (const source of sources) {
    if (isUnknownArray(source)) {
      for (const entry of source) details.push(toDetail(entry));
    } else if (isRecord(source)) {
      if (isDetailRecord(source)) {
        details.push(toDetail(source));
      } else {
        for (const [field, value] of Object.entries(source)) {
          const message = messageFromValue(value);
          if (message !== null) details.push({ field, message });
        }
      }
    } else if (typeof source === 'string' && source.trim() !== '') {
      details.push({ field: null, message: source.trim() });
    }
  }
  return details;
}

/**
 * The API is expected to answer failures with `{ error: { message, details } }`, but older
 * shapes such as `{ error: "..." }` or a bare string body are accepted as well so a single
 * unexpected response never turns into an unreadable error.
 */
export function parseErrorPayload(
  status: number,
  payload: unknown,
): { message: string; details: ApiDetail[] } {
  const details = collectDetails(payload);
  const message = messageOf(payload);
  if (message) return { message, details };
  return { message: defaultMessage(status), details };
}

function defaultMessage(status: number): string {
  if (status === 400)
    return 'The server rejected that request. Check the highlighted fields and try again.';
  if (status === 404) return 'That record is no longer available. Refresh and try again.';
  if (status === 409) return 'That change conflicts with the current schedule.';
  if (status === 422) return 'Some values were not accepted. Check the highlighted fields.';
  if (status >= 500) return 'The Nightward server ran into a problem. Try again in a moment.';
  return `The request failed with status ${status}.`;
}
