import type { State, ConfigPayload, ApiError } from "./types";

// Base URL is page-relative so the app works at / (dev) and /<slug>/ (HA ingress).
// Falls back to "http://localhost" during testing so apiFetch works with a valid URL constructor.
export const api_base =
  typeof location !== "undefined"
    ? location.origin + location.pathname.replace(/\/+$/, "")
    : "http://localhost";

// Token comes from the page's injected window.__HOMEALARM_TOKEN__; default to "" in tests.
export const token =
  (typeof window !== "undefined"
    ? (window as any).__HOMEALARM_TOKEN__
    : (global as any).__HOMEALARM_TOKEN__) || "";

function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...extra,
  };
}

// Shared 409 retry-and-refetch helper used by both dashboard and config editor
export async function apiFetch<T>(
  path: string,
  init: RequestInit = {}
): Promise<{ data: T; status: number }> {
  const url = new URL(path, api_base).href;
  const headers = authHeaders(init.headers as Record<string, string> | undefined);

  const res = await fetch(url, { ...init, headers });

  // 409: config changed — refetch the latest state and retry once
  if (res.status === 409) {
    const refetchRes = await fetch(`${api_base}/config`, {
      headers: authHeaders(),
    });
    if (!refetchRes.ok) throw new Error("config refetch failed");
    const refetchPayload = (await refetchRes.json()) as ConfigPayload;

    const retryRes = await fetch(url, { ...init, headers: authHeaders() });
    if (retryRes.status === 409) {
      throw new Error("edit rejected: config changed again");
    }
    if (!retryRes.ok) throw new Error(`write failed (${retryRes.status})`);
    const retryPayload = (await retryRes.json()) as T;
    return { data: retryPayload, status: retryRes.status };
  }

  if (!res.ok) {
    const err = (await res.json()) as ApiError;
    throw new Error(err.error || `API error (${res.status})`);
  }

  const data = (await res.json()) as T;
  return { data, status: res.status };
}
