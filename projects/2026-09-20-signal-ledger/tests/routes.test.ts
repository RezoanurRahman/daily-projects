import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer } from '../server/index.js';
import type { Decision } from '../shared/types.js';

type Server = Awaited<ReturnType<typeof createServer>>;

const parseJson = <T>(payload: string): T => JSON.parse(payload) as unknown as T;

const isIsoTimestamp = (value: unknown): boolean =>
  typeof value === 'string' && !Number.isNaN(Date.parse(value));

describe('HTTP API', () => {
  let server: Server;

  beforeAll(async () => {
    server = await createServer();
  });

  afterAll(async () => {
    await server.stop();
  });

  it('GET /api/health reports a healthy service', async () => {
    const response = await server.inject({ method: 'GET', url: '/api/health' });

    expect(response.statusCode).toBe(200);

    const body = parseJson<{ status: string; service?: string }>(response.payload);

    expect(body.status).toBe('ok');
    if (body.service !== undefined) {
      expect(body.service).toBe('signal-ledger');
    }
  });

  it('GET /api/decisions returns the seeded decisions', async () => {
    const response = await server.inject({ method: 'GET', url: '/api/decisions' });

    expect(response.statusCode).toBe(200);

    const body = parseJson<Decision[]>(response.payload);

    expect(Array.isArray(body)).toBe(true);
    expect(body.length).toBeGreaterThanOrEqual(4);

    for (const decision of body) {
      expect(typeof decision.id).toBe('string');
      expect(decision.id.length).toBeGreaterThan(0);
      expect(decision.title.trim().length).toBeGreaterThan(0);
      expect(isIsoTimestamp(decision.createdAt)).toBe(true);
      expect(isIsoTimestamp(decision.updatedAt)).toBe(true);
      expect(Array.isArray(decision.actions)).toBe(true);
    }
  });
});
