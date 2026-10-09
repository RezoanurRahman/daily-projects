/**
 * Nightward Express application.
 *
 * `createApp` wires the HTTP surface onto a `NightwardDatabase`: zod request
 * validation first (`src/server/validation.ts`), then the synchronous
 * repository (`src/server/repository.ts`). Every failure is rendered as the
 * shared envelope `{ error: { code, message, details? } }` and every API
 * response is `Cache-Control: no-store`. Unknown `/api/*` paths always answer
 * JSON 404 so the SPA fallback can never swallow an API request.
 *
 * The dashboard and analytics payloads carry the canonical shared contracts
 * plus two client-compatibility aliases (`kindBreakdown` and per-member
 * assignment/observation counts) that mirror what the SolidJS views read.
 */

import fs from 'node:fs';
import path from 'node:path';
import express, { type ErrorRequestHandler, type Express, type Response } from 'express';
import type {
  AnalyticsData,
  ApiError,
  Assignment,
  DashboardData,
  KindBreakdown,
  Member,
  MemberLoad,
  Session,
  Target,
} from '../shared/contracts.js';
import type { NightwardDatabase } from './db.js';
import {
  createRepository,
  StorageError,
  type NightwardRepository,
  type SessionDetail,
  type StorageErrorCode,
} from './repository.js';
import {
  ACTIVITY_DEFAULT_LIMIT,
  activityQuerySchema,
  analyticsQuerySchema,
  createAssignmentSchema,
  createMemberSchema,
  createSessionSchema,
  createTargetSchema,
  membersQuerySchema,
  parseIdParam,
  parseInput,
  sessionStatusSchema,
  sessionsQuerySchema,
  targetsQuerySchema,
  updateAssignmentSchema,
  updateMemberSchema,
  updateSessionSchema,
  type FieldErrors,
} from './validation.js';

export interface CreateAppOptions {
  /**
   * Directory of the built SolidJS client. When present, assets are served
   * statically and any non-API GET falls back to `index.html`.
   */
  clientDir?: string;
}

type ApiErrorCode = 'VALIDATION_ERROR' | 'NOT_FOUND' | 'CONFLICT' | 'INTERNAL_ERROR';

const STORAGE_ERROR_CODES: Readonly<Record<StorageErrorCode, ApiErrorCode>> = {
  VALIDATION: 'VALIDATION_ERROR',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
};

// ------------------------------------------------------------------ helpers

function sendError(
  response: Response,
  status: number,
  code: ApiErrorCode,
  message: string,
  details?: FieldErrors,
): void {
  const payload: ApiError =
    details === undefined || Object.keys(details).length === 0
      ? { error: { code, message } }
      : { error: { code, message, details } };
  response.status(status).json(payload);
}

function sendValidation(response: Response, errors: FieldErrors): void {
  sendError(response, 400, 'VALIDATION_ERROR', 'The request failed validation.', errors);
}

/** Strips the repository's embedded assignment/activity lists off a session. */
function sessionOnly(detail: SessionDetail): Session {
  const { assignments: _assignments, activity: _activity, ...session } = detail;
  return session;
}

/** Client-facing breakdown row: the count the dashboard bars render. */
interface KindBreakdownRow extends KindBreakdown {
  count: number;
}

interface MemberLoadRow extends MemberLoad {
  callsign: string;
  assignments: number;
  observations: number;
}

interface DashboardPayload extends Omit<DashboardData, 'memberLoad'> {
  kindBreakdown: KindBreakdownRow[];
  memberLoad: MemberLoadRow[];
}

interface AnalyticsPayload extends Omit<AnalyticsData, 'byKind'> {
  kindBreakdown: KindBreakdownRow[];
}

function kindBreakdownRows(rows: readonly KindBreakdown[]): KindBreakdownRow[] {
  return rows.map((row) => ({
    kind: row.kind,
    count: row.planned,
    planned: row.planned,
    observed: row.observed,
  }));
}

interface MemberTally {
  assignments: number;
  observations: number;
}

/** Per-member assignment and observation counts across every session. */
function assignmentTallies(repository: NightwardRepository): Map<number, MemberTally> {
  const tallies = new Map<number, MemberTally>();
  for (const summary of repository.listSessions()) {
    for (const assignment of repository.getSession(summary.id).assignments) {
      const tally = tallies.get(assignment.memberId) ?? { assignments: 0, observations: 0 };
      tally.assignments += 1;
      if (assignment.status === 'observed') {
        tally.observations += 1;
      }
      tallies.set(assignment.memberId, tally);
    }
  }
  return tallies;
}

