import test from "node:test";
import assert from "node:assert/strict";

import {
  configToForm,
  formToConfig,
  validateForm,
  PLATFORMS,
} from "../card/config-helpers.js";

// Minimal DOM stubs so the editor module can be imported under node --test.
globalThis.HTMLElement = class {};
const definedCards = new Map();
globalThis.customElements = {
  get: (name) => definedCards.get(name),
  define: (name, ctor) => definedCards.set(name, ctor),
};
globalThis.window = {};

// A slightly larger DOM stub for the editor's render methods: enough of an
// element (dataset, style, classList, children, textContent) to walk the
// rendered tree and assert on it.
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
    this._listeners = {};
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
  appendChild(child) { child.parent = this; this.children.push(child); return child; }
  get firstChild() { return this.children[0] || null; }
  removeChild(child) {
    const index = this.children.indexOf(child);
    if (index >= 0) this.children.splice(index, 1);
    child.parent = null;
    return child;
  }
  addEventListener(type, fn) {
    (this._listeners[type] || (this._listeners[type] = [])).push(fn);
  }
  dispatchEvent(type) {
    for (const fn of this._listeners[type] || []) fn({ target: this });
  }
  closest(selector) {
    const parts = selector.split(",").map((s) => s.trim());
    let node = this;
    while (node) {
      for (const part of parts) {
        if (part.startsWith(".")) {
          const name = part.slice(1);
          if (node._classes.has(name)
              || node._className.split(" ").includes(name)) {
            return node;
          }
        } else if (part.toUpperCase() === node.tagName) {
          return node;
        }
      }
      node = node.parent;
    }
    return null;
  }
  querySelector(selector) {
    const match = /^\[data-field="(.+)"\]$/.exec(selector);
    if (!match) return null;
    return descendants(this)
      .find((e) => e.dataset && e.dataset.field === match[1]) || null;
  }
}
globalThis.document = {
  createElement: (tag) => new FakeElement(tag),
  createTextNode: (text) => ({ nodeType: 3, textContent: String(text) }),
};

function descendants(root) {
  const out = [];
  const visit = (el) => {
    for (const child of el.children || []) { out.push(child); visit(child); }
  };
  visit(root);
  return out;
}

function makeEditor(form) {
  const el = Object.create(HomealarmConfig.prototype);
  el._cardConfig = { api_base: "", token: "" };
  el._form = form;
  el._version = 1;
  el._entities = [];
  el._error = null;
  el._errors = [];
  el._openSections = new Set();
  el._render = () => {};
  return el;
}

await import("../card/config-editor.js");
const HomealarmConfig = definedCards.get("homealarm-config");

const CONFIG = {
  rooms: {
    bedroom: { name: "Bedroom" },
    living: { name: "Living room" },
  },
  sensors: [
    { entity: "binary_sensor.fp2_bedroom", room: "bedroom",
      zones: ["bed"], count_people: true },
    { entity: "binary_sensor.fp300_living", room: "living",
      zones: [], count_people: false },
  ],
  levels: ["normal", "urgent"],
  rules: [
    { room: "bedroom", when: "after 09:30", level: "urgent",
      enabled: true, persistent: false },
    { room: "living", when: "longer than 60m", level: "normal",
      enabled: true, persistent: true },
  ],
  multi_person: {
    confirm: "5m",
    back_to_single: "10m",
    alarm_after: "30m",
    alarm_between: ["22:00", "07:00"],
  },
  notify: { recipients: [{ name: "Alice", via: "telegram" }] },
  notifiers: [],
};

function validForm() {
  return configToForm(CONFIG);
}

