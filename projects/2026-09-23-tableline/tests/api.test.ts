import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createServer } from "../src/server/app.js";
import { TablelineStore } from "../src/server/storage.js";
import type { Activity, DashboardStats, Dinner, DinnerTask, Guest } from "../src/shared/types.js";

interface ApiResult {
  status: number;
  body: unknown;
  contentType: string;
  cors: string | null;
}

let server: Server;
let baseUrl: string;

beforeEach(async () => {
  server = createServer({ storage: new TablelineStore(), clientDir: null });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterEach(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
});

async function send(method: string, path: string, payload?: unknown): Promise<ApiResult> {
  const init: RequestInit = { method };
  if (payload !== undefined) {
    init.headers = { "Content-Type": "application/json" };
    init.body = JSON.stringify(payload);
  }
  const response = await fetch(`${baseUrl}${path}`, init);
  const text = await response.text();
  return {
    status: response.status,
    body: text === "" ? null : (JSON.parse(text) as unknown),
    contentType: response.headers.get("content-type") ?? "",
    cors: response.headers.get("access-control-allow-origin"),
  };
}

async function sendRaw(
  method: string,
  path: string,
  payload: string,
  contentType: string,
): Promise<ApiResult> {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { "Content-Type": contentType },
    body: payload,
  });
  const text = await response.text();
  return {
    status: response.status,
    body: text === "" ? null : (JSON.parse(text) as unknown),
    contentType: response.headers.get("content-type") ?? "",
    cors: response.headers.get("access-control-allow-origin"),
  };
}

function dinnersOf(result: ApiResult): Dinner[] {
  return (result.body as { dinners: Dinner[] }).dinners;
}

function dinnerOf(result: ApiResult): Dinner {
  return (result.body as { dinner: Dinner }).dinner;
}

function guestOf(result: ApiResult): Guest {
  return (result.body as { guest: Guest }).guest;
}

function taskOf(result: ApiResult): DinnerTask {
  return (result.body as { task: DinnerTask }).task;
}

function statsOf(result: ApiResult): DashboardStats {
  return (result.body as { stats: DashboardStats }).stats;
}

function activitiesOf(result: ApiResult): Activity[] {
  return (result.body as { activities: Activity[] }).activities;
}

function errorOf(result: ApiResult): string {
  return (result.body as { error: string }).error;
}

const validDinner = {
  title: "Test Kitchen Table",
  date: "2026-10-20",
  time: "19:00",
  venue: "The Test Kitchen",
  host: "Rae Moreno",
  theme: "Small plates",
  capacity: 6,
  notes: "A quiet table for six.",
  menu: ["Roast chicken", "Charred greens", "Apple tart"],
};

describe("health and CORS", () => {
  it("reports the service as healthy", async () => {
    const result = await send("GET", "/api/health");

    expect(result.status).toBe(200);
    const body = result.body as {
      status: string;
      service: string;
      timestamp: string;
    };
    expect(body.status).toBe("ok");
    expect(body.service).toBe("tableline");
    expect(Number.isNaN(Date.parse(body.timestamp))).toBe(false);
    expect(result.contentType).toContain("application/json");
    expect(result.cors).toBe("*");
  });

  it("answers CORS preflight requests", async () => {
    const response = await fetch(`${baseUrl}/api/dinners`, {
      method: "OPTIONS",
    });

    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-methods")).toContain("PATCH");
  });
});

describe("GET /api/dashboard", () => {
  it("summarises the seeded dinners, seats, tasks, and diets", async () => {
    const list = await send("GET", "/api/dinners");
    const dinners = dinnersOf(list);
    const guests = dinners.flatMap((dinner) => dinner.guests);
    const tasks = dinners.flatMap((dinner) => dinner.tasks);

    const result = await send("GET", "/api/dashboard");
    const stats = statsOf(result);

    expect(result.status).toBe(200);
    expect(stats.dinnerCount).toBe(dinners.length);
    expect(stats.dinnerCount).toBe(5);
    expect(stats.upcomingCount).toBe(4);
    expect(stats.confirmedSeats).toBe(guests.filter((guest) => guest.rsvp === "confirmed").length);
    expect(stats.openTasks).toBe(tasks.filter((task) => !task.done).length);
    expect(stats.dietaryFlags).toBe(guests.filter((guest) => guest.dietary !== "none").length);
    expect(stats.openTasks).toBeGreaterThan(0);
    expect(stats.dietaryFlags).toBeGreaterThan(0);
  });
});

