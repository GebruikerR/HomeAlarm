import { Tabs, TabsList, TabsTrigger, TabsContent } from "@radix-ui/react-tabs";
import { Button } from "./components/ui/button";

export function App() {
  return (
    <div className="space-y-4">
      <Tabs defaultValue="dashboard" value="dashboard">
        <TabsList>
          <TabsTrigger data-tab="dashboard">Dashboard</TabsTrigger>
          <TabsTrigger data-tab="settings">Settings</TabsTrigger>
        </TabsList>
        <TabsContent>
          <TabsContentContent>Dashboard tab goes here.</TabsContentContent>
        </TabsContent>
      </Tabs>

      {/* Legacy config editor mounts in Settings tab (transition) */}
      <homealarm-config />
    </div>
  );
}
