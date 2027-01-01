// <homealarm-config>: vanilla-JS visual config editor over the homealarm
// daemon API. Lit-free shadow DOM, container-query responsive, no emojis.
//
// Endpoints consumed: GET /config (current config + version), GET /sensors
// (available HA entities), POST /config (whole-config replacement). Every
// edit mutates the local form model, validates it, and writes the whole
// config back; a stale config_version is answered with 409: the editor
// refetches /config, re-applies the edit once, and on a second 409 reverts
// to the server state and shows an error.

import {
  PLATFORMS,
  configToForm,
  formToConfig,
  validateForm,
} from "./config-helpers.js";

const ICON_PLUS =
  '<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor">' +
  '<path d="M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z"/></svg>';
const ICON_TRASH =
  '<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor">' +
  '<path d="M9 3h6l1 2h4v2H4V5h4l1-2z"/>' +
  '<path d="M6 9h12l-1 12H7L6 9z"/></svg>';
const ICON_GRIP =
  '<svg viewBox="0 0 24 24" width="10" height="10" fill="currentColor">' +
  '<circle cx="8" cy="6" r="1.6"/><circle cx="16" cy="6" r="1.6"/>' +
  '<circle cx="8" cy="12" r="1.6"/><circle cx="16" cy="12" r="1.6"/>' +
  '<circle cx="8" cy="18" r="1.6"/><circle cx="16" cy="18" r="1.6"/></svg>';

const CONDITIONS = [
  ["in_room_after", "after time"],
  ["dwell_gt", "longer than"],
  ["present_still_gt", "still for longer than"],
];

const STYLE = `
:host { display: block; font-family: var(--primary-font-family, sans-serif); color-scheme: light dark; }
.card { container-type: inline-size; container-name: homealarmcfg;
  background: var(--card-background-color, var(--card, #fff));
  color: var(--primary-text-color, var(--card-foreground, #212121));
  border-radius: var(--card-border-radius, 8px); padding: 24px; box-sizing: border-box; }
.error { color: var(--error-color, var(--destructive, #b00020)); font-size: 13px; padding: 4px 0; }
.section { margin-top: 28px; }
.section h2 { font-size: 15px; font-weight: 600; margin: 0 0 12px; }
.field-errors { margin: 2px 0 6px; }
.field-errors div { color: var(--error-color, var(--destructive, #b00020)); font-size: 12px; }
.room-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr));
  gap: 16px; }
.room-tile { border: 2px solid var(--divider-color, var(--border, #d0d0d0)); border-radius: 10px; padding: 14px; }
.room-tile .head { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
.room-tile.ignored { margin-top: 12px; }
.room-tile .name { font-weight: 600; font-size: 14px; flex: 1; }
.room-tile.ignored .name { font-family: monospace; font-size: 13px; }
.room-tile .head label { display: flex; gap: 3px; align-items: center;
  font-size: 12px; }
.sensor-row { display: flex; flex-wrap: wrap; gap: 10px 8px; align-items: center;
  padding: 10px 0; border-top: 1px solid var(--divider-color, var(--border, #eee)); font-size: 13px; }
.sensor-row .entity { font-family: monospace; font-size: 12px; flex: 1 1 100%;
  line-height: 1.5; overflow-wrap: anywhere; }
.sensor-row .room { font-size: 11px; color: var(--secondary-text-color, var(--muted-foreground, #616161)); min-width: 72px; }
.group-title { font-weight: 600; font-size: 13px; margin: 18px 0 6px; }
.edit-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center;
  padding: 10px 0; border-top: 1px solid var(--divider-color, var(--border, #eee)); font-size: 13px; }
.edit-row select, .edit-row input[type="text"], .edit-row input[type="number"] {
  font: inherit; font-size: 12px; padding: 2px 4px; }
.edit-row input[type="number"] { width: 56px; }
.edit-row input[type="text"] { width: 64px; }
.edit-row label { display: flex; gap: 3px; align-items: center; font-size: 12px; }
.edit-row .grow { flex: 1; }
button { font: inherit; }
.btn { border: 1px solid var(--secondary-text-color, var(--muted-foreground, #9e9e9e)); border-radius: 6px; background: transparent;
  color: inherit; padding: 3px 10px; font-size: 12px; cursor: pointer;
  display: inline-flex; align-items: center; gap: 4px; }
.btn.remove { color: var(--error-color, var(--destructive, #b00020)); border-color: var(--error-color, var(--destructive, #b00020)); padding: 3px 6px; }
.add-form { display: flex; flex-wrap: wrap; gap: 8px; margin: 12px 0; }
.add-form input[type="text"] { font: inherit; font-size: 12px; padding: 3px 6px;
  border: 1px solid var(--secondary-text-color, var(--muted-foreground, #9e9e9e)); border-radius: 6px; background: transparent;
  color: inherit; }
.pool-controls { display: flex; flex-wrap: wrap; gap: 12px; align-items: center;
  margin-top: 14px; font-size: 12px; }
.pool-controls input[type="text"] { font: inherit; font-size: 12px;
  padding: 3px 6px; border: 1px solid var(--secondary-text-color, var(--muted-foreground, #9e9e9e)); border-radius: 6px;
  background: transparent; color: inherit; }
.pool-controls label { display: flex; gap: 4px; align-items: center; }
details.section { margin-top: 28px; }
details.section > summary { font-size: 14px; font-weight: 600; cursor: pointer;
  margin-bottom: 6px; }
.pool { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
.sensor-chip { display: inline-flex; align-items: center; gap: 4px;
  border: 1px dashed var(--secondary-text-color, var(--muted-foreground, #9e9e9e)); border-radius: 999px; padding: 2px 8px;
  font-size: 11px; font-family: monospace; cursor: pointer; background: transparent; }
.level-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center;
  padding: 10px 0; border-top: 1px solid var(--divider-color, var(--border, #eee)); font-size: 13px; }
.level-row input[type="text"] { font: inherit; font-size: 12px; padding: 2px 4px;
  border: 1px solid var(--secondary-text-color, var(--muted-foreground, #9e9e9e)); border-radius: 6px; background: transparent;
  color: inherit; width: 120px; }
.swatch { width: 14px; height: 14px; border-radius: 4px; display: inline-block; }
.mp-row { display: flex; flex-wrap: wrap; gap: 12px; align-items: center;
  padding: 10px 0; font-size: 13px; }
.mp-row label { display: flex; gap: 4px; align-items: center; }
.mp-row input[type="number"] { font: inherit; font-size: 12px; padding: 2px 4px;
  width: 56px; }
.mp-row input[type="text"] { font: inherit; font-size: 12px; padding: 2px 4px;
  border: 1px solid var(--secondary-text-color, var(--muted-foreground, #9e9e9e)); border-radius: 6px; background: transparent;
  color: inherit; width: 64px; }
@container homealarmcfg (max-width: 600px) {
  .room-grid { grid-template-columns: 1fr; }
}
`;

