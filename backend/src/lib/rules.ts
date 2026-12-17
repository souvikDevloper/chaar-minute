// Small decisions that must never be wrong, kept pure so they are unit-tested:
// who may be asked, when a responder is overdue, which responder to show, and
// whose connection a request came from.
import type { Incident, Volunteer } from "./db.js";

/** A volunteer with no push subscription is reachable only while the app is open. */
export const SEEN_WINDOW_MS = 2 * 60_000;
/** Going on duty lasts 12 hours, so nobody is sent from a city they have left. */
export const DUTY_HOURS = 12;

/** May this volunteer be asked to go to this incident?
 *  - Judge-mode incidents only ever reach their own simulated volunteers, plus
 *    the one real volunteer who asked for a drill. Never anyone else.
 *  - Real incidents never reach simulated volunteers, and only reach people
 *    who are on duty, have a base, and can actually be alerted. */
export function eligible(v: Volunteer, inc: Pick<Incident, "incidentId" | "demo" | "drillVolunteerId">, nowMs = Date.now()): boolean {
  if (inc.demo) {
    if (v.isBot) return v.demoIncidentId === inc.incidentId;
    return !!inc.drillVolunteerId && v.volunteerId === inc.drillVolunteerId && !!v.base;
  }
  if (v.isBot) return false;
  if (!v.onDuty || !v.base) return false;
  if (v.dutyUntil && Date.parse(v.dutyUntil) < nowMs) return false;
  const seen = v.lastSeenAt ? nowMs - Date.parse(v.lastSeenAt) < SEEN_WINDOW_MS : false;
  return !!v.push || seen;
}

/** How long to wait for "I'm here" before asking more people: 1.6x the walk
 *  plus 90 s, never less than 4 minutes or more than 20. */
export function arrivalWindowS(etaS: number): number {
  return Math.min(1200, Math.max(240, Math.round(etaS * 1.6 + 90)));
}

type R = Incident["responders"][number];

/** The responder the bystander should see: whoever has arrived, otherwise
 *  whoever will arrive soonest (a re-dispatched neighbour may beat the first). */
export function bestResponder(rs: R[], nowMs = Date.now()): R | undefined {
  const arrived = rs.filter((r) => r.arrivedAt).sort((a, b) => Date.parse(a.arrivedAt!) - Date.parse(b.arrivedAt!));
  if (arrived.length) return arrived[0];
  const left = (r: R) => r.etaS - (nowMs - Date.parse(r.acceptedAt)) / 1000;
  return [...rs].sort((a, b) => left(a) - left(b))[0];
}

/** The viewer's IP behind CloudFront. CloudFront-Viewer-Address is set by
 *  CloudFront itself ("ip:port") and cannot be spoofed. Without it: CloudFront
 *  appends the viewer to X-Forwarded-For and the edge address follows, so the
 *  second-to-last entry is the viewer; anything a client put earlier is ignored. */
export function clientIp(headers: Record<string, string | undefined>, sourceIp?: string): string {
  const va = headers["cloudfront-viewer-address"];
  if (va) return va.slice(0, va.lastIndexOf(":")).replace(/^\[|\]$/g, "") || va;
  const parts = (headers["x-forwarded-for"] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (parts.length >= 2) return parts[parts.length - 2];
  return parts[0] ?? sourceIp ?? "unknown";
}
