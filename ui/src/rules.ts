const WHEN_AFTER = /^after (\d{2}:\d{2})$/;
// New regex for hotter than rules
const WHEN_HOTTER = /^hotter than (\d+(?:\.\d+)?)°?$/;
const WHEN_LONGER = /^longer than (\d+)m$/;
const WHEN_STILL = /^still for longer than (\d+)m$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const MINUTES = /^(\d+)m$/;

// PLATFORMS mirrors the daemon's notifier registry
export const PLATFORMS = [
  "telegram",
  "telegram_bot",
  "notify",
  "email",
  "pushover",
] as const;

export type Platform = (typeof PLATFORMS)[number];

export interface ParsedWhen {
  condition: "in_room_after" | "dwell_gt" | "present_still_gt" | "temp_gt";
  time: string | null;
  minutes: number | null;
  degrees: number | null;
}

export interface RuleForm {
  room: string;
  condition: "in_room_after" | "dwell_gt" | "present_still_gt" | "temp_gt";
  time: string | null;
  minutes: number | null;
  degrees: number | null;
  level: string;
  persistent: boolean;
  enabled: boolean;
}

export interface ConfigForm {
  rooms: { id: string; name: string }[];
  sensors: {
    entity: string;
    room: string | null;
    zones: string[];
    countPeople: boolean;
  }[];
  levels: string[];
  rules: RuleForm[];
  multiperson: {
    confirm: number;
    backToSingle: number;
    alarmAfter: number | null;
    alarmBetween: string[] | null;
  };
  recipients: { name: string; via: string }[];
  ignoreRooms: string[];
  notifiers: Array<Record<string, unknown>>;
}

// parseMinutes parses "5m" into 5, or returns null for invalid input
function parseMinutes(value: unknown): number | null {
  const m = MINUTES.exec(String(value));
  return m ? Number(m[1]) : null;
}

// parseWhen parses a when string into structured fields
export function parseWhen(when: string | null | undefined): ParsedWhen | null {
  if (typeof when === "string" && when.match(WHEN_AFTER)) {
    return {
      condition: "in_room_after",
      time: when.match(WHEN_AFTER)![1],
      minutes: null,
      degrees: null,
    };
  }
  if (typeof when === "string" && when.match(WHEN_HOTTER)) {
    return {
      condition: "temp_gt",
      time: null,
      minutes: null,
      degrees: Number(when.match(WHEN_HOTTER)![1]),
    };
  }
  if (typeof when === "string" && when.match(WHEN_LONGER)) {
    return {
      condition: "dwell_gt",
      time: null,
      minutes: Number(when.match(WHEN_LONGER)![1]),
      degrees: null,
    };
  }
  if (typeof when === "string" && when.match(WHEN_STILL)) {
    return {
      condition: "present_still_gt",
      time: null,
      minutes: Number(when.match(WHEN_STILL)![1]),
      degrees: null,
    };
  }
  return null;
}

// whenString creates a human-readable "when" string from rule fields
export function whenString(
  condition: string,
  time: string | null,
  minutes: number | null,
  degrees: number | null = null
): string {
  if (condition === "in_room_after") return `after ${time}`;
  if (condition === "temp_gt") {
    return `hotter than ${degrees ?? ""}°`;
  }
  if (condition === "present_still_gt") {
    return `still for longer than ${minutes}m`;
  }
  return `longer than ${minutes}m`;
}

// configToForm converts the daemon's friendly JSON config into the editor's form model
export interface Rule {
  room: string;
  when: string;
  level: string;
  persistent: boolean;
  enabled: boolean;
}

export interface RawRule {
  room: string;
  when: string;
  level: string;
  persistent?: boolean;
  enabled?: boolean;
}

export interface RawConfig {
  rooms?: Record<string, { name: string }>;
  sensors?: Array<{
    entity: string;
    room?: string | null;
    zones?: string[];
    count_people?: boolean;
  }>;
  levels?: string[];
  rules?: RawRule[];
  multi_person?: {
    confirm?: string | number;
    back_to_single?: string | number;
    alarm_between?: string[];
    alarm_after?: string | number | null;
  };
  notify?: {
    recipients?: Array<{ name: string; via: string }>;
  };
  ignore_rooms?: string[];
  notifiers?: Array<Record<string, unknown>>;
}

export interface ConfigForm {
  rooms: { id: string; name: string }[];
  sensors: {
    entity: string;
    room: string | null;
    zones: string[];
    countPeople: boolean;
  }[];
  levels: string[];
  rules: RuleForm[];
  multiperson: {
    confirm: number;
    backToSingle: number;
    alarmAfter: number | null;
    alarmBetween: string[] | null;
  };
  recipients: { name: string; via: string }[];
  ignoreRooms: string[];
  notifiers: Array<Record<string, unknown>>;
}

