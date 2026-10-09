export type Route =
  | { kind: "overview" }
  | { kind: "sessions" }
  | { kind: "session"; id: number }
  | { kind: "targets" }
  | { kind: "members" }
  | { kind: "activity" };

export interface NavItem {
  id: "overview" | "sessions" | "targets" | "members" | "activity";
  label: string;
  hash: string;
  testId: string;
}

export const NAV_ITEMS: readonly NavItem[] = [
  { id: "overview", label: "Overview", hash: "#/overview", testId: "nav-overview" },
  { id: "sessions", label: "Observing sessions", hash: "#/sessions", testId: "nav-sessions" },
  { id: "targets", label: "Target library", hash: "#/targets", testId: "nav-targets" },
  { id: "members", label: "Members", hash: "#/members", testId: "nav-members" },
  { id: "activity", label: "Activity", hash: "#/activity", testId: "nav-activity" },
];

export const DEFAULT_ROUTE: Route = { kind: "overview" };

/** Parse a location hash such as `#/sessions/12` into a typed route. Unknown hashes fall back to Overview. */
export function parseRoute(hash: string): Route {
  const cleaned = (hash.startsWith("#") ? hash.slice(1) : hash).replace(/^\/+/, "");
  const [head = "", tail] = cleaned.split("/");
  switch (head) {
    case "":
    case "overview":
      return { kind: "overview" };
    case "sessions": {
      if (tail === undefined || tail === "") return { kind: "sessions" };
      const id = Number(tail);
      return Number.isInteger(id) && id > 0 ? { kind: "session", id } : { kind: "sessions" };
    }
    case "targets":
      return { kind: "targets" };
    case "members":
      return { kind: "members" };
    case "activity":
      return { kind: "activity" };
    default:
      return DEFAULT_ROUTE;
  }
}

export function routeHash(route: Route): string {
  switch (route.kind) {
    case "overview":
      return "#/overview";
    case "sessions":
      return "#/sessions";
    case "session":
      return `#/sessions/${route.id}`;
    case "targets":
      return "#/targets";
    case "members":
      return "#/members";
    case "activity":
      return "#/activity";
  }
}

export function sessionIdOf(route: Route): number | undefined {
  return route.kind === "session" ? route.id : undefined;
}

export function navIdOf(route: Route): NavItem["id"] {
  switch (route.kind) {
    case "session":
      return "sessions";
    default:
      return route.kind;
  }
}

export function routeTitle(route: Route): string {
  switch (route.kind) {
    case "overview":
      return "Overview";
    case "sessions":
      return "Observing sessions";
    case "session":
      return `Session #${route.id}`;
    case "targets":
      return "Target library";
    case "members":
      return "Members";
    case "activity":
      return "Activity";
  }
}

export function navigate(hash: string): void {
  if (typeof window === "undefined") return;
  if (window.location.hash === hash) return;
  window.location.hash = hash;
}

export function currentHash(): string {
  if (typeof window === "undefined") return "";
  return window.location.hash;
}
