import { peopleHome } from "../lib/helpers";
import type { State } from "../types";
import { Alert, AlertDescription } from "./ui/alert";

export function Banner({ state }: { state: State }) {
  return (
    <Alert className="mb-3 border-primary/60">
      <AlertDescription>
        {peopleHome(state)} people home — alarms paused
      </AlertDescription>
    </Alert>
  );
}