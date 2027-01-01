import { cn } from "cn";
import { formatDuration, formatSince } from "../format";
import {
  activeTempAlarms,
  activeZone,
  highestSeverity,
  levelRing,
  roomName,
  roomSensors,
} from "../lib/helpers";
import type { ConfigPayload, StatePayload, TimelineEvent } from "../types";
import { Badge } from "./ui/badge";
import { Card, CardContent } from "./ui/card";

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

  // Check for active temperature alarms for this room
  const activeTempAlarmsForRoom = activeTempAlarms(state.alarms).filter((a) => a.room === room);

  // Determine lux value from environment state
  const lux = state.environment?.[room]?.lux ?? null;


  const status = !sensors.length
    ? "no sensor"
    : isCurrent && state.since
      ? `since ${formatSince(state.since, now)} · ${formatDuration(now.getTime() - new Date(state.since).getTime())}`
      : seen
        ? `last seen ${formatSince(seen, now)}`
        : "never seen";

  return (
    <Card
      className={cn(
        "relative transition-colors",
        severity && !isCurrent && cn("ring-2", levelRing(severity)),
        isCurrent && "ring-2 ring-primary",
        !isCurrent && !occupied && sensors.length > 0 && "opacity-60",
        expanded && "ring-1 ring-foreground/30"
      )}
    >
      <button
        type="button"
        onClick={() => onToggle(room)}
        aria-label={`${name}: ${expanded ? "collapse" : "expand"} rules and history`}
        aria-pressed={expanded}
        className="absolute inset-0 cursor-pointer outline-none focus-visible:ring-1 focus-visible:ring-ring/50"
      />
      <CardContent className="pointer-events-none">
        <div className="flex items-center gap-2">
          <span
            className={cn(
              "h-2.5 w-2.5 shrink-0 rounded-full",
              isCurrent
                ? "bg-primary"
                : occupied
                  ? "bg-level-normal"
                  : "bg-muted-foreground/40"
            )}
          />
          <span className="text-sm font-medium">{name}</span>
        </div>
        <div className="mt-1 text-xs text-muted-foreground">{status}</div>
        {/* Lux display - subtle text-xs text-muted-foreground */}
        {lux !== null && (
          <div className="mt-1 text-xs text-muted-foreground">
            {lux} lx
          </div>
        )}
        {/* Active temperature alarm badge - subtle variant */}
        {activeTempAlarmsForRoom.length > 0 && (
          <div className="mt-1 flex flex-wrap gap-1">
            {activeTempAlarmsForRoom.map((alarm) => (
              <Badge
                key={alarm.id}
                variant="outline"
                className="text-xs text-muted-foreground"
              >
                {alarm.rule.replace(/^hotter than (\d+(?:\.\d+)?)°?$/, "$1°")}
              </Badge>
            ))}
          </div>
        )}
       
        {zones.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1">
            {zones.map((zone) => (
              <Badge
                key={zone}
                variant={zone === active ? "default" : "outline"}
              >
                {zone}
              </Badge>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}