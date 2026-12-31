import { cn } from "../lib/utils";
import { Button } from "./ui/button";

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
        <Button
          key={room.id}
          variant="outline"
          size="sm"
          className={cn(
            "h-6 rounded-full px-2 text-xs",
            filters.rooms.includes(room.id) && "border-primary text-primary"
          )}
          onClick={() => onToggleRoom(room.id)}
        >
          {room.name}
        </Button>
      ))}
      {levels.map((level) => (
        <Button
          key={level}
          variant="outline"
          size="sm"
          className={cn(
            "h-6 rounded-full px-2 text-xs",
            filters.severities.includes(level) && "border-primary text-primary"
          )}
          onClick={() => onToggleSeverity(level)}
        >
          {level}
        </Button>
      ))}
      <Button
        variant="outline"
        size="sm"
        className={cn(
          "h-6 rounded-full px-2 text-xs",
          filters.alarmsOnly && "border-primary text-primary"
        )}
        onClick={onToggleAlarms}
      >
        Alarms only
      </Button>
    </div>
  );
}