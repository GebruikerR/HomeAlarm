import React from "react";
import { render, screen } from "@testing-library/react";
import { RoomTile } from "./RoomTile";
import type { ConfigPayload, StatePayload, TimelineEvent } from "../types";
import { roomName } from "../lib/helpers";

describe("RoomTile", () => {
  const mockConfig: ConfigPayload["config"] = {
    rooms: { bedroom: { name: "Bedroom" } },
    sensors: [
      { entity: "sensor.bed_temperature", room: "bedroom", zones: [], countPeople: false },
      { entity: "sensor.bed_lux", room: "bedroom", zones: [], countPeople: false },
    ],
    levels: ["normal", "urgent"],
    rules: [],
  };

  const mockState: StatePayload = {
    current_room: null,
    since: null,
    room_last_seen: { bedroom: "2024-01-01T12:00:00Z" },
    occupied_rooms: [],
    target_counts: {},
    multi_person: false,
    paused: false,
    alarms: [],
    config_version: 1,
    // Add environment fields per Task 2
    environment: {
      bedroom: { temperature: 23.5, humidity: 45.0, lux: 142 }
    },
    avg_temperature: 21.7,
    avg_humidity: 49,
  };

  const mockEvents: TimelineEvent[] = [];

  const renderTile = (room: string) => {
    return render(
      <RoomTile
        room={room}
        config={mockConfig}
        state={mockState}
        events={mockEvents}
        now={new Date()}
        expanded={false}
        onToggle={() => {}}
      />
    );
  };

  test("renders room name", () => {
    const { getByText } = renderTile("bedroom");
    expect(getByText("Bedroom")).toBeInTheDocument();
  });

  test("renders lux value when present", () => {
    const { getByText } = renderTile("bedroom");
    expect(getByText(/142 lx/)).toBeInTheDocument();
  });

  test("does not render lux when null", () => {
    const stateWithoutLux = { ...mockState };
    stateWithoutLux.environment = { bedroom: { temperature: 23.5, humidity: 45.0, lux: null } };
    const { queryByText } = render(<RoomTile
      room="bedroom"
      config={mockConfig}
      state={stateWithoutLux}
      events={mockEvents}
      now={new Date()}
      expanded={false}
      onToggle={() => {}}
    />);
    expect(queryByText(/lx/)).not.toBeInTheDocument();
  });

  test("renders level badge when active temp alarm exists", () => {
    const stateWithAlarm = { ...mockState };
    stateWithAlarm.alarms = [{
      id: "alarm1",
      ts: "2024-01-01T12:00:00Z",
      room: "bedroom",
      rule: "hotter than 28°",
      level: "urgent",
      paused: false,
      cleared_ts: null,
    }];
    const { getByText } = render(<RoomTile
      room="bedroom"032      config={mockConfig}
      state={stateWithAlarm}
      events={mockEvents}
      now={new Date()}
      expanded={false}
      onToggle={() => {}}
    />);
    expect(getByText(/29°/)).toBeInTheDocument();
  });

  test("does not render temp badge when alarm cleared", () => {
    const stateCleared = { ...mockState };
    stateCleared.alarms = [{
      id: "alarm1",
      ts: "2024-01-01T12:00:00Z",
      room: "door",
      rule: "hotter than 28°",
      level: "urgent",
      paused: false,
      cleared_ts: "2024-01-01T12:01:00Z",
    }];
    const { queryByText } = render(<RoomTile
      room="bedroom"
      config={mockConfig}
      state={stateCleared}
      events={mockEvents}
      now={new Date()}
      expanded={false}
      onToggle={() => {}}
    />);
    expect(queryByText(/°/)).not.toBeInTheDocument();
  });
});