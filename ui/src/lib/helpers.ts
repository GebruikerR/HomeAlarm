import { formatDuration } from "../format";

// Alarm level accents map to the semantic level tokens defined in
// index.css; unknown (custom) levels fall back to neutral tokens.

// Helper to find active temperature alarms (temp_gt rules) that are not cleared
export function activeTempAlarms(alarms: StatePayload["alarms"]): StatePayload["alarms"] {
  return alarms.filter((a) => {
    const parsed = parseWhen(a.rule);
    // Only consider temp_gt condition and not cleared
    return parsed?.condition === "temp_gt" && a.cleared_ts === null;
  });
}

// Format average temperature/humidity for display
export function fmtAvg(value: number | null, unit: string): string {
  if (value === null || isNaN(value)) return "--";
  // Round to one decimal for temperature, integer for percentage
  const rounded = Math.round(value * 10) / 10;
  if (unit === "°C" || unit === "°F") {
    // Show one decimal place
    return rounded.toFixed(1);
  }
  // For percentage/humidity, show integer
  return Math.round(value).toString();
}
// index.css; unknown (custom) levels fall back to neutral tokens.
const LEVEL_RING: Record<string, string> = {
  normal: "ring-level-normal",
  urgent: "ring-level-urgent",
  attention: "ring-level-attention",
};

const LEVEL_TEXT: Record<string, string> = {
  normal: "text-level-normal",
  urgent: "text-level-urgent",
  attention: "text-level-attention",
};

export function levelRing(level: string | null | undefined): string {
  return (level && LEVEL_RING[level]) || "ring-border";
}

export function levelText(level: string): string {
  return LEVEL_TEXT[level] || "text-muted-foreground";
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