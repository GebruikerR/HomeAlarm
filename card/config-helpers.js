// Pure helpers for the homealarm config editor; node-testable, no DOM access.
//
// The editor keeps a normalized form model and writes the whole config back
// through POST /config. These helpers convert between the daemon's friendly
// JSON form and the form model, and validate the form before every write.

// PLATFORMS mirrors the daemon's notifier registry (homealarm/notify.py).
export const PLATFORMS = [
  "telegram",
  "telegram_bot",
  "notify",
  "email",
  "pushover",
];

const WHEN_AFTER = /^after (\d{2}:\d{2})$/;
const WHEN_LONGER = /^longer than (\d+)m$/;
const WHEN_STILL = /^still for longer than (\d+)m$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const MINUTES = /^(\d+)m$/;

function parseWhen(when) {
  if (typeof when === "string" && when.match(WHEN_AFTER)) {
    return { condition: "in_room_after", time: when.match(WHEN_AFTER)[1],
      minutes: null };
  }
  if (typeof when === "string" && when.match(WHEN_LONGER)) {
    return { condition: "dwell_gt", time: null,
      minutes: Number(when.match(WHEN_LONGER)[1]) };
  }
  if (typeof when === "string" && when.match(WHEN_STILL)) {
    return { condition: "present_still_gt", time: null,
      minutes: Number(when.match(WHEN_STILL)[1]) };
  }
  return null;
}

function whenString(rule) {
  if (rule.condition === "in_room_after") return `after ${rule.time}`;
  if (rule.condition === "present_still_gt") {
    return `still for longer than ${rule.minutes}m`;
  }
  return `longer than ${rule.minutes}m`;
}

function parseMinutes(value) {
  const m = MINUTES.exec(String(value));
  return m ? Number(m[1]) : null;
}

// configToForm converts the daemon's friendly JSON config into the editor's
// form model: rooms as a list, rules with structured condition/time/minutes,
// multi-person durations as integer minutes, recipients as name+via.
export function configToForm(config) {
  const raw = config || {};
  const rooms = Object.entries(raw.rooms || {}).map(([id, spec]) => ({
    id,
    name: (spec && spec.name) || id,
  }));
  const sensors = (raw.sensors || []).map((s) => ({
    entity: s.entity,
    room: s.room,
    zones: Array.isArray(s.zones) ? s.zones.slice() : [],
    countPeople: Boolean(s.count_people),
  }));
  const levels = (raw.levels || []).slice();
  const rules = (raw.rules || []).map((r) => {
    const parsed = parseWhen(r.when) || {
      condition: "dwell_gt", time: null, minutes: 30,
    };
    return {
      room: r.room,
      condition: parsed.condition,
      time: parsed.time,
      minutes: parsed.minutes,
      level: r.level,
      persistent: Boolean(r.persistent),
      enabled: r.enabled !== false,
    };
  });
  const mp = raw.multi_person || {};
  const alarmBetween = Array.isArray(mp.alarm_between)
    ? mp.alarm_between.slice(0, 2)
    : null;
  const multiperson = {
    confirm: parseMinutes(mp.confirm) != null ? parseMinutes(mp.confirm) : 5,
    backToSingle: parseMinutes(mp.back_to_single) != null
      ? parseMinutes(mp.back_to_single) : 10,
    alarmAfter: mp.alarm_after != null ? parseMinutes(mp.alarm_after) : null,
    alarmBetween,
  };
  const recipients = ((raw.notify || {}).recipients || []).map((r) => ({
    name: r.name,
    via: r.via,
  }));
  return {
    rooms,
    sensors,
    levels,
    rules,
    multiperson,
    recipients,
    notifiers: (raw.notifiers || []).map((n) => ({ ...n })),
    ignoreRooms: Array.isArray(raw.ignore_rooms)
      ? raw.ignore_rooms.slice()
      : [],
    // discovery data (entity -> area id); never posted back
    sensorRoom: { ...(raw.sensor_room || {}) },
  };
}

// formToConfig converts the editor's form model back into the daemon's
// friendly JSON form for POST /config (whole-config replacement). Rooms are
// discovered from Home Assistant and never posted back; ignore_rooms is.
export function formToConfig(form) {
  const rules = (form.rules || []).map((rule) => ({
    room: rule.room,
    when: whenString(rule),
    level: rule.level,
    enabled: rule.enabled !== false,
    persistent: Boolean(rule.persistent),
  }));
  const mp = form.multiperson || {};
  const multiPerson = {
    confirm: `${mp.confirm}m`,
    back_to_single: `${mp.backToSingle}m`,
  };
  if (mp.alarmAfter != null) multiPerson.alarm_after = `${mp.alarmAfter}m`;
  if (mp.alarmBetween) {
    multiPerson.alarm_between = mp.alarmBetween.slice(0, 2);
  }
  return {
    sensors: (form.sensors || []).map((s) => ({
      entity: s.entity,
      ...(s.room ? { room: s.room } : {}),
      zones: (s.zones || []).slice(),
      count_people: Boolean(s.countPeople),
    })),
    levels: (form.levels || []).slice(),
    rules,
    multi_person: multiPerson,
    notify: {
      recipients: (form.recipients || []).map((r) => ({
        name: r.name,
        via: r.via,
      })),
    },
    notifiers: (form.notifiers || []).map((n) => ({ ...n })),
    ignore_rooms: (form.ignoreRooms || []).slice(),
  };
}

