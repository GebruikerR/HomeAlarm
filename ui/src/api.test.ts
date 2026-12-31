import { test, expect, vi, beforeEach, afterEach } from "vitest";
import { apiFetch } from "./api";
import type { State } from "./types";

(globalThis as any).location = { origin: "http://localhost", pathname: "/" };

beforeEach(() => {
  (globalThis as any).__HOMEALARM_TOKEN__ = "tok";
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

vi.stubGlobal("fetch", async (url: string | RequestInfo, init?: RequestInit) => {
  const urlStr = typeof url === "string" ? url : (url as any).url || (url as any).toString();
  const pathname = new URL(urlStr).pathname;
  const route = pathname.split("?")[0];

  if (route === "/state") {
    return {
      ok: true,
      status: 200,
      json: async () => ({
        current_room: "bedroom",
        since: "2026-12-29T09:00:00",
        room_last_seen: {},
        occupied_rooms: ["bedroom"],
        target_counts: { "fp2_bedroom": 1 },
        multi_person: false,
        paused: false,
        alarms: [],
        config_version: 1,
      }),
    };
  }
  if (route === "/config") {
    return {
      ok: true,
      status: 200,
      json: async () => ({
        config_version: 1,
        config: {
          rooms: { bedroom: { name: "Bedroom" }, bathroom: { name: "Bathroom" } },
          sensors: [{ entity: "fp2_bedroom", zones: ["bed"], count_people: true }],
          levels: ["normal", "urgent", "attention"],
          rules: [],
          multi_person: { confirm: "5m", back_to_single: "10m" },
          recipients: [{ name: "Alice", via: "telegram" }],
          ignore_rooms: [],
          sensor_room: { "fp2_bedroom": "bedroom" },
        },
      }),
    };
  }
  return { ok: false, status: 404, json: async () => ({ error: "not found" }) };
});

test("apiFetch GET /state works with token", async () => {
  const { data } = await apiFetch<State>("/state");
  expect(data.current_room).toBe("bedroom");
  expect(data.config_version).toBe(1);
});

test("apiFetch auto-retries on 409 then succeeds", async () => {
  let attempts = 0;
  vi.stubGlobal("fetch", async (url: string | RequestInfo, init?: RequestInit) => {
    const urlStr = typeof url === "string" ? url : (url as any).url || (url as any).toString();
    const pathname = new URL(urlStr).pathname;
    const route = pathname.split("?")[0];

    if (route === "/state" && init?.method === "POST") {
      attempts += 1;
      if (attempts === 1) {
        return { ok: false, status: 409, json: async () => ({ error: "stale" }) };
      }
      return { ok: true, status: 200, json: async () => ({ config_version: 2 }) };
    }
    if (route === "/config") {
      return {
        ok: true,
        status: 200,
        json: async () => ({ config_version: 2, config: {} }),
      };
    }
    return { ok: false, status: 404, json: async () => ({ error: "not found" }) };
  });

  const { data } = await apiFetch<any>("/state", { method: "POST" });
  expect(data.config_version).toBe(2);
  expect(attempts).toBe(2);
});

test("apiFetch fails on non-200 without retry", async () => {
  vi.stubGlobal("fetch", async () => ({
    ok: false,
    status: 500,
    json: async () => ({ error: "server error" }),
  }));

  await expect(apiFetch<State>("/state")).rejects.toMatchObject({
    message: expect.stringContaining("server error"),
  });
});
