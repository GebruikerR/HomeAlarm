import { useEffect, useState, useCallback, useRef } from "react";
import type { StatePayload, TimelinePayload, ConfigPayload } from "../types";
import { fetchState, fetchTimeline, fetchConfig } from "../api";

export interface PollingData {
  state: StatePayload | null;
  timeline: TimelinePayload | null;
  config: ConfigPayload | null;
  configVersion: number;
  error: string | null;
  setError: (msg: string | null) => void;
  refresh: () => void;
}

export function usePollingData(intervalMs: number = 10_000): PollingData {
  const [state, setState] = useState<StatePayload | null>(null);
  const [timeline, setTimeline] = useState<TimelinePayload | null>(null);
  const [config, setConfig] = useState<ConfigPayload | null>(null);
  const [configVersion, setConfigVersion] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const fetchData = useCallback(async () => {
    try {
      const [newState, newTimeline, newConfig] = await Promise.all([
        fetchState(),
        fetchTimeline(new Date().toISOString().split("T")[0]),
        fetchConfig(),
      ]);
      setState(newState);
      setTimeline(newTimeline);
      setConfig(newConfig);
      setConfigVersion(newConfig.config_version);
      setError(null);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Unknown error";
      setError(msg);
    }
  }, []);

  useEffect(() => {
    fetchData(); // initial load
    const interval = setInterval(fetchData, intervalMs);
    return () => clearInterval(interval);
  }, [fetchData, intervalMs]);

  return {
    state,
    timeline,
    config,
    configVersion,
    error,
    setError,
    refresh: fetchData,
  };
}
