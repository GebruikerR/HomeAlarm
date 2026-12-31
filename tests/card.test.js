import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { filterEvents, formatDuration, formatSince, peopleHome } from "../card/helpers.js";

// Minimal DOM stubs so the card module can be imported under node --test.
globalThis.HTMLElement = class {};
const definedCards = new Map();
globalThis.customElements = {
  get: (name) => definedCards.get(name),
  define: (name, ctor) => definedCards.set(name, ctor),
};
globalThis.window = {};

// A larger DOM stub for the render tests: enough of an element (dataset,
// style, classList, children, textContent, innerHTML) to render the card
// and walk the rendered tree.
class FakeElement {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.dataset = {};
    this.style = {};
    this.checked = false;
    this.value = "";
    this.type = "";
    this.placeholder = "";
    this._text = "";
    this._html = "";
    this._className = "";
    this._classes = new Set();
    this.classList = {
      add: (c) => this._classes.add(c),
      remove: (c) => this._classes.delete(c),
      contains: (c) => this._classes.has(c),
    };
  }
  get className() { return this._className; }
  set className(v) {
    this._className = String(v);
    // real DOM keeps classList in sync with className
    this._classes = new Set(String(v).split(/\s+/).filter(Boolean));
  }
  get textContent() { return this._text; }
  set textContent(v) { this._text = String(v); }
  get innerHTML() { return this._html; }
  set innerHTML(v) { this._html = String(v); }
  appendChild(child) { this.children.push(child); return child; }
  setAttribute(name, value) { this[name] = value; }
  querySelector() { return null; }
  querySelectorAll() { return []; }
}
globalThis.document = {
  createElement: (tag) => new FakeElement(tag),
  createTextNode: (text) => ({ nodeType: 3, textContent: String(text) }),
};

await import("../card/homealarm-card.js");
const HomealarmCard = definedCards.get("homealarm-card");

function descendants(root) {
  const out = [];
  const visit = (el) => {
    for (const child of el.children || []) { out.push(child); visit(child); }
  };
  visit(root);
  return out;
}

function makeCard(configData, state) {
  const el = Object.create(HomealarmCard.prototype);
  el._cardConfig = { api_base: "", refresh: 10, show_filters: false,
    token: "" };
  el._state = state;
  el._configData = configData;
  el._timeline = [];
  el._expandedRoom = null;
  el._filters = { rooms: [], severities: [], alarmsOnly: false };
  el._error = null;
  el._configVersion = 1;
  el._timers = [];
  el.shadowRoot = new FakeElement("div");
  return el;
}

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

test("test_card_renders_sensor_rooms_from_discovery_payload", () => {
  // GET /config attaches the discovered room to each sensor; the card must
  // render those sensors inside their room tile (presence status, zones)
  // instead of the disabled "no sensor" tile.
  const configData = {
    rooms: {
      bedroom: { name: "Bedroom" },
      kitchen: { name: "Kitchen" },
      hall: { name: "Hall" },
    },
    sensors: [
      { entity: "binary_sensor.fp2_bedroom", room: "bedroom",
        zones: ["bed"], count_people: true },
      { entity: "binary_sensor.fp2_kitchen", room: null,
        zones: [], count_people: false },
      { entity: "binary_sensor.fp2_hall", room: "hall",
        zones: [], count_people: false },
    ],
    rules: [],
    levels: ["normal", "urgent"],
    sensor_room: { "binary_sensor.fp2_bedroom": "bedroom" },
  };
  const state = {
    current_room: "hall",
    since: "2026-12-29T08:00:00",
    room_last_seen: {},
    occupied_rooms: ["bedroom", "hall"],
    target_counts: {},
    multi_person: false,
    paused: false,
    alarms: [],
    config_version: 1,
  };
  const el = makeCard(configData, state);
  el._render();
  const tiles = descendants(el.shadowRoot)
    .filter((e) => e.tagName === "BUTTON" && e.className === "tile");
  assert.equal(tiles.length, 3);
  const bedroom = tiles.find((t) => t.dataset.room === "bedroom");
  const kitchen = tiles.find((t) => t.dataset.room === "kitchen");
  const hall = tiles.find((t) => t.dataset.room === "hall");
  // The bedroom sensor resolves through the payload's `room` field: the
  // tile keeps presence status and its zone chip, and is not disabled.
  assert.ok(!bedroom.classList.contains("disabled"));
  assert.ok(!bedroom.classList.contains("muted"), "occupied room stays lit");
  const status = descendants(bedroom)
    .find((e) => e.className === "status");
  assert.equal(status.textContent, "never seen");
  const zoneChips = descendants(bedroom)
    .filter((e) => e.className.startsWith("chip"));
  assert.deepEqual(zoneChips.map((c) => c.textContent), ["bed"]);
  // A sensor without a discovered room leaves its room tile "no sensor".
  assert.ok(kitchen.classList.contains("disabled"));
  const kitchenStatus = descendants(kitchen)
    .find((e) => e.className === "status");
  assert.equal(kitchenStatus.textContent, "no sensor");
  // Every tile carries a presence dot: current room, occupied room, and
  // the sensorless room each render their own class.
  const dots = descendants(el.shadowRoot)
    .filter((e) => e.classList && e.classList.contains("dot"));
  assert.equal(dots.length, 3);
  assert.ok(dots.some((d) => d.classList.contains("current")),
    "current room tile has a current dot");
  assert.ok(dots.some((d) => d.classList.contains("empty")),
    "sensorless room tile has an empty dot");
  assert.ok(dots.some((d) => d.classList.contains("occupied")),
    "occupied room tile has an occupied dot");
  assert.ok(descendants(hall).some((e) => e.classList
    && e.classList.contains("dot")),
    "the current room tile itself carries the dot");
});