function dashboardPayload(repository: NightwardRepository): DashboardPayload {
  const dashboard = repository.getDashboard();
  const tallies = assignmentTallies(repository);
  const callsigns = new Map(repository.listMembers().map((member) => [member.id, member.callsign]));
  return {
    ...dashboard,
    kindBreakdown: kindBreakdownRows(dashboard.typeBreakdown),
    memberLoad: dashboard.memberLoad.map((entry) => ({
      ...entry,
      callsign: callsigns.get(entry.memberId) ?? '',
      assignments: tallies.get(entry.memberId)?.assignments ?? 0,
      observations: tallies.get(entry.memberId)?.observations ?? 0,
    })),
  };
}

function analyticsPayload(analytics: AnalyticsData): AnalyticsPayload {
  return { ...analytics, kindBreakdown: kindBreakdownRows(analytics.byKind) };
}

/** Static assets plus the SPA fallback for anything that is not `/api`. */
function attachClient(app: Express, clientDir: string): void {
  const resolved = path.resolve(clientDir);
  const indexPath = path.join(resolved, 'index.html');
  const indexExists = fs.existsSync(indexPath);

  app.use(express.static(resolved));
  app.use((request, response, next) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      next();
      return;
    }
    if (request.path === '/api' || request.path.startsWith('/api/')) {
      next();
      return;
    }
    if (!indexExists) {
      next();
      return;
    }
    response.sendFile(indexPath, (error) => {
      if (error) {
        next(error);
      }
    });
  });
}

function isJsonBodyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { type?: unknown }).type === 'entity.parse.failed'
  );
}

function isBodyTooLargeError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { type?: unknown }).type === 'entity.too.large'
  );
}

const errorHandler: ErrorRequestHandler = (error, _request, response, _next) => {
  if (response.headersSent) {
    _next(error);
    return;
  }
  if (error instanceof StorageError) {
    sendError(
      response,
      error.status,
      STORAGE_ERROR_CODES[error.code],
      error.message,
      error.details ?? undefined,
    );
    return;
  }
  if (isJsonBodyError(error)) {
    sendError(response, 400, 'VALIDATION_ERROR', 'The request body is not valid JSON.', {
      body: 'Send a JSON object.',
    });
    return;
  }
  if (isBodyTooLargeError(error)) {
    sendError(response, 413, 'VALIDATION_ERROR', 'The request body is too large.');
    return;
  }
  console.error('Nightward could not handle a request:', error);
  sendError(response, 500, 'INTERNAL_ERROR', 'Nightward could not complete that request.');
};

// -------------------------------------------------------------------- routes

