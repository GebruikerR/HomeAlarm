import { formatDuration } from "../format";

const LEVEL_VARS: Record<string, string> = {
  normal: "rgb(var(--level-normal))",
  urgent: "rgb(var(--level-urgent))",
  attention: "rgb(var(--level-attention))",
};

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

export interface LikeEvent {
  room: string | null;
  kind: string;
  level?: string;
  ts: string;
}

export function roomAlarms(timeline: LikeEvent[], room: string): LikeEvent[] {
  return timeline.filter((e) => e.kind === "alarm" && e.room === room);
}

export function highestSeverity(
  config: { levels?: string[] },
  timeline: LikeEvent[],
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
  timeline: LikeEvent[],
  room: string
): Array<{ start: string; end: string | null }> {
  const segments: Array<{ start: string; end: string | null }> = [];
  let open: { start: string; end: string | null } | null = null;
  for (const event of timeline) {
    if (event.room !== room) continue;
    if (event.kind === "enter") open = { start: event.ts, end: null };
    else if (event.kind !== "enter" && open) {
      open.end = event.ts;
      segments.push(open);
      open = null;
    }
  }
  if (open) segments.push(open);
  return segments;
}

export function activeZone(timeline: Array<LikeEvent & { zone?: string | null }>, room: string): string | null {
  for (let i = timeline.length - 1; i >= 0; i -= 1) {
    const event = timeline[i];
    if (event.room === room && event.zone) return event.zone;
  }
  return null;
}

// Dwell of an enter event until the matching leave, for "stayed Xm" labels.
export function dwellUntil(
  timeline: LikeEvent[],
  enterEvent: LikeEvent
): string | null {
  for (const event of timeline) {
    if (event.room === enterEvent.room && event.kind !== "enter"
        && event.kind !== "alarm" && event.ts > enterEvent.ts) {
      return formatDuration(new Date(event.ts).getTime() - new Date(enterEvent.ts).getTime());
    }
  }
  return null;
}