test("test_room_panel_history_newest_first", () => {
  // The API returns the day ascending; "Today in this room" must show the
  // most recent visit first, like the activity pane.
  const configData = {
    rooms: { bedroom: { name: "Bedroom" } },
    sensors: [], rules: [], levels: ["normal"], sensor_room: {},
  };
  const state = {
    current_room: null, since: null, room_last_seen: {},
    occupied_rooms: [], target_counts: {}, multi_person: false,
    paused: false, alarms: [], config_version: 1,
  };
  const el = makeCard(configData, state);
  el._timeline = [
    { ts: "2026-12-29T08:00:00", room: "bedroom", zone: null, kind: "enter" },
    { ts: "2026-12-29T08:10:00", room: "bedroom", zone: null, kind: "leave" },
    { ts: "2026-12-29T09:00:00", room: "bedroom", zone: null, kind: "enter" },
    { ts: "2026-12-29T09:05:00", room: "bedroom", zone: null, kind: "leave" },
  ];
  el._expandedRoom = "bedroom";
  el._render();
  const rows = descendants(el.shadowRoot)
    .filter((e) => e.className === "state-line"
      && / – .* · /.test(e.textContent))
    .map((e) => e.textContent);
  assert.equal(rows.length, 2);
  assert.ok(rows[0].includes("09:00"), "newest visit first, got: " + rows[0]);
  assert.ok(rows[1].includes("08:00"), "older visit below, got: " + rows[1]);
  // The rows live in one scrollable container, in that same order.
  const histories = descendants(el.shadowRoot)
    .filter((e) => e.className === "room-history");
  assert.equal(histories.length, 1);
  assert.deepEqual(histories[0].children.map((c) => c.textContent), rows);
});

test("test_room_panel_history_shows_only_five_most_recent", () => {
  // A day with many visits must not flood the panel: only the 5 most
  // recent segments render, newest first.
  const configData = {
    rooms: { bedroom: { name: "Bedroom" } },
    sensors: [], rules: [], levels: ["normal"], sensor_room: {},
  };
  const state = {
    current_room: null, since: null, room_last_seen: {},
    occupied_rooms: [], target_counts: {}, multi_person: false,
    paused: false, alarms: [], config_version: 1,
  };
  const el = makeCard(configData, state);
  el._timeline = [];
  for (let h = 8; h <= 14; h += 1) {
    const hh = String(h).padStart(2, "0");
    el._timeline.push(
      { ts: `2026-12-29T${hh}:00:00`, room: "bedroom", zone: null, kind: "enter" },
      { ts: `2026-12-29T${hh}:10:00`, room: "bedroom", zone: null, kind: "leave" });
  }
  el._expandedRoom = "bedroom";
  el._render();
  const rows = descendants(el.shadowRoot)
    .filter((e) => e.className === "state-line"
      && / – .* · /.test(e.textContent))
    .map((e) => e.textContent);
  assert.equal(rows.length, 5);
  assert.ok(rows[0].includes("14:00"), "newest visit first, got: " + rows[0]);
  assert.ok(rows[4].includes("10:00"), "fifth-newest last, got: " + rows[4]);
  assert.ok(!rows.some((r) => r.includes("08:00") || r.includes("09:00")),
    "older visits are dropped");
});

test("test_room_history_list_is_capped_and_scrollable", async () => {
  // Many visits a day must not stretch the room panel unboundedly: the
  // history list gets the same capped, scrollable treatment as .timeline.
  const source = await readFile(
    new URL("../card/homealarm-card.js", import.meta.url), "utf8");
  const rule = source.match(/\.room-history \{[^}]*\}/)[0];
  assert.match(rule, /max-height: 320px;/);
  assert.match(rule, /overflow-y: auto;/);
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
test("test_tile_buttons_inherit_card_text_color", async () => {
  // The UA stylesheet forces color: buttontext on <button>, so the room
  // tiles (buttons) need an explicit inherit or they render black text
  // on the dark card background in dark mode.
  const source = await readFile(
    new URL("../card/homealarm-card.js", import.meta.url), "utf8");
  const tileRule = source.match(/\.tile \{[^}]*\}/)[0];
  assert.match(tileRule, /color: inherit;/);
});

test("test_empty_config_renders_hint", () => {
  const configData = {
    rooms: { bedroom: { name: "Bedroom" } },
    sensors: [],
    rules: [],
    levels: ["normal", "urgent"],
    sensor_room: {},
  };
  const state = {
    current_room: null,
    since: null,
    room_last_seen: {},
    occupied_rooms: [],
    target_counts: {},
    multi_person: false,
    paused: false,
    alarms: [],
    config_version: 1,
  };
  const el = makeCard(configData, state);
  el._render();
  const hint = descendants(el.shadowRoot)
    .find((e) => e.className === "hint");
  assert.ok(hint, "empty-state hint renders under the now-line");
  assert.ok(hint.textContent.includes("No sensors configured yet"));
});
