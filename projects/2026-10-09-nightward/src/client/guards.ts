export type JsonRecord = Record<string, unknown>;

export function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function readValue(source: unknown, keys: readonly string[]): unknown {
  if (!isRecord(source)) return undefined;
  for (const key of keys) {
    const value = source[key];
    if (value !== undefined && value !== null && value !== "") return value;
  }
  return undefined;
}

export function readString(source: unknown, keys: readonly string[], fallback = ""): string {
  const value = readValue(source, keys);
  return typeof value === "string" ? value : fallback;
}

export function readText(source: unknown, keys: readonly string[]): string | null {
  const value = readValue(source, keys);
  if (typeof value === "string" && value.trim() !== "") return value;
  return null;
}

export function readNumber(source: unknown, keys: readonly string[]): number | null {
  const value = readValue(source, keys);
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function readId(source: unknown, keys: readonly string[]): number | null {
  const value = readNumber(source, keys);
  if (value === null) return null;
  return Number.isInteger(value) && value >= 0 ? value : null;
}

export function readBoolean(source: unknown, keys: readonly string[]): boolean | null {
  const value = readValue(source, keys);
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (["true", "yes", "active", "1"].includes(normalized)) return true;
    if (["false", "no", "inactive", "archived", "retired", "0"].includes(normalized)) return false;
  }
  return null;
}

export function readArray(source: unknown, keys: readonly string[]): unknown[] {
  const value = readValue(source, keys);
  return Array.isArray(value) ? value : [];
}

export function readRecord(source: unknown, keys: readonly string[]): JsonRecord | null {
  const value = readValue(source, keys);
  return isRecord(value) ? value : null;
}

/** Narrowing helper that keeps `unknown[]` (Array.isArray would widen to `any[]`). */
export function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

export function asArray(value: unknown): unknown[] {
  return isUnknownArray(value) ? value : [];
}

export function capitalize(value: string): string {
  if (value.length === 0) return value;
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/** "double-star" -> "Double star"; "assignment.observed" -> "Assignment observed". */
export function labelFromSlug(value: string): string {
  const cleaned = value.replace(/[._-]+/g, " ").trim();
  return cleaned ? capitalize(cleaned) : value;
}

export function uniqueStrings(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const trimmed = value.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}
