export interface TimelineEvent {
  ts: string;
  room: string | null;
  zone: string | null;
  kind: "enter" | "exit" | "alarm";
  level?: string;
  rule?: string;
  paused?: boolean;
  cleared_ts?: string | null;
  id?: string;
}

export interface RoomEnv {
  temperature: number | null;
  humidity: number | null;
  lux: number | null;
}

export interface StatePayload {
  // Existing fields
  current_room: string | null;
  since: string | null;
  room_last_seen: Record<string, string>;
  occupied_rooms: string[];
  target_counts: Record<string, number>;
  multi_person: boolean;
  paused: boolean;
  alarms: Array<{
    id: string;
    ts: string;
    room: string;
    rule: string;
    level: string;
    paused: boolean;
    cleared_ts: string | null;
  }>;
  config_version: number;
  // New environment fields added by Task 1
  environment: Record<string, RoomEnv>;
  avg_temperature: number | null;
  avg_humidity: number | null;
}
  current_room: string | null;
  since: string | null;
  room_last_seen: Record<string, string>;
  occupied_rooms: string[];
  target_counts: Record<string, number>;
  multi_person: boolean;
  paused: boolean;
  alarms: Array<{
    id: string;
    ts: string;
    room: string;
    rule: string;
    level: string;
    paused: boolean;
    cleared_ts: string | null;
  }>;
  config_version: number;
}

export interface TimelinePayload {
  day: string;
  events: TimelineEvent[];
}

export interface SensorInfo {
  entity: string;
  room: string | null;
  zones?: string[];
  count_people?: boolean;
}

export interface RoomInfo {
  id: string;
  name: string;
}

export interface ConfigPayload {
  config_version: number;
  config: {
    sensors: SensorInfo[];
    rooms: Record<string, RoomInfo>;
    sensor_room: Record<string, string | null>;
    levels: string[];
    rules: Rule[];
    multi_person: {
      confirm: string | number;
      back_to_single: string | number;
      alarm_between: string[];
      alarm_after: string | number | null;
    };
    notify: {
      recipients: Array<{ name: string; via: string }>;
    };
  };
}

export interface Rule {
  room: string;
  when: string;
  level: string;
  persistent?: boolean;
  enabled?: boolean;
}

export interface FetchError extends Error {
  status?: number;
  body?: unknown;
}
