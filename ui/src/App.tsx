import { Dashboard } from "./components/Dashboard";
import { Settings } from "./components/Settings";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./components/ui/tabs";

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
            <Settings />
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}