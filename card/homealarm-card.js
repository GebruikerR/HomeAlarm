// <homealarm-card>: vanilla-JS custom Lovelace card over the homealarm
// daemon API. Lit-free shadow DOM, container-query responsive, no emojis.
//
// Endpoints consumed: GET /state (live), GET /timeline?day=..., GET /config
// (rooms, sensors, rules, levels), POST /rules (edit one rule by room+index),
// POST /config (add/remove rules, whole-config write). A stale
// config_version is answered with 409: the card refetches /config and
// retries the edit once, then reverts to the server state.

import { filterEvents, formatDuration, formatSince, peopleHome } from "./helpers.js";

const WHEN_AFTER = /^after (\d{2}:\d{2})$/;
const WHEN_LONGER = /^longer than (\d+)m$/;
const WHEN_STILL = /^still for longer than (\d+)m$/;

const LEVEL_COLORS = {
  normal: "#3fb27f",
  urgent: "#e5534b",
  attention: "#d29922",
};

const ICON_BANNER =
  '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor">' +
  '<circle cx="9" cy="7" r="3.2"/><path d="M3.5 19c0-3 2.5-5 5.5-5s5.5 2 5.5 5z"/>' +
  '<circle cx="17" cy="8" r="2.6"/><path d="M13.8 19c.3-2.4 1.7-4 3.2-4 1.9 0 3.5 1.6 3.5 4z"/></svg>';
const ICON_ALARM =
  '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor">' +
  '<path d="M12 3a6 6 0 0 0-6 6v4l-1.6 2.6c-.3.5 0 1.4.7 1.4h13.8c.7 0 1-.9.7-1.4L18 13V9a6 6 0 0 0-6-6z"/>' +
  '<path d="M10 19a2 2 0 0 0 4 0z"/></svg>';
const ICON_ARROW =
  '<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor">' +
  '<path d="M9 5l7 7-7 7z"/></svg>';

function parseWhen(when) {
  if ((when && when.match(WHEN_AFTER))) {
    return { condition: "in_room_after", time: when.match(WHEN_AFTER)[1],
      minutes: null };
  }
  if (when && when.match(WHEN_LONGER)) {
    return { condition: "dwell_gt", time: null,
      minutes: Number(when.match(WHEN_LONGER)[1]) };
  }
  if (when && when.match(WHEN_STILL)) {
    return { condition: "present_still_gt", time: null,
      minutes: Number(when.match(WHEN_STILL)[1]) };
  }
  return { condition: "dwell_gt", time: null, minutes: 30 };
}

function whenString(condition, time, minutes) {
  if (condition === "in_room_after") return `after ${time}`;
  if (condition === "present_still_gt") {
    return `still for longer than ${minutes}m`;
  }
  return `longer than ${minutes}m`;
}

function levelColor(level, levels) {
  if (LEVEL_COLORS[level]) return LEVEL_COLORS[level];
  const index = levels ? levels.indexOf(level) : -1;
  return index >= 0 ? `hsl(${(index * 67) % 360} 60% 50%)` : "#8a8a8a";
}

