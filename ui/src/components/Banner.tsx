import { Badge } from "./ui/badge";
import { peopleHome } from "../lib/helpers";
import type { State } from "../types";

interface BannerProps {
  state: State;
}

export function Banner({ state }: BannerProps) {
  if (!state.multi_person) return null;

  const count = peopleHome(state);

  return (
    <div className="flex items-center gap-2 p-3 bg-yellow-50 border border-yellow-200 rounded-lg">
      <Badge variant="warning" className="text-sm">
        {count} people home — alarms paused
      </Badge>
    </div>
  );
}
