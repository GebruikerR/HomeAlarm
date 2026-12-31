import { roomList } from "../lib/helpers";
import type { ConfigPayload, StatePayload, TimelineEvent } from "../types";
import { RoomTile } from "./RoomTile";

interface Props {
  config: ConfigPayload["config"];
  state: StatePayload;
  events: TimelineEvent[];
  now: Date;
  expanded: string | null;
  onToggle: (room: string) => void;
}

export function RoomGrid({ config, state, events, now, expanded, onToggle }: Props) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {roomList(config).map((room) => (
        <RoomTile
          key={room}
          room={room}
          config={config}
          state={state}
          events={events}
          now={now}
          expanded={expanded === room}
          onToggle={onToggle}
        />
      ))}
    </div>
  );
}