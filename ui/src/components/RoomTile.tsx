import { cn } from "../lib/utils";
import { formatDuration, formatSince } from "../format";
import {
  activeZone,
  highestSeverity,
  levelColor,
  roomName,
  roomSensors,
} from "../lib/helpers";
import type { ConfigPayload, StatePayload, TimelineEvent } from "../types";
import { Badge } from "./ui/badge";

interface Props {
  room: string;
  config: ConfigPayload["config"];
  state: StatePayload;
  events: TimelineEvent[];
  now: Date;
  expanded: boolean;
  onToggle: (room: string) => void;
}

export function RoomTile({ room, config, state, events, now, expanded, onToggle }: Props) {
  const name = roomName(config, room);
  const sensors = roomSensors(config, room);
  const severity = highestSeverity(config, events, room);
  const isCurrent = state.current_room === room;
  const occupied = state.occupied_rooms.includes(room);
  const seen = state.room_last_seen[room];
  const zones = sensors.flatMap((s) => s.zones || []);
  const active = activeZone(events, room);

  const status = !sensors.length
    ? "no sensor"
    : isCurrent && state.since
      ? `since ${formatSince(state.since, now)} · ${formatDuration(now.getTime() - new Date(state.since).getTime())}`
      : seen
        ? `last seen ${formatSince(seen, now)}`
        : "never seen";

  return (
    <button
      type="button"
      onClick={() => onToggle(room)}
      style={severity ? { borderColor: levelColor(severity, config.levels) } : undefined}
      className={cn(
        "rounded-lg border bg-card p-3 text-left text-card-foreground transition-colors",
        severity && "border-2",
        isCurrent && "border-primary ring-1 ring-primary",
        !isCurrent && !occupied && sensors.length > 0 && "opacity-60",
        expanded && "ring-1 ring-foreground/30"
      )}
    >
      <div className="flex items-center gap-2">
        <span
          className={cn(
            "h-3 w-3 shrink-0 rounded-full",
            isCurrent ? "bg-primary" : occupied ? "bg-green-500" : "bg-gray-400"
          )}
        />
        <span className="text-sm font-semibold">{name}</span>
      </div>
      <div className="mt-1 text-xs text-muted-foreground">{status}</div>
      {zones.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1">
          {zones.map((zone) => (
            <Badge
              key={zone}
              variant={zone === active ? "default" : "outline"}
              className="text-[10px]"
            >
              {zone}
            </Badge>
          ))}
        </div>
      )}
    </button>
  );
}