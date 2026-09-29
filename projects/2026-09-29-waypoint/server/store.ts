import type {
  Activity,
  ActivityType,
  CreatePackItemInput,
  CreateStopInput,
  CreateTripInput,
  DashboardResponse,
  DashboardStats,
  PackItem,
  Stop,
  StopKind,
  Trip,
  TripStatus,
  UpcomingStop,
} from "./types.js";

/** Deterministic seed timestamps keep the demo dashboard stable between runs. */
const FOLIAGE_CREATED = "2026-09-14T09:15:00.000Z";
const PACIFIC_CREATED = "2026-09-21T16:10:00.000Z";
const DESERT_CREATED = "2026-09-25T19:20:00.000Z";

const COVER_PALETTE = [
  "#2e6f8e",
  "#b4552d",
  "#c4763c",
  "#4f7a58",
  "#7a5c9e",
  "#c2a83e",
] as const;

const DEFAULT_COVER = COVER_PALETTE[0];
const UPCOMING_STOP_LIMIT = 6;
const RECENT_ACTIVITY_LIMIT = 6;

interface StopSeed {
  id: string;
  title: string;
  location: string;
  date: string;
  kind: StopKind;
  note?: string;
  completed?: boolean;
}

interface PackSeed {
  id: string;
  label: string;
  category: PackItem["category"];
  packed?: boolean;
}

function buildStops(
  tripId: string,
  seeds: readonly StopSeed[],
  createdAt: string,
  updatedAt: string,
): Stop[] {
  return seeds.map((seed) => ({
    id: seed.id,
    tripId,
    title: seed.title,
    location: seed.location,
    date: seed.date,
    kind: seed.kind,
    note: seed.note ?? null,
    completed: seed.completed ?? false,
    createdAt,
    updatedAt,
  }));
}

function buildPacking(
  tripId: string,
  seeds: readonly PackSeed[],
  createdAt: string,
  updatedAt: string,
): PackItem[] {
  return seeds.map((seed) => ({
    id: seed.id,
    tripId,
    label: seed.label,
    category: seed.category,
    packed: seed.packed ?? false,
    createdAt,
    updatedAt,
  }));
}