function today() {
  const now = new Date();
  const mo = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${mo}-${dd}`;
}

const STYLE = `
:host { display: block; font-family: var(--primary-font-family, sans-serif); }
.card { container-type: inline-size; container-name: homealarm;
  background: var(--card-background-color, #fff); color: var(--primary-text-color, #212121);
  border-radius: var(--card-border-radius, 8px); padding: 12px; box-sizing: border-box; }
.error { color: var(--error-color, #b00020); font-size: 13px; padding: 4px 0; }
.banner { display: flex; align-items: center; gap: 8px; background: #fff3cd;
  color: #6a4d00; border-radius: 6px; padding: 8px 10px; margin-bottom: 8px;
  font-weight: 600; }
.nowline { font-size: 14px; font-weight: 600; padding: 6px 2px; }
.hint { color: var(--secondary-text-color, #616161); font-size: 13px;
  padding: 4px 2px; }
.layout { display: grid; grid-template-columns: 1fr; gap: 12px; }
.room-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: 8px; }
.tile { border: 2px solid var(--divider-color, #d0d0d0); border-radius: 8px;
  padding: 8px; cursor: pointer; background: transparent; text-align: left;
  color: inherit; }
.tile.current { border-color: #03a9f4; background: rgba(3, 169, 244, 0.08); }
.tile.muted { opacity: 0.65; }
.tile.disabled { opacity: 0.4; cursor: default; }
.tile .name { font-weight: 600; font-size: 14px; display: flex;
  align-items: center; gap: 6px; }
.tile .dot { width: 10px; height: 10px; border-radius: 50%; flex: none; }
.dot.current { background: #03a9f4; }
.dot.occupied { background: #3fb27f; }
.dot.empty { background: var(--secondary-text-color, #9e9e9e); }
.tile .status { font-size: 12px; margin-top: 2px; }
.tile .zones { margin-top: 4px; display: flex; gap: 4px; flex-wrap: wrap; }
.chip { display: inline-block; border: 1px solid var(--secondary-text-color, #9e9e9e);
  border-radius: 999px; padding: 1px 8px; font-size: 11px; background: transparent;
  color: inherit; }
.chip.active { background: #03a9f4; border-color: #03a9f4; color: #fff; }
.panel { border: 1px solid var(--divider-color, #d0d0d0); border-radius: 8px;
  padding: 10px; margin-top: 8px; }
.panel h3 { margin: 0 0 6px; font-size: 15px; }
.panel .state-line { font-size: 13px; margin-bottom: 8px; }
.rule-row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center;
  padding: 6px 0; border-top: 1px solid var(--divider-color, #eee); font-size: 13px; }
.rule-row select, .rule-row input[type="text"], .rule-row input[type="number"] {
  font: inherit; font-size: 12px; padding: 2px 4px; }
.rule-row input[type="number"] { width: 56px; }
.rule-row label { display: flex; gap: 3px; align-items: center; font-size: 12px; }
.rule-row .remove { margin-left: auto; }
button { font: inherit; }
.btn { border: 1px solid var(--secondary-text-color, #9e9e9e); border-radius: 6px;
  background: transparent; color: inherit; padding: 3px 10px; font-size: 12px;
  cursor: pointer; }
.btn.remove { color: var(--error-color, #b00020); border-color: var(--error-color, #b00020); }
.filters { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 8px; }
.filters .chip { cursor: pointer; }
.filters .chip.on { background: #03a9f4; border-color: #03a9f4; color: #fff; }
.timeline { max-height: 320px; overflow-y: auto;
  border-top: 1px solid var(--divider-color, #eee); }
/* ~5 rows of .state-line (13px font + 8px margin each); the rest scrolls. */
.room-history { max-height: 120px; overflow-y: auto; }
.tl-row { display: flex; gap: 8px; align-items: baseline; padding: 4px 2px;
  font-size: 13px; border-bottom: 1px solid var(--divider-color, #f2f2f2); }
.tl-row .time { font-variant-numeric: tabular-nums;
  color: var(--secondary-text-color, #666); min-width: 44px; }
.tl-row.alarm { font-weight: 600; }
.tl-row .paused { color: #b26a00; font-weight: 400; font-size: 11px; }
.tl-row .cleared { color: var(--secondary-text-color, #666); font-weight: 400;
  font-size: 11px; }
.history h3 { font-size: 14px; margin: 10px 0 4px; }
.section-title { font-size: 14px; font-weight: 600; margin: 0 0 6px; }
@container homealarm (min-width: 900px) {
  .layout { grid-template-columns: 1fr 1fr; }
}
@container homealarm (max-width: 600px) {
  .nowline { position: sticky; top: 0; background: var(--card-background-color, #fff);
    z-index: 1; }
  .room-grid { grid-template-columns: 1fr; }
  .layout { grid-template-columns: 1fr; }
}
`;

class HomealarmCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._cardConfig = { api_base: "", refresh: 10, show_filters: true,
      token: "" };
    this._state = null;
    this._configData = null;
    this._timeline = [];
    this._expandedRoom = null;
    this._filters = { rooms: [], severities: [], alarmsOnly: false };
    this._error = null;
    this._configVersion = 0;
    this._timers = [];
  }

  setConfig(config) {
    this._cardConfig = {
      api_base: config.api_base || "",
      refresh: Number(config.refresh) > 0 ? Number(config.refresh) : 10,
      show_filters: config.show_filters !== false,
      token: config.token || "",
    };
    if (this.isConnected) this._start();
  }

  getCardSize() {
    return 6;
  }

  connectedCallback() {
    this.shadowRoot.addEventListener("click", (event) => this._onClick(event));
    this.shadowRoot.addEventListener("change", (event) => this._onChange(event));
    this._start();
  }

  disconnectedCallback() {
    this._stop();
  }

  _url(path) {
    return this._cardConfig.api_base + path;
  }

  _start() {
    this._stop();
    this._poll();
    this._timers.push(setInterval(() => this._poll(),
      this._cardConfig.refresh * 1000));
    this._timers.push(setInterval(() => this._tickDwell(), 1000));
  }

  _stop() {
    this._timers.forEach(clearInterval);
    this._timers = [];
  }

  async _poll() {
    try {
      const [stateRes, timelineRes, configRes] = await Promise.all([
        fetch(this._url("/state")),
        fetch(this._url(`/timeline?day=${today()}`)),
        fetch(this._url("/config")),
      ]);
      if (!stateRes.ok || !timelineRes.ok || !configRes.ok) {
        throw new Error(`daemon returned ${stateRes.status}/${timelineRes.status}/${configRes.status}`);
      }
      this._state = await stateRes.json();
      this._timeline = (await timelineRes.json()).events || [];
      const configPayload = await configRes.json();
      this._configData = configPayload.config;
      this._configVersion = configPayload.config_version;
      this._error = null;
    } catch (error) {
      this._error = String(error.message || error);
    }
    this._render();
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

  // Write with 409 handling: refetch /config and retry the write once with
  // the fresh config_version; on the second 409 revert to the server state.
  // Write errors are assigned after the refetch poll so the poll's success
  // path cannot wipe them before they are rendered.
  async _write(path, makeBody, retry = false) {
    const { status, payload } = await this._post(path, makeBody());
    if (status === 409) {
      if (retry) {
        await this._poll();
        this._error = "edit rejected: config changed again";
        this._render();
        return;
      }
      await this._poll();
      return this._write(path, makeBody, true);
    }
    if (status !== 200) {
      const message = payload.error || `write failed (${status})`;
      await this._poll();
      this._error = message;
      this._render();
      return;
    }
    this._error = null;
    await this._poll();
  }

  _saveRule(room, index, fields) {
    return this._write("/rules", () => ({
      room,
      rule: index,
      fields,
      config_version: this._configVersion,
    }));
  }

  _saveConfig(mutate) {
    return this._write("/config", () => {
      const config = structuredClone(this._configData);
      mutate(config);
      return { config, config_version: this._configVersion };
    });
  }

  _addRule(room) {
    const levels = this._configData.levels || ["normal"];
    // New rules never attach to "normal": take the first non-normal level,
    // falling back to the last configured level.
    const level = levels.find((l) => l !== "normal") ??
      levels[levels.length - 1];
    return this._saveConfig((config) => {
      config.rules.push({
        room,
        when: "longer than 30m",
        level,
        enabled: true,
        persistent: false,
      });
    });
  }

  _removeRule(room, index) {
    return this._saveConfig((config) => {
      const roomRules = config.rules.filter((r) => r.room === room);
      const target = roomRules[index];
      config.rules = config.rules.filter((r) => r !== target);
    });
  }

  _toggleFilter(kind, value) {
    const list = this._filters[kind];
    const at = list.indexOf(value);
    if (at >= 0) list.splice(at, 1);
    else list.push(value);
    this._render();
  }

  _toggleAlarmsOnly() {
    this._filters.alarmsOnly = !this._filters.alarmsOnly;
    this._render();
  }

  _rooms() {
    return Object.keys(this._configData ? this._configData.rooms || {} : {});
  }

  _roomSensors(room) {
    return (this._configData ? this._configData.sensors || [] : [])
      .filter((s) => s.room === room);
  }

  _roomRules(room) {
    return (this._configData ? this._configData.rules || [] : [])
      .filter((r) => r.room === room);
  }

  _roomAlarms(room) {
    return this._timeline.filter((e) => e.kind === "alarm" && e.room === room);
  }

  _highestSeverity(room) {
    const levels = (this._configData && this._configData.levels) || [];
    let best = -1;
    for (const alarm of this._roomAlarms(room)) {
      const rank = levels.indexOf(alarm.level);
      if (rank > best) best = rank;
    }
    return best >= 0 ? levels[best] : null;
  }

  // Occupied segments of one room for the day: [{start, end|null}].
  _roomSegments(room) {
    const segments = [];
    let open = null;
    for (const event of this._timeline) {
      if (event.room !== room) continue;
      if (event.kind === "enter") open = { start: event.ts, end: null };
      else if (event.kind === "leave" && open) {
        open.end = event.ts;
        segments.push(open);
        open = null;
      }
    }
    if (open) segments.push(open);
    return segments;
  }

  _activeZone(room) {
    for (let i = this._timeline.length - 1; i >= 0; i -= 1) {
      const event = this._timeline[i];
      if (event.room === room && event.zone) return event.zone;
    }
    return null;
  }

  _tickDwell() {
    const now = Date.now();
    this.shadowRoot.querySelectorAll("[data-dwell-ts]").forEach((el) => {
      el.textContent = formatDuration(now - new Date(el.dataset.dwellTs).getTime());
    });
  }

  _el(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  _render() {
    const root = this.shadowRoot;
    // Preserve an in-progress rule edit: never rebuild while a rule input
    // has focus (change fires on blur, so the typed value would be lost).
    const active = root.activeElement;
    if (active && active.closest && active.closest(".rule-row")) return;
    const previousTimeline = root.querySelector(".timeline");
    const previousHistory = root.querySelector(".room-history");
    const scrollTop = previousTimeline ? previousTimeline.scrollTop : 0;
    const historyScrollTop = previousHistory ? previousHistory.scrollTop : 0;
    root.innerHTML = "";
    const style = document.createElement("style");
    style.textContent = STYLE;
    root.appendChild(style);
    if (!this._state || !this._configData) {
      const card = this._el("div", "card");
      card.appendChild(this._el("div", "error",
        this._error || "loading..."));
      root.appendChild(card);
      return;
    }
    const card = this._el("div", "card");
    if (this._error) card.appendChild(this._el("div", "error", this._error));
    if (this._state.multi_person) {
      const banner = this._el("div", "banner");
      banner.innerHTML = ICON_BANNER;
      banner.appendChild(this._el("span", null,
        `${peopleHome(this._state)} people home — alarms paused`));
      card.appendChild(banner);
    }
    card.appendChild(this._renderNowLine());
    if ((this._configData.sensors || []).length === 0) {
      card.appendChild(this._el("div", "hint",
        "No sensors configured yet — open Settings to add them."));
    }
    const layout = this._el("div", "layout");
    layout.appendChild(this._renderGridPane());
    layout.appendChild(this._renderTimelinePane());
    card.appendChild(layout);
    root.appendChild(card);
    const timeline = root.querySelector(".timeline");
    if (timeline) timeline.scrollTop = scrollTop;
    const history = root.querySelector(".room-history");
    if (history) history.scrollTop = historyScrollTop;
    this._tickDwell();
  }

  _renderNowLine() {
    const line = this._el("div", "nowline");
    const state = this._state;
    if (state.current_room && state.since) {
      const name = (this._configData.rooms[state.current_room] || {}).name
        || state.current_room;
      const span = this._el("span", null, `In ${name} since `);
      line.appendChild(span);
      line.appendChild(this._el("span", null, formatSince(state.since, new Date())));
      line.appendChild(this._el("span", null, " · "));
      const dwell = this._el("span", null);
      dwell.setAttribute("data-dwell-ts", state.since);
      line.appendChild(dwell);
    } else {
      line.textContent = "No one home";
    }
    return line;
  }

  _renderGridPane() {
    const pane = this._el("div", "grid-pane");
    const grid = this._el("div", "room-grid");
    for (const room of this._rooms()) {
      grid.appendChild(this._renderTile(room));
    }
    pane.appendChild(grid);
    if (this._expandedRoom) pane.appendChild(this._renderRoomPanel(this._expandedRoom));
    return pane;
  }

  _renderTile(room) {
    const state = this._state;
    const name = (this._configData.rooms[room] || {}).name || room;
    const sensors = this._roomSensors(room);
    const tile = this._el("button", "tile");
    tile.type = "button";
    tile.dataset.room = room;
    const severity = this._highestSeverity(room);
    if (severity) tile.style.borderColor = levelColor(severity, this._configData.levels);
    if (!sensors.length) {
      tile.classList.add("disabled");
      const nameRow = this._el("div", "name");
      nameRow.appendChild(this._el("span", "dot empty"));
      nameRow.appendChild(this._el("span", null, name));
      tile.appendChild(nameRow);
      tile.appendChild(this._el("div", "status", "no sensor"));
      return tile;
    }
    const isCurrent = state.current_room === room;
    const occupied = state.occupied_rooms.includes(room);
    if (isCurrent) tile.classList.add("current");
    else if (!occupied) tile.classList.add("muted");
    const dotClass = isCurrent ? "dot current"
      : occupied ? "dot occupied" : "dot empty";
    const nameRow = this._el("div", "name");
    nameRow.appendChild(this._el("span", dotClass));
    nameRow.appendChild(this._el("span", null, name));
    tile.appendChild(nameRow);
    const status = this._el("div", "status");
    if (isCurrent && state.since) {
      status.appendChild(document.createTextNode(`since ${formatSince(state.since, new Date())} · `));
      const dwell = this._el("span", null);
      dwell.setAttribute("data-dwell-ts", state.since);
      status.appendChild(dwell);
    } else {
      const seen = state.room_last_seen[room];
      status.textContent = seen ? `last seen ${formatSince(seen, new Date())}` : "never seen";
    }
    tile.appendChild(status);
    const zones = sensors.flatMap((s) => s.zones || []);
    if (zones.length) {
      const zoneRow = this._el("div", "zones");
      const active = this._activeZone(room);
      for (const zone of zones) {
        const chip = this._el("span", "chip" + (zone === active ? " active" : ""), zone);
        zoneRow.appendChild(chip);
      }
      tile.appendChild(zoneRow);
    }
    return tile;
  }

  _renderRoomPanel(room) {
    const state = this._state;
    const name = (this._configData.rooms[room] || {}).name || room;
    const panel = this._el("div", "panel");
    panel.dataset.room = room;
    const heading = this._el("h3", null, name);
    const close = this._el("button", "btn", "Close");
    close.type = "button";
    close.dataset.action = "close-panel";
    close.dataset.room = room;
    heading.appendChild(close);
    panel.appendChild(heading);

    const stateLine = this._el("div", "state-line");
    if (state.current_room === room && state.since) {
      stateLine.textContent = `Occupied since ${formatSince(state.since, new Date())}`;
    } else if (state.occupied_rooms.includes(room)) {
      stateLine.textContent = "Occupied";
    } else {
      const seen = state.room_last_seen[room];
      stateLine.textContent = seen
        ? `Empty · last seen ${formatSince(seen, new Date())}`
        : "Empty · never seen";
    }
    panel.appendChild(stateLine);

    const rulesTitle = this._el("div", "section-title", "Rules");
    panel.appendChild(rulesTitle);
    const rules = this._roomRules(room);
    rules.forEach((rule, index) => {
      panel.appendChild(this._renderRuleRow(room, index, rule));
    });
    const add = this._el("button", "btn", "Add rule");
    add.type = "button";
    add.dataset.action = "add-rule";
    add.dataset.room = room;
    panel.appendChild(add);

    const historyTitle = this._el("div", "section-title", "Today in this room");
    historyTitle.style.marginTop = "10px";
    panel.appendChild(historyTitle);
    // The API returns the day ascending; show newest first (activity
    // pane). All visits render; the .room-history cap makes older ones
    // scrollable rather than dropping them.
    const segments = this._roomSegments(room).reverse();
    const history = this._el("div", "room-history");
    if (!segments.length) {
      history.appendChild(this._el("div", "state-line", "No movement recorded today."));
    }
    for (const segment of segments) {
      const row = this._el("div", "state-line");
      const dwell = segment.end
        ? formatDuration(new Date(segment.end) - new Date(segment.start))
        : null;
      row.textContent = `${formatSince(segment.start, new Date())}`
        + (segment.end ? ` – ${formatSince(segment.end, new Date())}` : " – now")
        + (dwell ? ` · ${dwell}` : ` · ${formatDuration(Date.now() - new Date(segment.start))}`);
      history.appendChild(row);
    }
    panel.appendChild(history);
    return panel;
  }

  _renderRuleRow(room, index, rule) {
    const parsed = parseWhen(rule.when);
    const levels = this._configData.levels || [];
    const row = this._el("div", "rule-row");
    row.dataset.room = room;
    row.dataset.index = String(index);

    const condition = this._el("select");
    condition.dataset.field = "condition";
    for (const [value, label] of [
      ["in_room_after", "after time"],
      ["dwell_gt", "longer than"],
      ["present_still_gt", "still for longer than"],
    ]) {
      const option = this._el("option", null, label);
      option.value = value;
      if (value === parsed.condition) option.selected = true;
      condition.appendChild(option);
    }
    row.appendChild(condition);

    const time = this._el("input");
    time.type = "text";
    time.placeholder = "HH:MM";
    time.size = 5;
    time.value = parsed.time || "";
    time.dataset.field = "time";
    time.style.display = parsed.condition === "in_room_after" ? "" : "none";
    row.appendChild(time);

    const minutes = this._el("input");
    minutes.type = "number";
    minutes.min = "1";
    minutes.value = parsed.minutes != null ? String(parsed.minutes) : "";
    minutes.dataset.field = "minutes";
    minutes.style.display = parsed.condition === "in_room_after" ? "none" : "";
    row.appendChild(minutes);

    const severity = this._el("select");
    severity.dataset.field = "severity";
    for (const level of levels) {
      const option = this._el("option", null, level);
      option.value = level;
      if (level === rule.level) option.selected = true;
      severity.appendChild(option);
    }
    row.appendChild(severity);

    const enabled = this._el("input");
    enabled.type = "checkbox";
    enabled.checked = rule.enabled !== false;
    enabled.dataset.field = "enabled";
    const enabledLabel = this._el("label", null);
    enabledLabel.appendChild(enabled);
    enabledLabel.appendChild(document.createTextNode("enabled"));
    row.appendChild(enabledLabel);

    const persistent = this._el("input");
    persistent.type = "checkbox";
    persistent.checked = Boolean(rule.persistent);
    persistent.dataset.field = "persistent";
    const persistentLabel = this._el("label", null);
    persistentLabel.appendChild(persistent);
    persistentLabel.appendChild(document.createTextNode("persistent"));
    row.appendChild(persistentLabel);

    const remove = this._el("button", "btn remove", "Remove");
    remove.type = "button";
    remove.dataset.action = "remove-rule";
    remove.dataset.room = room;
    remove.dataset.index = String(index);
    row.appendChild(remove);
    return row;
  }

  _renderTimelinePane() {
    const pane = this._el("div", "timeline-pane");
    const title = this._el("div", "section-title", "Activity today");
    pane.appendChild(title);
    if (this._cardConfig.show_filters) {
      const filters = this._el("div", "filters");
      for (const room of this._rooms()) {
        const name = (this._configData.rooms[room] || {}).name || room;
        const chip = this._el("button",
          "chip" + (this._filters.rooms.includes(room) ? " on" : ""), name);
        chip.type = "button";
        chip.dataset.action = "filter-room";
        chip.dataset.value = room;
        filters.appendChild(chip);
      }
      for (const level of this._configData.levels || []) {
        const chip = this._el("button",
          "chip" + (this._filters.severities.includes(level) ? " on" : ""), level);
        chip.type = "button";
        chip.dataset.action = "filter-severity";
        chip.dataset.value = level;
        filters.appendChild(chip);
      }
      const alarmsChip = this._el("button",
        "chip" + (this._filters.alarmsOnly ? " on" : ""), "Alarms only");
      alarmsChip.type = "button";
      alarmsChip.dataset.action = "filter-alarms";
      filters.appendChild(alarmsChip);
      pane.appendChild(filters);
    }
    const timeline = this._el("div", "timeline");
    // The API returns the day ascending; show newest first.
    const visible = filterEvents(this._timeline, this._filters).reverse();
    if (!visible.length) {
      timeline.appendChild(this._el("div", "tl-row", "No activity for these filters."));
    }
    for (const event of visible) {
      timeline.appendChild(this._renderTimelineRow(event));
    }
    pane.appendChild(timeline);

    const alarms = this._timeline
      .filter((e) => e.kind === "alarm").reverse();
    if (alarms.length) {
      const history = this._el("div", "history");
      history.appendChild(this._el("h3", null, "Alarm history"));
      for (const alarm of alarms) {
        const row = this._el("div", "tl-row alarm");
        row.innerHTML = ICON_ALARM;
        const name = (this._configData.rooms[alarm.room] || {}).name || alarm.room;
        row.appendChild(this._el("span", "time", formatSince(alarm.ts, new Date())));
        row.appendChild(this._el("span", null,
          `${name} — ${alarm.rule} (${alarm.level})`));
        if (alarm.paused) row.appendChild(this._el("span", "paused", "paused"));
        if (alarm.cleared_ts) {
          row.appendChild(this._el("span", "cleared",
            `cleared ${formatSince(alarm.cleared_ts, new Date())}`));
        }
        history.appendChild(row);
      }
      pane.appendChild(history);
    }
    return pane;
  }

  _renderTimelineRow(event) {
    const row = this._el("div", "tl-row" + (event.kind === "alarm" ? " alarm" : ""));
    if (event.kind === "alarm") row.innerHTML = ICON_ALARM;
    const name = (this._configData.rooms[event.room] || {}).name || event.room;
    row.appendChild(this._el("span", "time", formatSince(event.ts, new Date())));
    if (event.kind === "alarm") {
      row.appendChild(this._el("span", null, `${name} — ${event.rule} (${event.level})`));
      if (event.paused) row.appendChild(this._el("span", "paused", "paused"));
      if (event.cleared_ts) {
        row.appendChild(this._el("span", "cleared",
          `cleared ${formatSince(event.cleared_ts, new Date())}`));
      }
    } else if (event.kind === "enter") {
      const dwell = this._dwellUntil(event);
      row.appendChild(this._el("span", null,
        `Entered ${name}` + (dwell ? ` · stayed ${dwell}` : "")));
    } else {
      row.appendChild(this._el("span", null, `Left ${name}`));
    }
    if (event.zone) row.appendChild(this._el("span", "paused", event.zone));
    return row;
  }

  _dwellUntil(enterEvent) {
    for (const event of this._timeline) {
      if (event.room === enterEvent.room && event.kind === "leave"
          && event.ts > enterEvent.ts) {
        return formatDuration(new Date(event.ts) - new Date(enterEvent.ts));
      }
    }
    return null;
  }

  _onClick(event) {
    const target = event.target.closest("[data-action], .tile");
    if (!target) return;
    if (target.classList.contains("tile")) {
      const room = target.dataset.room;
      this._expandedRoom = this._expandedRoom === room ? null : room;
      this._render();
      return;
    }
    const action = target.dataset.action;
    if (action === "close-panel") {
      this._expandedRoom = null;
      this._render();
    } else if (action === "filter-room") {
      this._toggleFilter("rooms", target.dataset.value);
    } else if (action === "filter-severity") {
      this._toggleFilter("severities", target.dataset.value);
    } else if (action === "filter-alarms") {
      this._toggleAlarmsOnly();
    } else if (action === "add-rule") {
      this._addRule(target.dataset.room);
    } else if (action === "remove-rule") {
      this._removeRule(target.dataset.room, Number(target.dataset.index));
    }
  }

  _onChange(event) {
    const row = event.target.closest(".rule-row");
    if (!row) return;
    const room = row.dataset.room;
    const index = Number(row.dataset.index);
    const fields = {};
    let condition = null;
    row.querySelectorAll("[data-field]").forEach((input) => {
      if (input.dataset.field === "condition") condition = input.value;
    });
    row.querySelectorAll("[data-field]").forEach((input) => {
      const field = input.dataset.field;
      if (field === "condition") return;
      if (field === "time") fields.time = input.value;
      else if (field === "minutes") fields.minutes = Number(input.value);
      else if (field === "severity") fields.severity = input.value;
      else if (field === "enabled" || field === "persistent") {
        fields[field] = input.checked;
      }
    });
    if (condition) {
      fields.condition = condition;
      if (condition === "in_room_after") fields.minutes = null;
      else fields.time = null;
      const timeInput = row.querySelector('[data-field="time"]');
      const minutesInput = row.querySelector('[data-field="minutes"]');
      if (timeInput) timeInput.style.display =
        condition === "in_room_after" ? "" : "none";
      if (minutesInput) minutesInput.style.display =
        condition === "in_room_after" ? "none" : "";
    }
    this._saveRule(room, index, fields);
  }
}

if (!customElements.get("homealarm-card")) {
  customElements.define("homealarm-card", HomealarmCard);
}
window.customCards = window.customCards || [];
window.customCards.push({
  type: "homealarm-card",
  name: "Home Alarm",
  description: "Room presence grid, rules, and activity timeline",
});