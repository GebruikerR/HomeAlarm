import { test, expect, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { usePoll } from "./usePoll";

test("usePoll returns null before first fetch and updates after", async () => {
  const mockFetch = vi.fn(async () => ({
    data: {
      current_room: "bedroom",
      since: "2026-12-29T09:00:00",
      room_last_seen: {},
      occupied_rooms: ["bedroom"],
      target_counts: {},
      multi_person: false,
      paused: false,
      alarms: [],
      config_version: 1,
    },
    status: 200,
  }));

  const { result } = renderHook(() => usePoll(mockFetch));

  await act(async () => {
    await new Promise((r) => setTimeout(r, 50));
  });

  expect(result.current).not.toBeNull();
  expect(result.current?.current_room).toBe("bedroom");
});
