import { Toggle } from "./ui/toggle";

export interface FiltersState {
  rooms: string[];
  severities: string[];
  alarmsOnly: boolean;
}

interface Props {
  filters: FiltersState;
  rooms: Array<{ id: string; name: string }>;
  levels: string[];
  onToggleRoom: (room: string) => void;
  onToggleSeverity: (level: string) => void;
  onToggleAlarms: () => void;
}

export function Filters({
  filters,
  rooms,
  levels,
  onToggleRoom,
  onToggleSeverity,
  onToggleAlarms,
}: Props) {
  return (
    <div className="mb-2 flex flex-wrap gap-1">
      {rooms.map((room) => (
        <Toggle
          key={room.id}
          variant="outline"
          size="sm"
          pressed={filters.rooms.includes(room.id)}
          onPressedChange={() => onToggleRoom(room.id)}
        >
          {room.name}
        </Toggle>
      ))}
      {levels.map((level) => (
        <Toggle
          key={level}
          variant="outline"
          size="sm"
          pressed={filters.severities.includes(level)}
          onPressedChange={() => onToggleSeverity(level)}
        >
          {level}
        </Toggle>
      ))}
      <Toggle
        variant="outline"
        size="sm"
        pressed={filters.alarmsOnly}
        onPressedChange={onToggleAlarms}
      >
        Alarms only
      </Toggle>
    </div>
  );
}