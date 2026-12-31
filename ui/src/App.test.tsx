import React from "react";
import { render, screen } from "@testing-library/react";
import App from "./App";

describe("App", () => {
  test("renders Dashboard and Settings tabs with Dashboard visible by default", () => {
    render(<App />);

    // Both tabs should exist
    expect(screen.getByRole("button", { name: "Dashboard" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Settings" })).toBeInTheDocument();

    // Dashboard pane should be visible by default
    const dashboardPane = document.getElementById("pane-dashboard");
    expect(dashboardPane).not.toHaveAttribute("hidden");
  });
});
