// The steps of the dispatch state machine (infra/dispatch.asl.json).
// Code decides who is asked, when to move on and when it's over. Nova only
// words the handover note, from facts the code already logged.
import { BedrockRuntimeClient, ConverseCommand } from "@aws-sdk/client-bedrock-runtime";
import {
  now, ttlDays, getIncident, patchIncident, addEvent, getVolunteer, volunteersInCells, volunteersById, updateResponders, type Responder, putOffer, listOffers,
  setOfferStatus, type Incident,
} from "../lib/db.js";
import { haversine, neighbourCells, rankCandidates, waves, type Candidate, type Ranked } from "../lib/geo.js";
import { walkMatrix, invokeAsync, metric, taskSuccess, taskFailure, MetricUnit } from "../lib/aws.js";
import { eligible, arrivalWindowS } from "../lib/rules.js";
import { publishEvent } from "../lib/iot.js";
import { sendPush } from "../lib/push.js";
import { logger } from "../lib/http.js";

const bedrock = new BedrockRuntimeClient({});

interface Input {
  step: string;
  incidentId: string;
  token?: string;
  wave?: { value: number };
  dispatch?: { waves: Ranked[][]; count: number; widened?: boolean };
  accepted?: { volunteerId: string; name: string; etaS: number; route?: [number, number][] };
}

export async function handle(input: Input) {
  const inc = await getIncident(input.incidentId);
  if (!inc) throw new Error(`Incident ${input.incidentId} not found`);
  switch (input.step) {
    case "rank": return rank(inc, false);
    case "widen": return rank(inc, true);
    case "offer": return offer(inc, input);
    case "nextWave": return nextWave(inc, input);
    case "accepted": return accepted(inc, input);
    case "awaitArrival": return awaitArrival(inc, input.token!);
    case "overdue": return overdue(inc);
    case "onScene": return onScene(inc);
    case "noVolunteers": return noVolunteers(inc);
    case "awaitClose": return awaitClose(inc, input.token!);
    case "handover": return handover(inc);
    case "close": return close(inc);
    default: throw new Error(`Unknown step ${input.step}`);
  }
}

async function rank(inc: Incident, widened: boolean) {
  const t0 = Date.now();
  const t = Date.now();
  const [indexed, own] = await Promise.all([
    volunteersInCells(neighbourCells(inc.location)),
    // A demo's simulated neighbours have known ids (bot-<incident>-0..5): read them directly.
    inc.demo ? volunteersById([0, 1, 2, 3, 4, 5].map((i) => `bot-${inc.incidentId}-${i}`)) : Promise.resolve([]),
  ]);
  const seen = new Set<string>();
  const pool = [...own, ...indexed].filter((v) => !seen.has(v.volunteerId) && seen.add(v.volunteerId) && eligible(v, inc, t));
  // A drill volunteer is ranked from where they started the drill, on or off duty.
  if (inc.drillVolunteerId && !pool.some((v) => v.volunteerId === inc.drillVolunteerId)) {
    const v = await getVolunteer(inc.drillVolunteerId);
    if (v) pool.push({ ...v, base: inc.drillFrom ?? v.base });
  }
  const asked = new Set((await listOffers(inc.incidentId)).map((o) => o.volunteerId));
  const fresh = pool.filter((v) => !asked.has(v.volunteerId));
  const limit = widened ? 4000 : 2000;
  // Prefilter by straight line, then ask Amazon Location for real walking time.
  const near = fresh
    .map((v) => ({ v, d: haversine(v.base!, inc.location) }))
    .filter((x) => x.d <= limit)
    .sort((a, b) => a.d - b.d)
    .slice(0, 12);
  const matrix = await walkMatrix(near.map((x) => x.v.base!), inc.location);
  const cands: Candidate[] = near.map((x, i) => ({
    volunteerId: x.v.volunteerId,
    name: x.v.name,
    base: x.v.base!,
    certified: x.v.certified,
    isBot: x.v.isBot,
    straightM: Math.round(x.d),
    routeM: matrix[i]?.m,
    routeS: matrix[i]?.s,
  }));
  const ranked = widened ? rankCandidates(cands.map((c) => ({ ...c, straightM: Math.min(c.straightM, 2000) }))) : rankCandidates(cands);
  const w = waves(ranked);
  await addEvent(inc.incidentId, widened ? "widened" : "ranked", { candidates: ranked.length, ms: Date.now() - t0 });
  await publishEvent(inc.incidentId, widened ? "widened" : "ranked", {
    candidates: ranked.map((r) => ({ name: r.name, etaS: r.etaS, etaSource: r.etaSource, straightM: r.straightM, certified: r.certified, base: inc.demo ? r.base : undefined })),
  });
  if (!inc.demo) metric("RankMilliseconds", Date.now() - t0, MetricUnit.Milliseconds);
  return { waves: w, count: ranked.length, widened };
}

