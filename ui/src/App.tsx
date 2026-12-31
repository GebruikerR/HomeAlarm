import React, { useState } from "react";

export default function App() {
  const [activeTab, setActiveTab] = useState<"dashboard" | "settings">("dashboard");

  return (
    <div className="page">
      <h1>Home Alarm</h1>
      <div className="tabs">
        <button
          type="button"
          className={activeTab === "dashboard" ? "on" : ""}
          data-tab="dashboard"
          onClick={() => setActiveTab("dashboard")}
        >
          Dashboard
        </button>
        <button
          type="button"
          className={activeTab === "settings" ? "on" : ""}
          data-tab="settings"
          onClick={() => setActiveTab("settings")}
        >
          Settings
        </button>
      </div>
      {activeTab === "dashboard" && (
        <section id="pane-dashboard">
          {/* Dashboard tab content - placeholder for now */}
        </section>
      )}
      {activeTab === "settings" && (
        <section id="pane-settings">
          {/* Settings tab content - placeholder for now */}
        </section>
      )}
    </div>
  );
}
