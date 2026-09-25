import path from "node:path";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp, type BuildAppOptions } from "./index.js";
import { createStore, StoreError, WORKSPACE_TODAY } from "./store.js";
import {
  SHIFT_STATUSES,
  type Activity,
  type Shift,
  type ShiftDraft,
  type Summary,
  type Volunteer,
} from "./types.js";

const MISSING_DIST = path.join(process.cwd(), "shiftwell-missing-dist");

const VALID_DRAFT: ShiftDraft = {
  title: "Soup kitchen prep",
  date: "2026-10-12",
  startTime: "09:00",
  endTime: "12:30",
  location: "St. Anne's Kitchen",
  needed: 2,
  notes: "Aprons are in the store cupboard.",
};

const openApps: FastifyInstance[] = [];

async function makeApp(
  options: BuildAppOptions = {},
): Promise<FastifyInstance> {
  const app = buildApp(options);
  openApps.push(app);
  await app.ready();
  return app;
}

afterEach(async () => {
  await Promise.all(openApps.splice(0).map((app) => app.close()));
});

type Method = "GET" | "POST" | "PATCH" | "DELETE";

async function request<T>(
  app: FastifyInstance,
  method: Method,
  url: string,
  payload?: Record<string, unknown>,
): Promise<{ status: number; body: T }> {
  const response = await app.inject(
    payload === undefined ? { method, url } : { method, url, payload },
  );
  return { status: response.statusCode, body: response.json() as T };
}

function get<T>(app: FastifyInstance, url: string) {
  return request<T>(app, "GET", url);
}

function post<T>(
  app: FastifyInstance,
  url: string,
  payload?: Record<string, unknown>,
) {
  return request<T>(app, "POST", url, payload);
}

function patch<T>(
  app: FastifyInstance,
  url: string,
  payload?: Record<string, unknown>,
) {
  return request<T>(app, "PATCH", url, payload);
}

function remove<T>(app: FastifyInstance, url: string) {
  return request<T>(app, "DELETE", url);
}

function expectStoreError(fn: () => unknown, statusCode: number): StoreError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(StoreError);
    const storeError = error as StoreError;
    expect(storeError.statusCode).toBe(statusCode);
    return storeError;
  }
  throw new Error(`Expected a StoreError with status ${statusCode}.`);
}