test("test_form_roundtrip", () => {
  const form = configToForm(CONFIG);
  assert.deepEqual(form.rooms, [
    { id: "bedroom", name: "Bedroom" },
    { id: "living", name: "Living room" },
  ]);
  assert.deepEqual(form.sensors, [
    { entity: "binary_sensor.fp2_bedroom", room: "bedroom",
      zones: ["bed"], countPeople: true },
    { entity: "binary_sensor.fp300_living", room: "living",
      zones: [], countPeople: false },
  ]);
  assert.deepEqual(form.rules, [
    { room: "bedroom", condition: "in_room_after", time: "09:30",
      minutes: null, level: "urgent", persistent: false, enabled: true },
    { room: "living", condition: "dwell_gt", time: null, minutes: 60,
      level: "normal", persistent: true, enabled: true },
  ]);
  assert.deepEqual(form.multiperson, {
    confirm: 5, backToSingle: 10, alarmAfter: 30,
    alarmBetween: ["22:00", "07:00"],
  });
  assert.deepEqual(form.recipients, [{ name: "Alice", via: "telegram" }]);
  assert.deepEqual(form.ignoreRooms, []);
  assert.deepEqual(form.sensorRoom, {});
  // rooms are discovered and never posted back; ignore_rooms round-trips.
  const { rooms: _rooms, ...expected } = CONFIG;
  assert.deepEqual(formToConfig(form), { ...expected, ignore_rooms: [] });
});

test("test_platforms", () => {
  assert.deepEqual(PLATFORMS,
    ["telegram", "telegram_bot", "notify", "email", "pushover"]);
});

test("test_validate_form", async (t) => {
  await t.test("valid config has no errors", () => {
    assert.deepEqual(validateForm(validForm()), []);
  });

  await t.test("duplicate room ids are rejected", () => {
    const form = validForm();
    form.rooms.push({ id: "bedroom", name: "Bedroom 2" });
    const errors = validateForm(form);
    assert.equal(errors.length, 1);
    assert.match(errors[0].message, /duplicate room id/);
  });

  await t.test("a sensor assigned to more than one room is rejected", () => {
    const form = validForm();
    form.sensors.push({ entity: "binary_sensor.fp2_bedroom",
      room: "living", zones: [], countPeople: false });
    const errors = validateForm(form);
    assert.equal(errors.length, 1);
    assert.match(errors[0].message, /already assigned/);
  });

  await t.test("sensor in unknown room is tolerated like the render", () => {
    // The editor renders any sensor room (raw id label, "Sensors without a
    // room" group) and the daemon accepts any room string, so validation
    // must not block it.
    const form = validForm();
    form.sensors[0].room = "garage";
    assert.deepEqual(validateForm(form), []);
  });

  await t.test("rule severity not in levels is rejected", () => {
    const form = validForm();
    form.rules[0].level = "critical";
    const errors = validateForm(form);
    assert.equal(errors.length, 1);
    assert.match(errors[0].message, /not in levels/);
  });

  await t.test("invalid rule time is rejected", () => {
    const form = validForm();
    form.rules[0].time = "25:00";
    const errors = validateForm(form);
    assert.equal(errors.length, 1);
    assert.match(errors[0].message, /time/);
  });

  await t.test("invalid rule minutes is rejected", () => {
    const form = validForm();
    form.rules[1].minutes = 0;
    const errors = validateForm(form);
    assert.equal(errors.length, 1);
    assert.match(errors[0].message, /minutes/);
  });

  await t.test("unknown notifier platform is rejected", () => {
    const form = validForm();
    form.recipients[0].via = "carrier-pigeon";
    const errors = validateForm(form);
    assert.equal(errors.length, 1);
    assert.match(errors[0].message, /unknown notifier platform/);
  });

  await t.test("invalid multi-person minutes is rejected", () => {
    const form = validForm();
    form.multiperson.confirm = 0;
    const errors = validateForm(form);
    assert.equal(errors.length, 1);
    assert.match(errors[0].message, /minutes/);
  });

  await t.test("empty recipient name is rejected", () => {
    const form = validForm();
    form.recipients[0].name = "";
    const errors = validateForm(form);
    assert.equal(errors.length, 1);
    assert.match(errors[0].message, /name/);
  });
});

test("test_add_rule_never_attaches_to_normal", async () => {
  const el = Object.create(HomealarmConfig.prototype);
  el._cardConfig = { api_base: "", token: "" };
  el._form = validForm();
  el._version = 1;
  el._entities = [];
  el._error = null;
  el._errors = [];
  el._render = () => {};
  // _addRule only needs _save; stub it to apply the mutation in place
  el._save = async (mutate) => { mutate(el._form); };
  await el._addRule("bedroom");
  const rule = el._form.rules[el._form.rules.length - 1];
  assert.equal(rule.room, "bedroom");
  assert.notEqual(rule.level, "normal");
  assert.equal(rule.level, "urgent");
});

