import { StatePayload, TimelineEvent } from "./types";

export interface FilterOptions {
  rooms?: string[];
  severities?: string[];
  alarmsOnly?: boolean;
}

// filterEvents keeps the events the active filters allow:
// - rooms: keep events whose room is listed (empty/missing = all rooms)
// - severities: keep only alarms whose level is listed (non-alarm events
//   are dropped whenever a severity filter is active)
// - alarmsOnly: keep only kind === "alarm"
export function filterEvents(
  events: TimelineEvent[],
  filters: FilterOptions | null | undefined
): TimelineEvent[] {
  const f = filters || {};
  const rooms = f.rooms && f.rooms.length ? new Set(f.rooms) : null;
  const severities =
    f.severities && f.severities.length ? new Set(f.severities) : null;
  return events.filter((event) => {
    if (f.alarmsOnly && event.kind !== "alarm") return false;
    if (rooms && !rooms.has(event.room!)) return false;
    if (severities) {
      if (event.kind !== "alarm") return false;
      if (!severities.has(event.level!)) return false;
    }
    return true;
  });
}

// peopleHome counts the people at home for the multi-person banner: the
// sum of FP300 target counts when the daemon reports any, otherwise the
// number of occupied rooms (multi-person implies >= 2). A zero sum (every
// count sensor reporting 0 while rooms are occupied via FP2s) falls back
// to the occupied-room count so the banner never reads "0 people home".
export function peopleHome(state: StatePayload): number {
  const counts = Object.values(state.target_counts || {});
  if (counts.length) {
    const sum = counts.reduce((sum, count) => sum + count, 0);
    return sum > 0 ? sum : state.occupied_rooms.length;
  }
  return state.occupied_rooms.length;
}

// formatDuration renders a millisecond span as whole minutes, e.g. "62m".
export function formatDuration(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000);
  return `${minutes}m`;
}

// formatSince renders an ISO timestamp as "HH:MM" when it falls on the same
// local day as `now`, otherwise "MM-DD HH:MM".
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