function createSeedTrips(): Trip[] {
  return [
    {
      id: "trip-foliage",
      name: "Fall Foliage Tour",
      tagline: "Kancamagus color, covered bridges, and cider stops.",
      origin: "Boston, MA",
      destination: "Burlington, VT",
      departureDate: "2026-10-10",
      returnDate: "2026-10-18",
      status: "ready",
      coverColor: "#b4552d",
      createdAt: FOLIAGE_CREATED,
      updatedAt: "2026-09-20T08:30:00.000Z",
      stops: buildStops(
        "trip-foliage",
        [
          {
            id: "stop-foliage-1",
            title: "Boston Common send-off",
            location: "Boston, MA",
            date: "2026-10-10",
            kind: "activity",
            note: "Coffee and a paper map before the I-93 run north.",
            completed: true,
          },
          {
            id: "stop-foliage-2",
            title: "Kancamagus Highway overlooks",
            location: "Lincoln, NH",
            date: "2026-10-11",
            kind: "scenic",
            note: "Saco River pull-offs at first light.",
            completed: true,
          },
          {
            id: "stop-foliage-3",
            title: "Cold Hollow Cider Mill",
            location: "Waterbury Center, VT",
            date: "2026-10-12",
            kind: "food",
            note: "Cider donuts and a jug for the cabin.",
          },
          {
            id: "stop-foliage-4",
            title: "Green Mountain Inn",
            location: "Stowe, VT",
            date: "2026-10-13",
            kind: "stay",
            note: "Two nights on Main Street.",
          },
          {
            id: "stop-foliage-5",
            title: "Route 100 fuel top-up",
            location: "Waterbury, VT",
            date: "2026-10-14",
            kind: "fuel",
          },
          {
            id: "stop-foliage-6",
            title: "Smugglers Notch drive",
            location: "Jeffersonville, VT",
            date: "2026-10-15",
            kind: "scenic",
            note: "Narrow, twisty, and worth the slow pace.",
          },
          {
            id: "stop-foliage-7",
            title: "Shelburne Farms",
            location: "Shelburne, VT",
            date: "2026-10-17",
            kind: "activity",
            note: "Cheese cave tour on the way south.",
          },
        ],
        FOLIAGE_CREATED,
        "2026-09-20T08:30:00.000Z",
      ),
      packing: buildPacking(
        "trip-foliage",
        [
          {
            id: "pack-foliage-1",
            label: "Trip insurance printout",
            category: "essentials",
            packed: true,
          },
          {
            id: "pack-foliage-2",
            label: "Great Vermont Corn Maze pass",
            category: "essentials",
            packed: true,
          },
          {
            id: "pack-foliage-3",
            label: "Windshield scraper",
            category: "car",
          },
          { id: "pack-foliage-4", label: "Tire chains", category: "car" },
          { id: "pack-foliage-5", label: "Wool blankets", category: "comfort" },
          {
            id: "pack-foliage-6",
            label: "Thermos and cider mugs",
            category: "comfort",
          },
          {
            id: "pack-foliage-7",
            label: "Camera batteries",
            category: "activity",
            packed: true,
          },
          {
            id: "pack-foliage-8",
            label: "Stowe trail map",
            category: "activity",
          },
        ],
        FOLIAGE_CREATED,
        "2026-09-20T08:30:00.000Z",
      ),
    },
    {
      id: "trip-pacific",
      name: "Pacific Coast Run",
      tagline: "Cliffside highway, redwoods, and San Francisco fog.",
      origin: "Seattle, WA",
      destination: "San Francisco, CA",
      departureDate: "2026-11-06",
      returnDate: "2026-11-15",
      status: "ready",
      coverColor: "#2e6f8e",
      createdAt: PACIFIC_CREATED,
      updatedAt: "2026-09-23T10:45:00.000Z",
      stops: buildStops(
        "trip-pacific",
        [
          {
            id: "stop-pacific-1",
            title: "Cannon Beach and Haystack Rock",
            location: "Cannon Beach, OR",
            date: "2026-11-07",
            kind: "scenic",
            note: "Low tide is just after 8 a.m.",
            completed: true,
          },
          {
            id: "stop-pacific-2",
            title: "Tillamook Creamery",
            location: "Tillamook, OR",
            date: "2026-11-08",
            kind: "food",
            note: "Ice cream flight before the coast run.",
            completed: true,
          },
          {
            id: "stop-pacific-3",
            title: "Heceta Head Lighthouse",
            location: "Florence, OR",
            date: "2026-11-09",
            kind: "scenic",
            note: "Short climb to the keepers house.",
          },
          {
            id: "stop-pacific-4",
            title: "Highway 101 fuel stop",
            location: "Crescent City, CA",
            date: "2026-11-10",
            kind: "fuel",
          },
          {
            id: "stop-pacific-5",
            title: "Redwood Sky Walk",
            location: "Eureka, CA",
            date: "2026-11-11",
            kind: "activity",
            note: "Timed entry, book a day ahead.",
          },
          {
            id: "stop-pacific-6",
            title: "Avenue of the Giants",
            location: "Weott, CA",
            date: "2026-11-12",
            kind: "scenic",
          },
          {
            id: "stop-pacific-7",
            title: "Bodega Bay overnight",
            location: "Bodega Bay, CA",
            date: "2026-11-13",
            kind: "stay",
            note: "Harbor-view room, walk to dinner.",
          },
          {
            id: "stop-pacific-8",
            title: "Golden Gate Bridge vista",
            location: "San Francisco, CA",
            date: "2026-11-14",
            kind: "scenic",
          },
        ],
        PACIFIC_CREATED,
        "2026-09-23T10:45:00.000Z",
      ),
      packing: buildPacking(
        "trip-pacific",
        [
          {
            id: "pack-pacific-1",
            label: "Roadside assistance card",
            category: "essentials",
            packed: true,
          },
          {
            id: "pack-pacific-2",
            label: "National parks pass",
            category: "essentials",
            packed: true,
          },
          {
            id: "pack-pacific-3",
            label: "Cooler and ice packs",
            category: "car",
            packed: true,
          },
          { id: "pack-pacific-4", label: "Jumper cables", category: "car" },
          { id: "pack-pacific-5", label: "Neck pillows", category: "comfort" },
          {
            id: "pack-pacific-6",
            label: "Rain shells",
            category: "comfort",
            packed: true,
          },
          {
            id: "pack-pacific-7",
            label: "Binoculars for whale watching",
            category: "activity",
          },
          {
            id: "pack-pacific-8",
            label: "Tide table printout",
            category: "activity",
          },
        ],
        PACIFIC_CREATED,
        "2026-09-23T10:45:00.000Z",
      ),
    },
    {
      id: "trip-desert",
      name: "Desert Loop",
      tagline: "Saguaro sunsets, slot canyons, and a dark-sky camp.",
      origin: "Phoenix, AZ",
      destination: "Santa Fe, NM",
      departureDate: "2027-02-12",
      returnDate: "2027-02-21",
      status: "planning",
      coverColor: "#c4763c",
      createdAt: DESERT_CREATED,
      updatedAt: "2026-09-27T14:00:00.000Z",
      stops: buildStops(
        "trip-desert",
        [
          {
            id: "stop-desert-1",
            title: "Sonoran Desert sunrise drive",
            location: "Apache Junction, AZ",
            date: "2027-02-12",
            kind: "scenic",
          },
          {
            id: "stop-desert-2",
            title: "Boyce Thompson Arboretum",
            location: "Superior, AZ",
            date: "2027-02-13",
            kind: "activity",
            note: "Paved loop, bring more water than you think.",
          },
          {
            id: "stop-desert-3",
            title: "Gila Cliff Dwellings",
            location: "Silver City, NM",
            date: "2027-02-16",
            kind: "scenic",
          },
          {
            id: "stop-desert-4",
            title: "Truth or Consequences hot springs",
            location: "Truth or Consequences, NM",
            date: "2027-02-17",
            kind: "stay",
            note: "Soak followed by green chile.",
          },
          {
            id: "stop-desert-5",
            title: "Route 66 fuel stop",
            location: "Gallup, NM",
            date: "2027-02-18",
            kind: "fuel",
          },
          {
            id: "stop-desert-6",
            title: "White Sands sledding",
            location: "Alamogordo, NM",
            date: "2027-02-19",
            kind: "activity",
          },
          {
            id: "stop-desert-7",
            title: "El Malpais lava fields",
            location: "Grants, NM",
            date: "2027-02-20",
            kind: "scenic",
          },
          {
            id: "stop-desert-8",
            title: "Santa Fe Plaza dinner",
            location: "Santa Fe, NM",
            date: "2027-02-21",
            kind: "food",
          },
        ],
        DESERT_CREATED,
        "2026-09-27T14:00:00.000Z",
      ),
      packing: buildPacking(
        "trip-desert",
        [
          {
            id: "pack-desert-1",
            label: "Sunscreen SPF 50",
            category: "essentials",
          },
          {
            id: "pack-desert-2",
            label: "First-aid kit",
            category: "essentials",
            packed: true,
          },
          {
            id: "pack-desert-3",
            label: "Five-gallon water jug",
            category: "car",
          },
          {
            id: "pack-desert-4",
            label: "Spare tire and jack",
            category: "car",
          },
          { id: "pack-desert-5", label: "Shade tarp", category: "comfort" },
          { id: "pack-desert-6", label: "Cooling towels", category: "comfort" },
          { id: "pack-desert-7", label: "Headlamps", category: "activity" },
          {
            id: "pack-desert-8",
            label: "Star chart and red flashlight",
            category: "activity",
          },
        ],
        DESERT_CREATED,
        "2026-09-27T14:00:00.000Z",
      ),
    },
  ];
}

