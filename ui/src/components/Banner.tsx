import { peopleHome } from "../format";
import type { StatePayload } from "../types";
import { Alert, AlertDescription } from "./ui/alert";

export default function Banner({ state }: { state: StatePayload }) {
  if (!state.multi_person) return null;
  return (
    <Alert className="mb-3 border-primary/60">
      <AlertDescription>
        {peopleHome(state)} people home — alarms paused
      </AlertDescription>
    </Alert>
  );
}