function createApiRouter(repository: NightwardRepository): express.Router {
  const api = express.Router();

  api.use((_request, response, next) => {
    response.setHeader('Cache-Control', 'no-store');
    next();
  });

  api.get('/health', (_request, response) => {
    response.json({ status: 'ok', storage: 'sqlite' });
  });

  api.get('/dashboard', (_request, response) => {
    response.json(dashboardPayload(repository));
  });

  api.get('/analytics', (request, response) => {
    const query = parseInput(analyticsQuerySchema, request.query);
    if (!query.ok) {
      sendValidation(response, query.errors);
      return;
    }
    response.json(analyticsPayload(repository.getAnalytics(query.data.from, query.data.to)));
  });

  api.get('/sessions', (request, response) => {
    const query = parseInput(sessionsQuerySchema, request.query);
    if (!query.ok) {
      sendValidation(response, query.errors);
      return;
    }
    response.json({ sessions: repository.listSessions(query.data) });
  });

  api.post('/sessions', (request, response) => {
    const body = parseInput(createSessionSchema, request.body);
    if (!body.ok) {
      sendValidation(response, body.errors);
      return;
    }
    response.status(201).json({ session: sessionOnly(repository.createSession(body.data)) });
  });

  api.get('/sessions/:id', (request, response) => {
    const id = parseIdParam(request.params.id);
    if (!id.ok) {
      sendValidation(response, id.errors);
      return;
    }
    const detail = repository.getSession(id.data);
    response.json({
      session: sessionOnly(detail),
      assignments: detail.assignments,
      activity: detail.activity,
    });
  });

  api.patch('/sessions/:id', (request, response) => {
    const id = parseIdParam(request.params.id);
    if (!id.ok) {
      sendValidation(response, id.errors);
      return;
    }
    const body = parseInput(updateSessionSchema, request.body);
    if (!body.ok) {
      sendValidation(response, body.errors);
      return;
    }
    response.json({ session: sessionOnly(repository.updateSession(id.data, body.data)) });
  });

  api.post('/sessions/:id/status', (request, response) => {
    const id = parseIdParam(request.params.id);
    if (!id.ok) {
      sendValidation(response, id.errors);
      return;
    }
    const body = parseInput(sessionStatusSchema, request.body);
    if (!body.ok) {
      sendValidation(response, body.errors);
      return;
    }
    response.json({ session: sessionOnly(repository.setSessionStatus(id.data, body.data.status)) });
  });

  api.post('/sessions/:id/assignments', (request, response) => {
    const id = parseIdParam(request.params.id);
    if (!id.ok) {
      sendValidation(response, id.errors);
      return;
    }
    const body = parseInput(createAssignmentSchema, request.body);
    if (!body.ok) {
      sendValidation(response, body.errors);
      return;
    }
    const assignment: Assignment = repository.createAssignment(id.data, body.data);
    response.status(201).json({ assignment });
  });

  api.patch('/assignments/:id', (request, response) => {
    const id = parseIdParam(request.params.id);
    if (!id.ok) {
      sendValidation(response, id.errors);
      return;
    }
    const body = parseInput(updateAssignmentSchema, request.body);
    if (!body.ok) {
      sendValidation(response, body.errors);
      return;
    }
    response.json({ assignment: repository.updateAssignment(id.data, body.data) });
  });

  api.delete('/assignments/:id', (request, response) => {
    const id = parseIdParam(request.params.id);
    if (!id.ok) {
      sendValidation(response, id.errors);
      return;
    }
    const removed = repository.deleteAssignment(id.data);
    response.json({ deleted: true, id: removed.id });
  });

  api.get('/targets', (request, response) => {
    const query = parseInput(targetsQuerySchema, request.query);
    if (!query.ok) {
      sendValidation(response, query.errors);
      return;
    }
    response.json({ targets: repository.listTargets(query.data.q) });
  });

  api.post('/targets', (request, response) => {
    const body = parseInput(createTargetSchema, request.body);
    if (!body.ok) {
      sendValidation(response, body.errors);
      return;
    }
    const target: Target = repository.createTarget(body.data);
    response.status(201).json({ target });
  });

  api.get('/members', (request, response) => {
    const query = parseInput(membersQuerySchema, request.query);
    if (!query.ok) {
      sendValidation(response, query.errors);
      return;
    }
    const members = repository.listMembers(query.data.active);
    const needle = query.data.q?.toLowerCase();
    const filtered =
      needle === undefined
        ? members
        : members.filter((member) => member.name.toLowerCase().includes(needle));
    response.json({ members: filtered });
  });

  api.post('/members', (request, response) => {
    const body = parseInput(createMemberSchema, request.body);
    if (!body.ok) {
      sendValidation(response, body.errors);
      return;
    }
    const member: Member = repository.createMember(body.data);
    response.status(201).json({ member });
  });

  api.patch('/members/:id', (request, response) => {
    const id = parseIdParam(request.params.id);
    if (!id.ok) {
      sendValidation(response, id.errors);
      return;
    }
    const body = parseInput(updateMemberSchema, request.body);
    if (!body.ok) {
      sendValidation(response, body.errors);
      return;
    }
    const member: Member = repository.updateMember(id.data, body.data);
    response.json({ member });
  });

  api.get('/activity', (request, response) => {
    const query = parseInput(activityQuerySchema, request.query);
    if (!query.ok) {
      sendValidation(response, query.errors);
      return;
    }
    response.json({
      activity: repository.listActivity(query.data.limit ?? ACTIVITY_DEFAULT_LIMIT),
    });
  });

  api.get('/export.csv', (_request, response) => {
    response.setHeader('Content-Type', 'text/csv; charset=utf-8');
    response.setHeader('Content-Disposition', 'attachment; filename="nightward-export.csv"');
    response.send(repository.exportCsv());
  });

  api.use((request, response) => {
    sendError(
      response,
      404,
      'NOT_FOUND',
      `No API route matches ${request.method} ${request.originalUrl}.`,
    );
  });

  return api;
}

/**
 * Builds the Nightward Express app for an already-open database handle.
 * Injected tests pass an in-memory handle; `src/server/index.ts` passes the
 * durable handle plus the compiled client directory.
 */
export function createApp(db: NightwardDatabase, options: CreateAppOptions = {}): Express {
  const repository = createRepository(db);
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  app.use('/api', createApiRouter(repository));

  if (options.clientDir !== undefined) {
    attachClient(app, options.clientDir);
  }

  app.use(errorHandler);
  return app;
}
