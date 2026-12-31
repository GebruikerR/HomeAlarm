import { useState } from "react";

import { api_base, token } from "../api";
import { formatDuration, formatSince, roomList, roomName } from "../lib/helpers";
import { useDashboard } from "../hooks/useDashboard";
import type { ConfigPayload } from "../types";
import { Banner } from "./Banner";
import { Filters, type FiltersState } from "./Filters";
import { RoomGrid } from "./RoomGrid";
import { RoomPanel } from "./RoomPanel";
import { Timeline } from "./Timeline";

export function Dashboard() {
  const { bundle, error, setError, now, versionRef, refresh } = useDashboard();
  const [filters, setFilters] = useState<FiltersState>({
    rooms: [],
    severities: [],
    alarmsOnly: false,
  });
  const [expanded, setExpanded] = useState<string | null>(null);

  async function write(path: string, makeBody: () => unknown) {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    const post = () =>
      fetch(api_base + path, {
        method: "POST",
        headers,
        body: JSON.stringify(makeBody()),
      });
    let res = await post();
    if (res.status === 409) {
      // Refetch the config for a fresh version, retry the write once.
      try {
        const cfg = (await (await fetch(api_base + "/config")).json()) as ConfigPayload;
        versionRef.current = cfg.config_version;
      } catch {
        /* keep the stale version; the retry will 409 again and we revert */
      }
      res = await post();
      if (res.status === 409) {
        setError("edit rejected: config changed again");
        return;
      }
    }
    if (!res.ok) {
      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      setError(payload.error || `write failed (${res.status})`);
    } else {
      setError(null);
    }
    await refresh();
  }

  if (!bundle) {
    return <div className="text-sm text-muted-foreground">loading...</div>;
  }

  const { state, timeline } = bundle;
  const config = bundle.config.config;
  const events = timeline.events;
  const rooms = roomList(config).map((id) => ({ id, name: roomName(config, id) }));

  const saveRule = (room: string, index: number, fields: Record<string, unknown>) =>
    write("/rules", () => ({
      room,
      rule: index,
      fields,
      config_version: versionRef.current,
    }));

  const addRule = (room: string) =>
    write("/config", () => {
      const levels = config.levels || ["normal"];
      const level = levels.find((l) => l !== "normal") ?? levels[levels.length - 1];
      const cfg = structuredClone(config);
      cfg.rules.push({ room, when: "longer than 30m", level, enabled: true, persistent: false });
      return { config: cfg, config_version: versionRef.current };
    });

  const removeRule = (room: string, index: number) =>
    write("/config", () => {
      const roomRules = config.rules.filter((r) => r.room === room);
      const target = roomRules[index];
      const cfg = structuredClone(config);
      // splice by position: the clone breaks reference identity
      const pos = config.rules.indexOf(target);
      if (pos >= 0) cfg.rules.splice(pos, 1);
      return { config: cfg, config_version: versionRef.current };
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
      {error && <div className="mb-2 text-sm text-level-urgent">{error}</div>}
      {state.multi_person && <Banner state={state} />}
      <div className="mb-3 text-sm">
        {state.current_room && state.since ? (
          <>
            In {roomName(config, state.current_room)} since{" "}
            {formatSince(state.since, now)} ·{" "}
            {formatDuration(now.getTime() - new Date(state.since).getTime())}
          </>
        ) : (
          "No one home"
        )}
      </div>
      {!((config.sensors || []).length) && (
        <div className="mb-3 text-sm text-muted-foreground">
          No sensors configured yet — open Settings to add them.
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div>
          <RoomGrid
            config={config}
            state={state}
            events={events}
            now={now}
            expanded={expanded}
            onToggle={(room) => setExpanded((cur) => (cur === room ? null : room))}
          />
          {expanded && (
            <RoomPanel
              room={expanded}
              config={config}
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
            levels={config.levels || []}
            onToggleRoom={(room) => toggle("rooms", room)}
            onToggleSeverity={(level) => toggle("severities", level)}
            onToggleAlarms={() =>
              setFilters((f) => ({ ...f, alarmsOnly: !f.alarmsOnly }))
            }
          />
          <Timeline events={events} filters={filters} config={config} now={now} />
        </div>
      </div>
    </div>
  );
}