test("test_save_409_refetch_and_retry_once", async () => {
  const el = Object.create(HomealarmConfig.prototype);
  el._cardConfig = { api_base: "", token: "" };
  el._form = validForm();
  el._version = 1;
  el._entities = [];
  el._error = null;
  el._errors = [];
  el._render = () => {};
  const calls = [];
  const garageOnly = structuredClone(CONFIG);
  garageOnly.rooms.garage = { name: "Garage" };
  const applied = structuredClone(CONFIG);
  applied.rooms.garage = { name: "Garage" };
  applied.rooms.kitchen = { name: "Kitchen" };
  globalThis.fetch = async (url, init) => {
    calls.push({ url, method: init ? init.method : "GET" });
    const posts = calls.filter((c) => c.method === "POST").length;
    if (init && init.method === "POST") {
      if (posts === 1) {
        return { status: 409, json: async () => ({ error: "stale" }) };
      }
      return { status: 200, json: async () => ({ config_version: 3 }) };
    }
    // The 409 refetch sees the un-applied state; after the successful write
    // the daemon serves the re-resolved config including the new room.
    return { status: 200, json: async () => ({
      config_version: 3, config: posts >= 2 ? applied : garageOnly }) };
  };
  await el._save((form) => {
    form.rooms.push({ id: "kitchen", name: "Kitchen" });
  });
  assert.equal(el._version, 3);
  assert.ok(el._form.rooms.some((r) => r.id === "kitchen"));
  assert.ok(el._form.rooms.some((r) => r.id === "garage"));
  const posts = calls.filter((c) => c.method === "POST");
  assert.equal(posts.length, 2);
  globalThis.fetch = undefined;
});

test("test_save_second_409_reverts_and_errors", async () => {
  const el = Object.create(HomealarmConfig.prototype);
  el._cardConfig = { api_base: "", token: "" };
  el._form = validForm();
  el._version = 1;
  el._entities = [];
  el._error = null;
  el._errors = [];
  el._render = () => {};
  globalThis.fetch = async (url, init) => {
    if (init && init.method === "POST") {
      return { status: 409, json: async () => ({ error: "stale" }) };
    }
    return { status: 200, json: async () => ({
      config_version: 2, config: CONFIG }) };
  };
  await el._save((form) => {
    form.rooms.push({ id: "kitchen", name: "Kitchen" });
  });
  assert.equal(el._error, "edit rejected: config changed again");
  assert.ok(!el._form.rooms.some((r) => r.id === "kitchen"));
  globalThis.fetch = undefined;
});

test("test_save_invalid_form_blocks_post", async () => {
  const el = Object.create(HomealarmConfig.prototype);
  el._cardConfig = { api_base: "", token: "" };
  el._form = validForm();
  el._form.sensors.push({ entity: "binary_sensor.fp2_bedroom",
    room: "living", zones: [], countPeople: false });
  el._version = 1;
  el._entities = [];
  el._error = null;
  el._errors = [];
  el._render = () => {};
  let posts = 0;
  globalThis.fetch = async () => {
    posts += 1;
    return { status: 200, json: async () => ({}) };
  };
  await el._save((form) => {
    form.rooms.push({ id: "kitchen", name: "Kitchen" });
  });
  assert.equal(posts, 0);
  assert.equal(el._errors.length, 1);
  assert.match(el._errors[0].message, /already assigned/);
  globalThis.fetch = undefined;
});

test("test_post_sends_bearer_token", async () => {
  let seenInit = null;
  globalThis.fetch = async (url, init) => {
    seenInit = init;
    return { status: 200, json: async () => ({}) };
  };
  const el = Object.create(HomealarmConfig.prototype);
  el._cardConfig = { api_base: "", token: "tok123" };
  await el._post("/config", { config_version: 1 });
  assert.equal(seenInit.headers.Authorization, "Bearer tok123");
  globalThis.fetch = undefined;
});

// --- Task 5: read-only discovered rooms + ignore list ---

