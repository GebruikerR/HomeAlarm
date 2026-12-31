import { test, expect } from "vitest";
import { formatDuration, formatSince, peopleHome, filterEvents, whenString } from "./helpers";

test("formatDuration renders minutes", () => {
  expect(formatDuration(0)).toBe("0m");
  expect(formatDuration(59_000)).toBe("0m");
  expect(formatDuration(60_000)).toBe("1m");
  expect(formatDuration(62 * 60_000)).toBe("62m");
});

test("formatSince renders HH:MM for today, dated otherwise", () => {
  const now = new Date("2026-12-31T12:00:00");
  expect(formatSince("2026-12-31T08:05:00", now)).toBe("08:05");
  expect(formatSince("2026-12-30T23:30:00", now)).toBe("12-30 23:30");
});

test("peopleHome sums target counts, else counts rooms", () => {
  // With counts
  expect(peopleHome({ target_counts: { fp300: 2 }, occupied_rooms: [] })).toBe(2);
  // Without counts, falls back to occupied rooms
  expect(peopleHome({ target_counts: {}, occupied_rooms: ["bedroom", "hall"] })).toBe(2);
  // With zero counts falls back to rooms
  expect(peopleHome({ target_counts: { fp300: 0 }, occupied_rooms: [] })).toBe(0);
  // With zero counts + occupied rooms fallback
  expect(peopleHome({ target_counts: { fp300: 0 }, occupied_rooms: ["bedroom"] })).toBe(1);
});

test("filterEvents with no filters returns everything", () => {
  const events = [
    { room: "a", kind: "enter" },
    { room: "b", kind: "alarm", level: "urgent" },
  ];
  expect(filterEvents(events, {})).toEqual(events);
  expect(filterEvents(events, null)).toEqual(events);
});

test("filterEvents keeps only alarms of selected severities", () => {
  const events = [
    { room: "a", kind: "alarm", level: "urgent" },
    { room: "b", kind: "alarm", level: "normal" },
  ];
  expect(filterEvents(events, { severities: ["urgent"] })).toEqual([
    { room: "a", kind: "alarm", level: "urgent" },
  ]);
});

test("whenString converts rule conditions to human-readable", () => {
  expect(whenString("dwell_gt", null, 30)).toBe("longer than 30m");
  expect(whenString("present_still_gt", null, 10)).toBe("still for longer than 10m");
});