describe("GET /api/dinners", () => {
  it("returns every seeded dinner ordered by date", async () => {
    const result = await send("GET", "/api/dinners");
    const dinners = dinnersOf(result);

    expect(result.status).toBe(200);
    expect(dinners).toHaveLength(5);
    expect(dinners.map((dinner) => dinner.status)).toContain("completed");
    expect(dinners.map((dinner) => dinner.status)).toContain("confirmed");
    expect(dinners.map((dinner) => dinner.status)).toContain("planning");
    const dates = dinners.map((dinner) => dinner.date);
    expect([...dates].sort()).toEqual(dates);
    for (const dinner of dinners) {
      expect(dinner.id).toMatch(/^din-\d+$/);
      expect(Array.isArray(dinner.guests)).toBe(true);
      expect(dinner.capacity).toBeGreaterThan(0);
      expect(Array.isArray(dinner.menu)).toBe(true);
    }
  });

  it("filters by status", async () => {
    const planning = await send("GET", "/api/dinners?status=planning");
    const completed = await send("GET", "/api/dinners?status=completed");
    const all = await send("GET", "/api/dinners?status=all");

    expect(planning.status).toBe(200);
    expect(dinnersOf(planning)).toHaveLength(2);
    expect(dinnersOf(planning).every((dinner) => dinner.status === "planning")).toBe(true);
    expect(dinnersOf(completed)).toHaveLength(1);
    expect(dinnersOf(completed).map((dinner) => dinner.status)).toEqual(["completed"]);
    expect(dinnersOf(all)).toHaveLength(5);
  });

  it("rejects an unknown status filter", async () => {
    const result = await send("GET", "/api/dinners?status=cancelled");

    expect(result.status).toBe(400);
    expect(errorOf(result)).toContain("status");
  });

  it("searches titles, venues, hosts, and guests", async () => {
    const byTitle = await send("GET", "/api/dinners?q=fig");
    const byVenue = await send("GET", "/api/dinners?q=bakehouse");
    const byGuest = await send("GET", "/api/dinners?q=kenji");
    const byMenu = await send("GET", "/api/dinners?q=couscous");
    const empty = await send("GET", "/api/dinners?q=zzzzz");

    expect(dinnersOf(byTitle).map((dinner) => dinner.id)).toEqual(["din-1005"]);
    expect(dinnersOf(byVenue).map((dinner) => dinner.id)).toEqual(["din-1003"]);
    expect(dinnersOf(byGuest).map((dinner) => dinner.id)).toEqual(["din-1003"]);
    expect(dinnersOf(byMenu).map((dinner) => dinner.id)).toEqual(["din-1004"]);
    expect(dinnersOf(empty)).toEqual([]);
  });

  it("combines a status filter with a search", async () => {
    const result = await send("GET", "/api/dinners?status=planning&q=noodle");

    expect(result.status).toBe(200);
    expect(dinnersOf(result).map((dinner) => dinner.id)).toEqual(["din-1002"]);
  });

  it("returns one dinner and clones it", async () => {
    const result = await send("GET", "/api/dinners/din-1001");

    expect(result.status).toBe(200);
    const dinner = dinnerOf(result);
    expect(dinner.id).toBe("din-1001");
    expect(dinner.guests.length).toBeGreaterThan(0);

    dinner.title = "Mutated in the client";
    const again = await send("GET", "/api/dinners/din-1001");
    expect(dinnerOf(again).title).toBe("Harvest Table Supper");
  });

  it("returns 404 for an unknown dinner", async () => {
    const result = await send("GET", "/api/dinners/din-9999");

    expect(result.status).toBe(404);
    expect(errorOf(result)).toBe("Dinner not found");
    expect(result.contentType).toContain("application/json");
  });
});

