import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("../api", () => ({
  fetchConfig: vi.fn(),
  fetchSensors: vi.fn(),
  postConfig: vi.fn(),
}));

import { fetchConfig, fetchSensors, postConfig } from "../api";
import { Settings } from "./Settings";

const CONFIG = {
  config_version: 3,
  config: {
    rooms: { kitchen: { name: "Kitchen" } },
    sensors: [
      {
        entity: "sensor.kitchen_temp",
        room: "kitchen",
        zones: [],
        count_people: false,
      },
    ],
    sensor_room: { "sensor.kitchen_temp": "kitchen" },
    levels: ["normal", "urgent"],
    rules: [
      {
        room: "kitchen",
        when: "hotter than 28°",
        level: "urgent",
        persistent: false,
        enabled: true,
      },
    ],
    multi_person: {
      confirm: "5m",
      back_to_single: "10m",
      alarm_between: [],
      alarm_after: null,
    },
    notify: { recipients: [] },
    ignore_rooms: ["home"],
    notifiers: [{ platform: "telegram" }],
  },
};

describe("Settings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(fetchConfig).mockResolvedValue(CONFIG as never);
    vi.mocked(fetchSensors).mockResolvedValue({
      entities: ["sensor.kitchen_temp"],
    });
    vi.mocked(postConfig).mockResolvedValue({ config_version: 4 });
  });

  test("renders section headings", async () => {
    render(<Settings />);
    await waitFor(() =>
      expect(screen.getByText("Rooms & sensors")).toBeInTheDocument()
    );
    expect(screen.getByText("Levels")).toBeInTheDocument();
    expect(screen.getByText("Rules")).toBeInTheDocument();
    expect(screen.getByText("Multi-person")).toBeInTheDocument();
    expect(screen.getByText("Recipients")).toBeInTheDocument();
  });

  test("shows the hot-temp rule and saves an edited threshold", async () => {
    render(<Settings />);
    const degrees = (await waitFor(() =>
      screen.getByLabelText("rule 0 degrees")
    )) as HTMLInputElement;
    expect(degrees.value).toBe("28");
    fireEvent.change(degrees, { target: { value: "29" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(postConfig).toHaveBeenCalled());
    const [config, version] = vi.mocked(postConfig).mock.calls[0];
    expect(version).toBe(3);
    expect(
      (config as { rules: Array<{ when: string }> }).rules[0].when
    ).toBe("hotter than 29°");
    const posted = config as {
      ignore_rooms: string[];
      notifiers: Array<{ platform: string }>;
    };
    expect(posted.ignore_rooms).toEqual(["home"]);
    expect(posted.notifiers).toEqual([{ platform: "telegram" }]);
  });

  test("blocks save when the form is invalid", async () => {
    render(<Settings />);
    const degrees = (await waitFor(() =>
      screen.getByLabelText("rule 0 degrees")
    )) as HTMLInputElement;
    fireEvent.change(degrees, { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(screen.getByText(/Fix the invalid fields/)).toBeInTheDocument()
    );
    expect(postConfig).not.toHaveBeenCalled();
  });
});