import { fetchJson, postJson, fetchState, fetchTimeline, fetchConfig } from "./api";

const mockFetch = vi.fn();
vi.stubGlobal("fetch", mockFetch);

const getResponse = (ok: boolean, body: unknown, status = 200) =>
  Promise.resolve({
    ok,
    status,
    json: () => Promise.resolve(body),
  } as Response);

beforeEach(() => {
  mockFetch.mockReset();
});

test("fetchJson returns JSON on success", async () => {
  mockFetch.mockReturnValue(getResponse(true, { data: "test" }));
  const result = await fetchJson<{ data: string }>("/test");
  expect(result).toEqual({ data: "test" });
  expect(mockFetch).toHaveBeenCalledWith(expect.stringContaining("/test"), expect.any(Object));
});

test("fetchJson throws with status on error", async () => {
  mockFetch.mockReturnValue(getResponse(false, { error: "not found" }, 404));
  await expect(fetchJson("/test")).rejects.toThrow("not found");
});

test("postJson sends Authorization header with token", async () => {
  // Set up the token for tests
  (window as any).__HOMEALARM_TOKEN__ = "test-token";
  
  mockFetch.mockReturnValue(getResponse(true, { ok: true }));
  await postJson("/test", { foo: "bar" });
  const call = mockFetch.mock.calls[0][1] as RequestInit;
  expect(call.method).toBe("POST");
  expect(call.headers).toEqual({
    "Authorization": "Bearer test-token",
    "Content-Type": "application/json",
  });
});

test("fetchState returns state payload", async () => {
  const mockState = { current_room: "bedroom", config_version: 1, occupied_rooms: [], target_counts: {}, multi_person: false, paused: false, alarms: [] };
  mockFetch.mockReturnValue(getResponse(true, mockState));
  const result = await fetchState();
  expect(result.current_room).toBe("bedroom");
});

test("fetchTimeline returns timeline for day", async () => {
  mockFetch.mockReturnValue(getResponse(true, { day: "2026-12-31", events: [] }));
  const result = await fetchTimeline("2026-12-31");
  expect(result.day).toBe("2026-12-31");
});
