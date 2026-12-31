export interface TimelineLikeEvent {
  room: string;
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

export function filterEvents(
  events: TimelineLikeEvent[],
  filters: EventFilters | null
): TimelineLikeEvent[] {
  const f = filters || {};
  const rooms = f.rooms && f.rooms.length ? new Set(f.rooms) : null;
  const severities =
    f.severities && f.severities.length ? new Set(f.severities) : null;
  return events.filter((event) => {
    if (f.alarmsOnly && event.kind !== "alarm") return false;
    if (rooms && !rooms.has(event.room)) return false;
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