async function offer(inc: Incident, input: Input) {
  // Over already (the ambulance came, or a responder is there)? Alert nobody else.
  if (inc.closeRequestedAt || inc.status === "closed" || inc.responders.some((r) => r.arrivedAt)) {
    await taskFailure(input.token!, "Stop", "Incident no longer needs more volunteers");
    return {};
  }
  const n = input.wave!.value;
  const wave = input.dispatch!.waves[n] ?? [];
  const at = now();
  await Promise.all(
    wave.map(async (c) => {
      await putOffer({
        PK: `INC#${inc.incidentId}`, SK: `OFFER#${c.volunteerId}`, incidentId: inc.incidentId, volunteerId: c.volunteerId,
        wave: n, taskToken: input.token!, status: "offered", etaS: c.etaS, straightM: c.straightM, offeredAt: at,
        GSI2PK: `VOL#${c.volunteerId}`, GSI2SK: `OFFER#${at}`, ttl: ttlDays(2),
      });
      if (c.isBot) {
        await invokeAsync(process.env.BOT_FN!, { incidentId: inc.incidentId, volunteerId: c.volunteerId, taskToken: input.token });
      } else {
        const v = await getVolunteer(c.volunteerId);
        await sendPush(v?.push, {
          type: "offer",
          incidentId: inc.incidentId,
          title: inc.lang === "hi" ? "कार्डियक अरेस्ट — क्या आप जा सकते हैं?" : "Cardiac arrest nearby. Can you go?",
          body: `${Math.round(c.straightM)} m · ${Math.ceil(c.etaS / 60)} min walk · ${inc.place ?? ""}`.trim(),
          url: `/v?offer=${inc.incidentId}`,
        }, v?.volunteerId);
      }
    }),
  );
  await addEvent(inc.incidentId, "offered", { wave: n + 1, to: wave.map((c) => ({ name: c.name, etaS: c.etaS })) });
  await publishEvent(inc.incidentId, "offered", { wave: n + 1, to: wave.map((c) => ({ name: c.name, etaS: c.etaS, etaSource: c.etaSource })) });
  return {};
}

async function nextWave(inc: Incident, input: Input) {
  const n = input.wave!.value;
  const offers = (await listOffers(inc.incidentId)).filter((o) => o.wave === n && o.status === "offered");
  await Promise.all(offers.map((o) => setOfferStatus(inc.incidentId, o.volunteerId, "expired", "offered").catch(() => undefined)));
  await addEvent(inc.incidentId, "wave_timeout", { wave: n + 1 });
  await publishEvent(inc.incidentId, "wave_timeout", { wave: n + 1, noAnswer: offers.map((o) => o.volunteerId.startsWith("bot-") ? "sim" : "volunteer").length });
  const value = n + 1;
  return { value, hasMore: value < (input.dispatch?.waves.length ?? 0) };
}