export function configToForm(config: RawConfig | null | undefined): ConfigForm {
  const raw = config || {};
  const rooms = Object.entries(raw.rooms || {}).map(([id, spec]) => ({
    id,
    name: (spec && spec.name) || id,
  }));
  const sensors = (raw.sensors || []).map((s) => ({
    entity: s.entity,
    room: s.room ?? null,
    zones: Array.isArray(s.zones) ? s.zones.slice() : [],
    countPeople: Boolean(s.count_people),
  }));
  const levels = (raw.levels || []).slice();
  const rules = (raw.rules || []).map((r) => {
    const parsed = parseWhen(r.when) || {
      condition: "dwell_gt" as const,
      time: null,
      minutes: 30,
      degrees: null,
    };
    return {
      room: r.room,
      condition: parsed.condition,
      time: parsed.time,
      minutes: parsed.minutes,
      degrees: parsed.degrees,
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
    confirm: parseMinutes(mp.confirm) ?? 5,
    backToSingle: parseMinutes(mp.back_to_single) ?? 10,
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
    ignoreRooms: (raw.ignore_rooms || []).slice(),
    // Notifiers are preserved as-is; the editor does not model them yet.
    notifiers: (raw.notifiers || []).map((n) => ({ ...n })),
  };
}

export interface FormErrors {
  rooms?: string[];
  sensors?: string[];
  rules?: Record<string, string>;
  multiperson?: Record<string, string>;
  recipients?: Record<string, string>;
}

// validateForm validates the config form and returns an object of field -> error message
export function validateForm(form: ConfigForm): FormErrors {
  const errors: FormErrors = {};

  // Validate rooms
  if (!form.rooms || form.rooms.length === 0) {
    errors.rooms = ["At least one room is required"];
  }

  // Validate sensors
  const sensorErrors: string[] = [];
  for (const s of form.sensors) {
    if (!s.entity) sensorErrors.push(`Sensor entity required`);
    if (!form.rooms.find((r) => r.id === s.room)) {
      sensorErrors.push(`Unknown room: ${s.room}`);
    }
  }
  if (sensorErrors.length) errors.sensors = sensorErrors;

  // Validate rules
  const ruleErrors: Record<string, string> = {};
  for (const r of form.rules) {
    if (r.condition === "in_room_after") {
      if (!TIME.test(r.time || "")) {
        ruleErrors[`rules.${r.room}.time`] = "Invalid time format (use HH:MM)";
      }
    }
    if (r.condition === "dwell_gt" || r.condition === "present_still_gt") {
      if (!r.minutes || r.minutes <= 0) {
        ruleErrors[`rules.${r.room}.minutes`] = "Invalid minutes value";
      }
    }
    if (r.condition === "temp_gt") {
      if (r.degrees == null || r.degrees <= 0) {
        ruleErrors[`rules.${r.room}.degrees`] = "Invalid temperature value";
      }
    }
    if (!form.levels.includes(r.level)) {
      ruleErrors[`rules.${r.room}.level`] = `Unknown level: ${r.level}`;
    }
  }
  if (Object.keys(ruleErrors).length) errors.rules = ruleErrors;

  // Validate multiperson
  const mpErrors: Record<string, string> = {};
  if (form.multiperson.confirm <= 0) {
    mpErrors.confirm = "Must be positive";
  }
  if (form.multiperson.backToSingle <= 0) {
    mpErrors.backToSingle = "Must be positive";
  }
  if (Object.keys(mpErrors).length) errors.multiperson = mpErrors;

  // Validate recipients
  const recErrors: Record<string, string> = {};
  for (let i = 0; i < form.recipients.length; i++) {
    const r = form.recipients[i];
    if (!r.name) recErrors[`recipients.${i}.name`] = "Name required";
    if (!r.via) recErrors[`recipients.${i}.via`] = "Via required";
  }
  if (Object.keys(recErrors).length) errors.recipients = recErrors;

  return errors;
}

// formToConfig converts the form model back to the daemon's JSON config
export function formToConfig(form: ConfigForm): RawConfig {
  return {
    rooms: Object.fromEntries(form.rooms.map((r) => [r.id, { name: r.name }])),
    sensors: form.sensors.map((s) => ({
      entity: s.entity,
      room: s.room,
      zones: s.zones,
      count_people: s.countPeople,
    })),
    levels: form.levels,
    rules: form.rules.map((r) => ({
      room: r.room,
      when: whenString(r.condition, r.time, r.minutes, r.degrees),
      level: r.level,
      persistent: r.persistent,
      enabled: r.enabled,
    })),
    multi_person: {
      confirm: `${form.multiperson.confirm}m`,
      back_to_single: `${form.multiperson.backToSingle}m`,
      alarm_between: form.multiperson.alarmBetween || undefined,
      alarm_after: form.multiperson.alarmAfter
        ? `${form.multiperson.alarmAfter}m`
        : null,
    },
    notify: {
      recipients: form.recipients,
    },
    ignore_rooms: form.ignoreRooms,
    notifiers: form.notifiers,
  };
}