function discoveredForm(overrides = {}) {
  return configToForm({
    rooms: { garage: { name: "Garage" }, bedroom: { name: "Bedroom" } },
    sensors: [],
    levels: ["normal", "urgent"],
    rules: [],
    multi_person: { confirm: "5m", back_to_single: "10m" },
    notify: { recipients: [] },
    notifiers: [],
    ignore_rooms: [],
    ...overrides,
  });
}

test("test_discovered_rooms_render_read_only", () => {
  const el = makeEditor(discoveredForm());
  const section = el._renderRooms();
  const actions = descendants(section)
    .map((e) => e.dataset && e.dataset.action)
    .filter(Boolean);
  assert.ok(!actions.includes("add-room"), "no add-room control");
  assert.ok(!actions.includes("remove-room"), "no remove-room control");
  const names = descendants(section)
    .filter((e) => e.className === "name")
    .map((e) => e.textContent);
  assert.deepEqual(names, ["Garage", "Bedroom"]);
  const boxes = descendants(section)
    .filter((e) => e.dataset && e.dataset.field === "ignore-room");
  assert.equal(boxes.length, 2);
  assert.deepEqual(boxes.map((b) => b.dataset.room).sort(),
    ["bedroom", "garage"]);
  assert.ok(boxes.every((b) => b.checked === false));
});

test("test_ignore_checkbox_round_trips_through_ignore_rooms", async () => {
  const el = makeEditor(discoveredForm({
    rooms: { garage: { name: "Garage" } },
  }));
  const section = el._renderRooms();
  const box = descendants(section)
    .find((e) => e.dataset && e.dataset.field === "ignore-room");
  assert.equal(box.dataset.room, "garage");
  let posted = null;
  globalThis.fetch = async (url, init) => {
    if (init && init.method === "POST") {
      posted = JSON.parse(init.body);
      return { status: 200, json: async () => ({ config_version: 2 }) };
    }
    // After the write the daemon serves the config with the room ignored.
    return { status: 200, json: async () => ({
      config_version: 2, config: { ignore_rooms: ["garage"] } }) };
  };
  box.checked = true;
  await el._onChange({ target: box });
  assert.deepEqual(el._form.ignoreRooms, ["garage"]);
  assert.deepEqual(posted.config.ignore_rooms, ["garage"]);
  assert.ok(!("rooms" in posted.config), "rooms are never posted back");
  globalThis.fetch = undefined;
});

test("test_ignored_area_keeps_checkbox_and_sensor_rows", () => {
  const el = makeEditor(discoveredForm({
    rooms: { bedroom: { name: "Bedroom" } },
    sensors: [{ entity: "binary_sensor.fp2_garage", room: "garage",
      zones: [], count_people: false }],
    ignore_rooms: ["garage"],
  }));
  const section = el._renderRooms();
  const boxes = descendants(section)
    .filter((e) => e.dataset && e.dataset.field === "ignore-room");
  assert.equal(boxes.length, 2);
  const garageBox = boxes.find((b) => b.dataset.room === "garage");
  assert.equal(garageBox.checked, true);
  // The ignored area renders as its own block named by the area id, and its
  // sensor stays editable inside it.
  const blocks = descendants(section)
    .filter((e) => e.className === "room-tile ignored");
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].dataset.room, "garage");
  const sensorRows = descendants(blocks[0])
    .filter((e) => e.className === "sensor-row");
  assert.equal(sensorRows.length, 1);
  assert.equal(sensorRows[0].dataset.entity, "binary_sensor.fp2_garage");
});

test("test_sensor_row_shows_room_read_only_and_stays_editable", () => {
  const el = makeEditor(discoveredForm({
    sensors: [{ entity: "binary_sensor.fp2_garage", room: "garage",
      zones: ["floor"], count_people: true }],
  }));
  const row = el._renderSensorRow(el._form.sensors[0]);
  const roomLabel = descendants(row)
    .find((e) => e.className === "room");
  assert.equal(roomLabel.textContent, "Garage");
  const selects = descendants(row).filter((e) => e.tagName === "SELECT");
  assert.equal(selects.length, 0, "no room reassignment control");
  const zones = descendants(row)
    .find((e) => e.dataset && e.dataset.field === "zones");
  assert.equal(zones.value, "floor");
  const count = descendants(row)
    .find((e) => e.dataset && e.dataset.field === "countPeople");
  assert.equal(count.checked, true);
  const remove = descendants(row)
    .find((e) => e.dataset && e.dataset.action === "remove-sensor");
  assert.ok(remove, "sensor removal stays");
});

