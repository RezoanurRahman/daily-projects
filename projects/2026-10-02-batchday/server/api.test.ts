import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Meal, Overview, ShoppingItem } from '../src/shared/types.js';
import { createApp } from './app.js';
import { MealStore } from './store.js';

let server: http.Server;
let baseUrl: string;

interface ApiResponse {
  status: number;
  headers: Headers;
  body: unknown;
  text: string;
}

async function request(path: string, init: RequestInit = {}): Promise<ApiResponse> {
  const response = await fetch(`${baseUrl}${path}`, init);
  const text = await response.text();
  let body: unknown = null;
  if (text.length > 0) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  return { status: response.status, headers: response.headers, body, text };
}

function jsonInit(method: string, payload?: unknown): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  };
}

async function createMeal(title: string): Promise<Meal> {
  const response = await request(
    '/api/meals',
    jsonInit('POST', {
      title,
      emoji: '🥘',
      day: 'thu',
      slot: 'dinner',
      servings: 4,
      prepMinutes: 40,
      tags: ['batch'],
      ingredients: ['lentils', 'tomatoes'],
    }),
  );
  expect(response.status).toBe(201);
  return response.body as Meal;
}

beforeAll(async () => {
  const app = createApp(new MealStore({ now: () => new Date('2026-10-02T12:00:00.000Z') }));
  server = http.createServer();
  server.on('request', app.handler);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  if (!server.listening) {
    return;
  }
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
    server.closeAllConnections();
  });
});

