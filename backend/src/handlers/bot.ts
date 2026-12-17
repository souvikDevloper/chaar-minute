// Simulated volunteers for Judge mode. They go through exactly the same
// state machine as real people: one ignores the offer (so the 20 s timeout
// fires), one declines, one accepts and walks the real Amazon Location route
// at 8x speed, then "arrives" and does labelled, simulated CPR.
import { getIncident, getVolunteer, getOffer } from "../lib/db.js";
import { acceptOffer, markArrived } from "./api.js";
import { setOfferStatus, addEvent, listOffers } from "../lib/db.js";
import { publish, publishEvent, topics } from "../lib/iot.js";
import { taskFailure, walkPath } from "../lib/aws.js";
import { haversine, type Point } from "../lib/geo.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const SPEEDUP = 8;

interface In {
  incidentId: string;
  volunteerId: string;
  taskToken: string;
}

export async function handle(e: In) {
  const v = (await getVolunteer(e.volunteerId)) as (Awaited<ReturnType<typeof getVolunteer>> & { botBehaviour?: string; botDelayS?: number }) | undefined;
  const inc = await getIncident(e.incidentId);
  if (!v?.isBot || !inc?.demo) return;
  const behaviour = v.botBehaviour ?? "ignore";
  if (behaviour === "ignore") return; // the wave's 20 s timeout will fire

  await sleep(behaviour === "decline" ? 4000 : (v.botDelayS ?? 6.5) * 1000);
  const offer = await getOffer(e.incidentId, e.volunteerId);
  // "superseded" = someone else accepted first; an accepting bot still joins as backup.
  if (offer?.status !== "offered" && !(behaviour === "accept" && offer?.status === "superseded")) return;

  if (behaviour === "decline") {
    await setOfferStatus(e.incidentId, e.volunteerId, "declined").catch(() => undefined);
    await addEvent(e.incidentId, "declined", { name: v.name });
    await publishEvent(e.incidentId, "declined", { name: v.name });
    const wave = (await listOffers(e.incidentId)).filter((o) => o.wave === offer.wave);
    if (wave.every((o) => o.status === "declined")) await taskFailure(e.taskToken, "AllDeclined");
    return;
  }

  const res = await acceptOffer(inc, e.taskToken, v, v.base).catch(() => undefined);
  if (!res) return;
  await walk(e.incidentId, v.name, v.base!, inc.location, res.route);
  const fresh = await getIncident(e.incidentId);
  if (!fresh) return;
  await markArrived(fresh, v.volunteerId).catch(() => undefined);
  if (res.role === "primary") await simulatedCpr(e.incidentId, v.name);
}

async function walk(incidentId: string, name: string, from: Point, to: Point, known?: [number, number][]) {
  let coords: [number, number][] = known ?? [];
  let seconds = haversine(from, to) / 1.3;
  try {
    const p = await walkPath(from, to); // full geometry and time (the stored route is thinned)
    if (p.coords.length > 1) { coords = p.coords; seconds = p.s; }
  } catch { /* stored route or straight line */ }
  if (coords.length < 2) coords = [[from.lng, from.lat], [to.lng, to.lat]];
  const simS = Math.min(45, Math.max(12, seconds / SPEEDUP));
  const steps = Math.round(simS);
  for (let i = 0; i <= steps; i++) {
    const [lng, lat] = along(coords, i / steps);
    const remaining = Math.round(seconds * (1 - i / steps));
    await publish(topics.pos(incidentId), { name, lat, lng, etaS: remaining, simulated: true, at: new Date().toISOString() });
    await sleep(1000);
  }
}

function along(coords: [number, number][], f: number): [number, number] {
  const seg: number[] = [];
  let total = 0;
  for (let i = 1; i < coords.length; i++) {
    const d = haversine({ lat: coords[i - 1][1], lng: coords[i - 1][0] }, { lat: coords[i][1], lng: coords[i][0] });
    seg.push(d);
    total += d;
  }
  let target = f * total;
  for (let i = 0; i < seg.length; i++) {
    if (target <= seg[i] || i === seg.length - 1) {
      const t = seg[i] ? Math.min(1, target / seg[i]) : 1;
      const [a, b] = [coords[i], coords[i + 1]];
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
    target -= seg[i];
  }
  return coords[coords.length - 1];
}

/** 30 s of labelled, simulated compressions so the incident room has a trace
 *  in Judge mode even when the judge is on a laptop. */
async function simulatedCpr(incidentId: string, name: string) {
  const inc = await getIncident(incidentId);
  if (inc && !inc.firstCompressionAt) {
    await publishEvent(incidentId, "note", { by: name, text: "Simulated volunteer takes over compressions" });
  }
  for (let i = 0; i < 30; i++) {
    const rate = Math.round(108 + Math.sin(i / 3) * 6 + (Math.random() - 0.5) * 4);
    await publish(topics.cpr(incidentId), { by: name, rate, depthCm: 5.2, simulated: true, at: new Date().toISOString() });
    await sleep(1000);
  }
}
