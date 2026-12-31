import { useEffect, useState } from "react";
import type { State } from "../types";

export const POLL_INTERVAL = 10_000; // 10 seconds — mirrors the card's refresh default
export const DWELL_TICK_INTERVAL = 1_000; // 1s tick for dwell labels

/**
 * Polls the daemon API on a fixed interval and returns the last State response.
 * Mirrors the card's _poll() behaviour: initial fetch, then repeat on interval.
 */
export function usePoll(
  fetchFn: () => Promise<{ data: State; status: number }>
): State | null {
  const [state, setState] = useState<State | null>(null);

  useEffect(() => {
    let mounted = true;

    async function tick() {
      try {
        const { data } = await fetchFn();
        if (mounted) setState(data);
      } catch (e) {
        // Keep UI alive; the card surfaces fetch errors via console rather than
        // replacing the last-known state.
        console.error("poll error:", e);
      }
    }

    tick();
    const timer = setInterval(tick, POLL_INTERVAL);

    return () => {
      mounted = false;
      clearInterval(timer);
    };
  }, [fetchFn]);

  return state;
}
