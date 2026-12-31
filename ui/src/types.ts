export interface State {
  current_room: string | null;
  since: string | null;
  room_last_seen: { [room: string]: string };
  occupied_rooms: string[];
  target_counts: { [sensor: string]: number };
  multi_person: boolean;
  paused: boolean;
  alarms: Array<{
    id: number;
    ts: string;
    room: string;
    rule: string;
    level: string;
    paused: boolean;
    cleared_ts: string | null;
  }>;
  config_version: number;
}

export interface TimelineEvent {
  ts: string;
  room: string | null;
  zone: string | null;
  kind: "enter" | "leave" | "alarm";
  level?: string;
  rule?: string;
  paused?: boolean;
  cleared_ts?: string;
}

export interface TimelineDay {
  day: string;
  events: TimelineEvent[];
}

export interface ConfigPayload {
  config_version: number;
  config: {
    rooms: { [roomId: string]: { name: string } };
    sensors: Array<{
      entity: string;
      room?: string | null;
      zones?: string[];
      count_people?: boolean;
    }>;
    levels: string[];
    rules: Array<{
      room: string;
      when: string;
      level: string;
      enabled?: boolean;
      persistent?: boolean;
    }>;
    multi_person: {
      confirm: string | null;
      back_to_single: string | null;
      alarm_after?: string | null;
      alarm_between?: string[];
    };
    recipients: Array<{ name: string; via: string }>;
    ignore_rooms?: string[];
    sensor_room: { [entity: string]: string | null };
  };
}

export interface SensorsPayload {
  entities: string[];
}

export interface ApiError {
  error: string;
}
