import { useEffect, useRef } from "react";

import { Dashboard } from "./components/Dashboard";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./components/ui/tabs";

const TOKEN = (window as unknown as { __HOMEALARM_TOKEN__?: string })
  .__HOMEALARM_TOKEN__;

/**
 * Transition mount of the legacy Lovelace config editor (card/config-editor.js,
 * served by the daemon at /card/), configured exactly like the old
 * INDEX_HTML page does. Replaced by the React editor in phase 2.
 */
function LegacyConfigEditor() {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = document.createElement(
      "homealarm-config"
    ) as HTMLElement & { setConfig: (cfg: { token: string; api_base: string }) => void };
    el.setConfig({
      token: TOKEN || "",
      api_base: location.pathname.replace(/\/+$/, ""),
    });
    host.current?.appendChild(el);
    return () => el.remove();
  }, []);

  return <div ref={host} />;
}

export default function App() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-6xl p-4">
        <h1 className="mb-3 font-heading text-lg font-medium">Home Alarm</h1>
        <Tabs defaultValue="dashboard">
          <TabsList>
            <TabsTrigger value="dashboard">Dashboard</TabsTrigger>
            <TabsTrigger value="settings">Settings</TabsTrigger>
          </TabsList>
          <TabsContent value="dashboard" id="pane-dashboard">
            <Dashboard />
          </TabsContent>
          <TabsContent value="settings" id="pane-settings">
            <LegacyConfigEditor />
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}