test("test_sensor_without_room_renders_unassigned", () => {
  const el = makeEditor(discoveredForm({
    rooms: {},
    sensors: [{ entity: "binary_sensor.loose", zones: [],
      count_people: false }],
  }));
  const row = el._renderSensorRow(el._form.sensors[0]);
  const roomLabel = descendants(row)
    .find((e) => e.className === "room");
  assert.equal(roomLabel.textContent, "unassigned");
});

test("test_add_sensor_gets_no_room", async () => {
  const el = makeEditor(discoveredForm());
  const select = { value: "binary_sensor.new" };
  el.shadowRoot = { querySelector: () => select };
  const button = { dataset: { action: "add-sensor" } };
  el._save = async (mutate) => { mutate(el._form); };
  el._onClick({ target: { closest: () => button } });
  assert.deepEqual(el._form.sensors, [
    { entity: "binary_sensor.new", room: null, zones: [],
      countPeople: false },
  ]);
});

test("test_validate_form_tolerates_roomless_and_ignored_sensors", () => {
  const form = discoveredForm({
    sensors: [
      { entity: "binary_sensor.loose", room: null, zones: [],
        countPeople: false },
      { entity: "binary_sensor.fp2_garage", room: "garage", zones: [],
        countPeople: false },
    ],
    ignore_rooms: ["garage"],
  });
  assert.deepEqual(validateForm(form), []);
  // A stale room id is tolerated too: the editor renders it (raw id label)
  // and the daemon accepts any room string, exactly like the render does.
  form.sensors[0].room = "attic";
  assert.deepEqual(validateForm(form), []);
});

// --- Task 5 review fixes ---

test("test_rule_on_ignored_area_validates", () => {
  const form = discoveredForm({
    rooms: { bedroom: { name: "Bedroom" } },
    rules: [{ room: "garage", condition: "dwell_gt", time: null,
      minutes: 30, level: "urgent", persistent: false, enabled: true }],
    ignore_rooms: ["garage"],
  });
  assert.deepEqual(validateForm(form), []);
});

test("test_sensor_room_payload_resolves_room_and_label", () => {
  const form = configToForm({
    rooms: { garage: { name: "Garage" } },
    sensors: [{ entity: "binary_sensor.fp2_garage", zones: [],
      count_people: false }],
    levels: ["urgent"],
    rules: [],
    multi_person: { confirm: "5m", back_to_single: "10m" },
    notify: { recipients: [] },
    notifiers: [],
    ignore_rooms: [],
    sensor_room: { "binary_sensor.fp2_garage": "garage" },
  });
  assert.deepEqual(form.sensorRoom,
    { "binary_sensor.fp2_garage": "garage" });
  const el = makeEditor(form);
  const section = el._renderRooms();
  const tile = descendants(section)
    .find((e) => e.className === "room-tile"
      && e.dataset.room === "garage");
  assert.ok(tile, "resolved sensor renders inside its room tile");
  const sensorRows = descendants(tile)
    .filter((e) => e.className === "sensor-row");
  assert.equal(sensorRows.length, 1);
  const row = el._renderSensorRow(form.sensors[0]);
  const roomLabel = descendants(row)
    .find((e) => e.className === "room");
  assert.equal(roomLabel.textContent, "Garage");
  // sensor_room is discovery data: never posted back
  assert.ok(!("sensor_room" in formToConfig(form)));
});

// --- Branch review fixes: empty discovery, ignored-area rules ---

test("test_validate_form_skips_room_check_when_no_rooms_discovered", () => {
  // HA unreachable at startup: the payload has no rooms, so rule-room
  // validation has nothing to check against and must not block every write.
  const form = configToForm({
    rooms: {},
    sensors: [],
    levels: ["normal", "urgent"],
    rules: [{ room: "bedroom", when: "after 09:30", level: "urgent",
      enabled: true, persistent: false }],
    multi_person: { confirm: "5m", back_to_single: "10m" },
    notify: { recipients: [] },
    notifiers: [],
    ignore_rooms: [],
  });
  assert.deepEqual(form.rooms, []);
  assert.deepEqual(validateForm(form), []);
});

