import test from "node:test";
import assert from "node:assert/strict";

import {
  configToForm,
  formToConfig,
  validateForm,
  roomSlug,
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
  assert.deepEqual(formToConfig(form), CONFIG);
});

test("test_room_slug", () => {
  assert.equal(roomSlug("Living room"), "living-room");
  assert.equal(roomSlug("Hall & front door"), "hall-front-door");
  assert.equal(roomSlug("  "), "");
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

  await t.test("sensor in unknown room is rejected", () => {
    const form = validForm();
    form.sensors[0].room = "garage";
    const errors = validateForm(form);
    assert.equal(errors.length, 1);
    assert.match(errors[0].message, /unknown room/);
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
  const fresh = structuredClone(CONFIG);
  fresh.rooms.garage = { name: "Garage" };
  globalThis.fetch = async (url, init) => {
    calls.push({ url, method: init ? init.method : "GET" });
    if (init && init.method === "POST") {
      if (calls.filter((c) => c.method === "POST").length === 1) {
        return { status: 409, json: async () => ({ error: "stale" }) };
      }
      return { status: 200, json: async () => ({ config_version: 3 }) };
    }
    return { status: 200, json: async () => ({
      config_version: 2, config: fresh }) };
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
