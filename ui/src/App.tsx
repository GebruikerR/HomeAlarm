import { useState, useEffect } from "react";
import { usePoll } from "./hooks/usePoll";
import { apiFetch } from "./api";
import type { State } from "./types";
import { RoomGrid } from "./components/RoomGrid";
import { Banner } from "./components/Banner";

export function App() {
  const [state, setState] = useState<State | null>(null);

  // Poll daemon API every 10s
  const apiState = usePoll(() => apiFetch<State>("/state"));

  useEffect(() => {
    if (apiState) setState(apiState);
  }, [apiState]);

  return (
    <div className="container mx-auto p-4 min-h-screen">
      <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {/* Multi-person banner */}
        {state && state.multi_person && <Banner state={state} />}
        {/* Room grid */}
        {state && <RoomGrid state={state} />}
        {/* Timeline */}
        <section>
          <h2 className="text-xl font-semibold mb-3">Activity Timeline</h2>
          <div className="space-y-3">
            <p className="text-gray-500 text-sm">Timeline integration ready</p>
          </div>
        </section>
      </div>
    </div>
  );
}