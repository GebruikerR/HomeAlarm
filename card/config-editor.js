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
  roomSlug,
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
:host { display: block; font-family: var(--primary-font-family, sans-serif); }
.card { container-type: inline-size; container-name: homealarmcfg;
  background: var(--card-background-color, #fff); color: var(--primary-text-color, #212121);
  border-radius: var(--card-border-radius, 8px); padding: 12px; box-sizing: border-box; }
.error { color: #b00020; font-size: 13px; padding: 4px 0; }
.section { margin-top: 14px; }
.section h2 { font-size: 14px; font-weight: 600; margin: 0 0 6px; }
.field-errors { margin: 2px 0 6px; }
.field-errors div { color: #b00020; font-size: 12px; }
.room-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 8px; }
.room-tile { border: 2px solid #d0d0d0; border-radius: 8px; padding: 8px; }
.room-tile.dragover { border-color: #03a9f4; background: rgba(3, 169, 244, 0.08); }
.room-tile .head { display: flex; align-items: center; gap: 6px; }
.room-tile .name { font-weight: 600; font-size: 14px; flex: 1; }
.sensor-row { display: flex; flex-wrap: wrap; gap: 4px; align-items: center;
  padding: 4px 0; border-top: 1px solid #eee; font-size: 12px; }
.sensor-row .entity { font-family: monospace; font-size: 11px; flex: 1;
  overflow-wrap: anywhere; }
.edit-row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center;
  padding: 5px 0; border-top: 1px solid #eee; font-size: 13px; }
.edit-row select, .edit-row input[type="text"], .edit-row input[type="number"] {
  font: inherit; font-size: 12px; padding: 2px 4px; }
.edit-row input[type="number"] { width: 56px; }
.edit-row input[type="text"] { width: 64px; }
.edit-row label { display: flex; gap: 3px; align-items: center; font-size: 12px; }
.edit-row .grow { flex: 1; }
button { font: inherit; }
.btn { border: 1px solid #9e9e9e; border-radius: 6px; background: transparent;
  color: inherit; padding: 3px 10px; font-size: 12px; cursor: pointer;
  display: inline-flex; align-items: center; gap: 4px; }
.btn.remove { color: #b00020; border-color: #b00020; padding: 3px 6px; }
.add-form { display: flex; flex-wrap: wrap; gap: 6px; margin: 6px 0; }
.add-form input[type="text"] { font: inherit; font-size: 12px; padding: 3px 6px;
  border: 1px solid #9e9e9e; border-radius: 6px; background: transparent;
  color: inherit; }
.pool { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.sensor-chip { display: inline-flex; align-items: center; gap: 4px;
  border: 1px dashed #9e9e9e; border-radius: 10px; padding: 2px 8px;
  font-size: 11px; font-family: monospace; cursor: grab; background: transparent; }
.level-row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center;
  padding: 4px 0; border-top: 1px solid #eee; font-size: 13px; }
.level-row input[type="text"] { font: inherit; font-size: 12px; padding: 2px 4px;
  border: 1px solid #9e9e9e; border-radius: 6px; background: transparent;
  color: inherit; width: 120px; }
.swatch { width: 14px; height: 14px; border-radius: 4px; display: inline-block; }
.mp-row { display: flex; flex-wrap: wrap; gap: 10px; align-items: center;
  padding: 4px 0; font-size: 13px; }
.mp-row label { display: flex; gap: 4px; align-items: center; }
.mp-row input[type="number"] { font: inherit; font-size: 12px; padding: 2px 4px;
  width: 56px; }
.mp-row input[type="text"] { font: inherit; font-size: 12px; padding: 2px 4px;
  border: 1px solid #9e9e9e; border-radius: 6px; background: transparent;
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
    this.shadowRoot.addEventListener("dragstart", (event) => this._onDragStart(event));
    this.shadowRoot.addEventListener("dragover", (event) => this._onDragOver(event));
    this.shadowRoot.addEventListener("dragleave", (event) => this._onDragLeave(event));
    this.shadowRoot.addEventListener("drop", (event) => this._onDrop(event));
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
    this._render();
  }

  _assignedEntities() {
    return new Set((this._form.sensors || []).map((s) => s.entity));
  }

  _availableEntities() {
    const assigned = this._assignedEntities();
    return this._entities.filter((entity) => !assigned.has(entity));
  }

  _roomSensors(room) {
    return this._form.sensors.filter((s) => s.room === room);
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

  _renderRooms() {
    const section = this._el("div", "section");
    section.appendChild(this._el("h2", null, "Rooms and sensors"));
    const form = this._el("div", "add-form");
    const nameInput = this._el("input");
    nameInput.type = "text";
    nameInput.placeholder = "Room name";
    nameInput.dataset.field = "new-room";
    const add = this._el("button", "btn");
    add.type = "button";
    add.innerHTML = ICON_PLUS;
    add.appendChild(this._el("span", null, "Add room"));
    add.dataset.action = "add-room";
    form.appendChild(nameInput);
    form.appendChild(add);
    section.appendChild(form);
    const roomErrors = this._renderErrors("rooms");
    if (roomErrors) section.appendChild(roomErrors);

    const grid = this._el("div", "room-grid");
    for (const room of this._form.rooms) {
      grid.appendChild(this._renderRoomTile(room));
    }
    section.appendChild(grid);

    const available = this._availableEntities();
    if (available.length) {
      const pool = this._el("div", "pool");
      for (const entity of available) {
        const chip = this._el("span", "sensor-chip");
        chip.draggable = true;
        chip.dataset.entity = entity;
        chip.innerHTML = ICON_GRIP;
        chip.appendChild(this._el("span", null, entity));
        pool.appendChild(chip);
      }
      const hint = this._el("div", null, "Drag a sensor onto a room, or use "
        + "the room's dropdown.");
      hint.style.fontSize = "12px";
      hint.style.marginTop = "6px";
      section.appendChild(pool);
      section.appendChild(hint);
    }
    return section;
  }

  _renderRoomTile(room) {
    const tile = this._el("div", "room-tile");
    tile.dataset.room = room.id;
    const head = this._el("div", "head");
    head.appendChild(this._el("span", "name", room.name));
    const remove = this._el("button", "btn remove");
    remove.type = "button";
    remove.innerHTML = ICON_TRASH;
    remove.dataset.action = "remove-room";
    remove.dataset.room = room.id;
    remove.title = `Remove ${room.name}`;
    head.appendChild(remove);
    tile.appendChild(head);

    for (const sensor of this._roomSensors(room.id)) {
      tile.appendChild(this._renderSensorRow(room.id, sensor));
    }

    const attach = this._el("div", "sensor-row");
    const select = this._el("select");
    select.dataset.field = "attach-entity";
    const placeholder = this._el("option", null, "attach sensor...");
    placeholder.value = "";
    select.appendChild(placeholder);
    for (const entity of this._availableEntities()) {
      const option = this._el("option", null, entity);
      option.value = entity;
      select.appendChild(option);
    }
    attach.appendChild(select);
    const attachBtn = this._el("button", "btn");
    attachBtn.type = "button";
    attachBtn.innerHTML = ICON_PLUS;
    attachBtn.dataset.action = "attach-sensor";
    attachBtn.dataset.room = room.id;
    attach.appendChild(attachBtn);
    tile.appendChild(attach);
    return tile;
  }

  _renderSensorRow(roomId, sensor) {
    const row = this._el("div", "sensor-row");
    row.dataset.room = roomId;
    row.dataset.entity = sensor.entity;
    row.appendChild(this._el("span", "entity", sensor.entity));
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
    remove.dataset.room = roomId;
    remove.dataset.entity = sensor.entity;
    row.appendChild(remove);
    return row;
  }

  _renderRules() {
    const section = this._el("div", "section");
    section.appendChild(this._el("h2", null, "Rules"));
    const ruleErrors = this._renderErrors("rules");
    if (ruleErrors) section.appendChild(ruleErrors);
    for (const room of this._form.rooms) {
      const block = this._el("div");
      const title = this._el("div", null, room.name);
      title.style.fontWeight = "600";
      title.style.fontSize = "13px";
      title.style.marginTop = "8px";
      block.appendChild(title);
      const rules = this._roomRules(room.id);
      if (!rules.length) {
        block.appendChild(this._el("div", null, "No rules."))
          .style.fontSize = "12px";
      }
      rules.forEach((rule, index) => {
        block.appendChild(this._renderRuleRow(room.id, index, rule));
      });
      const add = this._el("button", "btn");
      add.type = "button";
      add.innerHTML = ICON_PLUS;
      add.appendChild(this._el("span", null, "Add rule"));
      add.dataset.action = "add-rule";
      add.dataset.room = room.id;
      add.style.marginTop = "4px";
      block.appendChild(add);
      section.appendChild(block);
    }
    return section;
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
    const section = this._el("div", "section");
    section.appendChild(this._el("h2", null, "Severity levels"));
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
    const section = this._el("div", "section");
    section.appendChild(this._el("h2", null, "Multi-person"));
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
    const section = this._el("div", "section");
    section.appendChild(this._el("h2", null, "Recipients"));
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
    if (action === "add-room") {
      this._addRoom();
    } else if (action === "remove-room") {
      this._removeRoom(target.dataset.room);
    } else if (action === "attach-sensor") {
      const tile = target.closest(".room-tile");
      const select = tile && tile.querySelector('[data-field="attach-entity"]');
      if (select && select.value) this._attachSensor(target.dataset.room, select.value);
    } else if (action === "remove-sensor") {
      this._removeSensor(target.dataset.room, target.dataset.entity);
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

  _onChange(event) {
    const input = event.target;
    const field = input.dataset.field;
    if (!field) return;
    if (field === "new-room" || field === "new-level") return;
    const row = input.closest(".edit-row, .mp-row, .sensor-row, .level-row");
    if (field === "zones" || field === "countPeople") {
      const roomId = row.dataset.room;
      const entity = row.dataset.entity;
      this._save((form) => {
        const sensor = form.sensors.find((s) => s.entity === entity
          && s.room === roomId);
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

  _addRoom() {
    const input = this.shadowRoot.querySelector('[data-field="new-room"]');
    const name = input ? input.value.trim() : "";
    const id = roomSlug(name);
    if (!id) {
      this._errors = [{ field: "rooms.new", message: "room name is required" }];
      this._render();
      return;
    }
    if (this._form.rooms.some((room) => room.id === id)) {
      this._errors = [{ field: "rooms.new",
        message: `duplicate room id ${id}` }];
      this._render();
      return;
    }
    this._errors = [];
    this._save((form) => {
      form.rooms.push({ id, name });
    });
  }

  _removeRoom(roomId) {
    this._save((form) => {
      form.rooms = form.rooms.filter((room) => room.id !== roomId);
      form.sensors = form.sensors.filter((sensor) => sensor.room !== roomId);
      form.rules = form.rules.filter((rule) => rule.room !== roomId);
    });
  }

  _attachSensor(roomId, entity) {
    this._save((form) => {
      form.sensors.push({ entity, room: roomId, zones: [], countPeople: false });
    });
  }

  _removeSensor(roomId, entity) {
    this._save((form) => {
      form.sensors = form.sensors.filter((sensor) => !(sensor.entity === entity
        && sensor.room === roomId));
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

  _onDragStart(event) {
    const chip = event.target.closest(".sensor-chip");
    if (!chip) return;
    event.dataTransfer.setData("text/plain", chip.dataset.entity);
  }

  _onDragOver(event) {
    const tile = event.target.closest(".room-tile");
    if (!tile) return;
    event.preventDefault();
    tile.classList.add("dragover");
  }

  _onDragLeave(event) {
    const tile = event.target.closest(".room-tile");
    if (tile) tile.classList.remove("dragover");
  }

  _onDrop(event) {
    const tile = event.target.closest(".room-tile");
    if (!tile) return;
    event.preventDefault();
    tile.classList.remove("dragover");
    const entity = event.dataTransfer.getData("text/plain");
    if (entity) this._attachSensor(tile.dataset.room, entity);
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
