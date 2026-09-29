import { createServer } from "node:http";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "./index.js";
import { WaypointStore } from "./store.js";
import type {
  Activity,
  ApiErrorBody,
  DashboardResponse,
  PackItem,
  Stop,
  Trip,
} from "./types.js";

function seededTrip(store: WaypointStore, name: string): Trip {
  const trip = store.listTrips().find((candidate) => candidate.name === name);
  if (!trip) {
    throw new Error(`expected a seeded trip named ${name}`);
  }
  return trip;
}

function firstTrip(store: WaypointStore): Trip {
  const [trip] = store.listTrips();
  if (!trip) {
    throw new Error("expected at least one seeded trip");
  }
  return trip;
}

describe("WaypointStore", () => {
  it("seeds three deterministic trips with stops, packing and activity", () => {
    const store = new WaypointStore();
    const trips = store.listTrips();

    expect(trips).toHaveLength(3);
    expect(trips.map((trip) => trip.name)).toEqual([
      "Fall Foliage Tour",
      "Pacific Coast Run",
      "Desert Loop",
    ]);
    expect(new Set(trips.map((trip) => trip.id)).size).toBe(3);

    for (const trip of trips) {
      expect(trip.tagline.length).toBeGreaterThan(0);
      expect(trip.origin.length).toBeGreaterThan(0);
      expect(trip.destination.length).toBeGreaterThan(0);
      expect(trip.coverColor).toMatch(/^#[0-9a-fA-F]{6}$/);
      expect(trip.stops.length).toBeGreaterThanOrEqual(7);
      expect(trip.packing.length).toBeGreaterThanOrEqual(8);
      expect(new Date(trip.createdAt).toISOString()).toBe(trip.createdAt);
    }

    const departureDates = trips.map((trip) => trip.departureDate);
    expect(departureDates.every((date) => date >= "2026-10-01")).toBe(true);
    expect(departureDates.every((date) => date <= "2027-03-01")).toBe(true);

    const activity = store.listActivity();
    expect(activity.length).toBeGreaterThanOrEqual(8);
    const [newest] = activity;
    expect(newest?.tripName).toBe("Desert Loop");
    expect(newest?.type).toBe("packing-added");
  });

  it("returns deep copies so callers cannot mutate stored state", () => {
    const store = new WaypointStore();
    const trip = firstTrip(store);

    trip.name = "Renamed by a caller";
    trip.stops.length = 0;
    trip.packing.length = 0;

    const reloaded = store.getTrip(trip.id);
    expect(reloaded?.name).toBe("Fall Foliage Tour");
    expect(reloaded?.stops.length).toBeGreaterThan(0);
    expect(reloaded?.packing.length).toBeGreaterThan(0);

    const stopCopy = reloaded?.stops[0];
    if (!stopCopy) {
      throw new Error("expected a seeded stop");
    }
    const originalCompleted = stopCopy.completed;
    stopCopy.completed = !originalCompleted;
    expect(store.getTrip(trip.id)?.stops[0]?.completed).toBe(originalCompleted);
  });

  it("creates a trip with defaults and records activity", () => {
    const store = new WaypointStore();
    const activityBefore = store.listActivity().length;

    const trip = store.createTrip({
      name: "Ozark Weekend",
      tagline: "Spring creeks and gravel back roads.",
      origin: "Kansas City, MO",
      destination: "Eureka Springs, AR",
      departureDate: "2027-04-09",
      returnDate: "2027-04-12",
    });

    expect(trip.id).toBeTruthy();
    expect(trip.status).toBe("planning");
    expect(trip.coverColor).toMatch(/^#/);
    expect(trip.stops).toEqual([]);
    expect(trip.packing).toEqual([]);
    expect(trip.createdAt).toBe(trip.updatedAt);
    expect(store.listTrips()).toHaveLength(4);
    expect(store.getTrip(trip.id)?.name).toBe("Ozark Weekend");

    const activity = store.listActivity();
    expect(activity).toHaveLength(activityBefore + 1);
    expect(activity[0]?.type).toBe("trip-created");
    expect(activity[0]?.tripId).toBe(trip.id);
    expect(activity[0]?.message).toContain("Ozark Weekend");
  });

  it("updates trip status and keeps unknown ids safe", () => {
    const store = new WaypointStore();
    const updated = store.updateTripStatus("trip-desert", "on-the-road");

    expect(updated?.status).toBe("on-the-road");
    expect(store.getTrip("trip-desert")?.status).toBe("on-the-road");
    expect(store.updateTripStatus("trip-missing", "ready")).toBeUndefined();

    const [latest] = store.listActivity();
    expect(latest?.type).toBe("trip-updated");
    expect(latest?.message).toBe('Moved "Desert Loop" to on the road');
  });

  it("adds stops and toggles completion", () => {
    const store = new WaypointStore();
    const stopCountBefore = seededTrip(store, "Pacific Coast Run").stops.length;

    const stop = store.addStop("trip-pacific", {
      title: "Glass Beach",
      location: "Fort Bragg, CA",
      date: "2026-11-12",
      kind: "scenic",
      note: "  Go at low tide.  ",
    });

    expect(stop).toBeDefined();
    if (!stop) {
      return;
    }
    expect(stop.completed).toBe(false);
    expect(stop.note).toBe("Go at low tide.");
    expect(seededTrip(store, "Pacific Coast Run").stops).toHaveLength(
      stopCountBefore + 1,
    );

    const completed = store.setStopCompleted("trip-pacific", stop.id, true);
    expect(completed?.completed).toBe(true);
    expect(
      store
        .getTrip("trip-pacific")
        ?.stops.find((candidate) => candidate.id === stop.id)?.completed,
    ).toBe(true);

    const reopened = store.setStopCompleted("trip-pacific", stop.id, false);
    expect(reopened?.completed).toBe(false);

    expect(
      store.setStopCompleted("trip-pacific", "stop-nope", true),
    ).toBeUndefined();
    expect(
      store.setStopCompleted("trip-missing", stop.id, true),
    ).toBeUndefined();
    expect(
      store.addStop("trip-missing", {
        title: "Nowhere",
        location: "Nowhere",
        date: "2026-11-12",
        kind: "fuel",
      }),
    ).toBeUndefined();
  });

  it("adds packing items and toggles packed", () => {
    const store = new WaypointStore();
    const itemCountBefore = seededTrip(store, "Desert Loop").packing.length;

    const item = store.addPackItem("trip-desert", {
      label: "Camp stove",
      category: "car",
    });

    expect(item).toBeDefined();
    if (!item) {
      return;
    }
    expect(item.packed).toBe(false);
    expect(seededTrip(store, "Desert Loop").packing).toHaveLength(
      itemCountBefore + 1,
    );

    const packed = store.setPackItemPacked("trip-desert", item.id, true);
    expect(packed?.packed).toBe(true);
    expect(
      store
        .getTrip("trip-desert")
        ?.packing.find((candidate) => candidate.id === item.id)?.packed,
    ).toBe(true);

    const unpacked = store.setPackItemPacked("trip-desert", item.id, false);
    expect(unpacked?.packed).toBe(false);

    expect(
      store.setPackItemPacked("trip-desert", "pack-nope", true),
    ).toBeUndefined();
    expect(
      store.setPackItemPacked("trip-missing", item.id, true),
    ).toBeUndefined();
  });

  it("computes dashboard stats and upcoming stops from current state", () => {
    const store = new WaypointStore();
    const dashboard = store.getDashboard();
    const trips = store.listTrips();
    const stops = trips.flatMap((trip) => trip.stops);
    const packing = trips.flatMap((trip) => trip.packing);

    expect(dashboard.stats.totalTrips).toBe(3);
    expect(dashboard.stats.activeTrips).toBe(3);
    expect(dashboard.stats.completedTrips).toBe(0);
    expect(dashboard.stats.totalStops).toBe(stops.length);
    expect(dashboard.stats.completedStops).toBe(
      stops.filter((stop) => stop.completed).length,
    );
    expect(dashboard.stats.totalPackingItems).toBe(packing.length);
    expect(dashboard.stats.packedItems).toBe(
      packing.filter((item) => item.packed).length,
    );
    expect(dashboard.stats.tripsByStatus.planning).toBe(1);
    expect(dashboard.stats.tripsByStatus.ready).toBe(2);
    expect(dashboard.stats.readiness).toBeGreaterThan(0);
    expect(dashboard.stats.readiness).toBeLessThan(100);

    expect(dashboard.upcomingStops.length).toBeGreaterThan(0);
    expect(dashboard.upcomingStops.every((stop) => !stop.completed)).toBe(true);
    const upcomingDates = dashboard.upcomingStops.map((stop) => stop.date);
    expect([...upcomingDates].sort()).toEqual(upcomingDates);
    expect(dashboard.upcomingStops[0]?.tripName.length).toBeGreaterThan(0);

    const created = store.createTrip({
      name: "Dashboard Check",
      tagline: "Counts should move.",
      origin: "A",
      destination: "B",
      departureDate: "2027-06-01",
      returnDate: "2027-06-05",
    });
    expect(store.getDashboard().stats.totalTrips).toBe(4);

    store.updateTripStatus(created.id, "complete");
    const afterComplete = store.getDashboard();
    expect(afterComplete.stats.completedTrips).toBe(1);
    expect(afterComplete.stats.activeTrips).toBe(3);
    expect(
      afterComplete.upcomingStops.some((stop) => stop.tripId === created.id),
    ).toBe(false);
  });
});

describe("Waypoint API", () => {
  const store = new WaypointStore();
  const app = createApp(store);
  let server: Server;
  let baseUrl = "";

  const jsonBody = { "content-type": "application/json" };

  function postJson(url: string, body: unknown): Promise<Response> {
    return fetch(url, {
      method: "POST",
      headers: jsonBody,
      body: JSON.stringify(body),
    });
  }

  function patchJson(url: string, body: unknown): Promise<Response> {
    return fetch(url, {
      method: "PATCH",
      headers: jsonBody,
      body: JSON.stringify(body),
    });
  }

  async function json<T>(response: Response): Promise<T> {
    return (await response.json()) as T;
  }

  beforeAll(async () => {
    server = createServer(app.callback());
    await new Promise<void>((resolve, reject) => {
      server.listen(0, "127.0.0.1", () => resolve());
      server.once("error", reject);
    });
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("expected the test server to expose a TCP port");
    }
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  });

  it("serves health, trips, dashboard and activity", async () => {
    const health = await fetch(`${baseUrl}/api/health`);
    expect(health.status).toBe(200);
    expect(await json<{ status: string; service: string }>(health)).toEqual({
      status: "ok",
      service: "waypoint",
    });

    const trips = await json<{ trips: Trip[] }>(
      await fetch(`${baseUrl}/api/trips`),
    );
    expect(trips.trips).toHaveLength(3);
    expect(trips.trips.map((trip) => trip.name)).toContain("Pacific Coast Run");

    const dashboard = await json<DashboardResponse>(
      await fetch(`${baseUrl}/api/dashboard`),
    );
    expect(dashboard.stats.totalTrips).toBe(3);
    expect(dashboard.upcomingStops.length).toBeGreaterThan(0);
    expect(dashboard.recentActivity.length).toBeGreaterThan(0);

    const activity = await json<{ activity: Activity[] }>(
      await fetch(`${baseUrl}/api/activity`),
    );
    expect(activity.activity.length).toBeGreaterThanOrEqual(8);
  });

  it("creates a trip and runs the full lifecycle over HTTP", async () => {
    const before = store.getDashboard().stats;

    const createResponse = await postJson(`${baseUrl}/api/trips`, {
      name: "Blue Ridge Parkway",
      tagline: "Shenandoah overlooks and Asheville barbecue.",
      origin: "Front Royal, VA",
      destination: "Asheville, NC",
      departureDate: "2027-05-01",
      returnDate: "2027-05-09",
    });
    expect(createResponse.status).toBe(201);
    const created = await json<{ trip: Trip }>(createResponse);
    expect(created.trip.status).toBe("planning");
    expect(created.trip.id).toBeTruthy();
    expect(created.trip.stops).toEqual([]);
    expect(created.trip.packing).toEqual([]);

    const tripId = created.trip.id;

    const statusResponse = await patchJson(`${baseUrl}/api/trips/${tripId}`, {
      status: "ready",
    });
    expect(statusResponse.status).toBe(200);
    expect((await json<{ trip: Trip }>(statusResponse)).trip.status).toBe(
      "ready",
    );

    const stopResponse = await postJson(
      `${baseUrl}/api/trips/${tripId}/stops`,
      {
        title: "Mabry Mill",
        location: "Meadows of Dan, VA",
        date: "2027-05-03",
        kind: "food",
        note: "Buckwheat pancakes.",
      },
    );
    expect(stopResponse.status).toBe(201);
    const createdStop = await json<{ stop: Stop }>(stopResponse);
    expect(createdStop.stop.completed).toBe(false);
    expect(createdStop.stop.note).toBe("Buckwheat pancakes.");

    const stopToggle = await patchJson(
      `${baseUrl}/api/trips/${tripId}/stops/${createdStop.stop.id}`,
      { completed: true },
    );
    expect(stopToggle.status).toBe(200);
    expect((await json<{ stop: Stop }>(stopToggle)).stop.completed).toBe(true);

    const packResponse = await postJson(
      `${baseUrl}/api/trips/${tripId}/packing`,
      {
        label: "Hiking boots",
        category: "activity",
      },
    );
    expect(packResponse.status).toBe(201);
    const createdItem = await json<{ item: PackItem }>(packResponse);
    expect(createdItem.item.packed).toBe(false);

    const packToggle = await patchJson(
      `${baseUrl}/api/trips/${tripId}/packing/${createdItem.item.id}`,
      { packed: true },
    );
    expect(packToggle.status).toBe(200);
    expect((await json<{ item: PackItem }>(packToggle)).item.packed).toBe(true);

    const trips = await json<{ trips: Trip[] }>(
      await fetch(`${baseUrl}/api/trips`),
    );
    expect(trips.trips).toHaveLength(4);

    const after = store.getDashboard().stats;
    expect(after.totalTrips).toBe(before.totalTrips + 1);
    expect(after.totalStops).toBe(before.totalStops + 1);
    expect(after.completedStops).toBe(before.completedStops + 1);
    expect(after.totalPackingItems).toBe(before.totalPackingItems + 1);
    expect(after.packedItems).toBe(before.packedItems + 1);
  });

  it("rejects invalid payloads with 400 JSON", async () => {
    const missingField = await postJson(`${baseUrl}/api/trips`, {
      tagline: "No name here",
      origin: "A",
      destination: "B",
      departureDate: "2027-01-01",
      returnDate: "2027-01-05",
    });
    expect(missingField.status).toBe(400);
    const missingBody = await json<ApiErrorBody>(missingField);
    expect(missingBody.error).toContain("name");
    expect(missingBody.message).toBe(missingBody.error);

    const badDate = await postJson(`${baseUrl}/api/trips`, {
      name: "Bad Date",
      tagline: "Impossible calendar.",
      origin: "A",
      destination: "B",
      departureDate: "2027-13-40",
      returnDate: "2027-01-05",
    });
    expect(badDate.status).toBe(400);

    const backwards = await postJson(`${baseUrl}/api/trips`, {
      name: "Backwards",
      tagline: "Returns before it leaves.",
      origin: "A",
      destination: "B",
      departureDate: "2027-05-10",
      returnDate: "2027-05-01",
    });
    expect(backwards.status).toBe(400);

    const badStatus = await patchJson(`${baseUrl}/api/trips/trip-foliage`, {
      status: "driving",
    });
    expect(badStatus.status).toBe(400);

    const badKind = await postJson(`${baseUrl}/api/trips/trip-foliage/stops`, {
      title: "Museum",
      location: "Somewhere",
      date: "2026-10-12",
      kind: "museum",
    });
    expect(badKind.status).toBe(400);

    const badCategory = await postJson(
      `${baseUrl}/api/trips/trip-foliage/packing`,
      {
        label: "Snacks",
        category: "snacks",
      },
    );
    expect(badCategory.status).toBe(400);

    const badToggle = await patchJson(
      `${baseUrl}/api/trips/trip-foliage/stops/stop-foliage-3`,
      { completed: "yes" },
    );
    expect(badToggle.status).toBe(400);

    const brokenJson = await fetch(`${baseUrl}/api/trips`, {
      method: "POST",
      headers: jsonBody,
      body: "{not json",
    });
    expect(brokenJson.status).toBe(400);
    expect((await json<ApiErrorBody>(brokenJson)).error).toBe(
      "Request body must be valid JSON",
    );

    expect(store.listTrips()).toHaveLength(4);
  });

  it("returns JSON 404s for unknown trips, stops, items and routes", async () => {
    const missingTripPatch = await patchJson(
      `${baseUrl}/api/trips/trip-does-not-exist`,
      { status: "ready" },
    );
    expect(missingTripPatch.status).toBe(404);
    expect((await json<ApiErrorBody>(missingTripPatch)).error).toMatch(
      /not found/i,
    );

    const missingStop = await patchJson(
      `${baseUrl}/api/trips/trip-foliage/stops/stop-nope`,
      { completed: true },
    );
    expect(missingStop.status).toBe(404);

    const missingItem = await patchJson(
      `${baseUrl}/api/trips/trip-foliage/packing/pack-nope`,
      { packed: true },
    );
    expect(missingItem.status).toBe(404);

    const missingTripStop = await postJson(
      `${baseUrl}/api/trips/trip-does-not-exist/stops`,
      {
        title: "Ghost stop",
        location: "Nowhere",
        date: "2026-10-12",
        kind: "scenic",
      },
    );
    expect(missingTripStop.status).toBe(404);

    const unknownApi = await fetch(`${baseUrl}/api/nope`);
    expect(unknownApi.status).toBe(404);
    expect((await json<ApiErrorBody>(unknownApi)).message).toContain(
      "/api/nope",
    );
  });

  it("answers unsupported methods with 405 JSON", async () => {
    const response = await fetch(`${baseUrl}/api/trips`, { method: "DELETE" });
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBeTruthy();
    expect((await json<ApiErrorBody>(response)).error).toBeTruthy();
  });

  it("serves an SPA fallback for non-API GETs without crashing", async () => {
    const response = await fetch(`${baseUrl}/trips/trip-foliage`);
    expect([200, 404]).toContain(response.status);
    if (response.status === 200) {
      expect(response.headers.get("content-type")).toContain("text/html");
    } else {
      expect((await json<ApiErrorBody>(response)).error).toBe("Not found");
    }
  });
});