function createSeedActivity(): Activity[] {
  return [
    {
      id: "activity-1",
      tripId: "trip-foliage",
      tripName: "Fall Foliage Tour",
      type: "trip-created",
      message: 'Created trip "Fall Foliage Tour"',
      createdAt: "2026-09-14T09:15:00.000Z",
    },
    {
      id: "activity-2",
      tripId: "trip-foliage",
      tripName: "Fall Foliage Tour",
      type: "stop-added",
      message:
        'Added stop "Kancamagus Highway overlooks" to "Fall Foliage Tour"',
      createdAt: "2026-09-15T18:40:00.000Z",
    },
    {
      id: "activity-3",
      tripId: "trip-foliage",
      tripName: "Fall Foliage Tour",
      type: "packing-added",
      message: 'Added packing item "Wool blankets" to "Fall Foliage Tour"',
      createdAt: "2026-09-18T12:05:00.000Z",
    },
    {
      id: "activity-4",
      tripId: "trip-foliage",
      tripName: "Fall Foliage Tour",
      type: "trip-updated",
      message: 'Moved "Fall Foliage Tour" to ready',
      createdAt: "2026-09-20T08:30:00.000Z",
    },
    {
      id: "activity-5",
      tripId: "trip-pacific",
      tripName: "Pacific Coast Run",
      type: "trip-created",
      message: 'Created trip "Pacific Coast Run"',
      createdAt: "2026-09-21T16:10:00.000Z",
    },
    {
      id: "activity-6",
      tripId: "trip-pacific",
      tripName: "Pacific Coast Run",
      type: "stop-added",
      message: 'Added stop "Heceta Head Lighthouse" to "Pacific Coast Run"',
      createdAt: "2026-09-23T10:45:00.000Z",
    },
    {
      id: "activity-7",
      tripId: "trip-desert",
      tripName: "Desert Loop",
      type: "trip-created",
      message: 'Created trip "Desert Loop"',
      createdAt: "2026-09-25T19:20:00.000Z",
    },
    {
      id: "activity-8",
      tripId: "trip-desert",
      tripName: "Desert Loop",
      type: "packing-added",
      message:
        'Added packing item "Star chart and red flashlight" to "Desert Loop"',
      createdAt: "2026-09-27T14:00:00.000Z",
    },
  ];
}