test("test_save_not_deadlocked_when_rooms_empty", async () => {
  const el = makeEditor(configToForm({
    rooms: {},
    sensors: [],
    levels: ["normal", "urgent"],
    rules: [{ room: "bedroom", when: "after 09:30", level: "urgent",
      enabled: true, persistent: false }],
    multi_person: { confirm: "5m", back_to_single: "10m" },
    notify: { recipients: [] },
    notifiers: [],
    ignore_rooms: [],
  }));
  let posted = null;
  globalThis.fetch = async (url, init) => {
    if (init && init.method === "POST") {
      posted = JSON.parse(init.body);
      return { status: 200, json: async () => ({ config_version: 2 }) };
    }
    return { status: 200, json: async () => ({}) };
  };
  await el._save((form) => { form.levels.push("attention"); });
  assert.ok(posted, "write goes through despite the unresolvable rule room");
  assert.deepEqual(posted.config.levels, ["normal", "urgent", "attention"]);
  globalThis.fetch = undefined;
});

test("test_editor_renders_rule_when_no_rooms_discovered", () => {
  // A rule whose room is not discovered still renders (in its own block)
  // so the user can see and remove it instead of it blocking every write.
  const el = makeEditor(configToForm({
    rooms: {},
    sensors: [],
    levels: ["normal", "urgent"],
    rules: [{ room: "bedroom", when: "after 09:30", level: "urgent",
      enabled: true, persistent: false }],
    multi_person: { confirm: "5m", back_to_single: "10m" },
    notify: { recipients: [] },
    notifiers: [],
    ignore_rooms: [],
  }));
  const section = el._renderRules();
  const rows = descendants(section)
    .filter((e) => e.className === "edit-row");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].dataset.room, "bedroom");
});

test("test_ignored_area_rules_render_and_stay_editable", async () => {
  const el = makeEditor(discoveredForm({
    rooms: { bedroom: { name: "Bedroom" } },
    rules: [{ room: "garage", when: "longer than 60m", level: "urgent",
      enabled: true, persistent: false }],
    ignore_rooms: ["garage"],
  }));
  const section = el._renderRules();
  // The ignored area's rule renders in its own block named by the area id.
  const titles = descendants(section)
    .filter((e) => e.style && e.style.fontWeight === "600")
    .map((e) => e.textContent);
  assert.ok(titles.includes("Bedroom"));
  assert.ok(titles.includes("garage"));
  const rows = descendants(section)
    .filter((e) => e.className === "edit-row");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].dataset.room, "garage");
  // Editing the rule writes back through POST /config and keeps the room.
  let posted = null;
  globalThis.fetch = async (url, init) => {
    if (init && init.method === "POST") {
      posted = JSON.parse(init.body);
      return { status: 200, json: async () => ({ config_version: 2 }) };
    }
    return { status: 200, json: async () => ({}) };
  };
  const minutes = descendants(rows[0])
    .find((e) => e.dataset && e.dataset.field === "minutes");
  minutes.value = "90";
  await el._onChange({ target: minutes });
  assert.ok(posted, "the ignored-area rule edit is written back");
  assert.equal(posted.config.rules[0].room, "garage");
  assert.equal(posted.config.rules[0].when, "longer than 90m");
  globalThis.fetch = undefined;
});

// --- Dashboard redesign Task 4: filtered pool, chip add, collapsibles ---

test("test_pool_entities_defaults_to_binary_sensors_with_search_and_show_all", () => {
  const inst = makeEditor(configToForm({ levels: ["normal"], sensors: [] }));
  inst._entities = ["binary_sensor.a_presence", "sensor.temp", "update.ha_upd"];
  assert.deepEqual(inst._poolEntities(), ["binary_sensor.a_presence"]);
  inst._showAll = true;
  assert.deepEqual(inst._poolEntities(),
    ["binary_sensor.a_presence", "sensor.temp", "update.ha_upd"]);
  inst._search = "upd";
  assert.deepEqual(inst._poolEntities(), ["update.ha_upd"]);
});

