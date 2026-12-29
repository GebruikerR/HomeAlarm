import test from "node:test";
import assert from "node:assert/strict";

import { filterEvents, formatDuration, formatSince, peopleHome } from "../card/helpers.js";

// Minimal DOM stubs so the card module can be imported under node --test.
globalThis.HTMLElement = class {};
const definedCards = new Map();
globalThis.customElements = {
  get: (name) => definedCards.get(name),
  define: (name, ctor) => definedCards.set(name, ctor),
};
globalThis.window = {};
await import("../card/homealarm-card.js");
const HomealarmCard = definedCards.get("homealarm-card");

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

  await t.test("peopleHome sums target counts, else counts rooms", () => {
    assert.equal(
      peopleHome({ target_counts: { "binary_sensor.fp300": 2 },
        occupied_rooms: ["living"] }),
      2);
    assert.equal(
      peopleHome({ target_counts: {}, occupied_rooms: ["bedroom", "hall"] }),
      2);
  });

  await t.test("peopleHome falls back to rooms when counts sum to zero", () => {
    // FP300 reports 0 while two rooms are occupied via FP2s: the banner
    // must never read "0 people home"
    assert.equal(
      peopleHome({ target_counts: { "binary_sensor.fp300_living": 0,
        "binary_sensor.fp300_kitchen": 0 },
        occupied_rooms: ["living", "kitchen"] }),
      2);
    assert.equal(
      peopleHome({ target_counts: { "binary_sensor.fp300": 0 },
        occupied_rooms: ["bedroom"] }),
      1);
  });
});

test("test_add_rule_never_attaches_to_normal", async () => {
  const el = Object.create(HomealarmCard.prototype);
  el._cardConfig = { api_base: "", token: "" };
  el._configVersion = 1;
  el._configData = { levels: ["normal", "urgent", "attention"], rules: [] };
  el._render = () => {};
  el._poll = async () => {};
  let posted = null;
  el._post = async (_path, body) => { posted = body; return { status: 200, payload: {} }; };
  await el._addRule("bedroom");
  const rule = posted.config.rules[posted.config.rules.length - 1];
  assert.equal(rule.room, "bedroom");
  assert.notEqual(rule.level, "normal");
  assert.equal(rule.level, "urgent");
});

test("test_write_error_survives_poll", async () => {
  const el = Object.create(HomealarmCard.prototype);
  el._cardConfig = { api_base: "", token: "" };
  el._configVersion = 1;
  el._render = () => {};
  el._poll = async () => { el._error = null; };
  let posts = 0;
  el._post = async () => { posts += 1; return { status: 409, payload: {} }; };
  await el._write("/rules", () => ({}));
  assert.equal(posts, 2);
  assert.equal(el._error, "edit rejected: config changed again");

  posts = 0;
  el._post = async () => {
    posts += 1;
    return { status: 400, payload: { error: "bad fields" } };
  };
  await el._write("/rules", () => ({}));
  assert.equal(posts, 1);
  assert.equal(el._error, "bad fields");
});

test("test_post_sends_bearer_token", async () => {
  let seenInit = null;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    seenInit = init;
    return { status: 200, json: async () => ({}) };
  };
  const el = Object.create(HomealarmCard.prototype);
  el._cardConfig = { api_base: "", token: "tok123" };
  await el._post("/rules", { room: "kitchen" });
  assert.equal(seenInit.headers.Authorization, "Bearer tok123");
  globalThis.fetch = realFetch;
});