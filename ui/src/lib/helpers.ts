export interface TimelineLikeEvent {
  room: string | null;
  kind: string;
  level?: string;
  zone?: string | null;
  ts: string;
}

export interface EventFilters {
  rooms?: string[];
  severities?: string[];
  alarmsOnly?: boolean;
}

export interface PeopleState {
  target_counts: Record<string, number>;
  occupied_rooms: string[];
}

export function filterEvents<T extends TimelineLikeEvent>(
  events: T[],
  filters: EventFilters | null
): T[] {
  const f = filters || {};
  const rooms = f.rooms && f.rooms.length ? new Set(f.rooms) : null;
  const severities =
    f.severities && f.severities.length ? new Set(f.severities) : null;
  return events.filter((event) => {
    if (f.alarmsOnly && event.kind !== "alarm") return false;
    if (rooms && !(event.room && rooms.has(event.room))) return false;
    if (severities) {
      if (event.kind !== "alarm") return false;
      if (!severities.has(event.level || "")) return false;
    }
    return true;
  });
}

export function formatDuration(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000);
  return `${minutes}m`;
}

export function formatSince(ts: string, now: Date): string {
  const date = new Date(ts);
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  if (sameDay) return `${hh}:${mm}`;
  const mo = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return `${mo}-${dd} ${hh}:${mm}`;
}

export function peopleHome(state: PeopleState): number {
  const counts = Object.values(state.target_counts || {});
  if (counts.length) {
    const sum = counts.reduce((acc: number, count: number) => acc + count, 0);
    return sum > 0 ? sum : state.occupied_rooms.length;
  }
  return state.occupied_rooms.length;
}

export function whenString(
  condition: string,
  time: string | null | undefined,
  minutes: number | null | undefined
): string {
  if (condition === "in_room_after") return `after ${time}`;
  if (condition === "present_still_gt") {
    return `still for longer than ${minutes}m`;
  }
  return `longer than ${minutes}m`;
}

const WHEN_AFTER = /^after (\d{2}:\d{2})$/;
const WHEN_LONGER = /^longer than (\d+)m$/;
const WHEN_STILL = /^still for longer than (\d+)m$/;

const LEVEL_VARS: Record<string, string> = {
  normal: "rgb(var(--level-normal))",
  urgent: "rgb(var(--level-urgent))",
  attention: "rgb(var(--level-attention))",
};

export function parseWhen(when: string): {
  condition: string;
  time: string | null;
  minutes: number | null;
} {
  if (when && when.match(WHEN_AFTER)) {
    return {
      condition: "in_room_after",
      time: when.match(WHEN_AFTER)![1],
      minutes: null,
    };
  }
  if (when && when.match(WHEN_LONGER)) {
    return {
      condition: "dwell_gt",
      time: null,
      minutes: Number(when.match(WHEN_LONGER)![1]),
    };
  }
  if (when && when.match(WHEN_STILL)) {
    return {
      condition: "present_still_gt",
      time: null,
      minutes: Number(when.match(WHEN_STILL)![1]),
    };
  }
  return { condition: "dwell_gt", time: null, minutes: 30 };
}

export function levelColor(level: string, levels?: string[]): string {
  if (LEVEL_VARS[level]) return LEVEL_VARS[level];
  const index = levels ? levels.indexOf(level) : -1;
  return index >= 0 ? `hsl(${(index * 67) % 360} 60% 50%)` : "#8a8a8a";
}

export function today(): string {
  const now = new Date();
  const mo = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${mo}-${dd}`;
}

export function roomList(config: { rooms?: Record<string, { name: string }> }): string[] {
  return Object.keys(config?.rooms || {});
}

export function roomName(
  config: { rooms?: Record<string, { name: string }> },
  room: string | null
): string {
  return (config?.rooms?.[room || ""] || {}).name || room || "?";
}

export function roomSensors(
  config: { sensors?: Array<{ room?: string | null; zones?: string[] }> },
  room: string
): Array<{ room?: string | null; zones?: string[] }> {
  return (config?.sensors || []).filter((s) => s.room === room);
}

export function roomRules<T extends { room: string }>(
  config: { rules?: T[] },
  room: string
): T[] {
  return (config?.rules || []).filter((r) => r.room === room);
}

export function roomAlarms(
  timeline: TimelineLikeEvent[],
  room: string
): TimelineLikeEvent[] {
  return timeline.filter((e) => e.kind === "alarm" && e.room === room);
}

export function highestSeverity(
  config: { levels?: string[] },
  timeline: TimelineLikeEvent[],
  room: string
): string | null {
  const levels = config?.levels || [];
  let best = -1;
  for (const alarm of roomAlarms(timeline, room)) {
    const rank = levels.indexOf(alarm.level || "");
    if (rank > best) best = rank;
  }
  return best >= 0 ? levels[best] : null;
}

// Occupied segments of one room for the day: [{start, end|null}].
export function roomSegments(
  timeline: TimelineLikeEvent[],
  room: string
): Array<{ start: string; end: string | null }> {
  const segments: Array<{ start: string; end: string | null }> = [];
  let open: { start: string; end: string | null } | null = null;
  for (const event of timeline) {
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

export function activeZone(timeline: TimelineLikeEvent[], room: string): string | null {
  for (let i = timeline.length - 1; i >= 0; i -= 1) {
    const event = timeline[i];
    if (event.room === room && event.zone) return event.zone;
  }
  return null;
}

// Dwell of an enter event until the matching leave, for "stayed Xm" labels.
export function dwellUntil(
  timeline: TimelineLikeEvent[],
  enterEvent: TimelineLikeEvent
): string | null {
  for (const event of timeline) {
    if (event.room === enterEvent.room && event.kind === "leave"
        && event.ts > enterEvent.ts) {
      return formatDuration(new Date(event.ts).getTime() - new Date(enterEvent.ts).getTime());
    }
  }
  return null;
}
