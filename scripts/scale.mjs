// E5 scale test against the live stack.
//   1. Seeds 1,000 inert volunteers into the on-duty index around central
//      Kolkata (so every ranking query has to read and filter them).
//   2. Starts 100 judge-mode emergencies within ~10 seconds, each with its own
//      six simulated volunteers, through the real API, state machine, Amazon
//      Location, IoT Core and Nova handover.
//   3. Closes each one once a volunteer arrives and measures every stage.
//   4. Deletes the seeded volunteers.
// The per-connection rate limit is skipped with a key derived from the token
// secret (LOAD_KEY), which the script never prints.
// Usage: LOAD_KEY=... node scripts/scale.mjs [incidents=100] [volunteers=1000]
import { createRequire } from "node:module";
const require = createRequire(new URL("../backend/package.json", import.meta.url));
const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const { DynamoDBDocumentClient, BatchWriteCommand } = require("@aws-sdk/lib-dynamodb");

const BASE = process.env.BASE ?? "https://d25i0i5c2snk7t.cloudfront.net";
const TABLE = process.env.TABLE;
const N = Number(process.argv[2] ?? 100);
const V = Number(process.argv[3] ?? 1000);
const KEY = process.env.LOAD_KEY;
if (!TABLE || !KEY) throw new Error("set TABLE and LOAD_KEY");
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region: "ap-south-1" }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CENTER = { lat: 22.5550, lng: 88.3480 };
const jitter = (km) => ({ lat: CENTER.lat + ((Math.random() - 0.5) * 2 * km) / 111, lng: CENTER.lng + ((Math.random() - 0.5) * 2 * km) / 103 });

// Same geohash as backend/src/lib/geo.ts (precision 5).
function geohash(p, precision = 5) {
  const B = "0123456789bcdefghjkmnpqrstuvwxyz";
  let latLo = -90, latHi = 90, lngLo = -180, lngHi = 180, hash = "", bit = 0, ch = 0, even = true;
  while (hash.length < precision) {
    if (even) { const m = (lngLo + lngHi) / 2; if (p.lng >= m) { ch = (ch << 1) | 1; lngLo = m; } else { ch <<= 1; lngHi = m; } }
    else { const m = (latLo + latHi) / 2; if (p.lat >= m) { ch = (ch << 1) | 1; latLo = m; } else { ch <<= 1; latHi = m; } }
    even = !even;
    if (++bit === 5) { hash += B[ch]; bit = 0; ch = 0; }
  }
  return hash;
}

async function batch(items, del = false) {
  for (let i = 0; i < items.length; i += 25) {
    const req = items.slice(i, i + 25).map((it) => (del ? { DeleteRequest: { Key: { PK: it.PK, SK: it.SK } } } : { PutRequest: { Item: it } }));
    let left = { [TABLE]: req };
    for (let k = 0; k < 8 && Object.keys(left).length; k++) {
      const r = await ddb.send(new BatchWriteCommand({ RequestItems: left }));
      left = r.UnprocessedItems ?? {};
      if (Object.keys(left).length) await sleep(200 * (k + 1));
    }
  }
}