function pickCoverColor(index: number): string {
  const color = COVER_PALETTE[index % COVER_PALETTE.length];
  return color ?? DEFAULT_COVER;
}

const STATUS_LABELS: Record<TripStatus, string> = {
  planning: "planning",
  ready: "ready",
  "on-the-road": "on the road",
  complete: "complete",
};

function clone<T>(value: T): T {
  return structuredClone(value);
}

function countByStatus(trips: readonly Trip[], status: TripStatus): number {
  return trips.filter((trip) => trip.status === status).length;
}

/**
 * In-memory trip store for Waypoint.
 *
 * The store is seeded with three deterministic trips so the dashboard is
 * appealing on first boot, and it records a short activity entry for every
 * mutation. All reads and mutation results are deep copies, so callers can
 * never mutate stored state by accident. Data resets on restart.
 */
export class WaypointStore {
  private readonly trips: Trip[];
  private readonly activity: Activity[];
  private sequence = 0;

  constructor() {
    this.trips = createSeedTrips();
    this.activity = createSeedActivity();
  }

  listTrips(): Trip[] {
    return this.trips.map((trip) => clone(trip));
  }

  getTrip(id: string): Trip | undefined {
    const trip = this.findTrip(id);
    return trip ? clone(trip) : undefined;
  }

  createTrip(input: CreateTripInput): Trip {
    const now = new Date().toISOString();
    const trip: Trip = {
      id: this.nextId("trip"),
      name: input.name,
      tagline: input.tagline,
      origin: input.origin,
      destination: input.destination,
      departureDate: input.departureDate,
      returnDate: input.returnDate,
      status: input.status ?? "planning",
      coverColor: input.coverColor ?? pickCoverColor(this.trips.length),
      stops: [],
      packing: [],
      createdAt: now,
      updatedAt: now,
    };
    this.trips.push(trip);
    this.recordActivity(trip, "trip-created", `Created trip "${trip.name}"`);
    return clone(trip);
  }

  updateTripStatus(id: string, status: TripStatus): Trip | undefined {
    const trip = this.findTrip(id);
    if (!trip) {
      return undefined;
    }
    trip.status = status;
    trip.updatedAt = new Date().toISOString();
    this.recordActivity(
      trip,
      "trip-updated",
      `Moved "${trip.name}" to ${STATUS_LABELS[status]}`,
    );
    return clone(trip);
  }

  addStop(tripId: string, input: CreateStopInput): Stop | undefined {
    const trip = this.findTrip(tripId);
    if (!trip) {
      return undefined;
    }
    const now = new Date().toISOString();
    const note = input.note?.trim();
    const stop: Stop = {
      id: this.nextId("stop"),
      tripId: trip.id,
      title: input.title,
      location: input.location,
      date: input.date,
      kind: input.kind,
      note: note ? note : null,
      completed: false,
      createdAt: now,
      updatedAt: now,
    };
    trip.stops.push(stop);
    trip.updatedAt = now;
    this.recordActivity(
      trip,
      "stop-added",
      `Added stop "${stop.title}" to "${trip.name}"`,
    );
    return clone(stop);
  }

  setStopCompleted(
    tripId: string,
    stopId: string,
    completed: boolean,
  ): Stop | undefined {
    const trip = this.findTrip(tripId);
    if (!trip) {
      return undefined;
    }
    const stop = trip.stops.find((candidate) => candidate.id === stopId);
    if (!stop) {
      return undefined;
    }
    const now = new Date().toISOString();
    stop.completed = completed;
    stop.updatedAt = now;
    trip.updatedAt = now;
    this.recordActivity(
      trip,
      "stop-updated",
      completed
        ? `Completed "${stop.title}" on "${trip.name}"`
        : `Reopened "${stop.title}" on "${trip.name}"`,
    );
    return clone(stop);
  }

