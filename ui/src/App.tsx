import React, { useState } from "react";
import { usePollingData } from "./hooks/usePollingData";
import Banner from "./components/Banner";

export default function App() {
  const [activeTab, setActiveTab] = useState<"dashboard" | "settings">("dashboard");
  const { state, timeline, config, error, refresh } = usePollingData();

  const todayEvents = timeline?.events || [];
  const rooms = config?.config.rooms || {};
  const sensors = config?.config.sensors || [];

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
          {error && <div className="error">{error}</div>}
          {state && <Banner state={state} />}
          {sensors.length === 0 && (
            <div className="hint">
              No sensors configured yet — open Settings to add them.
            </div>
          )}
          <div className="layout">
            <div className="room-grid">
              {Object.entries(rooms).map(([roomId, roomSpec]) => (
                <div key={roomId} className="tile">
                  <div className="name">{roomSpec.name}</div>
                </div>
              ))}
            </div>
            <div className="timeline">
              <div className="timeline-list">
                {todayEvents.slice(0, 10).map((event, i) => (
                  <div key={i} className="timeline-row">
                    {event.room}: {event.kind}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}
      {activeTab === "settings" && (
        <section id="pane-settings">
          <SettingsMount />
        </section>
      )}
    </div>
  );
}

function SettingsMount() {
  const token = (window as any).__HOMEALARM_TOKEN__;
  const apiBase = location.pathname.replace(/\/+$/, "");
  
  React.useEffect(() => {
    const script = document.createElement("script");
    script.type = "module";
    script.src = `${apiBase}/card/config-editor.js`;
    script.onload = () => {
      const el = document.querySelector("homealarm-config");
      if (el) {
        (el as any).setConfig({ token, api_base: apiBase });
      }
    };
    script.onerror = () => {
      console.error("Failed to load config editor");
    };
    document.head.appendChild(script);
    return () => {
      document.head.removeChild(script);
    };
  }, [token, apiBase]);

  return <div className="settings-layout">Settings content...</div>;
}
