// End-to-end smoke test against the live stack: one judge-mode incident,
// asserting each stage of the dispatch pipeline. Never touches 108.
// Usage: node scripts/e2e.mjs [https://site]
const BASE = process.argv[2] ?? "https://d25i0i5c2snk7t.cloudfront.net";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const j = async (path, init = {}) => {
  const r = await fetch(`${BASE}/api${path}`, { ...init, headers: { "content-type": "application/json", ...(init.headers ?? {}) } });
  const body = await r.json();
  if (!r.ok) throw new Error(`${path} → ${r.status} ${body.message}`);
  return body;
};
const t0 = Date.now();
const since = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`;
const inc = await j("/demo/incidents", { method: "POST", body: JSON.stringify({}) });
const H = { "x-incident-token": inc.token };
console.log(`incident ${inc.incidentId} at ${inc.place}`);
const seen = new Set();
const want = ["sos", "ranked", "offered", "accepted", "backup_accepted", "arrived"];
let view;
for (let i = 0; i < 90 && !want.every((w) => seen.has(w)); i++) {
  await sleep(2000);
  view = await j(`/incidents/${inc.incidentId}`, { headers: H });
  for (const e of view.events) if (!seen.has(e.type)) { seen.add(e.type); console.log(`  ${since().padStart(6)}  ${e.type}`); }
  if (seen.has("accepted") && !seen.has("cpr_started")) {
    await j(`/incidents/${inc.incidentId}/events`, { method: "POST", headers: H, body: JSON.stringify({ type: "patient", conscious: false, breathing: false }) });
    await j(`/incidents/${inc.incidentId}/events`, { method: "POST", headers: H, body: JSON.stringify({ type: "cpr_started" }) });
    seen.add("cpr_started");
  }
}
const missing = want.filter((w) => !seen.has(w));
await j(`/incidents/${inc.incidentId}/close`, { method: "POST", headers: H, body: JSON.stringify({ outcome: "handed_to_ambulance", cprStats: { durationS: 75, compressions: 0, medianRate: 0, inBandPct: 0, handsOffS: 0, switches: 0 } }) });
for (let i = 0; i < 20; i++) {
  await sleep(2000);
  view = await j(`/incidents/${inc.incidentId}`, { headers: H });
  if (view.status === "closed" && view.handover) break;
}
console.log(`\nhandover (${since()}):\n${view.handover}\n`);
const fails = [];
if (missing.length) fails.push(`missing stages: ${missing.join(", ")}`);
if (view.status !== "closed") fails.push(`status ${view.status}, expected closed`);
if (!view.handover) fails.push("no handover note");
if (/no cpr|cpr was not|without cpr/i.test(view.handover ?? "")) fails.push("handover wrongly says no CPR was given");
if (!/[ऀ-ॿ]/.test(view.handover ?? "")) fails.push("handover has no Hindi");
console.log(fails.length ? `FAIL\n- ${fails.join("\n- ")}` : `PASS: full pipeline in ${since()}`);
process.exit(fails.length ? 1 : 0);
