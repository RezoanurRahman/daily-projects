import { createSignal } from 'solid-js';

export type ToastTone = 'success' | 'error' | 'info';

export interface ToastMessage {
  id: number;
  tone: ToastTone;
  message: string;
}

const [toasts, setToasts] = createSignal<ToastMessage[]>([]);
const [globalError, setGlobalError] = createSignal<string | null>(null);
const [refreshTick, setRefreshTick] = createSignal(0);

let nextToastId = 1;

export { toasts, globalError, refreshTick };

export function pushToast(message: string, tone: ToastTone = 'success', ttlMs = 7000): number {
  const id = nextToastId++;
  setToasts((current) => [...current, { id, tone, message }].slice(-4));
  if (ttlMs > 0 && typeof window !== 'undefined') {
    window.setTimeout(() => dismissToast(id), ttlMs);
  }
  return id;
}

export function dismissToast(id: number): void {
  setToasts((current) => current.filter((toast) => toast.id !== id));
}

export function reportGlobalError(message: string | null): void {
  setGlobalError(message);
}

export function clearGlobalError(): void {
  setGlobalError(null);
}

/** Bump the shared refresh signal; every view re-reads its resource when it changes. */
export function requestRefresh(): void {
  setRefreshTick((value) => value + 1);
  clearGlobalError();
}
