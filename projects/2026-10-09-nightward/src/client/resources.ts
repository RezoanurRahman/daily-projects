import type { Resource } from "solid-js";

/**
 * Solid types `Resource.error` as `any`; funnel it through `unknown` so callers keep
 * strict typing and no value can leak through untyped.
 */
export function errorOf<T>(resource: Resource<T>): unknown {
  const error: unknown = resource.error;
  return error;
}

export function failed<T>(resource: Resource<T>): boolean {
  const error = errorOf(resource);
  return error !== undefined && error !== null;
}

/**
 * True only while the very first load is in flight. Later refetches keep the previous
 * data on screen, and an errored resource is never read (reading it would rethrow).
 */
export function isPending<T>(resource: Resource<T>): boolean {
  return resource.state === "pending";
}

/**
 * Read a resource value safely. A resource that errored rethrows when it is read, so every
 * read outside a guarded branch has to go through this helper.
 */
export function valueOf<T>(resource: Resource<T>): T | undefined {
  return failed(resource) ? undefined : resource();
}
