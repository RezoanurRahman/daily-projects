import { describe, expect, it } from "vitest";
import { NAV_ITEMS, navIdOf, parseRoute, routeHash, routeTitle, sessionIdOf } from "../routes";

describe("parseRoute", () => {
  it("defaults to the overview for empty or unknown hashes", () => {
    expect(parseRoute("")).toEqual({ kind: "overview" });
    expect(parseRoute("#/")).toEqual({ kind: "overview" });
    expect(parseRoute("#/overview")).toEqual({ kind: "overview" });
    expect(parseRoute("#/somewhere-else")).toEqual({ kind: "overview" });
  });

  it("reads the top-level views", () => {
    expect(parseRoute("#/sessions")).toEqual({ kind: "sessions" });
    expect(parseRoute("#/targets")).toEqual({ kind: "targets" });
    expect(parseRoute("#/members")).toEqual({ kind: "members" });
    expect(parseRoute("#/activity")).toEqual({ kind: "activity" });
  });

  it("reads session detail ids and rejects unusable ones", () => {
    expect(parseRoute("#/sessions/42")).toEqual({ kind: "session", id: 42 });
    expect(parseRoute("#sessions/7")).toEqual({ kind: "session", id: 7 });
    expect(parseRoute("#/sessions/abc")).toEqual({ kind: "sessions" });
    expect(parseRoute("#/sessions/0")).toEqual({ kind: "sessions" });
    expect(parseRoute("#/sessions/-3")).toEqual({ kind: "sessions" });
    expect(parseRoute("#/sessions/1.5")).toEqual({ kind: "sessions" });
  });
});

describe("route helpers", () => {
  it("round-trips every route through its hash", () => {
    const routes = [
      { kind: "overview" },
      { kind: "sessions" },
      { kind: "session", id: 12 },
      { kind: "targets" },
      { kind: "members" },
      { kind: "activity" },
    ] as const;
    for (const route of routes) {
      expect(parseRoute(routeHash(route))).toEqual(route);
    }
  });

  it("keeps session detail highlighted under the sessions tab", () => {
    expect(navIdOf({ kind: "session", id: 3 })).toBe("sessions");
    expect(navIdOf({ kind: "targets" })).toBe("targets");
    expect(sessionIdOf({ kind: "session", id: 3 })).toBe(3);
    expect(sessionIdOf({ kind: "sessions" })).toBeUndefined();
  });

  it("gives every navigation item a unique test id and hash", () => {
    const testIds = NAV_ITEMS.map((item) => item.testId);
    const hashes = NAV_ITEMS.map((item) => item.hash);
    expect(new Set(testIds).size).toBe(NAV_ITEMS.length);
    expect(new Set(hashes).size).toBe(NAV_ITEMS.length);
    expect(routeTitle({ kind: "session", id: 9 })).toContain("9");
  });
});
