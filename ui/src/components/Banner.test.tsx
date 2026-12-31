import React from "react";
import { render, screen } from "@testing-library/react";
import Banner from "./Banner";
import type { StatePayload } from "../types";

describe("Banner", () => {
  const mockState: StatePayload = {
    current_room: null,
    since: null,
    room_last_seen: {},
    occupied_rooms: [],
    target_counts: {},
    multi_person: false,
    paused: false,
    alarms: [],
    config_version: 1,
  };

  test("renders 'N people home' when multi_person", () => {
    const state = { ...mockState, multi_person: true, target_counts: { s1: 2 } };
    render(<Banner state={state} />);
    expect(screen.getByText(/2 people home/)).toBeInTheDocument();
  });

  test("shows 'alarms paused' when paused", () => {
    const state = { ...mockState, multi_person: true, paused: true, target_counts: { s1: 2 } };
    render(<Banner state={state} />);
    expect(screen.getByText(/alarms paused/)).toBeInTheDocument();
  });

  test("renders nothing when not multi_person", () => {
    const { container } = render(<Banner state={mockState} />);
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });
});