describe("POST /api/dinners", () => {
  it("creates a dinner with a deterministic id", async () => {
    const result = await send("POST", "/api/dinners", validDinner);

    expect(result.status).toBe(201);
    const dinner = dinnerOf(result);
    expect(dinner.id).toBe("din-1006");
    expect(dinner.title).toBe("Test Kitchen Table");
    expect(dinner.status).toBe("planning");
    expect(dinner.guests).toEqual([]);
    expect(dinner.tasks).toEqual([]);

    const list = await send("GET", "/api/dinners");
    expect(dinnersOf(list)).toHaveLength(6);
  });

  it("rejects missing required fields", async () => {
    const cases: Record<string, unknown>[] = [
      { ...validDinner, title: "" },
      { ...validDinner, date: "20-10-2026" },
      { ...validDinner, time: "25:00" },
      { ...validDinner, venue: "   " },
      { ...validDinner, host: "" },
      { ...validDinner, capacity: -2 },
      { ...validDinner, capacity: "many" },
    ];

    for (const payload of cases) {
      const result = await send("POST", "/api/dinners", payload);
      expect(result.status).toBe(400);
      expect(typeof errorOf(result)).toBe("string");
      expect(errorOf(result).length).toBeGreaterThan(0);
    }
  });

  it("treats a zero capacity as no stated limit", async () => {
    const result = await send("POST", "/api/dinners", {
      ...validDinner,
      capacity: 0,
    });

    expect(result.status).toBe(201);
    expect(dinnerOf(result).capacity).toBe(0);
  });

  it("accepts menu lines as an array or a single string", async () => {
    const list = await send("POST", "/api/dinners", {
      ...validDinner,
      menu: ["Sourdough", "Braised leeks"],
    });
    const text = await send("POST", "/api/dinners", {
      ...validDinner,
      title: "Second Test Table",
      menu: "Sourdough; Braised leeks",
    });

    expect(dinnerOf(list).menu).toEqual(["Sourdough", "Braised leeks"]);
    expect(dinnerOf(text).menu).toEqual(["Sourdough", "Braised leeks"]);
  });

  it("rejects malformed JSON", async () => {
    const result = await sendRaw("POST", "/api/dinners", '{"title": "Broken",', "application/json");

    expect(result.status).toBe(400);
    expect(errorOf(result)).toContain("JSON");
  });
});

describe("PATCH /api/dinners/:id", () => {
  it("updates fields and keeps the rest intact", async () => {
    const result = await send("PATCH", "/api/dinners/din-1002", {
      status: "confirmed",
      capacity: 14,
      notes: "Confirmed with the courtyard team.",
    });

    expect(result.status).toBe(200);
    const dinner = dinnerOf(result);
    expect(dinner.status).toBe("confirmed");
    expect(dinner.capacity).toBe(14);
    expect(dinner.notes).toBe("Confirmed with the courtyard team.");
    expect(dinner.title).toBe("Night Market Noodle Social");
    expect(dinner.updatedAt).not.toBe(dinner.createdAt);
  });

  it("moves a dinner out of the upcoming count", async () => {
    const before = statsOf(await send("GET", "/api/dashboard"));
    await send("PATCH", "/api/dinners/din-1004", { status: "completed" });
    const after = statsOf(await send("GET", "/api/dashboard"));

    expect(after.upcomingCount).toBe(before.upcomingCount - 1);
    expect(after.dinnerCount).toBe(before.dinnerCount);
  });

  it("rejects unknown status values and empty patches", async () => {
    const badStatus = await send("PATCH", "/api/dinners/din-1001", {
      status: "cancelled",
    });
    const emptyPatch = await send("PATCH", "/api/dinners/din-1001", {});

    expect(badStatus.status).toBe(400);
    expect(errorOf(badStatus)).toContain("status");
    expect(emptyPatch.status).toBe(400);
  });

  it("returns 404 for an unknown dinner", async () => {
    const result = await send("PATCH", "/api/dinners/din-9999", {
      capacity: 4,
    });

    expect(result.status).toBe(404);
    expect(errorOf(result)).toBe("Dinner not found");
  });
});