async function accepted(inc: Incident, input: Input) {
  const a = input.accepted!;
  // After a re-dispatch (first responder overdue) the earlier responder stays
  // on the list: they may still turn up first.
  let kept: Responder[] = [];
  await updateResponders(inc.incidentId, (rs) => {
    kept = rs.filter((r) => r.volunteerId !== a.volunteerId);
    const mine = rs.find((r) => r.volunteerId === a.volunteerId);
    const responders = [...kept, { ...mine, volunteerId: a.volunteerId, name: a.name, acceptedAt: mine?.acceptedAt ?? now(), etaS: a.etaS, role: kept.length ? "backup" as const : "primary" as const, ...(a.route ? { route: a.route } : {}) }];
    return { responders, set: { status: responders.some((r) => r.arrivedAt) ? "on_scene" : "accepted" } };
  });
  const others = (await listOffers(inc.incidentId)).filter((o) => o.status === "offered" && o.volunteerId !== a.volunteerId);
  await Promise.all(others.map(async (o) => {
    await setOfferStatus(inc.incidentId, o.volunteerId, "superseded", "offered").catch(() => undefined);
    if (o.volunteerId.startsWith("bot-")) return;
    // Same notification tag: replaces the "Can you go?" alert on their phone.
    const v = await getVolunteer(o.volunteerId);
    await sendPush(v?.push, { type: "taken", incidentId: inc.incidentId, url: "/v", title: `${a.name} is going`, body: "Thank you for being on duty. Already on your way? Keep going: a second pair of hands helps." }, v?.volunteerId);
  }));
  const secs = Math.round((Date.now() - Date.parse(inc.createdAt)) / 1000);
  await addEvent(inc.incidentId, "accepted", { name: a.name, etaS: a.etaS, secondsFromSos: secs });
  await publishEvent(inc.incidentId, "accepted", { name: a.name, etaS: a.etaS, secondsFromSos: secs });
  if (!inc.demo && !kept.length) metric("SecondsToFirstAccept", secs);
  return { ok: true, overdueS: arrivalWindowS(a.etaS) };
}

async function awaitArrival(inc: Incident, token: string) {
  await patchIncident(inc.incidentId, { arrivalToken: token });
  const fresh = await getIncident(inc.incidentId);
  if (fresh?.responders.some((r) => r.arrivedAt)) await taskSuccess(token, { early: true }); // arrived before we got here
}

async function overdue(inc: Incident) {
  await addEvent(inc.incidentId, "arrival_overdue", { names: inc.responders.map((r) => r.name) });
  await publishEvent(inc.incidentId, "arrival_overdue", {});
  return { ok: true };
}

async function onScene(inc: Incident) {
  await patchIncident(inc.incidentId, { status: "on_scene" });
  await publishEvent(inc.incidentId, "on_scene", {});
  return { ok: true };
}

async function noVolunteers(inc: Incident) {
  if (inc.closeRequestedAt || inc.status === "closed") return { ok: true };
  if (inc.responders.length) {
    // Someone is already on the way; there is just nobody else to add.
    await addEvent(inc.incidentId, "no_more_volunteers", {});
    return { ok: true };
  }
  await patchIncident(inc.incidentId, { status: "no_volunteers" });
  await addEvent(inc.incidentId, "no_volunteers", {});
  await publishEvent(inc.incidentId, "no_volunteers", { message: "No volunteer could come. Keep pushing; the coach stays with you." });
  return { ok: true };
}

async function awaitClose(inc: Incident, token: string) {
  await patchIncident(inc.incidentId, { closeToken: token });
  const fresh = await getIncident(inc.incidentId);
  if (fresh?.closeRequestedAt) await taskSuccess(token, { early: true });
}