describe("Shiftwell store", () => {
  it("seeds a deterministic workspace of shifts, volunteers, and activity", () => {
    const store = createStore();
    const shifts = store.listShifts();

    expect(shifts.length).toBeGreaterThanOrEqual(7);
    expect(createStore().listShifts()).toEqual(shifts);
    expect(createStore().listActivity()).toEqual(store.listActivity());

    const schedule = shifts.map((shift) => `${shift.date} ${shift.startTime}`);
    expect([...schedule].sort()).toEqual(schedule);
    expect(shifts.some((shift) => shift.date === WORKSPACE_TODAY)).toBe(true);
    expect(shifts.some((shift) => shift.date > WORKSPACE_TODAY)).toBe(true);

    const statuses = new Set(shifts.map((shift) => shift.status));
    expect([...statuses].sort()).toEqual([...SHIFT_STATUSES].sort());

    for (const shift of shifts) {
      expect(shift.id).toMatch(/^shift-\d{3,}$/);
      expect(shift.title.length).toBeGreaterThan(0);
      expect(shift.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(shift.startTime).toMatch(/^\d{2}:\d{2}$/);
      expect(shift.endTime > shift.startTime).toBe(true);
      expect(shift.location.length).toBeGreaterThan(0);
      expect(Number.isInteger(shift.needed)).toBe(true);
      expect(shift.needed).toBeGreaterThanOrEqual(1);
      expect(shift.assignments.length).toBeLessThanOrEqual(shift.needed);
    }

    const openUnderStaffed = shifts.filter(
      (shift) =>
        shift.status === "open" && shift.assignments.length < shift.needed,
    );
    const coveredFullyStaffed = shifts.filter(
      (shift) =>
        shift.status === "covered" && shift.assignments.length >= shift.needed,
    );
    expect(openUnderStaffed.length).toBeGreaterThan(0);
    expect(coveredFullyStaffed.length).toBeGreaterThan(0);

    const volunteers = store.listVolunteers();
    expect(volunteers).toHaveLength(6);
    expect(new Set(volunteers.map((volunteer) => volunteer.role)).size).toBe(6);
    expect(new Set(volunteers.map((volunteer) => volunteer.color)).size).toBe(
      6,
    );
    for (const volunteer of volunteers) {
      expect(volunteer.id).toMatch(/^vol-\d{3}$/);
      expect(volunteer.name.length).toBeGreaterThan(0);
      expect(volunteer.initials.length).toBeGreaterThanOrEqual(2);
      expect(volunteer.availability.length).toBeGreaterThan(0);
      expect(Number.isInteger(volunteer.shifts)).toBe(true);
      expect(volunteer.hours).toBeGreaterThanOrEqual(0);
    }
    const assignedSlots = shifts.reduce(
      (total, shift) => total + shift.assignments.length,
      0,
    );
    const volunteerSlots = volunteers.reduce(
      (total, volunteer) => total + volunteer.shifts,
      0,
    );
    expect(volunteerSlots).toBe(assignedSlots);

    const activity = store.listActivity();
    expect(activity.length).toBeGreaterThanOrEqual(6);
    for (const entry of activity) {
      expect(entry.id).toMatch(/^act-\d{3,}$/);
      expect(entry.message.length).toBeGreaterThan(0);
      expect(Number.isNaN(Date.parse(entry.createdAt))).toBe(false);
    }
    const timestamps = activity.map((entry) => entry.createdAt);
    expect([...timestamps].sort().reverse()).toEqual(timestamps);
  });

  it("computes a summary from the seeded workspace", () => {
    const store = createStore();
    const summary = store.getSummary();
    const upcoming = store
      .listShifts()
      .filter(
        (shift) => shift.date >= WORKSPACE_TODAY && shift.status !== "complete",
      );

    expect(summary.upcomingShifts).toBe(upcoming.length);
    expect(summary.upcomingShifts).toBeGreaterThan(0);
    expect(summary.openShifts).toBe(
      store.listShifts({ status: "open" }).length,
    );
    expect(summary.volunteers).toBe(6);
    expect(summary.coveragePercent).toBeGreaterThan(0);
    expect(summary.coveragePercent).toBeLessThanOrEqual(100);
    expect(summary.nextShift).toEqual(upcoming[0]);
  });

  it("recomputes open and covered statuses as assignments change", () => {
    const store = createStore();
    const created = store.createShift(VALID_DRAFT);
    expect(created.status).toBe("open");
    expect(created.assignments).toEqual([]);

    const afterFirst = store.assignVolunteer(created.id, "vol-001");
    expect(afterFirst.status).toBe("open");

    const afterSecond = store.assignVolunteer(created.id, "vol-002");
    expect(afterSecond.status).toBe("covered");
    expect(afterSecond.assignments).toHaveLength(2);

    const afterRemoval = store.removeAssignment(created.id, "vol-002");
    expect(afterRemoval.status).toBe("open");
    expect(afterRemoval.assignments.map((item) => item.volunteerId)).toEqual([
      "vol-001",
    ]);
  });

  it("validates new shifts and keeps ids incrementing", () => {
    const store = createStore();

    expectStoreError(() => store.createShift({}), 400);
    expectStoreError(
      () => store.createShift({ ...VALID_DRAFT, date: "2026-02-31" }),
      400,
    );
    expectStoreError(
      () => store.createShift({ ...VALID_DRAFT, startTime: "25:00" }),
      400,
    );
    expectStoreError(
      () => store.createShift({ ...VALID_DRAFT, endTime: "08:00" }),
      400,
    );
    expectStoreError(
      () => store.createShift({ ...VALID_DRAFT, needed: 0 }),
      400,
    );
    expectStoreError(
      () => store.createShift({ ...VALID_DRAFT, needed: 2.5 }),
      400,
    );

    const first = store.createShift(VALID_DRAFT);
    const second = store.createShift({ ...VALID_DRAFT, needed: "3" });
    expect(first.id).not.toBe(second.id);
    expect(first.status).toBe("open");
    expect(first.createdAt < second.createdAt).toBe(true);
    expect(second.needed).toBe(3);
    expect(store.getShift(first.id)?.title).toBe(VALID_DRAFT.title);
    expect(store.getShift("shift-999")).toBeUndefined();
  });

  it("rejects duplicate, full, and unknown assignments", () => {
    const store = createStore();
    const shift = store.createShift({ ...VALID_DRAFT, needed: 1 });

    store.assignVolunteer(shift.id, "vol-004");
    const duplicate = expectStoreError(
      () => store.assignVolunteer(shift.id, "vol-004"),
      409,
    );
    expect(duplicate.message).toContain("already assigned");

    const full = expectStoreError(
      () => store.assignVolunteer(shift.id, "vol-005"),
      409,
    );
    expect(full.message).toContain("fully staffed");

    expectStoreError(() => store.assignVolunteer(shift.id, "vol-999"), 404);
    expectStoreError(() => store.assignVolunteer("shift-999", "vol-004"), 404);
  });

  it("validates status transitions", () => {
    const store = createStore();
    const shift = store.createShift(VALID_DRAFT);

    expect(store.updateShiftStatus(shift.id, "in-progress").status).toBe(
      "in-progress",
    );
    expect(store.updateShiftStatus(shift.id, "complete").status).toBe(
      "complete",
    );
    expect(store.updateShiftStatus(shift.id, "complete").status).toBe(
      "complete",
    );

    expectStoreError(() => store.updateShiftStatus(shift.id, "open"), 400);
    expectStoreError(() => store.updateShiftStatus(shift.id, "bogus"), 400);
    expectStoreError(() => store.updateShiftStatus("shift-999", "open"), 404);
  });

  it("appends activity for every mutation and supports check-in", () => {
    const store = createStore();
    const before = store.listActivity().length;

    const shift = store.createShift(VALID_DRAFT);
    expect(store.listActivity()[0]).toMatchObject({ kind: "shift-created" });

    store.assignVolunteer(shift.id, "vol-002");
    expect(store.listActivity()[0]).toMatchObject({
      kind: "volunteer-assigned",
    });

    const checkedIn = store.checkInAssignment(shift.id, "vol-002");
    expect(checkedIn.assignments[0]?.checkedIn).toBe(true);
    expect(store.listActivity()[0]).toMatchObject({
      kind: "volunteer-checked-in",
    });

    store.removeAssignment(shift.id, "vol-002");
    expect(store.listActivity()[0]).toMatchObject({
      kind: "volunteer-removed",
    });
    expect(store.listActivity()).toHaveLength(before + 4);

    expectStoreError(() => store.checkInAssignment(shift.id, "vol-006"), 404);
  });
});

describe("Shiftwell API", () => {
  it("answers the health check", async () => {
    const app = await makeApp();
    const { status, body } = await get<{ status: string; service: string }>(
      app,
      "/api/health",
    );
    expect(status).toBe(200);
    expect(body).toEqual({ status: "ok", service: "shiftwell" });
  });

  it("returns summary, seeded shifts, volunteers, and activity", async () => {
    const app = await makeApp();

    const summary = await get<Summary>(app, "/api/summary");
    expect(summary.status).toBe(200);
    expect(summary.body.volunteers).toBe(6);
    expect(summary.body.upcomingShifts).toBeGreaterThan(0);
    expect(summary.body.openShifts).toBeGreaterThan(0);
    expect(summary.body.coveragePercent).toBeGreaterThan(0);
    expect(summary.body.coveragePercent).toBeLessThanOrEqual(100);
    expect(summary.body.nextShift).not.toBeNull();
    const nextDate = summary.body.nextShift?.date ?? "";
    expect(nextDate >= WORKSPACE_TODAY).toBe(true);

    const shifts = await get<{ shifts: Shift[] }>(app, "/api/shifts");
    expect(shifts.status).toBe(200);
    expect(shifts.body.shifts.length).toBeGreaterThanOrEqual(7);

    const volunteers = await get<{ volunteers: Volunteer[] }>(
      app,
      "/api/volunteers",
    );
    expect(volunteers.status).toBe(200);
    expect(volunteers.body.volunteers).toHaveLength(6);

    const activity = await get<{ activity: Activity[] }>(app, "/api/activity");
    expect(activity.status).toBe(200);
    expect(activity.body.activity.length).toBeGreaterThanOrEqual(6);
  });

  it("filters shifts by status and search text", async () => {
    const app = await makeApp();

    const open = await get<{ shifts: Shift[] }>(app, "/api/shifts?status=open");
    expect(open.status).toBe(200);
    expect(open.body.shifts.length).toBeGreaterThan(0);
    expect(open.body.shifts.every((shift) => shift.status === "open")).toBe(
      true,
    );

    const covered = await get<{ shifts: Shift[] }>(
      app,
      "/api/shifts?status=covered",
    );
    expect(covered.body.shifts.length).toBeGreaterThan(0);
    expect(
      covered.body.shifts.every((shift) => shift.status === "covered"),
    ).toBe(true);

    const all = await get<{ shifts: Shift[] }>(app, "/api/shifts?status=all");
    expect(all.body.shifts.length).toBeGreaterThanOrEqual(
      open.body.shifts.length + covered.body.shifts.length,
    );

    const search = await get<{ shifts: Shift[] }>(
      app,
      "/api/shifts?search=PANTRY",
    );
    expect(search.status).toBe(200);
    expect(search.body.shifts.length).toBeGreaterThan(0);
    expect(
      search.body.shifts.every((shift) =>
        `${shift.title} ${shift.location} ${shift.notes}`
          .toLowerCase()
          .includes("pantry"),
      ),
    ).toBe(true);

    const none = await get<{ shifts: Shift[] }>(
      app,
      "/api/shifts?search=zzzz-no-such-shift",
    );
    expect(none.body.shifts).toEqual([]);

    const invalid = await get<{ error: string }>(
      app,
      "/api/shifts?status=bogus",
    );
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.length).toBeGreaterThan(0);
  });

  it("creates a shift and validates the payload", async () => {
    const app = await makeApp();

    const created = await post<{ shift: Shift }>(app, "/api/shifts", {
      title: "Winter coat drive",
      date: "2026-10-17",
      startTime: "10:00",
      endTime: "15:00",
      location: "Riverside Market Square",
      needed: 3,
      notes: "Sort donations by size before boxing.",
    });
    expect(created.status).toBe(201);
    expect(created.body.shift).toMatchObject({
      title: "Winter coat drive",
      date: "2026-10-17",
      startTime: "10:00",
      endTime: "15:00",
      location: "Riverside Market Square",
      needed: 3,
      notes: "Sort donations by size before boxing.",
      status: "open",
      assignments: [],
    });
    expect(created.body.shift.id).toMatch(/^shift-\d{3,}$/);
    expect(Number.isNaN(Date.parse(created.body.shift.createdAt))).toBe(false);

    const listed = await get<{ shifts: Shift[] }>(
      app,
      "/api/shifts?search=coat",
    );
    expect(listed.body.shifts.map((shift) => shift.id)).toContain(
      created.body.shift.id,
    );

    const fetched = await get<{ shift: Shift }>(
      app,
      `/api/shifts/${created.body.shift.id}`,
    );
    expect(fetched.status).toBe(200);
    expect(fetched.body.shift.title).toBe("Winter coat drive");

    const blank = await post<{ error: string }>(app, "/api/shifts", {
      title: "   ",
      date: "2026-10-17",
      startTime: "10:00",
      endTime: "15:00",
      location: "Riverside Market Square",
      needed: 3,
    });
    expect(blank.status).toBe(400);
    expect(blank.body.error.length).toBeGreaterThan(0);

    const badDate = await post<{ error: string }>(app, "/api/shifts", {
      title: "Bad date",
      date: "2026-13-40",
      startTime: "10:00",
      endTime: "11:00",
      location: "Nowhere",
      needed: 1,
    });
    expect(badDate.status).toBe(400);

    const unknown = await get<{ error: string }>(app, "/api/shifts/shift-404");
    expect(unknown.status).toBe(404);
  });

  it("assigns and removes volunteers, recomputing status", async () => {
    const app = await makeApp();
    const created = await post<{ shift: Shift }>(app, "/api/shifts", {
      title: "Winter coat drive",
      date: "2026-10-17",
      startTime: "10:00",
      endTime: "15:00",
      location: "Riverside Market Square",
      needed: 2,
    });
    const shiftId = created.body.shift.id;

    const first = await post<{ shift: Shift }>(
      app,
      `/api/shifts/${shiftId}/assignments`,
      { volunteerId: "vol-001" },
    );
    expect(first.status).toBe(201);
    expect(first.body.shift.status).toBe("open");
    expect(
      first.body.shift.assignments.map((item) => item.volunteerId),
    ).toEqual(["vol-001"]);

    const second = await post<{ shift: Shift }>(
      app,
      `/api/shifts/${shiftId}/assignments`,
      { volunteerId: "vol-002" },
    );
    expect(second.status).toBe(201);
    expect(second.body.shift.status).toBe("covered");

    const duplicate = await post<{ error: string }>(
      app,
      `/api/shifts/${shiftId}/assignments`,
      { volunteerId: "vol-002" },
    );
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error).toContain("already assigned");

    const full = await post<{ error: string }>(
      app,
      `/api/shifts/${shiftId}/assignments`,
      { volunteerId: "vol-003" },
    );
    expect(full.status).toBe(409);

    const unknownVolunteer = await post<{ error: string }>(
      app,
      `/api/shifts/${shiftId}/assignments`,
      { volunteerId: "vol-999" },
    );
    expect(unknownVolunteer.status).toBe(404);

    const missingVolunteerId = await post<{ error: string }>(
      app,
      `/api/shifts/${shiftId}/assignments`,
      {},
    );
    expect(missingVolunteerId.status).toBe(400);

    const removed = await remove<{ shift: Shift }>(
      app,
      `/api/shifts/${shiftId}/assignments/vol-002`,
    );
    expect(removed.status).toBe(200);
    expect(removed.body.shift.status).toBe("open");
    expect(
      removed.body.shift.assignments.map((item) => item.volunteerId),
    ).toEqual(["vol-001"]);

    const missingAssignment = await remove<{ error: string }>(
      app,
      `/api/shifts/${shiftId}/assignments/vol-006`,
    );
    expect(missingAssignment.status).toBe(404);

    const unknownShift = await post<{ error: string }>(
      app,
      "/api/shifts/shift-999/assignments",
      { volunteerId: "vol-001" },
    );
    expect(unknownShift.status).toBe(404);
  });

  it("validates status updates", async () => {
    const app = await makeApp();
    const created = await post<{ shift: Shift }>(app, "/api/shifts", {
      title: "Winter coat drive",
      date: "2026-10-17",
      startTime: "10:00",
      endTime: "15:00",
      location: "Riverside Market Square",
      needed: 2,
    });
    const shiftId = created.body.shift.id;

    const started = await patch<{ shift: Shift }>(
      app,
      `/api/shifts/${shiftId}`,
      { status: "in-progress" },
    );
    expect(started.status).toBe(200);
    expect(started.body.shift.status).toBe("in-progress");

    const completed = await patch<{ shift: Shift }>(
      app,
      `/api/shifts/${shiftId}`,
      { status: "complete" },
    );
    expect(completed.body.shift.status).toBe("complete");

    const reverted = await patch<{ error: string }>(
      app,
      `/api/shifts/${shiftId}`,
      { status: "open" },
    );
    expect(reverted.status).toBe(400);
    expect(reverted.body.error.length).toBeGreaterThan(0);

    const bogus = await patch<{ error: string }>(
      app,
      `/api/shifts/${shiftId}`,
      { status: "bogus" },
    );
    expect(bogus.status).toBe(400);

    const unknownShift = await patch<{ error: string }>(
      app,
      "/api/shifts/shift-999",
      { status: "in-progress" },
    );
    expect(unknownShift.status).toBe(404);
  });

  it("checks a volunteer in and out of a shift", async () => {
    const app = await makeApp();
    const created = await post<{ shift: Shift }>(app, "/api/shifts", {
      title: "Winter coat drive",
      date: "2026-10-17",
      startTime: "10:00",
      endTime: "15:00",
      location: "Riverside Market Square",
      needed: 1,
    });
    const shiftId = created.body.shift.id;
    await post(app, `/api/shifts/${shiftId}/assignments`, {
      volunteerId: "vol-005",
    });

    const checkedIn = await post<{ shift: Shift }>(
      app,
      `/api/shifts/${shiftId}/assignments/vol-005/checkin`,
    );
    expect(checkedIn.status).toBe(200);
    expect(checkedIn.body.shift.assignments[0]?.checkedIn).toBe(true);

    const checkedOut = await post<{ shift: Shift }>(
      app,
      `/api/shifts/${shiftId}/assignments/vol-005/checkin`,
      { checkedIn: false },
    );
    expect(checkedOut.body.shift.assignments[0]?.checkedIn).toBe(false);

    const activity = await get<{ activity: Activity[] }>(app, "/api/activity");
    expect(activity.body.activity[0]?.kind).toBe("volunteer-checked-in");
  });

  it("returns JSON 404s for unknown API routes", async () => {
    const app = await makeApp();
    const unknown = await get<{ error: string }>(app, "/api/does-not-exist");
    expect(unknown.status).toBe(404);
    expect(unknown.body.error).toContain("not found");
  });

  it("serves a useful fallback when the client build is absent", async () => {
    const app = await makeApp({ distDir: MISSING_DIST });

    const root = await get<{
      status: string;
      service: string;
      endpoints: Record<string, string>;
    }>(app, "/");
    expect(root.status).toBe(200);
    expect(root.body).toMatchObject({ status: "ok", service: "shiftwell" });
    expect(root.body.endpoints["health"]).toBe("/api/health");

    const deepLink = await get<{ error: string }>(app, "/shifts/shift-001");
    expect(deepLink.status).toBe(404);

    const health = await get<{ status: string }>(app, "/api/health");
    expect(health.status).toBe(200);
  });

  it("serves the API from an injected store", async () => {
    const store = createStore();
    const app = await makeApp({ store });

    await post(app, "/api/shifts", {
      title: "Winter coat drive",
      date: "2026-10-17",
      startTime: "10:00",
      endTime: "15:00",
      location: "Riverside Market Square",
      needed: 2,
    });

    expect(
      store.listShifts().some((shift) => shift.title === "Winter coat drive"),
    ).toBe(true);
  });
});