describe("guests", () => {
  it("adds a guest to a dinner", async () => {
    const result = await send("POST", "/api/dinners/din-1004/guests", {
      name: "Nora Bell",
      email: "nora.bell@example.com",
      dietary: "vegan",
      dietaryNote: "No dairy.",
      rsvp: "confirmed",
    });

    expect(result.status).toBe(201);
    const guest = guestOf(result);
    expect(guest.id).toBe("gst-1019");
    expect(guest.name).toBe("Nora Bell");
    expect(guest.rsvp).toBe("confirmed");
    expect(guest.dietary).toBe("vegan");

    const dinner = dinnerOf(result);
    expect(dinner.guests).toHaveLength(4);
    expect(dinner.guests.some((entry) => entry.id === guest.id)).toBe(true);

    const fetched = dinnerOf(await send("GET", "/api/dinners/din-1004"));
    expect(fetched.guests.map((entry) => entry.name)).toContain("Nora Bell");
  });

  it("defaults the RSVP to invited", async () => {
    const result = await send("POST", "/api/dinners/din-1004/guests", {
      name: "Quiet Guest",
    });

    expect(result.status).toBe(201);
    expect(guestOf(result).rsvp).toBe("invited");
    expect(guestOf(result).dietary).toBe("none");
  });

  it("validates guest input", async () => {
    const noName = await send("POST", "/api/dinners/din-1004/guests", {
      email: "nobody@example.com",
    });
    const badEmail = await send("POST", "/api/dinners/din-1004/guests", {
      name: "Nora Bell",
      email: "not-an-email",
    });
    const badRsvp = await send("POST", "/api/dinners/din-1004/guests", {
      name: "Nora Bell",
      rsvp: "maybe",
    });
    const badDiet = await send("POST", "/api/dinners/din-1004/guests", {
      name: "Nora Bell",
      dietary: "keto",
    });

    expect([noName.status, badEmail.status, badRsvp.status, badDiet.status]).toEqual([
      400, 400, 400, 400,
    ]);
  });

  it("returns 404 when the dinner is missing", async () => {
    const result = await send("POST", "/api/dinners/din-9999/guests", {
      name: "Nora Bell",
    });

    expect(result.status).toBe(404);
    expect(errorOf(result)).toBe("Dinner not found");
  });

  it("updates an RSVP and dietary preference", async () => {
    const result = await send("PATCH", "/api/dinners/din-1002/guests/gst-1006", {
      rsvp: "confirmed",
      dietary: "allergy",
      dietaryNote: "No shellfish.",
    });

    expect(result.status).toBe(200);
    expect(guestOf(result).rsvp).toBe("confirmed");
    expect(guestOf(result).dietaryNote).toBe("No shellfish.");

    const dinner = dinnerOf(result);
    const stored = dinner.guests.find((guest) => guest.id === "gst-1006");
    expect(stored?.rsvp).toBe("confirmed");
  });

  it("returns 404 for unknown guests and dinners", async () => {
    const guest = await send("PATCH", "/api/dinners/din-1001/guests/gst-9999", {
      rsvp: "declined",
    });
    const dinner = await send("PATCH", "/api/dinners/din-9999/guests/gst-1001", {
      rsvp: "declined",
    });

    expect(guest.status).toBe(404);
    expect(errorOf(guest)).toBe("Guest not found");
    expect(dinner.status).toBe(404);
    expect(errorOf(dinner)).toBe("Dinner not found");
  });
});

