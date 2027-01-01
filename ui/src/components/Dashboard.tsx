import { useEffect, useState } from "react";

import { fetchConfig, postConfig, postRules } from "../api";
import { formatDuration, formatSince } from "../format";
import {
  activeTempAlarms,
  fmtAvg,
  levelText,
  roomList,
  roomName,
} from "../lib/helpers";
import { cn } from "cn";
import { usePollingData } from "../hooks/usePollingData";
import type { ConfigPayload } from "../types";
import Banner from "./Banner";
import { Filters, type FiltersState } from "./Filters";
import { RoomGrid } from "./RoomGrid";
import { RoomPanel } from "./RoomPanel";
import { Timeline } from "./Timeline";
import { Alert, AlertDescription } from "./ui/alert";

function errMsg(e: unknown): string {
  const err = e as { status?: number; body?: { error?: string } };
  return err.body?.error || `write failed (${err.status})`;
}

export function Dashboard() {
  const { state, timeline, config, error, setError, refresh } = usePollingData();
  const [filters, setFilters] = useState<FiltersState>({
    rooms: [],
    severities: [],
    alarmsOnly: false,
  });
  const [expanded, setExpanded] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const tick = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(tick);
  }, []);

  // Mirrors the card's _write: on 409 refetch the config for a fresh
  // version and retry once, then give up with the card's message.
  async function write(action: (version: number) => Promise<unknown>) {
    try {
      await action(config!.config_version);
    } catch (e) {
      if ((e as { status?: number }).status === 409) {
        try {
          const fresh = await fetchConfig();
          await action(fresh.config_version);
        } catch (e2) {
          if ((e2 as { status?: number }).status === 409) {
            setError("edit rejected: config changed again");
            return;
          }
          setError(errMsg(e2));
          return;
        }
      } else {
        setError(errMsg(e));
        return;
      }
    }
    setError(null);
    refresh();
  }

  if (!state || !timeline || !config) {
    return <div className="text-sm text-muted-foreground">loading...</div>;
  }

  const cfg = config.config;
  const events = timeline.events;
  
  // Calculate averages and active temp alarm rooms
  const avgTemperature = state.avg_temperature;
  const avgHumidity = state.avg_humidity;

  const formattedTemp = fmtAvg(avgTemperature, "°");
  const formattedHumidity = fmtAvg(avgHumidity, "%");
  const tempAlarms = activeTempAlarms(state.alarms);

  const rooms = roomList(cfg).map((id) => ({ id, name: roomName(cfg, id) }));

  const saveRule = (room: string, index: number, fields: Record<string, unknown>) =>
    write((version) => postRules(room, index, fields, version));

  const addRule = (room: string) =>
    write((version) => {
      const levels = cfg.levels || ["normal"];
      const level = levels.find((l) => l !== "normal") ?? levels[levels.length - 1];
      const clone = structuredClone(config) as ConfigPayload;
      clone.config.rules.push({
        room,
        when: "longer than 30m",
        level,
        enabled: true,
        persistent: false,
      });
      return postConfig(clone.config, version);
    });

  const removeRule = (room: string, index: number) =>
    write((version) => {
      const roomRules = cfg.rules.filter((r) => r.room === room);
      const target = roomRules[index];
      const clone = structuredClone(config) as ConfigPayload;
      // splice by position: the clone breaks reference identity
      const pos = config.config.rules.indexOf(target);
      if (pos >= 0) clone.config.rules.splice(pos, 1);
      return postConfig(clone.config, version);
    });

  const toggle = (list: "rooms" | "severities", value: string) =>
    setFilters((f) => ({
      ...f,
      [list]: f[list].includes(value)
        ? f[list].filter((v) => v !== value)
        : [...f[list], value],
    }));

  return (
    <div>
      {error && (
        <Alert variant="destructive" className="mb-2">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {state.multi_person && <Banner state={state} />}
      <div className="mb-3 text-sm">
        {state.current_room && state.since ? (
          <>
            In {roomName(cfg, state.current_room)} since{" "}
            {formatSince(state.since, now)} ·{" "}
            {formatDuration(now.getTime() - new Date(state.since).getTime())}
          </>
        ) : (
          "No one home"
        )}
      </div>

      {/* Muted averages line */}
      {(formattedTemp?.trim() || formattedHumidity?.trim()) && (
        <div className="mb-1 text-sm text-muted-foreground">
          {formattedTemp} · {formattedHumidity}
        </div>
      )}

      {/* High temp chip - subtle, next to the existing status line */}
      {tempAlarms.length > 0 && (
        <div className="mb-3 flex items-center gap-2 text-xs text-muted-foreground">
          <span
            className={cn(
              "h-2 w-2 shrink-0 rounded-full bg-current",
              levelText(tempAlarms[0].level)
            )}
          />
          high temp: {[...new Set(tempAlarms.map((a) => roomName(cfg, a.room)))].join(", ")}
        </div>
      )}

      {!(cfg.sensors || []).length && (
        <div className="mb-3 text-sm text-muted-foreground">
          No sensors configured yet — open Settings to add them.
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div>
          <RoomGrid
            config={cfg}
            state={state}
            events={events}
            now={now}
            expanded={expanded}
            onToggle={(room) => setExpanded((cur) => (cur === room ? null : room))}
          />
          {expanded && (
            <RoomPanel
              room={expanded}
              config={cfg}
              state={state}
              events={events}
              now={now}
              onClose={() => setExpanded(null)}
              onRuleChange={saveRule}
              onAddRule={addRule}
              onRemoveRule={removeRule}
            />
          )}
        </div>
        <div>
          <Filters
            filters={filters}
            rooms={rooms}
            levels={cfg.levels || []}
            onToggleRoom={(room) => toggle("rooms", room)}
            onToggleSeverity={(level) => toggle("severities", level)}
            onToggleAlarms={() =>
              setFilters((f) => ({ ...f, alarmsOnly: !f.alarmsOnly }))
            }
          />
          <Timeline events={events} filters={filters} config={cfg} now={now} />
        </div>
      </div>
    </div>
  );
}