/** Facts first (code), words second (Nova 2 Lite with a guardrail). */
export function handoverFacts(inc: Incident) {
  const t = (iso?: string) => (iso ? new Date(iso).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "—");
  const firstArrival = inc.responders.map((r) => r.arrivedAt).filter(Boolean).sort()[0];
  const s = inc.cprStats;
  const measured = !!s && s.compressions > 0;
  return {
    "SOS pressed": t(inc.createdAt),
    "First compression": t(inc.firstCompressionAt),
    "First compressions given by": inc.firstCompressionBy ?? (inc.firstCompressionAt ? "bystander (coached by the app)" : "not recorded"),
    "Seconds from SOS to first compression": inc.firstCompressionAt ? Math.round((Date.parse(inc.firstCompressionAt) - Date.parse(inc.createdAt)) / 1000) : "not recorded",
    "First trained responder on scene": t(firstArrival),
    "Responders": inc.responders.map((r) => `${r.name} (${r.role})`).join(", ") || "none",
    "Patient at start": inc.patient ? `${inc.patient.conscious === false ? "unresponsive" : inc.patient.conscious ? "responsive" : "responsiveness unknown"}, ${inc.patient.breathing === false ? "not breathing normally" : inc.patient.breathing ? "breathing" : "breathing unknown"}` : "not recorded",
    // A phone without a motion sensor (or one held in the hand) cannot count
    // compressions. Say "not measured" so the note never claims there was no CPR.
    "CPR given": inc.firstCompressionAt ? "yes, compressions were started" : "not recorded",
    "CPR duration (s)": s?.durationS || "not recorded",
    // Taps (no sensor) are counted the same way, and the note says so.
    [s?.source === "tap" ? "Compressions counted from screen taps" : "Compressions counted by phone sensor"]: measured ? s!.compressions : "not measured (no motion sensor reading)",
    "Median rate (/min)": measured ? s!.medianRate : "not measured",
    "Time at the recommended rate (%)": measured ? s!.inBandPct : "not measured", // no numbers in labels: the model copies them
    "Hands-off time (s)": measured ? s!.handsOffS : "not measured",
    "Rescuer switches": s?.switches ?? "not recorded",
    "Place": inc.place ?? "—",
  };
}

const HANDOVER_PROMPT = [
  "You write a handover note that a bystander shows to an ambulance crew in India. Use ONLY the facts given.",
  "Always include, in this order: when SOS was pressed and the place; the patient's state at the start; when compressions started; how long CPR lasted and the measured rate if measured; when the first trained responder arrived.",
  "Never invent, round or change a number. If a fact says 'not measured', say it was not measured; never turn it into 'no CPR'. Never say who did something unless a fact says so. Never diagnose or suggest drugs.",
  "60 words maximum in English, then the same note in simple Hindi (Devanagari).",
  "In the Hindi: write numbers and times with digits 0-9 (not Devanagari digits); use 'बेहोश' for unresponsive, 'मरीज़' for patient and 'पास खड़े व्यक्ति' for bystander; refer to the patient with the respectful plural (\'मरीज़ बेहोश थे\'), never as male or female; never mix Latin and Devanagari letters inside one word.",
  "Write the place only as the placeholder {PLACE}, in both languages, exactly once each.",
  "Plain sentences, no headings, no markdown.",
].join(" ");