describe("tasks", () => {
  it("toggles a task and returns the dinner", async () => {
    const result = await send("PATCH", "/api/dinners/din-1001/tasks/tsk-1003", {
      done: true,
    });

    expect(result.status).toBe(200);
    expect(taskOf(result).done).toBe(true);
    const dinner = dinnerOf(result);
    expect(dinner.tasks.find((task) => task.id === "tsk-1003")?.done).toBe(true);

    const reopened = await send("PATCH", "/api/dinners/din-1001/tasks/tsk-1003", { done: false });
    expect(taskOf(reopened).done).toBe(false);
  });

  it("logs completed tasks in the activity feed", async () => {
    await send("PATCH", "/api/dinners/din-1001/tasks/tsk-1003", { done: true });
    const activities = activitiesOf(await send("GET", "/api/activities"));

    const latest = activities.at(0);
    expect(latest?.message).toContain("Completed");
    expect(latest?.tone).toBe("positive");
  });

  it("clears a task due date with null", async () => {
    const result = await send("PATCH", "/api/dinners/din-1001/tasks/tsk-1004", { dueDate: null });

    expect(result.status).toBe(200);
    expect(taskOf(result).dueDate).toBeNull();
  });

  it("validates task updates", async () => {
    const badDone = await send("PATCH", "/api/dinners/din-1001/tasks/tsk-1003", {
      done: "yes",
    });
    const empty = await send("PATCH", "/api/dinners/din-1001/tasks/tsk-1003", {});

    expect(badDone.status).toBe(400);
    expect(empty.status).toBe(400);
  });

  it("returns 404 for unknown tasks and dinners", async () => {
    const task = await send("PATCH", "/api/dinners/din-1001/tasks/tsk-9999", {
      done: true,
    });
    const dinner = await send("PATCH", "/api/dinners/din-9999/tasks/tsk-1001", {
      done: true,
    });

    expect(task.status).toBe(404);
    expect(errorOf(task)).toBe("Task not found");
    expect(dinner.status).toBe(404);
    expect(errorOf(dinner)).toBe("Dinner not found");
  });
});

describe("GET /api/activities", () => {
  it("returns the seed trail newest first", async () => {
    const result = await send("GET", "/api/activities");
    const activities = activitiesOf(result);

    expect(result.status).toBe(200);
    expect(activities.length).toBeGreaterThanOrEqual(8);
    const timestamps = activities.map((activity) => activity.createdAt);
    expect([...timestamps].sort().reverse()).toEqual(timestamps);
    expect(activities.map((activity) => activity.id)).toContain("act-1012");
  });

  it("supports a limit and a dinner filter", async () => {
    const limited = await send("GET", "/api/activities?limit=3");
    const filtered = await send("GET", "/api/activities?dinnerId=din-1003");

    expect(activitiesOf(limited)).toHaveLength(3);
    expect(activitiesOf(filtered).length).toBeGreaterThan(0);
    expect(activitiesOf(filtered).every((activity) => activity.dinnerId === "din-1003")).toBe(true);
  });

  it("records new activity for a created dinner", async () => {
    const created = await send("POST", "/api/dinners", validDinner);
    const dinner = dinnerOf(created);
    const activities = activitiesOf(await send("GET", "/api/activities"));

    const latest = activities.at(0);
    expect(latest?.dinnerId).toBe(dinner.id);
    expect(latest?.message).toContain("Test Kitchen Table");
  });
});

describe("unknown routes", () => {
  it("returns 404 JSON for unknown API routes", async () => {
    const result = await send("GET", "/api/nope");
    const nested = await send("POST", "/api/dinners/din-1001/unknown");

    expect(result.status).toBe(404);
    expect(result.body).toEqual({ error: "Not found" });
    expect(result.contentType).toContain("application/json");
    expect(nested.status).toBe(404);
    expect(errorOf(nested)).toBe("Not found");
  });
});

describe("storage determinism", () => {
  it("re-seeds to identical data on reset", () => {
    const store = new TablelineStore();
    const before = store.listDinners();

    store.reset();
    const after = store.listDinners();

    expect(after).toEqual(before);
    expect(after).toHaveLength(5);
    expect(new TablelineStore().listActivities()).toEqual(store.listActivities());
  });

  it("keeps separate stores apart", () => {
    const first = new TablelineStore();
    const second = new TablelineStore();

    first.reset(false);
    expect(first.listDinners()).toEqual([]);
    expect(second.listDinners()).toHaveLength(5);
  });
});