describe('Batchday API', () => {
  it('reports health', async () => {
    const response = await request('/api/health');

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toMatch(/application\/json/);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.body).toEqual({ status: 'ok', service: 'batchday' });
  });

  it('returns a consistent overview', async () => {
    const response = await request('/api/overview');
    expect(response.status).toBe(200);

    const overview = response.body as Overview;
    expect(Array.isArray(overview.meals)).toBe(true);
    expect(Array.isArray(overview.shopping)).toBe(true);
    expect(Array.isArray(overview.activities)).toBe(true);
    expect(overview.meals.length).toBeGreaterThanOrEqual(8);
    expect(overview.shopping.length).toBeGreaterThanOrEqual(7);
    expect(overview.stats.totalServings).toBe(
      overview.meals.reduce((total, meal) => total + meal.servings, 0),
    );
    expect(overview.stats.shoppingRemaining).toBe(
      overview.shopping.filter((item) => !item.checked).length,
    );
  });

  it('creates a meal and reflects it in the overview', async () => {
    const meal = await createMeal('Batchday Test Stew');

    expect(meal.id).toBeTruthy();
    expect(meal.title).toBe('Batchday Test Stew');
    expect(meal.status).toBe('planned');
    expect(meal.servings).toBe(4);
    expect(meal.createdAt).toBe('2026-10-02T12:00:00.000Z');

    const overview = await request('/api/overview');
    expect((overview.body as Overview).meals.some((entry) => entry.id === meal.id)).toBe(true);
  });

  it('updates a meal status and validates the payload', async () => {
    const meal = await createMeal('Status Test Bowl');

    const updated = await request(
      `/api/meals/${meal.id}/status`,
      jsonInit('PATCH', { status: 'ready' }),
    );
    expect(updated.status).toBe(200);
    expect((updated.body as Meal).status).toBe('ready');

    const invalid = await request(
      `/api/meals/${meal.id}/status`,
      jsonInit('PATCH', { status: 'frozen' }),
    );
    expect(invalid.status).toBe(400);
    expect((invalid.body as { error: string }).error).toMatch(/status/i);

    const missingStatus = await request(`/api/meals/${meal.id}/status`, jsonInit('PATCH', {}));
    expect(missingStatus.status).toBe(400);

    const missingMeal = await request(
      '/api/meals/meal-does-not-exist/status',
      jsonInit('PATCH', { status: 'ready' }),
    );
    expect(missingMeal.status).toBe(404);
  });

  it('deletes a meal with an empty 204 response', async () => {
    const meal = await createMeal('Delete Test Curry');

    const deleted = await request(`/api/meals/${meal.id}`, { method: 'DELETE' });
    expect(deleted.status).toBe(204);
    expect(deleted.text).toBe('');
    expect(deleted.headers.get('content-type')).toBeNull();

    const again = await request(`/api/meals/${meal.id}`, { method: 'DELETE' });
    expect(again.status).toBe(404);

    const overview = await request('/api/overview');
    expect((overview.body as Overview).meals.some((entry) => entry.id === meal.id)).toBe(false);
  });

  it('creates, toggles and deletes shopping items', async () => {
    const created = await request(
      '/api/shopping',
      jsonInit('POST', { name: 'Test Chickpeas', quantity: 2, unit: 'cans', category: 'pantry' }),
    );
    expect(created.status).toBe(201);
    const item = created.body as ShoppingItem;
    expect(item.checked).toBe(false);
    expect(item.name).toBe('Test Chickpeas');

    const checked = await request(`/api/shopping/${item.id}`, jsonInit('PATCH', { checked: true }));
    expect(checked.status).toBe(200);
    expect((checked.body as ShoppingItem).checked).toBe(true);

    const unchecked = await request(
      `/api/shopping/${item.id}`,
      jsonInit('PATCH', { checked: false }),
    );
    expect(unchecked.status).toBe(200);
    expect((unchecked.body as ShoppingItem).checked).toBe(false);

    const invalid = await request(
      `/api/shopping/${item.id}`,
      jsonInit('PATCH', { checked: 'yes' }),
    );
    expect(invalid.status).toBe(400);

    const missingItem = await request(
      '/api/shopping/shop-does-not-exist',
      jsonInit('PATCH', { checked: true }),
    );
    expect(missingItem.status).toBe(404);

    const deleted = await request(`/api/shopping/${item.id}`, { method: 'DELETE' });
    expect(deleted.status).toBe(204);
    expect(deleted.text).toBe('');

    const gone = await request(`/api/shopping/${item.id}`, jsonInit('PATCH', { checked: true }));
    expect(gone.status).toBe(404);
  });

  it('rejects malformed and invalid bodies without crashing', async () => {
    const malformed = await request('/api/meals', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{ "title": ',
    });
    expect(malformed.status).toBe(400);
    expect((malformed.body as { error: string }).error).toMatch(/json/i);

    const empty = await request('/api/meals', { method: 'POST' });
    expect(empty.status).toBe(400);

    const arrayBody = await request('/api/meals', jsonInit('POST', [1, 2, 3]));
    expect(arrayBody.status).toBe(400);

    const missingTitle = await request(
      '/api/meals',
      jsonInit('POST', { day: 'mon', slot: 'dinner', servings: 2, prepMinutes: 10 }),
    );
    expect(missingTitle.status).toBe(400);
    expect((missingTitle.body as { error: string }).error).toMatch(/title/i);

    const badServings = await request(
      '/api/meals',
      jsonInit('POST', {
        title: 'Bad Servings',
        day: 'mon',
        slot: 'dinner',
        servings: 0,
        prepMinutes: 10,
      }),
    );
    expect(badServings.status).toBe(400);

    const oversized = await request('/api/meals', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'x'.repeat(70 * 1024),
        day: 'mon',
        slot: 'dinner',
        servings: 1,
        prepMinutes: 1,
      }),
    });
    expect(oversized.status).toBe(413);

    const health = await request('/api/health');
    expect(health.status).toBe(200);
  });

  it('returns JSON errors for unknown routes and methods', async () => {
    const unknown = await request('/api/does-not-exist');
    expect(unknown.status).toBe(404);
    expect((unknown.body as { error: string }).error).toMatch(/unknown api route/i);

    const unknownPage = await request('/not-an-api-route');
    expect(unknownPage.status).toBe(404);
    expect((unknownPage.body as { error: string }).error).toBeTruthy();

    const wrongMethod = await request('/api/health', { method: 'DELETE' });
    expect(wrongMethod.status).toBe(405);
    expect(wrongMethod.headers.get('allow')).toBe('GET, OPTIONS');

    const listMeals = await request('/api/meals', { method: 'GET' });
    expect(listMeals.status).toBe(405);
    expect(listMeals.headers.get('allow')).toBe('POST, OPTIONS');

    const patchMeal = await request('/api/meals/meal-1', jsonInit('PATCH', { status: 'ready' }));
    expect(patchMeal.status).toBe(405);
    expect(patchMeal.headers.get('allow')).toBe('DELETE, OPTIONS');
  });

  it('answers permissive CORS preflight requests', async () => {
    const response = await request('/api/meals', { method: 'OPTIONS' });
    expect(response.status).toBe(204);
    expect(response.headers.get('access-control-allow-origin')).toBe('*');
    expect(response.headers.get('access-control-allow-methods')).toContain('PATCH');
    expect(response.headers.get('access-control-allow-headers')).toContain('Content-Type');
  });
});