class HomealarmConfig extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._cardConfig = { api_base: "", token: "" };
    this._form = null;
    this._version = 0;
    this._entities = [];
    this._error = null;
    this._errors = [];
    this._search = "";
    this._showAll = false;
    this._openSections = new Set();
  }

  setConfig(config) {
    this._cardConfig = {
      api_base: config.api_base || "",
      token: config.token || "",
    };
    if (this.isConnected) this._load();
  }

  getCardSize() {
    return 12;
  }

  connectedCallback() {
    this.shadowRoot.addEventListener("click", (event) => this._onClick(event));
    this.shadowRoot.addEventListener("change", (event) => this._onChange(event));
    this.shadowRoot.addEventListener("input", (event) => this._onInput(event));
    this._load();
  }

  _url(path) {
    return this._cardConfig.api_base + path;
  }

  async _load() {
    try {
      const [configRes, sensorsRes] = await Promise.all([
        fetch(this._url("/config")),
        fetch(this._url("/sensors")),
      ]);
      if (configRes.status !== 200 || sensorsRes.status !== 200) {
        throw new Error(`daemon returned ${configRes.status}/${sensorsRes.status}`);
      }
      const payload = await configRes.json();
      const sensors = await sensorsRes.json();
      this._form = configToForm(payload.config);
      this._version = payload.config_version;
      this._entities = sensors.entities || [];
      this._error = null;
      this._errors = [];
    } catch (error) {
      this._error = String(error.message || error);
    }
    this._render();
  }

  // Refetch the server config after a rejected write; the form model is
  // rebuilt from the server state so a retry re-applies the edit cleanly.
  async _refetch() {
    try {
      const res = await fetch(this._url("/config"));
      if (res.status !== 200) throw new Error(`daemon returned ${res.status}`);
      const payload = await res.json();
      this._form = configToForm(payload.config);
      this._version = payload.config_version;
    } catch (error) {
      this._error = String(error.message || error);
    }
  }

  async _post(path, body) {
    const headers = { "Content-Type": "application/json" };
    if (this._cardConfig.token) {
      headers.Authorization = `Bearer ${this._cardConfig.token}`;
    }
    const res = await fetch(this._url(path), {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    let payload = {};
    try {
      payload = await res.json();
    } catch {
      payload = {};
    }
    return { status: res.status, payload };
  }

  // Apply one edit to the form model, validate it, and write the whole
  // config back. An invalid form blocks the write and shows inline errors.
  // A 409 refetches and retries the edit once; a second 409 reverts to the
  // server state and shows an error.
  async _save(mutate, retry = false) {
    mutate(this._form);
    this._errors = validateForm(this._form);
    if (this._errors.length) {
      this._render();
      return;
    }
    const { status, payload } = await this._post("/config", {
      config: formToConfig(this._form),
      config_version: this._version,
    });
    if (status === 409) {
      if (retry) {
        await this._refetch();
        this._error = "edit rejected: config changed again";
        this._render();
        return;
      }
      await this._refetch();
      return this._save(mutate, true);
    }
    if (status !== 200) {
      await this._refetch();
      this._error = payload.error || `write failed (${status})`;
      this._render();
      return;
    }
    this._version = payload.config_version;
    this._error = null;
    // Mirror the server state: the daemon re-resolves the discovered rooms
    // the instant the config is swapped, so a refetch shows an un-ignored
    // room back as a tile (and an ignored one as a block) right away.
    await this._refetch();
    this._render();
  }

  _assignedEntities() {
    return new Set((this._form.sensors || []).map((s) => s.entity));
  }

  _availableEntities() {
    const assigned = this._assignedEntities();
    return this._entities.filter((entity) => !assigned.has(entity));
  }

  // The chip pool the user adds from: unassigned entities, filtered to
  // binary_sensor entities by default (the rest of HA's registry is noise),
  // all unassigned entities when "show all" is on, and narrowed by the
  // case-insensitive search substring.
  _poolEntities() {
    let entities = this._availableEntities();
    if (!this._showAll) {
      entities = entities.filter(
        (entity) => entity.startsWith("binary_sensor."));
    }
    const search = (this._search || "").toLowerCase();
    if (search) {
      entities = entities.filter(
        (entity) => entity.toLowerCase().includes(search));
    }
    return entities;
  }

  _poolChip(entity) {
    const chip = this._el("span", "sensor-chip");
    chip.dataset.action = "add-sensor-chip";
    chip.dataset.entity = entity;
    chip.innerHTML = ICON_GRIP;
    chip.appendChild(this._el("span", null, entity));
    return chip;
  }

  _roomSensors(room) {
    return this._form.sensors.filter((s) => this._sensorRoomId(s) === room);
  }

  // The room a sensor belongs to, resolved from discovery first: the
  // payload's sensor_room map (entity -> area id), then the sensor's own
  // room field, then null when HA has no area for it.
  _sensorRoomId(sensor) {
    const resolved = (this._form.sensorRoom || {})[sensor.entity];
    return resolved || sensor.room || null;
  }

  _roomRules(room) {
    return this._form.rules.filter((r) => r.room === room);
  }

  _errorsFor(prefix) {
    return this._errors.filter((e) => e.field.startsWith(prefix));
  }

  _el(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  // Re-apply the open state of a collapsible section after a re-render
  // replaced it: _openSections remembers what the user expanded.
  _openAware(section, key) {
    if (this._openSections.has(key)) section.open = true;
    section.addEventListener("toggle", () => {
      if (section.open) this._openSections.add(key);
      else this._openSections.delete(key);
    });
    return section;
  }

  _render() {
    const root = this.shadowRoot;
    // Preserve an in-progress edit: never rebuild while a form input has
    // focus (change fires on blur, so the typed value would be lost).
    // Buttons do not block the rebuild, so clicks on add/remove buttons
    // still update the view immediately.
    const active = root.activeElement;
    if (active && active.matches && active.matches("input, select, textarea")
        && active.closest && active.closest(".edit-row, .add-form, .level-row, .mp-row")) {
      return;
    }
    root.innerHTML = "";
    const style = document.createElement("style");
    style.textContent = STYLE;
    root.appendChild(style);
    const card = this._el("div", "card");
    if (this._error) card.appendChild(this._el("div", "error", this._error));
    if (!this._form) {
      card.appendChild(this._el("div", "error", this._error || "loading..."));
      root.appendChild(card);
      return;
    }
    card.appendChild(this._renderRooms());
    card.appendChild(this._renderRules());
    card.appendChild(this._renderLevels());
    card.appendChild(this._renderMultiPerson());
    card.appendChild(this._renderRecipients());
    root.appendChild(card);
  }

  _renderErrors(prefix) {
    const errors = this._errorsFor(prefix);
    if (!errors.length) return null;
    const box = this._el("div", "field-errors");
    for (const error of errors) {
      box.appendChild(this._el("div", null, error.message));
    }
    return box;
  }

  // Rooms are discovered from Home Assistant and read-only here: one tile
  // per discovered room with an ignore checkbox, one block per ignored area
  // (the payload carries no name for those, so the area id is shown), and a
  // group for sensors that have no discovered room. Adding a sensor never
  // assigns a room: the room comes from HA's area registry.
  _renderRooms() {
    const section = this._el("div", "section");
    section.appendChild(this._el("h2", null, "Rooms and sensors"));

    const ignoredSet = new Set(this._form.ignoreRooms || []);
    const grid = this._el("div", "room-grid");
    for (const room of this._form.rooms) {
      if (ignoredSet.has(room.id)) continue;
      grid.appendChild(this._renderRoomTile(room));
    }
    section.appendChild(grid);

    // Every ignored area gets a block, even one that is still in the
    // discovered rooms list, so ignoring visibly moves it out of the grid.
    for (const areaId of (this._form.ignoreRooms || [])) {
      section.appendChild(this._renderIgnoredArea(areaId));
    }

    const roomIds = new Set(this._form.rooms.map((room) => room.id));
    const roomless = this._form.sensors.filter((sensor) => {
      const roomId = this._sensorRoomId(sensor);
      return !roomId || (!roomIds.has(roomId) && !ignoredSet.has(roomId));
    });
    if (roomless.length) {
      const block = this._el("div");
      block.appendChild(this._el("div", "group-title", "Sensors without a room"));
      for (const sensor of roomless) {
        block.appendChild(this._renderSensorRow(sensor));
      }
      section.appendChild(block);
    }

    const available = this._availableEntities();
    if (available.length) {
      const controls = this._el("div", "pool-controls");
      const search = this._el("input");
      search.type = "text";
      search.placeholder = "search entities";
      search.dataset.field = "pool-search";
      search.value = this._search || "";
      controls.appendChild(search);
      const showAllLabel = this._el("label", null);
      const showAll = this._el("input");
      showAll.type = "checkbox";
      showAll.checked = Boolean(this._showAll);
      showAll.dataset.field = "show-all";
      showAllLabel.appendChild(showAll);
      showAllLabel.appendChild(document.createTextNode("show all entities"));
      controls.appendChild(showAllLabel);
      section.appendChild(controls);
      const pool = this._el("div", "pool");
      for (const entity of this._poolEntities()) {
        pool.appendChild(this._poolChip(entity));
      }
      section.appendChild(pool);
      const add = this._el("div", "add-form");
      const select = this._el("select");
      select.dataset.field = "new-sensor";
      const placeholder = this._el("option", null, "add sensor...");
      placeholder.value = "";
      select.appendChild(placeholder);
      for (const entity of available) {
        const option = this._el("option", null, entity);
        option.value = entity;
        select.appendChild(option);
      }
      const addBtn = this._el("button", "btn");
      addBtn.type = "button";
      addBtn.innerHTML = ICON_PLUS;
      addBtn.appendChild(this._el("span", null, "Add sensor"));
      addBtn.dataset.action = "add-sensor";
      add.appendChild(select);
      add.appendChild(addBtn);
      section.appendChild(add);
      const hint = this._el("div", null, "Sensors take their room from Home "
        + "Assistant; rooms are read-only here.");
      hint.style.fontSize = "12px";
      hint.style.marginTop = "6px";
      section.appendChild(hint);
    }
    return section;
  }

  _renderRoomTile(room) {
    const tile = this._el("div", "room-tile");
    tile.dataset.room = room.id;
    const head = this._el("div", "head");
    head.appendChild(this._el("span", "name", room.name));
    head.appendChild(this._renderIgnoreCheckbox(room.id,
      (this._form.ignoreRooms || []).includes(room.id)));
    tile.appendChild(head);

    for (const sensor of this._roomSensors(room.id)) {
      tile.appendChild(this._renderSensorRow(sensor));
    }
    return tile;
  }

  // Ignored areas keep their sensors editable; they are not in the
  // discovered rooms list, so the block is named by the area id.
  _renderIgnoredArea(areaId) {
    const block = this._el("div", "room-tile ignored");
    block.dataset.room = areaId;
    const head = this._el("div", "head");
    const known = this._form.rooms.find((room) => room.id === areaId);
    head.appendChild(this._el("span", "name", known ? known.name : areaId));
    head.appendChild(this._renderIgnoreCheckbox(areaId, true));
    block.appendChild(head);
    for (const sensor of this._roomSensors(areaId)) {
      block.appendChild(this._renderSensorRow(sensor));
    }
    return block;
  }

  _renderIgnoreCheckbox(areaId, checked) {
    const box = this._el("input");
    box.type = "checkbox";
    box.checked = checked;
    box.dataset.field = "ignore-room";
    box.dataset.room = areaId;
    const label = this._el("label", null);
    label.appendChild(box);
    label.appendChild(document.createTextNode("ignore"));
    return label;
  }

  // The room a sensor belongs to, read-only: the resolved area's name (the
  // payload's sensor_room map first, then the sensor's own room field), the
  // raw area id when the area is not in the discovered rooms list (no name
  // in the payload), or "unassigned" when HA has no area for the sensor.
  _roomLabel(sensor) {
    const roomId = this._sensorRoomId(sensor);
    if (!roomId) return "unassigned";
    const room = this._form.rooms.find((r) => r.id === roomId);
    return room ? room.name : roomId;
  }

  _renderSensorRow(sensor) {
    const row = this._el("div", "sensor-row");
    row.dataset.entity = sensor.entity;
    row.appendChild(this._el("span", "entity", sensor.entity));
    row.appendChild(this._el("span", "room", this._roomLabel(sensor)));
    const zones = this._el("input");
    zones.type = "text";
    zones.placeholder = "zones";
    zones.value = (sensor.zones || []).join(", ");
    zones.dataset.field = "zones";
    zones.style.width = "80px";
    row.appendChild(zones);
    const count = this._el("input");
    count.type = "checkbox";
    count.checked = Boolean(sensor.countPeople);
    count.dataset.field = "countPeople";
    const countLabel = this._el("label", null);
    countLabel.appendChild(count);
    countLabel.appendChild(document.createTextNode("counts people"));
    row.appendChild(countLabel);
    const remove = this._el("button", "btn remove");
    remove.type = "button";
    remove.innerHTML = ICON_TRASH;
    remove.dataset.action = "remove-sensor";
    remove.dataset.entity = sensor.entity;
    row.appendChild(remove);
    return row;
  }

  _renderRules() {
    const section = this._openAware(this._el("details", "section"), "rules");
    section.appendChild(this._el("summary", null, "Rules"));
    const ruleErrors = this._renderErrors("rules");
    if (ruleErrors) section.appendChild(ruleErrors);
    for (const room of this._form.rooms) {
      section.appendChild(this._renderRuleBlock(room.id, room.name));
    }
    // Ignored areas keep their rules editable: the daemon keeps firing
    // them, so they render as their own block named by the area id.
    const roomIds = new Set(this._form.rooms.map((room) => room.id));
    const ignoredIds = (this._form.ignoreRooms || [])
      .filter((id) => !roomIds.has(id));
    for (const areaId of ignoredIds) {
      if (this._roomRules(areaId).length) {
        section.appendChild(this._renderRuleBlock(areaId, areaId));
      }
    }
    // Rules whose room is neither discovered nor ignored (e.g. a deleted
    // HA area) render in their own block so they stay visible and removable
    // instead of silently blocking every write.
    const ignoredSet = new Set(this._form.ignoreRooms || []);
    const orphanRooms = [...new Set(this._form.rules.map((rule) => rule.room))]
      .filter((roomId) => !roomIds.has(roomId) && !ignoredSet.has(roomId));
    for (const roomId of orphanRooms) {
      section.appendChild(this._renderRuleBlock(roomId, roomId));
    }
    return section;
  }

  // One rule block: title, the room's rule rows, and an Add rule button.
  // `title` is the room name for discovered rooms and the raw room id for
  // ignored or unknown rooms (the payload carries no name for those).
  _renderRuleBlock(roomId, title) {
    const block = this._el("div");
    const titleEl = this._el("div", null, title);
    titleEl.style.fontWeight = "600";
    titleEl.style.fontSize = "13px";
    titleEl.style.marginTop = "8px";
    block.appendChild(titleEl);
    const rules = this._roomRules(roomId);
    if (!rules.length) {
      block.appendChild(this._el("div", null, "No rules."))
        .style.fontSize = "12px";
    }
    rules.forEach((rule, index) => {
      block.appendChild(this._renderRuleRow(roomId, index, rule));
    });
    const add = this._el("button", "btn");
    add.type = "button";
    add.innerHTML = ICON_PLUS;
    add.appendChild(this._el("span", null, "Add rule"));
    add.dataset.action = "add-rule";
    add.dataset.room = roomId;
    add.style.marginTop = "4px";
    block.appendChild(add);
    return block;
  }

  _renderRuleRow(roomId, index, rule) {
    const row = this._el("div", "edit-row");
    row.dataset.room = roomId;
    row.dataset.index = String(index);
    const condition = this._el("select");
    condition.dataset.field = "condition";
    for (const [value, label] of CONDITIONS) {
      const option = this._el("option", null, label);
      option.value = value;
      if (value === rule.condition) option.selected = true;
      condition.appendChild(option);
    }
    row.appendChild(condition);

    const time = this._el("input");
    time.type = "text";
    time.placeholder = "HH:MM";
    time.value = rule.time || "";
    time.dataset.field = "time";
    time.style.display = rule.condition === "in_room_after" ? "" : "none";
    row.appendChild(time);

    const minutes = this._el("input");
    minutes.type = "number";
    minutes.min = "1";
    minutes.value = rule.minutes != null ? String(rule.minutes) : "";
    minutes.dataset.field = "minutes";
    minutes.style.display = rule.condition === "in_room_after" ? "none" : "";
    row.appendChild(minutes);

    const level = this._el("select");
    level.dataset.field = "level";
    for (const name of this._form.levels) {
      const option = this._el("option", null, name);
      option.value = name;
      if (name === rule.level) option.selected = true;
      level.appendChild(option);
    }
    row.appendChild(level);

    const persistent = this._el("input");
    persistent.type = "checkbox";
    persistent.checked = Boolean(rule.persistent);
    persistent.dataset.field = "persistent";
    const persistentLabel = this._el("label", null);
    persistentLabel.appendChild(persistent);
    persistentLabel.appendChild(document.createTextNode("persistent"));
    row.appendChild(persistentLabel);

    const remove = this._el("button", "btn remove");
    remove.type = "button";
    remove.innerHTML = ICON_TRASH;
    remove.dataset.action = "remove-rule";
    remove.dataset.room = roomId;
    remove.dataset.index = String(index);
    row.appendChild(remove);
    return row;
  }

  _renderLevels() {
    const section = this._openAware(this._el("details", "section"), "levels");
    section.appendChild(this._el("summary", null, "Severity levels"));
    this._form.levels.forEach((level, index) => {
      const row = this._el("div", "level-row");
      row.dataset.index = String(index);
      row.dataset.level = level;
      const swatch = this._el("span", "swatch");
      swatch.style.background = levelColor(level, index);
      row.appendChild(swatch);
      const input = this._el("input");
      input.type = "text";
      input.value = level;
      input.dataset.field = "level";
      row.appendChild(input);
      const remove = this._el("button", "btn remove");
      remove.type = "button";
      remove.innerHTML = ICON_TRASH;
      remove.dataset.action = "remove-level";
      remove.dataset.level = level;
      row.appendChild(remove);
      section.appendChild(row);
    });
    const form = this._el("div", "add-form");
    const input = this._el("input");
    input.type = "text";
    input.placeholder = "New level";
    input.dataset.field = "new-level";
    const add = this._el("button", "btn");
    add.type = "button";
    add.innerHTML = ICON_PLUS;
    add.appendChild(this._el("span", null, "Add level"));
    add.dataset.action = "add-level";
    form.appendChild(input);
    form.appendChild(add);
    section.appendChild(form);
    return section;
  }

  _renderMultiPerson() {
    const section = this._openAware(this._el("details", "section"), "multiperson");
    section.appendChild(this._el("summary", null, "Multi-person"));
    const mp = this._form.multiperson;
    const row = this._el("div", "mp-row");
    row.dataset.field = "multiperson";
    for (const [field, label, value] of [
      ["confirm", "confirm after", mp.confirm],
      ["backToSingle", "back to single after", mp.backToSingle],
      ["alarmAfter", "alarm after", mp.alarmAfter],
    ]) {
      const wrap = this._el("label", null);
      wrap.appendChild(document.createTextNode(`${label} `));
      const input = this._el("input");
      input.type = "number";
      input.min = "1";
      input.value = value != null ? String(value) : "";
      input.dataset.field = field;
      wrap.appendChild(input);
      row.appendChild(wrap);
    }
    section.appendChild(row);
    const between = this._el("div", "mp-row");
    between.dataset.field = "alarmBetween";
    between.appendChild(document.createTextNode("alarm between "));
    const from = this._el("input");
    from.type = "text";
    from.placeholder = "HH:MM";
    from.value = mp.alarmBetween ? mp.alarmBetween[0] : "";
    from.dataset.field = "from";
    const to = this._el("input");
    to.type = "text";
    to.placeholder = "HH:MM";
    to.value = mp.alarmBetween ? mp.alarmBetween[1] : "";
    to.dataset.field = "to";
    between.appendChild(from);
    between.appendChild(document.createTextNode(" and "));
    between.appendChild(to);
    section.appendChild(between);
    const mpErrors = this._renderErrors("multiperson");
    if (mpErrors) section.appendChild(mpErrors);
    return section;
  }

  _renderRecipients() {
    const section = this._openAware(this._el("details", "section"), "recipients");
    section.appendChild(this._el("summary", null, "Recipients"));
    this._form.recipients.forEach((recipient, index) => {
      const row = this._el("div", "edit-row");
      row.dataset.index = String(index);
      const name = this._el("input");
      name.type = "text";
      name.placeholder = "Name";
      name.value = recipient.name;
      name.dataset.field = "name";
      name.classList.add("grow");
      row.appendChild(name);
      const via = this._el("select");
      via.dataset.field = "via";
      for (const platform of PLATFORMS) {
        const option = this._el("option", null, platform);
        option.value = platform;
        if (platform === recipient.via) option.selected = true;
        via.appendChild(option);
      }
      row.appendChild(via);
      const remove = this._el("button", "btn remove");
      remove.type = "button";
      remove.innerHTML = ICON_TRASH;
      remove.dataset.action = "remove-recipient";
      remove.dataset.index = String(index);
      row.appendChild(remove);
      section.appendChild(row);
    });
    const recipientErrors = this._renderErrors("recipients");
    if (recipientErrors) section.appendChild(recipientErrors);
    const form = this._el("div", "add-form");
    const add = this._el("button", "btn");
    add.type = "button";
    add.innerHTML = ICON_PLUS;
    add.appendChild(this._el("span", null, "Add recipient"));
    add.dataset.action = "add-recipient";
    form.appendChild(add);
    section.appendChild(form);
    return section;
  }

  _onClick(event) {
    const target = event.target.closest("[data-action]");
    if (!target) return;
    const action = target.dataset.action;
    if (action === "add-sensor") {
      this._addSensor();
    } else if (action === "add-sensor-chip") {
      this._addSensorChip(target.dataset.entity);
    } else if (action === "remove-sensor") {
      this._removeSensor(target.dataset.entity);
    } else if (action === "add-rule") {
      this._addRule(target.dataset.room);
    } else if (action === "remove-rule") {
      this._removeRule(target.dataset.room, Number(target.dataset.index));
    } else if (action === "add-level") {
      this._addLevel();
    } else if (action === "remove-level") {
      this._removeLevel(target.dataset.level);
    } else if (action === "add-recipient") {
      this._addRecipient();
    } else if (action === "remove-recipient") {
      this._removeRecipient(Number(target.dataset.index));
    }
  }

  // Pool search re-renders only the chip pool in place: a full _render()
  // would destroy the search input (and any chip mid-click) between the
  // keystroke and the mouseup that follows it.
  _onInput(event) {
    const input = event.target;
    if (!input.dataset || input.dataset.field !== "pool-search") return;
    this._search = input.value || "";
    this._renderPoolInPlace();
  }

  _renderPoolInPlace() {
    const pool = this.shadowRoot.querySelector(".pool");
    if (!pool) return;
    while (pool.firstChild) pool.removeChild(pool.firstChild);
    for (const entity of this._poolEntities()) {
      pool.appendChild(this._poolChip(entity));
    }
  }

  _onChange(event) {
    const input = event.target;
    const field = input.dataset.field;
    if (!field) return;
    if (field === "new-level") return;
    if (field === "new-sensor") return;
    // Pool search is handled live by the input listener (_onInput).
    if (field === "pool-search") return;
    if (field === "show-all") {
      this._showAll = input.checked;
      this._render();
      return;
    }
    if (field === "ignore-room") {
      const areaId = input.dataset.room;
      return this._save((form) => {
        const next = new Set(form.ignoreRooms || []);
        if (input.checked) {
          next.add(areaId);
        } else {
          next.delete(areaId);
          // Un-ignoring must bring the room back even though the server's
          // discovered list dropped it while ignored: re-add it to the local
          // room list so a tile renders immediately (the post-save refetch
          // later replaces the placeholder name with the real one).
          if (!form.rooms.some((room) => room.id === areaId)) {
            form.rooms.push({ id: areaId, name: areaId });
          }
        }
        form.ignoreRooms = [...next];
      });
    }
    const row = input.closest(".edit-row, .mp-row, .sensor-row, .level-row");
    if (field === "zones" || field === "countPeople") {
      const entity = row.dataset.entity;
      this._save((form) => {
        const sensor = form.sensors.find((s) => s.entity === entity);
        if (!sensor) return;
        if (field === "zones") {
          sensor.zones = input.value.split(",").map((z) => z.trim())
            .filter(Boolean);
        } else {
          sensor.countPeople = input.checked;
        }
      });
      return;
    }
    if (row.classList.contains("edit-row") && row.dataset.index !== undefined
        && row.closest(".room-tile") === null && row.querySelector('[data-field="condition"]')) {
      this._onChangeRule(row, field, input);
      return;
    }
    if (row.dataset.field === "multiperson" || row.dataset.field === "alarmBetween") {
      this._onChangeMultiPerson(field, input);
      return;
    }
    if (row.classList.contains("level-row")) {
      this._onChangeLevel(row.dataset.level, input.value);
      return;
    }
    if (row.dataset.index !== undefined && row.querySelector('[data-field="via"]')) {
      this._onChangeRecipient(Number(row.dataset.index), field, input);
    }
  }

  _onChangeRule(row, field, input) {
    const room = row.dataset.room;
    const index = Number(row.dataset.index);
    this._save((form) => {
      const rule = this._roomRules(room)[index];
      if (!rule) return;
      if (field === "condition") {
        rule.condition = input.value;
        if (input.value === "in_room_after") rule.minutes = null;
        else rule.time = null;
      } else if (field === "time") {
        rule.time = input.value;
      } else if (field === "minutes") {
        rule.minutes = input.value === "" ? null : Number(input.value);
      } else if (field === "level") {
        rule.level = input.value;
      } else if (field === "persistent") {
        rule.persistent = input.checked;
      }
    });
    const conditionInput = row.querySelector('[data-field="condition"]');
    if (field === "condition") {
      const timeInput = row.querySelector('[data-field="time"]');
      const minutesInput = row.querySelector('[data-field="minutes"]');
      if (timeInput) timeInput.style.display =
        conditionInput.value === "in_room_after" ? "" : "none";
      if (minutesInput) minutesInput.style.display =
        conditionInput.value === "in_room_after" ? "none" : "";
    }
  }

  _onChangeMultiPerson(field, input) {
    this._save((form) => {
      if (field === "confirm" || field === "backToSingle"
          || field === "alarmAfter") {
        form.multiperson[field] = input.value === ""
          ? null : Number(input.value);
      } else if (field === "from" || field === "to") {
        const between = form.multiperson.alarmBetween || ["", ""];
        if (field === "from") between[0] = input.value;
        else between[1] = input.value;
        form.multiperson.alarmBetween = (between[0] === ""
          && between[1] === "") ? null : between;
      }
    });
  }

  _onChangeLevel(oldLevel, value) {
    this._save((form) => {
      const index = form.levels.indexOf(oldLevel);
      if (index < 0) return;
      form.levels[index] = value;
      for (const rule of form.rules) {
        if (rule.level === oldLevel) rule.level = value;
      }
    });
  }

  _onChangeRecipient(index, field, input) {
    this._save((form) => {
      const recipient = form.recipients[index];
      if (!recipient) return;
      if (field === "name") recipient.name = input.value;
      else if (field === "via") recipient.via = input.value;
    });
  }

  // Adding a sensor never assigns a room: the room comes from HA's area
  // registry on the next discovery refresh.
  _addSensor() {
    const select = this.shadowRoot.querySelector('[data-field="new-sensor"]');
    const entity = select ? select.value : "";
    if (!entity) return;
    this._errors = [];
    this._save((form) => {
      form.sensors.push({ entity, room: null, zones: [], countPeople: false });
    });
  }

  // Pool chip click: same add path as the select, with the chip's entity.
  _addSensorChip(entity) {
    if (!entity) return;
    this._errors = [];
    this._save((form) => {
      form.sensors.push({ entity, room: null, zones: [], countPeople: false });
    });
  }

  _removeSensor(entity) {
    this._save((form) => {
      form.sensors = form.sensors.filter((sensor) => sensor.entity !== entity);
    });
  }

  _addRule(roomId) {
    this._save((form) => {
      const levels = form.levels || [];
      // New rules never attach to "normal": take the first non-normal
      // level, falling back to the last configured level.
      const level = levels.find((l) => l !== "normal") ??
        levels[levels.length - 1] ?? "normal";
      form.rules.push({
        room: roomId,
        condition: "dwell_gt",
        time: null,
        minutes: 30,
        level,
        persistent: false,
        enabled: true,
      });
    });
  }

  _removeRule(roomId, index) {
    this._save((form) => {
      const target = this._roomRules(roomId)[index];
      form.rules = form.rules.filter((rule) => rule !== target);
    });
  }

  _addLevel() {
    const input = this.shadowRoot.querySelector('[data-field="new-level"]');
    const name = input ? input.value.trim() : "";
    if (!name) {
      this._errors = [{ field: "levels.new", message: "level name is required" }];
      this._render();
      return;
    }
    this._errors = [];
    this._save((form) => {
      form.levels.push(name);
    });
  }

  _removeLevel(level) {
    this._save((form) => {
      form.levels = form.levels.filter((name) => name !== level);
    });
  }

  _addRecipient() {
    this._save((form) => {
      form.recipients.push({ name: "", via: PLATFORMS[0] });
    });
  }

  _removeRecipient(index) {
    this._save((form) => {
      form.recipients.splice(index, 1);
    });
  }

}

function levelColor(level, index) {
  const preset = { normal: "#3fb27f", urgent: "#e5534b", attention: "#d29922" };
  if (preset[level]) return preset[level];
  return `hsl(${((index + 3) * 67) % 360} 60% 50%)`;
}

if (!customElements.get("homealarm-config")) {
  customElements.define("homealarm-config", HomealarmConfig);
}
window.customCards = window.customCards || [];
window.customCards.push({
  type: "homealarm-config",
  name: "Home Alarm Config",
  description: "Visual editor for rooms, sensors, rules, levels, and recipients",
});
