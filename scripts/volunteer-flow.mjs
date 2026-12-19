// The real volunteer path on the live stack, with two signed-in test
// volunteers (Cognito accounts, credentials in .env.test-volunteers, which
// git ignores). Nothing here is simulated:
//   A. Real SOS. Both volunteers are on duty near the spot, alerts off, app
//      open. Both get the offer; the one who isn't a responder cannot see the
//      location (Cedar). Priya accepts (primary, walking route), Arjun joins
//      as backup. Priya arrives → on scene, no more waves. Bystander closes →
//      handover. After close, the location is gone even for Priya.
//   B. Drill. Priya starts a test alert; it reaches her and nobody else,
//      even though Arjun is on duty right next to it.
// The spot is in Bhuj, far from any real volunteer, unless PATIENT="lat,lng"
// (and PLACE="label") moves it, to prove nothing depends on one city. 108 is never dialled
// (the server cannot dial). Both go off duty at the end.
// Usage: node scripts/volunteer-flow.mjs [baseUrl]
import { readFileSync } from "node:fs";

const BASE = process.argv[2] ?? "https://d25i0i5c2snk7t.cloudfront.net";
const env = Object.fromEntries(readFileSync(new URL("../.env.test-volunteers", import.meta.url), "utf8").split(/\r?\n/).filter(Boolean).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const [plat, plng] = (process.env.PATIENT ?? "23.2599,69.6693").split(",").map(Number);
const PATIENT = { lat: plat, lng: plng };
const PLACE = process.env.PLACE ?? "Bhuj";
const off = (p, north, east) => ({ lat: p.lat + north / 111320, lng: p.lng + east / (111320 * Math.cos((p.lat * Math.PI) / 180)) });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const secs = () => ((Date.now() - t0) / 1000).toFixed(1).padStart(5);
let failed = 0;
function check(ok, msg) { console.log(`${secs()}s ${ok ? "ok  " : "FAIL"} ${msg}`); if (!ok) failed++; }

async function signIn(email, password) {
  const r = await fetch("https://cognito-idp.ap-south-1.amazonaws.com/", {
    method: "POST",
    headers: { "content-type": "application/x-amz-json-1.1", "x-amz-target": "AWSCognitoIdentityProviderService.InitiateAuth" },
    body: JSON.stringify({ AuthFlow: "USER_PASSWORD_AUTH", ClientId: env.COGNITO_CLIENT_ID, AuthParameters: { USERNAME: email, PASSWORD: password } }),
  });
  const d = await r.json();
  if (!r.ok) throw new Error(`sign-in failed: ${d.__type}`);
  return d.AuthenticationResult.IdToken;
}

async function call(path, { method, body, jwt, token } = {}) {
  const r = await fetch(`${BASE}/api${path}`, {
    method: method ?? (body ? "POST" : "GET"),
    headers: { "content-type": "application/json", ...(jwt ? { authorization: `Bearer ${jwt}` } : {}), ...(token ? { "x-incident-token": token } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}

async function waitFor(fn, ms, every = 1000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(every); }
  return undefined;
}

const priya = { jwt: await signIn(env.VOL1_EMAIL, env.VOL1_PASSWORD), name: env.VOL1_NAME, base: off(PATIENT, 350, 40) };
const arjun = { jwt: await signIn(env.VOL2_EMAIL, env.VOL2_PASSWORD), name: env.VOL2_NAME, base: off(PATIENT, -420, -380) };
check(true, "both test volunteers signed in with Cognito");

try {
  for (const v of [priya, arjun]) {
    const r = await call("/me", { method: "PUT", jwt: v.jwt, body: { name: v.name, base: v.base, baseLabel: `Test base, ${PLACE}`, onDuty: true } });
    const hrs = r.data.dutyUntil ? (Date.parse(r.data.dutyUntil) - Date.now()) / 3600_000 : 0;
    check(r.status === 200 && r.data.onDuty && hrs > 11.9 && hrs <= 12, `${v.name} on duty for ${hrs.toFixed(1)} h, alerts off`);
  }

  // ------------------------------------------------------------ A. real SOS
  console.log("\nA. Real SOS");
  const sos = await call("/incidents", { body: { ...PATIENT, accuracy: 10, lang: "hi" } });
  check(sos.status === 200, `SOS (${sos.status} ${sos.data.error ?? ""})`);
  const { incidentId, token } = sos.data;

  const [po, ao] = await Promise.all([priya, arjun].map((v) => waitFor(async () => (await call("/me/offer", { jwt: v.jwt })).data.offer, 25_000)));
  check(po?.incidentId === incidentId, `Priya alerted: ${po ? `${po.distanceM} m, ${Math.ceil(po.etaS / 60)} min walk, ${po.place}` : "no offer"}`);
  check(ao?.incidentId === incidentId, `Arjun alerted: ${ao ? `${ao.distanceM} m, ${Math.ceil(ao.etaS / 60)} min walk` : "no offer"}`);

  const peek = await call(`/incidents/${incidentId}`, { jwt: arjun.jwt });
  check(peek.status === 403, `before accepting, Arjun cannot see the patient's location (${peek.status}, Cedar)`);

  const acc = await call(`/incidents/${incidentId}/respond`, { jwt: priya.jwt, body: { decision: "accept", ...priya.base } });
  check(acc.status === 200 && acc.data.role === "primary", `Priya accepts: ${acc.data.role ?? acc.data.error}`);
  check((acc.data.route?.length ?? 0) > 1, `walking route from Amazon Location: ${acc.data.route?.length ?? 0} points`);

  await call(`/incidents/${incidentId}/events`, { token, body: { type: "patient", conscious: false, breathing: false } });
  await call(`/incidents/${incidentId}/events`, { token, body: { type: "cpr_started" } });
  const seen = await call(`/incidents/${incidentId}`, { jwt: priya.jwt });
  check(seen.status === 200 && !!seen.data.location, "after accepting, Priya can see the location");
  check(seen.data.patient?.breathing === false && !!seen.data.firstCompressionAt, "Priya sees: not breathing, CPR started");

  // The race: Arjun joins as backup in the same instant Priya arrives (and
  // she taps "I've arrived" twice, as the auto-arrival and the button can).
  // Every change must survive.
  const [back, arr, arr2] = await Promise.all([
    call(`/incidents/${incidentId}/respond`, { jwt: arjun.jwt, body: { decision: "accept", ...arjun.base } }),
    call(`/incidents/${incidentId}/arrived`, { jwt: priya.jwt, body: {} }),
    call(`/incidents/${incidentId}/arrived`, { jwt: priya.jwt, body: {} }),
  ]);
  check(back.status === 200 && back.data.role === "backup", `Arjun joins as ${back.data.role ?? back.data.error}, at the same instant Priya arrives (${arr.status}, ${arr2.status})`);
  const view = await call(`/incidents/${incidentId}`, { token });
  const pr = view.data.responders?.find((r) => /Priya/.test(r.name));
  const ar = view.data.responders?.find((r) => /Arjun/.test(r.name));
  check(!!pr?.arrivedAt && !!ar && !ar.arrivedAt, "both kept: Priya arrived, Arjun on the way");
  check((pr?.route?.length ?? 0) > 1 && (ar?.route?.length ?? 0) > 1, `both walking routes stored (${pr?.route?.length ?? 0} and ${ar?.route?.length ?? 0} points)`);
  check(view.data.events.filter((e) => e.type === "arrived").length === 1, "arrival logged once despite the double tap");
  const onScene = await waitFor(async () => { const v = (await call(`/incidents/${incidentId}`, { token })).data; return v.status === "on_scene" && v; }, 10_000);
  check(!!onScene, "status on scene");
  const offersBefore = (onScene?.events ?? []).filter((e) => e.type === "offered").length;

  await sleep(4000);
  const close = await call(`/incidents/${incidentId}/close`, { token, body: { outcome: "handed_to_ambulance", cprStats: { durationS: 70, compressions: 0 } } });
  check(close.status === 200, "bystander: ambulance here");
  const done = await waitFor(async () => { const v = (await call(`/incidents/${incidentId}`, { token })).data; return v.handover && v; }, 30_000);
  check(!!done?.handover, "handover note written");
  check((done?.events ?? []).filter((e) => e.type === "offered").length === offersBefore, "no new alerts went out after Priya arrived");
  // Names stay out of the note; the time the first trained responder reached the patient goes in.
  const arrivedAt = done?.responders?.find((r) => r.arrivedAt)?.arrivedAt;
  const hhmm = arrivedAt ? new Date(arrivedAt).toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" }).replace(/^0/, "") : "?";
  check(!!arrivedAt && (done?.handover ?? "").includes(hhmm) && !/Priya|Arjun/.test(done?.handover ?? ""), `handover has the arrival time (${hhmm} IST) and no volunteer names`);
  console.log(`\n${done?.handover}\n`);
  const after = await call(`/incidents/${incidentId}`, { jwt: priya.jwt });
  check(after.status === 200 && !after.data.location, "after close, Priya keeps the record but not the location");

  // ------------------------------------------------------------ certificate upload limits
  const cert = await call("/me/certificate", { jwt: arjun.jwt, body: { contentType: "image/png" } });
  const big = new FormData();
  Object.entries(cert.data.fields ?? {}).forEach(([k, v]) => big.append(k, v));
  big.append("file", new Blob([new Uint8Array(11 * 1024 * 1024)], { type: "image/png" }));
  const bigUp = await fetch(cert.data.url, { method: "POST", body: big });
  check(cert.status === 200 && bigUp.status === 400, `certificate upload over 10 MB refused by S3 (${bigUp.status})`);
  const wrong = new FormData();
  Object.entries(cert.data.fields ?? {}).forEach(([k, v]) => wrong.append(k, k === "Content-Type" ? "text/html" : v));
  wrong.append("file", new Blob(["<h1>x</h1>"], { type: "text/html" }));
  const wrongUp = await fetch(cert.data.url, { method: "POST", body: wrong });
  check(wrongUp.status === 403, `upload with a different content type refused (${wrongUp.status})`);

  // ------------------------------------------------------------ B. drill
  console.log("B. Volunteer drill");
  await call("/me", { method: "PUT", jwt: arjun.jwt, body: { base: off(priya.base, 120, 120), onDuty: true } }); // right next to the drill
  const drill = await call("/me/drill", { jwt: priya.jwt, body: { ...priya.base, lang: "en" } });
  check(drill.status === 200, `Priya starts a test alert (${drill.status} ${drill.data.error ?? ""}) at ${drill.data.place}`);
  const d = drill.data.incidentId;
  const dOffer = await waitFor(async () => { const o = (await call("/me/offer", { jwt: priya.jwt })).data.offer; return o?.incidentId === d && o; }, 25_000);
  check(!!dOffer, `the test alert reaches Priya: ${dOffer ? `${dOffer.distanceM} m` : "nothing"}`);
  const dAcc = await call(`/incidents/${d}/respond`, { jwt: priya.jwt, body: { decision: "accept", ...priya.base } });
  check(dAcc.data.role === "primary" && (dAcc.data.route?.length ?? 0) > 1, `Priya accepts the drill: ${dAcc.data.role}, route ${dAcc.data.route?.length ?? 0} points`);
  const dArr = await call(`/incidents/${d}/arrived`, { jwt: priya.jwt, body: {} });
  check(dArr.status === 200, `Priya arrives at the drill (${dArr.status} ${dArr.data.error ?? ""})`);
  const dClose = await call(`/incidents/${d}/close`, { jwt: priya.jwt, body: { outcome: "handed_to_ambulance", cprStats: { durationS: 40, compressions: 0 } } });
  check(dClose.status === 200, "Priya ends the drill from her phone");
  const arjunOffers = (await call("/me/offer", { jwt: arjun.jwt })).data.offer;
  const dView = await waitFor(async () => { const v = (await call(`/incidents/${d}`, { token: drill.data.token })).data; return v.status === "closed" && v; }, 30_000);
  const offeredNames = (dView?.events ?? []).filter((e) => e.type === "offered").flatMap((e) => e.to.map((x) => x.name));
  check(!arjunOffers && !offeredNames.some((n) => /Arjun/.test(n)), `Arjun, on duty 170 m away, was never alerted (offered: ${offeredNames.join(", ")})`);
  check(dView?.status === "closed", `drill closed (${dView?.status ?? "still " + ((await call(`/incidents/${d}`, { token: drill.data.token })).data.status)})`);

  const stranger = await call(`/incidents/${d}/close`, { body: { outcome: "stopped" } });
  check(stranger.status === 403 || stranger.data.already === true, `closing someone's incident without a token is refused (${stranger.status})`);
} finally {
  for (const v of [priya, arjun]) await call("/me", { method: "PUT", jwt: v.jwt, body: { onDuty: false } });
  console.log(`${secs()}s both test volunteers off duty`);
}
console.log(failed ? `\nFAILED: ${failed}` : "\nPASS: real volunteer flow and drill");
process.exitCode = failed ? 1 : 0;
