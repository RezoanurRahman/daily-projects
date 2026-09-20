import type { Lifecycle, Request, ResponseToolkit, Server } from '@hapi/hapi';
import {
  isConfidence,
  isDecisionStatus,
  isRecord,
  type ActionInput,
  type ActionPatch,
  type DecisionFilters,
  type DecisionInput,
  type DecisionPatch,
  type DecisionStatus,
  type HealthResponse,
} from '../shared/types.js';
import { LedgerError, type LedgerStore, ValidationError } from './store.js';

const MAX_ACTIVITY_LIMIT = 200;
const DEFAULT_ACTIVITY_LIMIT = 25;

function errorResponse(error: unknown, h: ResponseToolkit) {
  if (error instanceof LedgerError) {
    return h
      .response({
        statusCode: error.statusCode,
        error: error.statusCode === 404 ? 'Not Found' : 'Bad Request',
        message: error.message,
      })
      .code(error.statusCode);
  }

  const message = error instanceof Error ? error.message : 'Unexpected server error';
  return h.response({ statusCode: 500, error: 'Internal Server Error', message }).code(500);
}

function handle(handler: Lifecycle.Method): Lifecycle.Method {
  return (request, h, err) => {
    try {
      return handler.call(request, request, h, err);
    } catch (error) {
      return errorResponse(error, h);
    }
  };
}

function readParam(value: unknown, name: string): string {
  if (typeof value !== 'string' || value === '') {
    throw new ValidationError(`route parameter "${name}" is required`);
  }

  return value;
}

function asRecord(payload: unknown): Record<string, unknown> {
  if (!isRecord(payload)) {
    throw new ValidationError('request payload must be a JSON object');
  }

  return payload;
}

function readText(body: Record<string, unknown>, field: string, required = false): string {
  const value = body[field];

  if (value === undefined || value === null) {
    if (required) {
      throw new ValidationError(`${field} is required and must be a non-empty string`);
    }

    return '';
  }

  if (typeof value !== 'string') {
    throw new ValidationError(`${field} must be a string`);
  }

  const trimmed = value.trim();
  if (required && trimmed === '') {
    throw new ValidationError(`${field} is required and must be a non-empty string`);
  }

  return trimmed;
}

function readBoolean(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') {
    throw new ValidationError(`${field} must be a boolean`);
  }

  return value;
}

function readStatus(value: unknown): DecisionStatus {
  if (!isDecisionStatus(value)) {
    throw new ValidationError('status must be one of proposed, decided, deferred, archived');
  }

  return value;
}

function readConfidence(value: unknown): 'low' | 'medium' | 'high' {
  if (!isConfidence(value)) {
    throw new ValidationError('confidence must be one of low, medium, high');
  }

  return value;
}

function readDate(value: unknown, field: string): string | null {
  if (value === null) {
    return null;
  }

  if (typeof value !== 'string') {
    throw new ValidationError(`${field} must be an ISO date string or null`);
  }

  const trimmed = value.trim();
  if (trimmed === '') {
    return null;
  }

  if (Number.isNaN(Date.parse(trimmed))) {
    throw new ValidationError(`${field} must be a valid ISO date string`);
  }

  return trimmed;
}

function readTags(value: unknown): string[] {
  if (!Array.isArray(value)) {
    throw new ValidationError('tags must be an array of strings');
  }

  return value.map((tag) => {
    if (typeof tag !== 'string') {
      throw new ValidationError('tags must be an array of strings');
    }

    return tag;
  });
}

function parseActionInput(payload: unknown): ActionInput {
  const body = asRecord(payload);
  const input: ActionInput = { label: readText(body, 'label', true) };

  if (body.assignee !== undefined) {
    input.assignee = readText(body, 'assignee');
  }

  if (body.dueDate !== undefined) {
    input.dueDate = readDate(body.dueDate, 'dueDate');
  }

  if (body.completed !== undefined) {
    input.completed = readBoolean(body.completed, 'completed');
  }

  return input;
}

function parseActionPatch(payload: unknown): ActionPatch {
  const body = asRecord(payload);
  const patch: ActionPatch = {};

  if (body.label !== undefined) {
    patch.label = readText(body, 'label', true);
  }

  if (body.assignee !== undefined) {
    patch.assignee = readText(body, 'assignee');
  }

  if (body.dueDate !== undefined) {
    patch.dueDate = readDate(body.dueDate, 'dueDate');
  }

  if (body.completed !== undefined) {
    patch.completed = readBoolean(body.completed, 'completed');
  }

  return patch;
}

function parseDecisionInput(payload: unknown): DecisionInput {
  const body = asRecord(payload);
  const input: DecisionInput = { title: readText(body, 'title', true) };

  if (body.question !== undefined) {
    input.question = readText(body, 'question');
  }

  if (body.context !== undefined) {
    input.context = readText(body, 'context');
  }

  if (body.outcome !== undefined) {
    input.outcome = readText(body, 'outcome');
  }

  if (body.owner !== undefined) {
    input.owner = readText(body, 'owner');
  }

  if (body.status !== undefined) {
    input.status = readStatus(body.status);
  }

  if (body.confidence !== undefined) {
    input.confidence = readConfidence(body.confidence);
  }

  if (body.reviewDate !== undefined) {
    input.reviewDate = readDate(body.reviewDate, 'reviewDate');
  }

  if (body.tags !== undefined) {
    input.tags = readTags(body.tags);
  }

  if (body.actions !== undefined) {
    if (!Array.isArray(body.actions)) {
      throw new ValidationError('actions must be an array');
    }

    input.actions = body.actions.map(parseActionInput);
  }

  return input;
}

