export function RoomGrid({ state }: { state: any }) {
  if (!state) return null;

  const rooms = Object.keys(state.room_last_seen || {});
  const occupied = new Set(state.occupied_rooms || []);

  return (
    <div className="space-y-3">
      <h2 className="text-xl font-semibold mb-3">Rooms</h2>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {rooms.map((room: string) => (
          <div key={room} className="rounded-lg border p-3 bg-card text-card-foreground shadow-sm flex items-center gap-3">
            <span
              className={"w-6 h-6 rounded-full " + (occupied.has(room) ? "bg-green-500" : "bg-gray-300")}
            />
            <span className="text-sm font-medium">{room}</span>
          </div>
        ))}
      </div>
    </div>
  );
}