function isPositiveInt(value) {
  return Number.isInteger(value) && value > 0;
}

// validateForm checks the form model the same way the daemon's loader does
// plus the editor's own constraints. Returns a list of {field, message}
// errors; an empty list means the form can be written.
export function validateForm(form) {
  const errors = [];
  const roomIds = new Set();
  const ignoredRooms = new Set(form.ignoreRooms || []);
  (form.rooms || []).forEach((room, i) => {
    if (!room.id) {
      errors.push({ field: `rooms[${i}]`, message: "room id is required" });
    } else if (roomIds.has(room.id)) {
      errors.push({ field: `rooms[${i}]`,
        message: `duplicate room id ${room.id}` });
    }
    roomIds.add(room.id);
    if (!room.name || !String(room.name).trim()) {
      errors.push({ field: `rooms[${i}]`, message: "room name is required" });
    }
  });

  const seenEntities = new Set();
  (form.sensors || []).forEach((sensor, i) => {
    if (!sensor.entity) {
      errors.push({ field: `sensors[${i}]`,
        message: "sensor entity is required" });
    } else if (seenEntities.has(sensor.entity)) {
      errors.push({ field: `sensors[${i}]`,
        message: `sensor ${sensor.entity} is already assigned to another `
          + "room" });
    }
    seenEntities.add(sensor.entity);
    // A sensor's room comes from discovery and the editor renders any room
    // value (raw id label, "Sensors without a room" group), and the daemon
    // accepts any room string, so validation never blocks a sensor room.
  });

  const levels = form.levels || [];
  // With no discovered rooms (HA unreachable at startup) there is nothing to
  // validate rule rooms against: skipping the check keeps every other edit
  // savable instead of deadlocking all writes on one unresolvable rule.
  const hasDiscoveredRooms = (form.rooms || []).length > 0;
  (form.rules || []).forEach((rule, i) => {
    // A rule may live in an ignored area: the area is still a valid room
    // id, it is just not in the discovered rooms list.
    if (hasDiscoveredRooms
        && !roomIds.has(rule.room) && !ignoredRooms.has(rule.room)) {
      errors.push({ field: `rules[${i}]`,
        message: `rule references unknown room ${rule.room}` });
    }
    if (!levels.includes(rule.level)) {
      errors.push({ field: `rules[${i}]`,
        message: `rule severity ${rule.level} is not in levels` });
    }
    if (rule.condition === "in_room_after") {
      if (!TIME.test(rule.time || "")) {
        errors.push({ field: `rules[${i}]`,
          message: "rule time must be HH:MM" });
      }
    } else if (!isPositiveInt(rule.minutes)) {
      errors.push({ field: `rules[${i}]`,
        message: "rule minutes must be a positive whole number" });
    }
  });

  const mp = form.multiperson || {};
  if (!isPositiveInt(mp.confirm)) {
    errors.push({ field: "multiperson.confirm",
      message: "confirm must be a positive whole number of minutes" });
  }
  if (!isPositiveInt(mp.backToSingle)) {
    errors.push({ field: "multiperson.backToSingle",
      message: "back to single must be a positive whole number of minutes" });
  }
  if (mp.alarmAfter != null && !isPositiveInt(mp.alarmAfter)) {
    errors.push({ field: "multiperson.alarmAfter",
      message: "alarm after must be a positive whole number of minutes" });
  }
  if (mp.alarmBetween != null) {
    const [from, to] = mp.alarmBetween;
    if (!TIME.test(from || "") || !TIME.test(to || "")) {
      errors.push({ field: "multiperson.alarmBetween",
        message: "alarm between needs two HH:MM times" });
    }
  }

  (form.recipients || []).forEach((recipient, i) => {
    if (!recipient.name || !String(recipient.name).trim()) {
      errors.push({ field: `recipients[${i}]`,
        message: "recipient name is required" });
    }
    if (!PLATFORMS.includes(recipient.via)) {
      errors.push({ field: `recipients[${i}]`,
        message: `unknown notifier platform ${recipient.via}` });
    }
  });

  return errors;
}
