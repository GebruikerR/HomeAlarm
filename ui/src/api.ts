import type { StatePayload, TimelinePayload, ConfigPayload, TimelineEvent } from "./types";

const API_BASE = typeof window !== "undefined"
  ? location.pathname.replace(/\/+$/, "")
  : "";

const getToken = (): string => {
  return (window as any).__HOMEALARM_TOKEN__;
};

export async function fetchJson<T>(path: string): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    headers: {
      "Accept": "application/json",
    },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw Object.assign(new Error(body.error || "API error"), {
      status: response.status,
      body,
    });
  }
  return response.json();
}

export async function postJson<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${getToken()}`,
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw Object.assign(new Error(body.error || "API error"), {
      status: response.status,
      body,
    });
  }
  return response.json();
}

export async function fetchState(): Promise<StatePayload> {
  return fetchJson<StatePayload>("/state");
}

export async function fetchTimeline(day: string): Promise<TimelinePayload> {
  return fetchJson<TimelinePayload>(`/timeline?day=${day}`);
}

export async function fetchConfig(): Promise<ConfigPayload> {
  return fetchJson<ConfigPayload>("/config");
}

export async function fetchSensors(): Promise<{ entities: string[] }> {
  return fetchJson<{ entities: string[] }>("/sensors");
}

export interface PostRulesBody {
  room: string;
  rule: number;
  fields: Record<string, unknown>;
  config_version: number;
}

export async function postRules(
  room: string,
  ruleIndex: number,
  fields: Record<string, unknown>,
  configVersion: number
): Promise<{ config_version: number }> {
  return postJson<{ config_version: number }>("/rules", {
    room,
    rule: ruleIndex,
    fields,
    config_version: configVersion,
  });
}

export async function postConfig(
  config: Record<string, unknown>,
  configVersion: number
): Promise<{ config_version: number }> {
  return postJson<{ config_version: number }>("/config", {
    config,
    config_version: configVersion,
  });
}