test("test_pool_renders_filtered_chips_and_click_adds_sensor", () => {
  const inst = makeEditor(configToForm({ levels: ["normal"], sensors: [] }));
  inst._entities = ["binary_sensor.a_presence", "sensor.temp", "update.ha_upd"];
  const section = inst._renderRooms();
  const chips = descendants(section)
    .filter((e) => e.className === "sensor-chip");
  assert.equal(chips.length, 1);
  assert.equal(chips[0].dataset.entity, "binary_sensor.a_presence");
  assert.equal(chips[0].dataset.action, "add-sensor-chip");
  const search = descendants(section)
    .find((e) => e.dataset && e.dataset.field === "pool-search");
  assert.ok(search, "pool search input renders");
  const showAll = descendants(section)
    .find((e) => e.dataset && e.dataset.field === "show-all");
  assert.ok(showAll, "show-all checkbox renders");
  inst._save = async (mutate) => { mutate(inst._form); };
  inst._onClick({ target: { closest: () => chips[0] } });
  assert.deepEqual(inst._form.sensors, [
    { entity: "binary_sensor.a_presence", room: null, zones: [],
      countPeople: false },
  ]);
});

test("test_non_room_sections_render_as_collapsible_details", () => {
  const inst = makeEditor(validForm());
  for (const method of ["_renderRules", "_renderLevels",
                        "_renderMultiPerson", "_renderRecipients"]) {
    const section = inst[method]();
    assert.equal(section.tagName, "DETAILS", `${method} renders <details>`);
    assert.ok(section.classList.contains("section"));
    assert.ok(section.children.some((c) => c.tagName === "SUMMARY"),
      `${method} has a summary heading`);
  }
});

test("test_collapsible_sections_keep_open_state_across_rerenders", () => {
  const inst = makeEditor(validForm());
  // A remembered section reopens after a re-render replaced it.
  inst._openSections.add("rules");
  assert.equal(inst._renderRules().open, true);
  // An unremembered section starts closed.
  assert.ok(!inst._renderLevels().open);
  // The toggle listener records user expand/collapse into _openSections.
  const levels = inst._renderLevels();
  levels.open = true;
  levels.dispatchEvent("toggle");
  assert.ok(inst._openSections.has("levels"));
  levels.open = false;
  levels.dispatchEvent("toggle");
  assert.ok(!inst._openSections.has("levels"));
});

test("test_pool_search_input_rerenders_pool_in_place_without_full_render", () => {
  const inst = makeEditor(configToForm({ levels: ["normal"], sensors: [] }));
  inst._entities = ["binary_sensor.a_presence", "binary_sensor.basement"];
  const pool = new FakeElement("div");
  pool.className = "pool";
  let fullRenders = 0;
  inst._render = () => { fullRenders += 1; };
  inst.shadowRoot = {
    querySelector: (selector) => (selector === ".pool" ? pool : null),
  };
  inst._onInput({
    target: { dataset: { field: "pool-search" }, value: "basement" },
  });
  assert.equal(inst._search, "basement");
  assert.equal(fullRenders, 0, "typing must not trigger a full _render()");
  assert.equal(pool.children.length, 1);
  assert.equal(pool.children[0].dataset.entity, "binary_sensor.basement");
  assert.equal(pool.children[0].dataset.action, "add-sensor-chip");
  // A second keystroke replaces the chips instead of appending.
  inst._onInput({
    target: { dataset: { field: "pool-search" }, value: "zzz" },
  });
  assert.equal(pool.children.length, 0);
  // Non-search inputs are ignored.
  inst._onInput({ target: { dataset: { field: "show-all" }, value: "x" } });
  assert.equal(inst._search, "zzz");
});

test("test_change_handler_ignores_pool_search_and_new_sensor", () => {
  const inst = makeEditor(validForm());
  inst._search = "";
  let fullRenders = 0;
  inst._render = () => { fullRenders += 1; };
  // pool-search is handled live by _onInput; change (blur) must be a no-op.
  inst._onChange({
    target: { dataset: { field: "pool-search" }, value: "bedroom" },
  });
  assert.equal(inst._search, "");
  assert.equal(fullRenders, 0);
  // Selecting from the add-sensor select must not throw on a null row.
  inst._onChange({
    target: { dataset: { field: "new-sensor" }, value: "binary_sensor.x" },
  });
  assert.equal(fullRenders, 0);
});
