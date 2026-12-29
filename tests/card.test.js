import test from "node:test";
import assert from "node:assert/strict";

import { filterEvents, formatDuration, formatSince } from "../card/helpers.js";

const events = [
  { ts: "2026-12-29T08:00:00", room: "bedroom", zone: null, kind: "enter" },
  { ts: "2026-12-29T08:30:00", room: "bedroom", zone: null, kind: "leave" },
  { ts: "2026-12-29T09:00:00", room: "kitchen", zone: null, kind: "enter" },
  { ts: "2026-12-29T09:10:00", room: "kitchen", zone: null, kind: "leave" },
  { ts: "2026-12-29T09:20:00", room: "bathroom", zone: null, kind: "alarm",
    level: "urgent", paused: false },
  { ts: "2026-12-29T09:40:00", room: "living", zone: null, kind: "alarm",
    level: "attention", paused: true },
];

test("test_filter_and_format", async (t) => {
  await t.test("filterEvents with no filters returns everything", () => {
    assert.deepEqual(filterEvents(events, {}), events);
    assert.deepEqual(filterEvents(events, null), events);
  });

  await t.test("filterEvents keeps only events of selected rooms", () => {
    const out = filterEvents(events, { rooms: ["kitchen"] });
    assert.deepEqual(out.map((e) => e.room), ["kitchen", "kitchen"]);
  });

  await t.test("filterEvents keeps only alarms of selected severities", () => {
    const out = filterEvents(events, { severities: ["urgent"] });
    assert.deepEqual(out.map((e) => e.ts), ["2026-12-29T09:20:00"]);
  });

  await t.test("filterEvents alarmsOnly drops non-alarm events", () => {
    const out = filterEvents(events, { alarmsOnly: true });
    assert.equal(out.length, 2);
    assert.ok(out.every((e) => e.kind === "alarm"));
  });

  await t.test("filterEvents combines room and severity filters", () => {
    const out = filterEvents(events, {
      rooms: ["living", "bathroom"],
      severities: ["attention"],
    });
    assert.deepEqual(out.map((e) => e.ts), ["2026-12-29T09:40:00"]);
  });

  await t.test("formatDuration renders minutes", () => {
    assert.equal(formatDuration(0), "0m");
    assert.equal(formatDuration(59_000), "0m");
    assert.equal(formatDuration(60_000), "1m");
    assert.equal(formatDuration(62 * 60_000), "62m");
  });

  await t.test("formatSince renders HH:MM for today, dated otherwise", () => {
    const now = new Date(2026, 11, 29, 12, 0, 0);
    assert.equal(formatSince("2026-12-29T08:05:00", now), "08:05");
    assert.equal(formatSince("2026-12-28T23:30:00", now), "12-28 23:30");
  });
});