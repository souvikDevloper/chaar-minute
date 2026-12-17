// Thin fetch wrapper for the Chaar Minute HTTP API (served at /api on the same origin).
import { idToken } from "./auth";

export interface Config {
  region: string;
  mapStyle: string;
  mapStyleLight: string;
  vapidPublic: string;
  userPoolId: string;
  userPoolClientId: string;
}

export interface Point { lat: number; lng: number }
export interface Responder { volunteerId: string; name: string; acceptedAt: string; etaS: number; arrivedAt?: string; role: "primary" | "backup"; route?: [number, number][] }

/** Whoever has arrived, else whoever will arrive soonest (same rule as the server). */
export function bestResponder(rs: Responder[], nowMs = Date.now()): Responder | undefined {
  const arrived = rs.filter((r) => r.arrivedAt).sort((a, b) => Date.parse(a.arrivedAt!) - Date.parse(b.arrivedAt!));
  if (arrived.length) return arrived[0];
  const left = (r: Responder) => r.etaS - (nowMs - Date.parse(r.acceptedAt)) / 1000;
  return [...rs].sort((a, b) => left(a) - left(b))[0];
}
export interface IncidentEvent { type: string; at: string; [k: string]: unknown }
export interface CprStats { durationS: number; compressions: number; medianRate: number; inBandPct: number; handsOffS: number; switches: number }
export interface IncidentView {
  incidentId: string;
  status: "dispatching" | "accepted" | "on_scene" | "closed" | "no_volunteers";
  place?: string;
  demo?: boolean;
  createdAt: string;
  firstCompressionAt?: string;
  closedAt?: string;
  patient?: { conscious?: boolean; breathing?: boolean };
  responders: Responder[];
  handover?: string;
  cprStats?: CprStats;
  location?: Point;
  events: IncidentEvent[];
}
export interface NewIncident { incidentId: string; place?: string; token: string; voiceToken: string; location?: Point; volunteers?: { name: string; base: Point; certified: boolean }[] }

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

export async function api<T>(path: string, init: { method?: string; body?: unknown; token?: string; auth?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (init.body !== undefined) headers["content-type"] = "application/json";
  if (init.token) headers["x-incident-token"] = init.token;
  if (init.auth !== false) {
    const t = await idToken().catch(() => undefined);
    if (t) headers.authorization = `Bearer ${t}`;
  }
  const r = await fetch(`/api${path}`, { method: init.method ?? (init.body !== undefined ? "POST" : "GET"), headers, body: init.body !== undefined ? JSON.stringify(init.body) : undefined });
  const text = await r.text();
  let data: Record<string, unknown> = {};
  try { data = text ? JSON.parse(text) : {}; } catch { /* an HTML error page from the edge */ }
  if (!r.ok) throw new ApiError(r.status, String(data.error ?? data.message ?? `Server error (${r.status})`));
  return data as T;
}

let cfg: Promise<Config> | undefined;
export const config = () => (cfg ??= api<Config>("/config", { auth: false }));

/** Remember the bystander's incident so a reload does not lose it. */
export const session = {
  save(n: NewIncident) { sessionStorage.setItem("cm-incident", JSON.stringify({ ...n, savedAt: Date.now() })); },
  load(): (NewIncident & { savedAt: number }) | undefined {
    try {
      const v = JSON.parse(sessionStorage.getItem("cm-incident") ?? "null");
      return v && Date.now() - v.savedAt < 2 * 3600_000 ? v : undefined;
    } catch { return undefined; }
  },
  clear() { sessionStorage.removeItem("cm-incident"); },
};