async function handover(inc: Incident) {
  const facts = handoverFacts(inc);
  let text = "";
  // Up to two tries: a note with a number that is not in the facts, or a word
  // half in Latin and half in Devanagari ("बystander"), is thrown away.
  for (let attempt = 1; attempt <= 2 && !text; attempt++) {
    try {
      const r = await bedrock.send(
        new ConverseCommand({
          modelId: process.env.NOVA_MODEL ?? "global.amazon.nova-2-lite-v1:0",
          system: [{ text: HANDOVER_PROMPT }],
          // The model never sees the place name: it writes {PLACE} and we put the
          // exact name back, so it can't mistransliterate it ("Maidan" → "मीडान").
          messages: [{ role: "user", content: [{ text: `Facts:\n${JSON.stringify({ ...facts, Place: "{PLACE}" }, null, 1)}` }] }],
          inferenceConfig: { maxTokens: 400, temperature: attempt === 1 ? 0.2 : 0 },
          guardrailConfig: process.env.GUARDRAIL_ID ? { guardrailIdentifier: process.env.GUARDRAIL_ID, guardrailVersion: process.env.GUARDRAIL_VERSION ?? "DRAFT" } : undefined,
        }),
      );
      text = (r.output?.message?.content?.map((c) => c.text ?? "").join("").trim() ?? "").replace(/\{\s*PLACE\s*\}/g, String(facts.Place));
    } catch (err) {
      logger.warn("Nova handover failed", { err: String(err), attempt });
      break;
    }
    // Safety net: numbers must come from the facts ("8:50" matches "08:50").
    const suspicious = unsupportedNumbers(text, facts);
    const mixed = mixedScriptWords(text);
    if (suspicious.length || mixed.length) {
      logger.warn("Handover text failed the check", { suspicious, mixed, attempt });
      text = "";
    }
  }
  if (!text) text = factsNote(facts); // never leave the crew without a note
  await patchIncident(inc.incidentId, { handover: text, handoverFacts: facts });
  await addEvent(inc.incidentId, "handover_ready", {});
  await publishEvent(inc.incidentId, "handover_ready", { text, facts });
  return { ok: true };
}

/** Numbers in the note that are not in the facts ("08:50" matches "8:50"; 108 is always allowed). */
export function unsupportedNumbers(text: string, facts: object) {
  const nums = (x: string) => (x.match(/\d+/g) ?? []).map((n) => String(Number(n)));
  const allowed = new Set([...nums(JSON.stringify(Object.values(facts))), "108"]); // values only: labels like "100–120/min" are not facts
  return nums(text).filter((n) => !allowed.has(n));
}

/** Words that mix Latin and Devanagari letters, e.g. "बystander". */
export function mixedScriptWords(text: string) {
  return (text.match(/[A-Za-z\u0900-\u097F]+/g) ?? []).filter((w) => /[A-Za-z]/.test(w) && /[\u0900-\u097F]/.test(w));
}

/** Plain template used when Nova is unavailable or its note failed the check. */
export function factsNote(f: ReturnType<typeof handoverFacts>) {
  const en = [
    `SOS at ${f["SOS pressed"]}, ${f.Place}.`,
    `Patient at start: ${f["Patient at start"]}.`,
    f["CPR given"] !== "not recorded" ? `Compressions started at ${f["First compression"]} by ${f["First compressions given by"]}.` : "",
    typeof f["CPR duration (s)"] === "number" ? `CPR for ${f["CPR duration (s)"]} s.` : "",
    `First trained responder on scene: ${f["First trained responder on scene"]}.`,
  ].filter(Boolean).join(" ");
  const hi = [
    `SOS ${f["SOS pressed"]} बजे, ${f.Place}।`,
    f["CPR given"] !== "not recorded" ? `छाती दबाना ${f["First compression"]} बजे शुरू हुआ।` : "",
    typeof f["CPR duration (s)"] === "number" ? `CPR ${f["CPR duration (s)"]} सेकंड चला।` : "",
    `पहला प्रशिक्षित स्वयंसेवक: ${f["First trained responder on scene"]}।`,
  ].filter(Boolean).join(" ");
  return `${en}\n\n${hi}`;
}

async function close(inc: Incident) {
  const at = now();
  await patchIncident(inc.incidentId, { status: "closed", closedAt: at, arrivalToken: null, closeToken: null });
  await addEvent(inc.incidentId, "closed", {});
  await publishEvent(inc.incidentId, "closed", {});
  // Anyone still walking can stop: tell them, and thank them.
  await Promise.all(inc.responders.filter((r) => !r.arrivedAt && !r.volunteerId.startsWith("bot-")).map(async (r) => {
    const v = await getVolunteer(r.volunteerId);
    await sendPush(v?.push, { type: "standdown", incidentId: inc.incidentId, url: "/v", title: "Handed over. Thank you.", body: "The patient is with the ambulance team. You can stand down." }, v?.volunteerId);
  }));
  return { ok: true };
}
