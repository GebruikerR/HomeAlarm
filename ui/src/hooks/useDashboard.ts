import { useEffect, useRef, useState } from "react";

import { apiFetch } from "../api";
import { today } from "../lib/helpers";
import type { ConfigPayload, State, TimelineDay } from "../types";
import { DWELL_TICK_INTERVAL, POLL_INTERVAL } from "./usePoll";

export interface DashboardBundle {
  state: State;
  timeline: TimelineDay;
  config: ConfigPayload;
}

/**
 * Mirrors the card's polling exactly: one Promise.all of /state,
 * /timeline?day=today and /config every 10s, plus a 1s tick for the
 * dwell/"since" labels.
 */
export function useDashboard() {
  const [bundle, setBundle] = useState<DashboardBundle | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  const versionRef = useRef(0);
  const pollRef = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    let mounted = true;

    async function poll() {
      try {
        const [s, t, c] = await Promise.all([
          apiFetch<State>("/state"),
          apiFetch<TimelineDay>(`/timeline?day=${today()}`),
          apiFetch<ConfigPayload>("/config"),
        ]);
        if (!mounted) return;
        setBundle({ state: s.data, timeline: t.data, config: c.data });
        versionRef.current = c.data.config_version;
        setError(null);
      } catch (e) {
        if (mounted) setError(e instanceof Error ? e.message : "fetch failed");
      }
    }

    pollRef.current = poll;
    poll();
    const timer = setInterval(poll, POLL_INTERVAL);
    const tick = setInterval(() => setNow(new Date()), DWELL_TICK_INTERVAL);
    return () => {
      mounted = false;
      clearInterval(timer);
      clearInterval(tick);
    };
  }, []);

  return {
    bundle,
    error,
    setError,
    now,
    versionRef,
    refresh: () => pollRef.current(),
  };
}