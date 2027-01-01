import { filterEvents, peopleHome, formatDuration, formatSince } from "./format";

describe("format helpers", () => {
  test("formatDuration returns minutes", () => {
    expect(formatDuration(62 * 60_000)).toBe("62m");
    expect(formatDuration(0)).toBe("0m");
    expect(formatDuration(123)).toBe("0m");
  });

  test("formatSince shows HH:MM for same day", () => {
    const now = new Date(2026, 11, 31, 14, 30);
    expect(formatSince("2026-12-31T14:30:00", now)).toBe("14:30");
  });

  test("formatSince shows MM-DD HH:MM for different day", () => {
    const now = new Date(2026, 11, 31, 23, 30);
    expect(formatSince("2026-12-28T23:30:00", now)).toBe("12-28 23:30");
  });

  test("peopleHome sums target_counts when present", () => {
    const state = {
      current_room: "bedroom",
      since: null,
      room_last_seen: {},
      occupied_rooms: [],
      target_counts: { sensor1: 2, sensor2: 3 },
      multi_person: false,
      paused: false,
      alarms: [],
      config_version: 1,
    };
    expect(peopleHome(state)).toBe(5);
  });

  test("filterEvents filters by room", () => {
    const events = [
      { ts: "2026-12-31T10:00:00", room: "bedroom", zone: null, kind: "enter" as const },
      { ts: "2026-12-31T10:05:00", room: "kitchen", zone: null, kind: "enter" as const },
    ];
    expect(filterEvents(events, { rooms: ["bedroom"] })).toHaveLength(1);
  });
});