  addPackItem(
    tripId: string,
    input: CreatePackItemInput,
  ): PackItem | undefined {
    const trip = this.findTrip(tripId);
    if (!trip) {
      return undefined;
    }
    const now = new Date().toISOString();
    const item: PackItem = {
      id: this.nextId("pack"),
      tripId: trip.id,
      label: input.label,
      category: input.category,
      packed: false,
      createdAt: now,
      updatedAt: now,
    };
    trip.packing.push(item);
    trip.updatedAt = now;
    this.recordActivity(
      trip,
      "packing-added",
      `Added packing item "${item.label}" to "${trip.name}"`,
    );
    return clone(item);
  }

  setPackItemPacked(
    tripId: string,
    itemId: string,
    packed: boolean,
  ): PackItem | undefined {
    const trip = this.findTrip(tripId);
    if (!trip) {
      return undefined;
    }
    const item = trip.packing.find((candidate) => candidate.id === itemId);
    if (!item) {
      return undefined;
    }
    const now = new Date().toISOString();
    item.packed = packed;
    item.updatedAt = now;
    trip.updatedAt = now;
    this.recordActivity(
      trip,
      "packing-updated",
      packed
        ? `Packed "${item.label}" for "${trip.name}"`
        : `Unpacked "${item.label}" for "${trip.name}"`,
    );
    return clone(item);
  }

  /** Newest first. */
  listActivity(limit?: number): Activity[] {
    const newestFirst = [...this.activity].reverse();
    const sliced =
      limit === undefined ? newestFirst : newestFirst.slice(0, limit);
    return sliced.map((entry) => clone(entry));
  }

  /** Incomplete stops from trips that are not finished, soonest first. */
  getUpcomingStops(limit: number = UPCOMING_STOP_LIMIT): UpcomingStop[] {
    const upcoming: UpcomingStop[] = [];
    for (const trip of this.trips) {
      if (trip.status === "complete") {
        continue;
      }
      for (const stop of trip.stops) {
        if (stop.completed) {
          continue;
        }
        upcoming.push({
          ...clone(stop),
          tripName: trip.name,
          tripStatus: trip.status,
        });
      }
    }
    upcoming.sort((left, right) => {
      if (left.date === right.date) {
        return left.id.localeCompare(right.id);
      }
      return left.date < right.date ? -1 : 1;
    });
    return upcoming.slice(0, limit);
  }

  getDashboard(): DashboardResponse {
    const trips = this.listTrips();
    const stops = trips.flatMap((trip) => trip.stops);
    const packing = trips.flatMap((trip) => trip.packing);
    const completedStops = stops.filter((stop) => stop.completed).length;
    const packedItems = packing.filter((item) => item.packed).length;
    const checklistSize = stops.length + packing.length;

    const stats: DashboardStats = {
      totalTrips: trips.length,
      activeTrips: trips.filter((trip) => trip.status !== "complete").length,
      completedTrips: trips.filter((trip) => trip.status === "complete").length,
      totalStops: stops.length,
      completedStops,
      totalPackingItems: packing.length,
      packedItems,
      readiness:
        checklistSize === 0
          ? 0
          : Math.round(((completedStops + packedItems) / checklistSize) * 100),
      tripsByStatus: {
        planning: countByStatus(trips, "planning"),
        ready: countByStatus(trips, "ready"),
        "on-the-road": countByStatus(trips, "on-the-road"),
        complete: countByStatus(trips, "complete"),
      },
    };

    return {
      stats,
      trips,
      upcomingStops: this.getUpcomingStops(),
      recentActivity: this.listActivity(RECENT_ACTIVITY_LIMIT),
    };
  }

  private findTrip(id: string): Trip | undefined {
    return this.trips.find((trip) => trip.id === id);
  }

  private nextId(prefix: string): string {
    this.sequence += 1;
    return `${prefix}-${this.sequence}`;
  }

  private recordActivity(
    trip: Trip | null,
    type: ActivityType,
    message: string,
  ): void {
    this.activity.push({
      id: this.nextId("activity"),
      tripId: trip ? trip.id : null,
      tripName: trip ? trip.name : null,
      type,
      message,
      createdAt: new Date().toISOString(),
    });
  }
}
