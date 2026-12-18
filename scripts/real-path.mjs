// Tests the real (non-demo) SOS path against the live stack, where no volunteer
// is on duty near the spot: the state machine must rank nobody, widen, report
// "no volunteers", still produce a handover after the bystander closes, and
// never send an offer. Then checks that a fourth SOS from one connection
// within 10 minutes is refused (prank protection).
// Run only where you know no real volunteer is on duty nearby.
// Usage: node scripts/real-path.mjs [baseUrl]
const BASE = process.argv[2] ?? "https://d25i0i5c2snk7t.cloudfront.net";
const AT = { lat: 23.2599, lng: 69.6693 }; // Bhuj, Kutch: far from every test volunteer
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(path, { body, token } = {}) {
  const r = await fetch(`${BASE}/api${path}`, {
    method: body ? "POST" : "GET",
    headers: { "content-type": "application/json", ...(token ? { "x-incident-token": token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  return { status: r.status, data };
}

function check(ok, msg) {
  console.log(`${ok ? "ok  " : "FAIL"} ${msg}`);
  if (!ok) process.exitCode = 1;
}

const t0 = Date.now();
const first = await call("/incidents", { body: { ...AT, accuracy: 12, lang: "en" } });
check(first.status === 200, `real SOS accepted (${first.status})`);
const { incidentId, token } = first.data;

let view;
for (let i = 0; i < 40; i++) {
  view = (await call(`/incidents/${incidentId}`, { token })).data;
  if (view.status === "no_volunteers") break;
  await sleep(1000);
}
const types = view.events.map((e) => e.type);
check(view.status === "no_volunteers", `no volunteers reported in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
check(types.includes("ranked") && types.includes("widened"), "ranked, then widened the search");
check(!types.includes("offered"), "nobody was offered anything");

await call(`/incidents/${incidentId}/events`, { token, body: { type: "patient", conscious: false, breathing: false } });
await call(`/incidents/${incidentId}/events`, { token, body: { type: "cpr_started" } });
await sleep(1500);
await call(`/incidents/${incidentId}/close`, { token, body: { outcome: "handed_to_ambulance", cprStats: { durationS: 90, compressions: 0 } } });
for (let i = 0; i < 30; i++) {
  view = (await call(`/incidents/${incidentId}`, { token })).data;
  if (view.status === "closed" && view.handover) break;
  await sleep(1000);
}
check(view.status === "closed" && !!view.handover, "closed with a handover note");
check(!/no cpr/i.test(view.handover ?? ""), "handover does not claim there was no CPR");
console.log(`\n${view.handover}\n`);

// Prank protection: SOS 2 and 3 pass, SOS 4 within ten minutes is refused.
const more = [];
for (let i = 0; i < 3; i++) more.push(await call("/incidents", { body: { ...AT, accuracy: 12, lang: "en" } }));
// Other tests from this connection in the last 10 minutes count too, so check the total.
const accepted = 1 + more.filter((m) => m.status === 200).length;
const refused = more.find((m) => m.status === 429);
check(accepted <= 3 && !!refused, `at most 3 SOS per connection per 10 min: ${accepted} accepted, then refused (${refused?.status}: ${refused?.data.error ?? ""})`);
// Close the extra ones at once: the bystander ending it during dispatch must not break anything.
for (const m of more.filter((x) => x.status === 200)) {
  await call(`/incidents/${m.data.incidentId}/close`, { token: m.data.token, body: { outcome: "stopped" } });
}
await sleep(12000);
for (const m of more.filter((x) => x.status === 200)) {
  const v = (await call(`/incidents/${m.data.incidentId}`, { token: m.data.token })).data;
  check(v.status === "closed", `incident closed early during dispatch ends cleanly (${v.status})`);
}
console.log(process.exitCode ? "\nFAILED" : "\nPASS: real path");