async function call(path, { body, token, load } = {}) {
  const t = Date.now();
  const r = await fetch(`${BASE}/api${path}`, {
    method: body ? "POST" : "GET",
    headers: { "content-type": "application/json", ...(token ? { "x-incident-token": token } : {}), ...(load ? { "x-load-test": KEY } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, ms: Date.now() - t, data: await r.json().catch(() => ({})) };
}

const pct = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] : NaN; };
const summary = (name, xs, unit = "") => console.log(`${name.padEnd(34)} n=${String(xs.length).padStart(3)}  p50 ${pct(xs, 50)}${unit}  p95 ${pct(xs, 95)}${unit}  max ${Math.max(...xs)}${unit}`);

// 1. seed
const run = Date.now().toString(36);
const seeded = Array.from({ length: V }, (_, i) => {
  const base = jitter(4);
  const id = `load-${run}-${i}`;
  return { PK: `VOL#${id}`, SK: "PROFILE", volunteerId: id, name: `Load ${i}`, onDuty: true, base, certified: i % 3 === 0, isBot: true, demoIncidentId: "scale-pool", GSI1PK: `DUTY#${geohash(base)}`, GSI1SK: id, createdAt: new Date().toISOString(), ttl: Math.floor(Date.now() / 1000) + 86400 };
});
console.log(`seeding ${V} volunteers across ${new Set(seeded.map((v) => v.GSI1PK)).size} geohash cells…`);
await batch(seeded);

// 2. fire
console.log(`starting ${N} emergencies…`);
const t0 = Date.now();
const created = await Promise.all(Array.from({ length: N }, async (_, i) => {
  await sleep(Math.random() * 10_000);
  const r = await call("/demo/incidents", { body: { ...jitter(2.5), lang: i % 2 ? "en" : "hi" }, load: true });
  return { ...r, startedAt: Date.now() };
}));
const ok = created.filter((c) => c.status === 200);
console.log(`created ${ok.length}/${N} (statuses: ${[...new Set(created.map((c) => c.status))].join(",")}) in ${((Date.now() - t0) / 1000).toFixed(1)} s`);

// 3. follow each to the end
const results = await Promise.all(ok.map(async (c) => {
  const { incidentId, token } = c.data;
  const out = { incidentId, createMs: c.ms };
  const end = Date.now() + 240_000;
  let closed = false;
  await sleep(4000 + Math.random() * 2000);
  while (Date.now() < end) {
    const v = (await call(`/incidents/${incidentId}`, { token })).data;
    const ev = (t) => v.events?.find((e) => e.type === t);
    if (ev("ranked")) out.rankMs = ev("ranked").ms;
    if (ev("accepted")) out.acceptS = ev("accepted").secondsFromSos;
    if (ev("arrived")) out.arriveS = ev("arrived").secondsFromSos;
    out.backup = !!ev("backup_accepted");
    if (ev("arrived") && !closed) {
      closed = true;
      await call(`/incidents/${incidentId}/close`, { token, body: { outcome: "handed_to_ambulance", cprStats: { durationS: 60, compressions: 0 } } });
      out.closeAt = Date.now();
    }
    if (v.handover) {
      out.handoverS = Math.round((Date.now() - out.closeAt) / 1000);
      out.template = /^SOS at /.test(v.handover); // the template, used when Nova failed or was throttled
      out.routes = v.responders.filter((r) => r.route?.length).length;
      out.status = v.status;
      break;
    }
    await sleep(4000);
  }
  return out;
}));

// 4. clean up
await batch(seeded, true);

console.log(`\nE5 scale test, ${new Date().toISOString()}: ${V} on-duty volunteers in the index, ${N} emergencies started within 10 s\n`);
summary("API: create incident (ms)", results.map((r) => r.createMs), " ms");
summary("Ranking by walking time (ms)", results.filter((r) => r.rankMs).map((r) => r.rankMs), " ms");
summary("SOS → volunteer accepts (s)", results.filter((r) => r.acceptS).map((r) => r.acceptS), " s");
summary("SOS → volunteer arrives (s)", results.filter((r) => r.arriveS).map((r) => r.arriveS), " s");
summary("Close → handover note (s)", results.filter((r) => r.handoverS !== undefined).map((r) => r.handoverS), " s");
const done = results.filter((r) => r.status === "closed" && r.handoverS !== undefined);
console.log(`\ncompleted end to end: ${done.length}/${N}`);
console.log(`backup joined:        ${results.filter((r) => r.backup).length}/${N}`);
console.log(`walking routes drawn: ${results.reduce((n, r) => n + (r.routes ?? 0), 0)} (on ${results.filter((r) => r.routes).length} incidents)`);
console.log(`handover by Nova:     ${done.filter((r) => !r.template).length}, by template fallback: ${done.filter((r) => r.template).length}`);
const failed = results.filter((r) => !(r.status === "closed" && r.handoverS !== undefined));
if (failed.length) console.log("incomplete:", failed.map((r) => `${r.incidentId}(${JSON.stringify(r)})`).join("\n"));
