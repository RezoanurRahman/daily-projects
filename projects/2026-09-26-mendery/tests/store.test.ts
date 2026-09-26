/**
 * Unit coverage for the Mendery in-memory repair store.
 *
 * Assertions follow the public store contract only, so the implementation
 * stays free to change as long as the documented behavior does not.
 */
import { describe, expect, it } from "vitest";

import { createRepairStore, type RepairStore } from "../src/server/store";
import {
  ACTIVITY_KINDS,
  PRIORITIES,
  REPAIR_STATUSES,
  type Activity,
  type CreateRepairInput,
  type Repair,
  type RepairStatus,
} from "../src/shared/types";

function makeDraft(
  overrides: Partial<CreateRepairInput> = {},
): CreateRepairInput {
  return {
    title: "  Replace kitchen faucet washer  ",
    room: "  Kitchen  ",
    category: "plumbing",
    priority: "high",
    dueDate: "2026-10-03",
    estimatedCost: 42.5,
    notes: "  Drip at the base of the spout.  ",
    ...overrides,
  };
}

function timestamp(value: string): number {
  const parsed = Date.parse(value);
  expect(Number.isNaN(parsed)).toBe(false);
  return parsed;
}

function repairActivity(store: RepairStore, repairId: string): Activity[] {
  return store.listActivity().filter((entry) => entry.repairId === repairId);
}