function parseDecisionPatch(payload: unknown): DecisionPatch {
  const body = asRecord(payload);
  const patch: DecisionPatch = {};

  if (body.title !== undefined) {
    patch.title = readText(body, 'title', true);
  }

  if (body.question !== undefined) {
    patch.question = readText(body, 'question');
  }

  if (body.context !== undefined) {
    patch.context = readText(body, 'context');
  }

  if (body.outcome !== undefined) {
    patch.outcome = readText(body, 'outcome');
  }

  if (body.owner !== undefined) {
    patch.owner = readText(body, 'owner');
  }

  if (body.status !== undefined) {
    patch.status = readStatus(body.status);
  }

  if (body.confidence !== undefined) {
    patch.confidence = readConfidence(body.confidence);
  }

  if (body.reviewDate !== undefined) {
    patch.reviewDate = readDate(body.reviewDate, 'reviewDate');
  }

  if (body.tags !== undefined) {
    patch.tags = readTags(body.tags);
  }

  return patch;
}

/** Hapi may hand back a repeated query parameter as an array; take the first usable value. */
function queryValue(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? undefined : trimmed;
  }

  if (Array.isArray(value)) {
    for (const entry of value) {
      const resolved = queryValue(entry);
      if (resolved !== undefined) {
        return resolved;
      }
    }
  }

  return undefined;
}

function parseStatusFilter(value: unknown): DecisionStatus | undefined {
  const raw = queryValue(value);

  if (raw === undefined || raw.toLowerCase() === 'all') {
    return undefined;
  }

  return readStatus(raw);
}

function parseLimit(value: unknown): number {
  const raw = queryValue(value);

  if (raw === undefined) {
    return DEFAULT_ACTIVITY_LIMIT;
  }

  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new ValidationError('limit must be a non-negative integer');
  }

  return Math.min(parsed, MAX_ACTIVITY_LIMIT);
}

function parseFilters(request: Request): DecisionFilters {
  const filters: DecisionFilters = {};

  const status = parseStatusFilter(request.query.status);
  if (status !== undefined) {
    filters.status = status;
  }

  const query = queryValue(request.query.q) ?? queryValue(request.query.query);
  if (query !== undefined) {
    filters.query = query;
  }

  const tag = queryValue(request.query.tag);
  if (tag !== undefined) {
    filters.tag = tag;
  }

  return filters;
}

export function registerRoutes(server: Server, store: LedgerStore): void {
  server.route([
    {
      method: 'GET',
      path: '/api/health',
      handler: handle((): HealthResponse => ({ status: 'ok', service: 'signal-ledger' })),
    },
    {
      method: 'GET',
      path: '/api/overview',
      handler: handle(() => store.overview()),
    },
    {
      method: 'GET',
      path: '/api/decisions',
      handler: handle((request) => store.list(parseFilters(request))),
    },
    {
      method: 'GET',
      path: '/api/decisions/{id}',
      handler: handle((request) => store.get(readParam(request.params.id, 'id'))),
    },
    {
      method: 'POST',
      path: '/api/decisions',
      handler: handle((request, h) =>
        h.response(store.create(parseDecisionInput(request.payload))).code(201),
      ),
    },
    {
      method: 'PATCH',
      path: '/api/decisions/{id}',
      handler: handle((request) =>
        store.update(readParam(request.params.id, 'id'), parseDecisionPatch(request.payload)),
      ),
    },
    {
      method: 'DELETE',
      path: '/api/decisions/{id}',
      handler: handle((request) => store.remove(readParam(request.params.id, 'id'))),
    },
    {
      method: 'POST',
      path: '/api/decisions/{id}/actions',
      handler: handle((request, h) =>
        h
          .response(
            store.addAction(readParam(request.params.id, 'id'), parseActionInput(request.payload)),
          )
          .code(201),
      ),
    },
    {
      method: 'PATCH',
      path: '/api/decisions/{id}/actions/{actionId}',
      handler: handle((request) =>
        store.updateAction(
          readParam(request.params.id, 'id'),
          readParam(request.params.actionId, 'actionId'),
          parseActionPatch(request.payload),
        ),
      ),
    },
    {
      method: 'PATCH',
      path: '/api/actions/{actionId}',
      handler: handle((request) =>
        store.updateActionById(
          readParam(request.params.actionId, 'actionId'),
          parseActionPatch(request.payload),
        ),
      ),
    },
    {
      method: 'POST',
      path: '/api/actions/{actionId}/toggle',
      handler: handle((request) => {
        const actionId = readParam(request.params.actionId, 'actionId');
        const body = isRecord(request.payload) ? request.payload : {};
        const completed =
          body.completed === undefined
            ? !store.getAction(actionId).completed
            : readBoolean(body.completed, 'completed');

        return store.updateActionById(actionId, { completed });
      }),
    },
    {
      method: 'GET',
      path: '/api/activity',
      handler: handle((request) => store.getActivity(parseLimit(request.query.limit))),
    },
  ]);
}