function expectRepairShape(repair: Repair): void {
  expect(repair.id).toMatch(/^repair-/);
  expect(repair.title).toBe(repair.title.trim());
  expect(repair.title.length).toBeGreaterThan(0);
  expect(repair.room).toBe(repair.room.trim());
  expect(repair.room.length).toBeGreaterThan(0);
  expect(repair.category.trim().length).toBeGreaterThan(0);
  expect(PRIORITIES).toContain(repair.priority);
  expect(REPAIR_STATUSES).toContain(repair.status);
  expect(Number.isFinite(repair.estimatedCost)).toBe(true);
  expect(repair.estimatedCost).toBeGreaterThanOrEqual(0);
  if (repair.dueDate !== null) {
    expect(repair.dueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  }
  timestamp(repair.createdAt);
  timestamp(repair.updatedAt);
  for (const part of repair.parts) {
    expect(part.id).toMatch(/^part-/);
    expect(part.name).toBe(part.name.trim());
    expect(part.name.length).toBeGreaterThan(0);
    expect(typeof part.complete).toBe("boolean");
    timestamp(part.createdAt);
  }
}

describe("seeded store", () => {
  it("starts with five or more varied repairs", () => {
    const store = createRepairStore();
    const repairs = store.listRepairs();

    expect(repairs.length).toBeGreaterThanOrEqual(5);
    expect(new Set(repairs.map((repair) => repair.id)).size).toBe(
      repairs.length,
    );
    expect(
      new Set(repairs.map((repair) => repair.status)).size,
    ).toBeGreaterThanOrEqual(3);
    expect(
      new Set(repairs.map((repair) => repair.room)).size,
    ).toBeGreaterThanOrEqual(2);
    expect(
      new Set(repairs.map((repair) => repair.category)).size,
    ).toBeGreaterThanOrEqual(2);
    expect(repairs.some((repair) => repair.parts.length > 0)).toBe(true);

    for (const repair of repairs) {
      expectRepairShape(repair);
    }
  });

  it("seeds activity entries that reference real repairs", () => {
    const store = createRepairStore();
    const repairIds = new Set(store.listRepairs().map((repair) => repair.id));
    const activity = store.listActivity();

    expect(activity.length).toBeGreaterThanOrEqual(5);
    expect(
      activity.filter((entry) => entry.repairId !== null).length,
    ).toBeGreaterThanOrEqual(3);

    for (const entry of activity) {
      expect(entry.id).toMatch(/^activity-/);
      expect(ACTIVITY_KINDS).toContain(entry.kind);
      expect(entry.text.trim().length).toBeGreaterThan(0);
      timestamp(entry.createdAt);
      if (entry.repairId !== null) {
        expect(repairIds.has(entry.repairId)).toBe(true);
      }
    }
  });

  it("hands out defensive copies of repairs and activity", () => {
    const store = createRepairStore();
    const seeded = store.listRepairs();
    const seededCount = seeded.length;
    const target = seeded[0];
    const targetTitle = target.title;
    const targetPartCount = target.parts.length;
    const withParts = seeded.find((repair) => repair.parts.length > 0);
    const seededPart = withParts?.parts[0];
    const seededPartName = seededPart?.name;

    target.title = "Mutated title";
    target.parts.push({
      id: "part-injected",
      name: "Injected part",
      complete: false,
      createdAt: "2026-09-26T00:00:00.000Z",
    });
    if (withParts && seededPart) {
      withParts.parts[0].name = "Mutated part";
    }
    seeded.pop();

    expect(store.listRepairs()).toHaveLength(seededCount);
    expect(store.getRepair(target.id)?.title).toBe(targetTitle);
    expect(store.getRepair(target.id)?.parts).toHaveLength(targetPartCount);
    if (withParts && seededPart) {
      const freshPart = store
        .getRepair(withParts.id)
        ?.parts.find((part) => part.id === seededPart.id);
      expect(freshPart?.name).toBe(seededPartName);
    }

    const activity = store.listActivity();
    const activityCount = activity.length;
    const activityText = activity[0].text;
    activity[0].text = "Mutated activity";
    activity.pop();

    const freshActivity = store.listActivity();
    expect(freshActivity).toHaveLength(activityCount);
    expect(freshActivity[0].text).toBe(activityText);
  });
});

describe("createRepair", () => {
  it("normalizes a valid draft, defaults to backlog, and records a created activity", () => {
    const store = createRepairStore();
    const before = store.listRepairs().length;
    const created = store.createRepair(makeDraft());

    expect(created.id).toMatch(/^repair-/);
    expect(store.listRepairs()).toHaveLength(before + 1);
    expect(store.getRepair(created.id)).toEqual(created);

    expect(created.title).toBe("Replace kitchen faucet washer");
    expect(created.room).toBe("Kitchen");
    expect(created.category).toBe("plumbing");
    expect(created.priority).toBe("high");
    expect(created.dueDate).toBe("2026-10-03");
    expect(created.estimatedCost).toBe(42.5);
    expect(created.notes).toBe("Drip at the base of the spout.");
    expect(created.status).toBe("backlog");
    expect(created.parts).toHaveLength(0);
    timestamp(created.createdAt);
    timestamp(created.updatedAt);

    const recorded = repairActivity(store, created.id);
    expect(recorded).toHaveLength(1);
    expect(recorded[0].kind).toBe("created");
    expect(recorded[0].text.trim().length).toBeGreaterThan(0);
  });

  it("generates unique repair ids and honors an explicit status", () => {
    const store = createRepairStore();
    const first = store.createRepair(makeDraft());
    const second = store.createRepair(
      makeDraft({ title: "  Patch hallway drywall  ", status: "scheduled" }),
    );

    expect(second.id).not.toBe(first.id);
    expect(second.id).toMatch(/^repair-/);
    expect(second.title).toBe("Patch hallway drywall");
    expect(second.status).toBe("scheduled");
    expect(store.getRepair(second.id)?.title).toBe("Patch hallway drywall");
  });

  it("returns a defensive copy of a new repair", () => {
    const store = createRepairStore();
    const created = store.createRepair(makeDraft());

    created.title = "Mutated title";
    created.parts.push({
      id: "part-injected",
      name: "Injected part",
      complete: false,
      createdAt: "2026-09-26T00:00:00.000Z",
    });

    const fresh = store.getRepair(created.id);
    expect(fresh?.title).toBe("Replace kitchen faucet washer");
    expect(fresh?.parts).toHaveLength(0);
  });
});

describe("updateRepair", () => {
  it("applies editable fields and records an updated activity", () => {
    const store = createRepairStore();
    const target = store.listRepairs()[0];
    const before = new Set(
      repairActivity(store, target.id).map((entry) => entry.id),
    );

    const updated = store.updateRepair(target.id, {
      title: "  Re-seal the shower tray  ",
      notes: "  Silicone is peeling near the drain.  ",
      estimatedCost: 64.5,
    });

    expect(updated).toBeDefined();
    expect(updated?.id).toBe(target.id);
    expect(updated?.title).toBe("Re-seal the shower tray");
    expect(updated?.notes).toBe("Silicone is peeling near the drain.");
    expect(updated?.estimatedCost).toBe(64.5);
    expect(updated?.room).toBe(target.room);
    expect(updated?.status).toBe(target.status);
    expect(updated?.priority).toBe(target.priority);
    expect(updated?.parts).toEqual(target.parts);
    expect(store.getRepair(target.id)).toEqual(updated);

    const added = repairActivity(store, target.id).filter(
      (entry) => !before.has(entry.id),
    );
    expect(added.some((entry) => entry.kind === "updated")).toBe(true);
  });

  it("records a distinct status activity when the status changes", () => {
    const store = createRepairStore();
    const target = store.listRepairs()[0];
    const statusBefore = new Set(
      repairActivity(store, target.id)
        .filter((entry) => entry.kind === "status")
        .map((entry) => entry.id),
    );
    const nextStatus: RepairStatus =
      target.status === "completed" ? "in-progress" : "completed";

    const updated = store.updateRepair(target.id, { status: nextStatus });

    expect(updated?.status).toBe(nextStatus);
    expect(updated?.title).toBe(target.title);

    const statusAdded = repairActivity(store, target.id).filter(
      (entry) => entry.kind === "status" && !statusBefore.has(entry.id),
    );
    expect(statusAdded).toHaveLength(1);
    expect(statusAdded[0].repairId).toBe(target.id);
    expect(statusAdded[0].text.trim().length).toBeGreaterThan(0);
  });

  it("returns undefined for an unknown repair id", () => {
    const store = createRepairStore();

    expect(
      store.updateRepair("repair-missing", { title: "Nope" }),
    ).toBeUndefined();
    expect(store.getRepair("repair-missing")).toBeUndefined();
  });
});

describe("parts", () => {
  it("adds a part and records part activity", () => {
    const store = createRepairStore();
    const repair = store.listRepairs()[0];
    const existingPartIds = new Set(repair.parts.map((part) => part.id));

    const added = store.addPart(repair.id, "  Replacement washer  ");

    expect(added).toBeDefined();
    expect(added?.id).toBe(repair.id);
    expect(added?.parts).toHaveLength(existingPartIds.size + 1);

    const newPart = added?.parts.find((part) => !existingPartIds.has(part.id));
    expect(newPart).toBeDefined();
    expect(newPart?.id).toMatch(/^part-/);
    expect(newPart?.name).toBe("Replacement washer");
    expect(newPart?.complete).toBe(false);
    timestamp(newPart!.createdAt);

    expect(
      store.getRepair(repair.id)?.parts.some((part) => part.id === newPart?.id),
    ).toBe(true);
    expect(
      repairActivity(store, repair.id).some((entry) => entry.kind === "part"),
    ).toBe(true);
  });

  it("toggles completion without touching other parts and records part activity", () => {
    const store = createRepairStore();
    const repair = store.listRepairs()[0];
    const untouched = repair.parts[0];
    const existingPartIds = new Set(repair.parts.map((part) => part.id));

    const added = store.addPart(repair.id, "Replacement washer");
    const newPart = added?.parts.find((part) => !existingPartIds.has(part.id));
    expect(newPart).toBeDefined();

    const partActivityBefore = repairActivity(store, repair.id).filter(
      (entry) => entry.kind === "part",
    ).length;

    const completed = store.togglePart(repair.id, newPart!.id, true);

    expect(completed).toBeDefined();
    expect(
      completed?.parts.find((part) => part.id === newPart?.id)?.complete,
    ).toBe(true);
    expect(
      store.getRepair(repair.id)?.parts.find((part) => part.id === newPart?.id)
        ?.complete,
    ).toBe(true);
    if (untouched) {
      expect(
        completed?.parts.find((part) => part.id === untouched.id)?.complete,
      ).toBe(untouched.complete);
    }

    const reopened = store.togglePart(repair.id, newPart!.id, false);
    expect(
      reopened?.parts.find((part) => part.id === newPart?.id)?.complete,
    ).toBe(false);

    const partActivityAfter = repairActivity(store, repair.id).filter(
      (entry) => entry.kind === "part",
    ).length;
    expect(partActivityAfter).toBeGreaterThan(partActivityBefore);
  });

  it("returns undefined for unknown repairs and parts", () => {
    const store = createRepairStore();
    const repair = store.listRepairs()[0];

    expect(
      store.addPart("repair-missing", "Replacement washer"),
    ).toBeUndefined();
    expect(
      store.togglePart("repair-missing", "part-missing", true),
    ).toBeUndefined();
    expect(store.togglePart(repair.id, "part-missing", true)).toBeUndefined();
    expect(store.getRepair(repair.id)).toEqual(repair);
  });
});

describe("listActivity", () => {
  it("keeps activity newest-first after a create, update, and part toggle", () => {
    const store = createRepairStore();
    const created = store.createRepair(makeDraft());
    store.updateRepair(created.id, { title: "Patch hallway drywall" });
    store.updateRepair(created.id, { status: "in-progress" });
    const existingPartIds = new Set(
      store.getRepair(created.id)?.parts.map((part) => part.id) ?? [],
    );
    const added = store.addPart(created.id, "Drywall patch");
    const newPart = added?.parts.find((part) => !existingPartIds.has(part.id));
    expect(newPart).toBeDefined();
    store.togglePart(created.id, newPart!.id, true);

    const activity = store.listActivity();
    for (let index = 1; index < activity.length; index += 1) {
      expect(timestamp(activity[index - 1].createdAt)).toBeGreaterThanOrEqual(
        timestamp(activity[index].createdAt),
      );
    }

    const referencedRepairIds = new Set(
      activity.map((entry) => entry.repairId),
    );
    expect(referencedRepairIds.has(created.id)).toBe(true);
  });
});
