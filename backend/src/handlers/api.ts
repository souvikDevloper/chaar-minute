// HTTP API router. Every route is declared in infra/template.yaml; the routes
// under /api/me, /api/admin and /api/incidents/{id}/{respond,arrived} require a
// Cognito JWT. Everything a bystander touches is anonymous on purpose: nobody
// should have to sign up while someone is dying in front of them.
import { GetCommand, PutCommand, QueryCommand, ScanCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { S3Client } from "@aws-sdk/client-s3";
import { LocationClient, DescribeKeyCommand } from "@aws-sdk/client-location";
import { createPresignedPost } from "@aws-sdk/s3-presigned-post";
import { SchedulerClient, CreateScheduleCommand, DeleteScheduleCommand } from "@aws-sdk/client-scheduler";
import {
  ddb, TABLE, now, ttlDays, newId, getIncident, putIncident, patchIncident, addEvent, listEvents,
  getVolunteer, putVolunteer, getOffer, setOfferStatus, latestOfferFor, listOffers, batchPut, queryPK, countHit, updateResponders,
  type Incident, type Volunteer,
} from "../lib/db.js";
import { handler, json, body, caller, requireCaller, num, HttpError, logger, type Event, type Caller } from "../lib/http.js";
import { secrets, signToken, verifyToken } from "../lib/secrets.js";
import { createHash } from "node:crypto";
import { clientIp, DUTY_HOURS } from "../lib/rules.js";
import { geohash, haversine, type Point } from "../lib/geo.js";
import { authorize } from "../lib/cedar.js";
import { presignedUrl, publishEvent, topics } from "../lib/iot.js";
import { startDispatch, taskSuccess, taskFailure, placeLabel, metric, walkPath } from "../lib/aws.js";

const s3 = new S3Client({});
const location = new LocationClient({});
const scheduler = new SchedulerClient({});

type Route = (e: Event, p: Record<string, string>) => Promise<unknown>;

const routes: Record<string, Route> = {
  "GET /api/config": config,
  "GET /api/stats": stats,
  "POST /api/incidents": createIncident,
  "POST /api/demo/incidents": createDemoIncident,
  "GET /api/incidents/{id}": readIncident,
  "POST /api/incidents/{id}/events": incidentEvent,
  "POST /api/incidents/{id}/close": closeIncident,
  "GET /api/incidents/{id}/live": liveUrl,
  "POST /api/incidents/{id}/respond": respond,
  "POST /api/incidents/{id}/arrived": arrived,
  "POST /api/practice": practice,
  "GET /api/me": getMe,
  "PUT /api/me": putMe,
  "POST /api/me/push": savePush,
  "POST /api/me/certificate": certificateUrl,
  "GET /api/me/offer": myOffer,
  "POST /api/me/drill": drill,
  "GET /api/admin/incidents": adminIncidents,
  "GET /api/admin/volunteers": adminVolunteers,
  "POST /api/admin/volunteers/{id}/approve": adminApprove,
  "GET /api/admin/policy-log": policyLog,
  "GET /api/live/all": liveAll,
};

export const handle = handler(async (e) => {
  const fn = routes[e.routeKey];
  if (!fn) throw new HttpError(404, "No such route");
  const result = await fn(e, (e.pathParameters ?? {}) as Record<string, string>);
  return json(200, result);
});

// ---------------------------------------------------------------- public

let mapKey: Promise<string> | undefined;

async function config() {
  const s = await secrets();
  mapKey ??= location.send(new DescribeKeyCommand({ KeyName: process.env.MAP_KEY_NAME! })).then((r) => r.Key!);
  const key = await mapKey;
  return {
    region: process.env.AWS_REGION,
    mapStyle: `https://maps.geo.${process.env.AWS_REGION}.amazonaws.com/v2/styles/Monochrome/descriptor?color-scheme=Dark&key=${key}`,
    mapStyleLight: `https://maps.geo.${process.env.AWS_REGION}.amazonaws.com/v2/styles/Standard/descriptor?key=${key}`,
    vapidPublic: s.vapidPublic,
    userPoolId: process.env.USER_POOL_ID,
    userPoolClientId: process.env.USER_POOL_CLIENT_ID,
  };
}

async function stats() {
  const r = await ddb.send(new GetCommand({ TableName: TABLE, Key: { PK: "STATS", SK: "COUNTS" } }));
  const p = await queryPK("PRACTICE", 300);
  const rates = p.map((x) => x.medianRate as number).filter((x) => x > 0).sort((a, b) => a - b);
  return {
    volunteers: r.Item?.volunteers ?? 0,
    onDuty: r.Item?.onDuty ?? 0,
    practices: r.Item?.practices ?? 0,
    incidents: r.Item?.incidents ?? 0,
    runs: r.Item?.runs ?? 0, // every incident run end to end on this stack: real, judge mode, drills and tests
    medianPracticeRate: rates.length ? rates[Math.floor(rates.length / 2)] : null,
    practiceInBandPct: p.length ? Math.round(p.filter((x) => x.medianRate >= 100 && x.medianRate <= 120).length * 100 / p.length) : null,
  };
}

async function bump(field: string, by = 1) {
  await ddb.send(
    new UpdateCommand({
      TableName: TABLE,
      Key: { PK: "STATS", SK: "COUNTS" },
      UpdateExpression: "ADD #f :b",
      ExpressionAttributeNames: { "#f": field },
      ExpressionAttributeValues: { ":b": by },
    }),
  );
}

/** Per-connection limits on the anonymous endpoints. A prank SOS wakes real
 *  people, so real SOS is the strictest. The load-test script carries a key
 *  derived from the token secret and skips the per-connection limits. */
async function rateLimit(e: Event, name: string, max: number, windowS: number) {
  const s = await secrets();
  const loadKey = createHash("sha256").update(`${s.tokenSecret}:load-test`).digest("hex").slice(0, 32);
  if (e.headers["x-load-test"] === loadKey) return;
  const ip = clientIp(e.headers, e.requestContext?.http?.sourceIp);
  const n = await countHit(`${name}#${ip}`, windowS);
  if (n > max) {
    logger.warn("Rate limited", { name, n });
    throw new HttpError(429, name === "sos"
      ? "Too many SOS from this connection. If this is a real emergency, call 108 now."
      : "Too many requests from this connection. Please wait a few minutes.");
  }
}

function readPoint(b: Record<string, unknown>): Point {
  return { lat: num(b.lat, "lat", 6, 37.5), lng: num(b.lng, "lng", 68, 97.5) }; // India's bounding box
}

async function newIncident(loc: Point, b: Record<string, unknown>, demo: boolean, extra: Partial<Incident> = {}) {
  const incidentId = newId();
  const s = await secrets();
  const place = await placeLabel(loc);
  const inc: Incident = {
    PK: `INC#${incidentId}`,
    SK: "META",
    incidentId,
    status: "dispatching",
    location: loc,
    accuracyM: typeof b.accuracy === "number" ? Math.round(b.accuracy) : undefined,
    place,
    lang: b.lang === "en" ? "en" : "hi",
    demo,
    createdAt: now(),
    responders: [],
    ttl: ttlDays(demo ? 3 : 30),
    ...extra,
  };
  await Promise.all([putIncident(inc), bump("runs")]);
  await ddb.send(new PutCommand({
    TableName: TABLE,
    Item: { PK: "INCIDENTS", SK: `${inc.createdAt}#${incidentId}`, incidentId, place, demo, createdAt: inc.createdAt, ttl: inc.ttl },
  }));
  await addEvent(incidentId, "sos", { place, demo });
  return { inc, s, incidentId, place };
}

async function createIncident(e: Event) {
  await rateLimit(e, "sos", 3, 600);
  const b = body(e);
  const loc = readPoint(b);
  const { incidentId, s, place } = await newIncident(loc, b, false);
  const executionArn = await startDispatch(incidentId, false);
  await patchIncident(incidentId, { executionArn });
  await bump("incidents");
  return {
    incidentId,
    place,
    token: signToken(s.tokenSecret, incidentId, "bystander"),
    voiceToken: signToken(s.tokenSecret, incidentId, "voice", 3600),
  };
}

/** Judge mode: a real incident through the real state machine, but answered
 *  by simulated volunteers placed around it. Clearly flagged as demo. */
async function createDemoIncident(e: Event) {
  await rateLimit(e, "demo", 8, 600);
  if ((await countHit("demo-all", 3600)) > 600) throw new HttpError(429, "Judge mode is very busy right now. Please try again in a few minutes.");
  const b = body(e);
  const loc = b.lat ? readPoint(b) : { lat: 22.5550, lng: 88.3480 }; // default: a park in central Kolkata
  const { incidentId, s, place } = await newIncident(loc, b, true);
  // [name, metres away, bearing°, behaviour, certified, seconds before answering]
  const bots: [string, number, number, "ignore" | "decline" | "accept", boolean, number?][] = [
    ["Riya (sim)", 230, 40, "ignore", true],
    ["Imran (sim)", 300, 160, "decline", false],
    ["Ananya (sim)", 420, 250, "accept", true, 6],
    ["Kabir (sim)", 520, 330, "accept", false, 9],
    ["Meera (sim)", 760, 20, "ignore", true],
    ["Dev (sim)", 950, 200, "ignore", false],
  ];
  const items: Volunteer[] = bots.map(([name, dist, bearing, behaviour, certified, delayS], i) => {
    const rad = (bearing * Math.PI) / 180;
    const base = {
      lat: loc.lat + (dist * Math.cos(rad)) / 111320,
      lng: loc.lng + (dist * Math.sin(rad)) / (111320 * Math.cos((loc.lat * Math.PI) / 180)),
    };
    const id = `bot-${incidentId}-${i}`;
    return {
      PK: `VOL#${id}`, SK: "PROFILE", volunteerId: id, name, onDuty: true, base, certified,
      isBot: true, botBehaviour: behaviour, botDelayS: delayS, demoIncidentId: incidentId,
      GSI1PK: `DUTY#${geohash(base)}`, GSI1SK: id, createdAt: now(), ttl: ttlDays(1),
    } as Volunteer & { botBehaviour: string; botDelayS?: number };
  });
  await batchPut(items as unknown as Record<string, unknown>[]);
  const executionArn = await startDispatch(incidentId, true);
  await patchIncident(incidentId, { executionArn });
  return {
    incidentId,
    place,
    location: loc,
    token: signToken(s.tokenSecret, incidentId, "bystander"),
    voiceToken: signToken(s.tokenSecret, incidentId, "voice", 3600),
    volunteers: items.map((v) => ({ name: v.name, base: v.base, certified: v.certified })),
  };
}

async function bystanderOk(e: Event, id: string) {
  const s = await secrets();
  return verifyToken(s.tokenSecret, e.headers["x-incident-token"], id)?.role === "bystander";
}

async function mustGet(id: string, consistent = false) {
  if (!/^[a-z0-9]{6,20}$/.test(id)) throw new HttpError(400, "Bad incident id");
  const inc = await getIncident(id, consistent);
  if (!inc) throw new HttpError(404, "No such incident");
  return inc;
}

function publicView(inc: Incident, events: unknown[], showLocation: boolean) {
  return {
    incidentId: inc.incidentId,
    status: inc.status,
    place: inc.place,
    demo: inc.demo,
    createdAt: inc.createdAt,
    firstCompressionAt: inc.firstCompressionAt,
    closedAt: inc.closedAt,
    patient: inc.patient,
    responders: inc.responders,
    handover: inc.handover,
    cprStats: inc.cprStats,
    location: showLocation ? inc.location : undefined,
    events,
  };
}

async function readIncident(e: Event, p: Record<string, string>) {
  const inc = await mustGet(p.id);
  const events = await listEvents(inc.incidentId);
  const open = inc.status !== "closed";
  if (await bystanderOk(e, inc.incidentId)) return publicView(inc, events, true);
  const c = caller(e);
  if (c) {
    const accepted = inc.responders.some((r) => r.volunteerId === c.sub);
    if (accepted && (await authorize(c.sub, "ViewPatientLocation", inc.incidentId, { accepted, incidentOpen: open }))) {
      return publicView(inc, events, true);
    }
    if (c.isAdmin && (await authorize(c.sub, "ViewIncidentRoom", inc.incidentId, { isAdmin: true, demo: inc.demo }))) {
      return publicView(inc, events, true);
    }
    if (accepted) return publicView(inc, events, false); // closed: the record stays, the location does not
    if (!inc.demo) {
      await authorize(c.sub, "ViewPatientLocation", inc.incidentId, { accepted: false, incidentOpen: open }); // logged denial
      throw new HttpError(403, "Location is shared only with responders who accepted, while the incident is open");
    }
  }
  if (inc.demo) {
    const room = await authorize("public", "ViewIncidentRoom", inc.incidentId, { isAdmin: false, demo: true });
    if (room) return publicView(inc, events, true);
  }
  throw new HttpError(403, "Not allowed");
}

/** Facts from the phones: patient status (from the voice coach), CPR start,
 *  CPR summaries. The bystander token or an accepted responder may post. */
async function incidentEvent(e: Event, p: Record<string, string>) {
  const inc = await mustGet(p.id);
  const c = caller(e);
  const isResponder = !!c && inc.responders.some((r) => r.volunteerId === c.sub);
  // Only the bystander (token), a responder or an admin may add facts, demo or not.
  if (!(await bystanderOk(e, inc.incidentId)) && !isResponder && !c?.isAdmin) throw new HttpError(403, "Not allowed");
  if (inc.status === "closed") throw new HttpError(409, "This incident is closed");
  const b = body(e);
  const type = String(b.type ?? "");
  const by = isResponder ? c!.name : "bystander";
  switch (type) {
    case "patient": {
      // Each answer is saved as it is given; a field not sent keeps its value.
      const patient = { ...inc.patient };
      if (typeof b.conscious === "boolean") patient.conscious = b.conscious;
      if (typeof b.breathing === "boolean") patient.breathing = b.breathing;
      await patchIncident(inc.incidentId, { patient });
      await addEvent(inc.incidentId, "patient", { ...patient, by });
      await publishEvent(inc.incidentId, "patient", patient);
      break;
    }
    case "cpr_started": {
      if (!inc.firstCompressionAt) {
        const at = now();
        await patchIncident(inc.incidentId, { firstCompressionAt: at, firstCompressionBy: isResponder ? "trained volunteer" : "bystander (coached by the app)" });
        const secs = (Date.parse(at) - Date.parse(inc.createdAt)) / 1000;
        if (!inc.demo) metric("SecondsToFirstCompression", secs);
        await addEvent(inc.incidentId, "cpr_started", { by, secondsFromSos: Math.round(secs) });
        await publishEvent(inc.incidentId, "cpr_started", { by, secondsFromSos: Math.round(secs) });
      }
      break;
    }
    case "cpr_switch":
    case "cpr_summary":
    case "note": {
      const data = typeof b.data === "object" && b.data && !Array.isArray(b.data) ? b.data : {};
      if (JSON.stringify(data).length > 2000) throw new HttpError(413, "Event data too large");
      await addEvent(inc.incidentId, type, { by, ...(data as object) });
      await publishEvent(inc.incidentId, type, { by, ...(data as object) });
      break;
    }
    default:
      throw new HttpError(400, "Unknown event type");
  }
  return { ok: true };
}

async function closeIncident(e: Event, p: Record<string, string>) {
  const inc = await mustGet(p.id);
  const c = caller(e);
  const isResponder = !!c && inc.responders.some((r) => r.volunteerId === c.sub);
  // Only the bystander (token), a responder or an admin may end an incident, demo or not.
  if (!(await bystanderOk(e, inc.incidentId)) && !isResponder && !c?.isAdmin) throw new HttpError(403, "Not allowed");
  if (inc.status === "closed") return { ok: true, already: true };
  const b = body(e);
  const outcome = ["handed_to_ambulance", "patient_recovered", "stopped"].includes(String(b.outcome)) ? String(b.outcome) : "handed_to_ambulance";
  const st = (typeof b.cprStats === "object" && b.cprStats ? b.cprStats : {}) as Record<string, unknown>;
  // Phones send these; clamp them so a bad value can't break the record or the note.
  const n = (v: unknown, max: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(0, Math.round(v))) : 0);
  const cprStats = {
    durationS: n(st.durationS, 4 * 3600),
    compressions: n(st.compressions, 50_000),
    medianRate: n(st.medianRate, 250),
    inBandPct: n(st.inBandPct, 100),
    handsOffS: n(st.handsOffS, 4 * 3600),
    switches: n(st.switches, 500),
    source: st.source === "tap" ? "tap" as const : "sensor" as const,
  };
  await patchIncident(inc.incidentId, { cprStats, outcome, closeRequestedAt: now() });
  await addEvent(inc.incidentId, "close_requested", { outcome, by: isResponder ? c!.name : "bystander" });
  if (inc.closeToken) await taskSuccess(inc.closeToken, { outcome });
  return { ok: true };
}

async function liveUrl(e: Event, p: Record<string, string>) {
  const inc = await mustGet(p.id);
  const id = inc.incidentId;
  const clientId = `cm-${id}-${newId().slice(0, 6)}`;
  const open = inc.status !== "closed";
  if (await bystanderOk(e, id)) {
    return { url: await presignedUrl(clientId, { subscribe: [topics.events(id), topics.pos(id), topics.cpr(id)], publish: [topics.cpr(id)] }), clientId, topics: { events: topics.events(id), pos: topics.pos(id), cpr: topics.cpr(id) } };
  }
  const c = caller(e);
  if (c) {
    const accepted = inc.responders.some((r) => r.volunteerId === c.sub);
    if (await authorize(c.sub, "ShareLiveLocation", id, { accepted, incidentOpen: open })) {
      return { url: await presignedUrl(clientId, { subscribe: [topics.events(id), topics.cpr(id)], publish: [topics.pos(id), topics.cpr(id)] }), clientId, topics: { events: topics.events(id), pos: topics.pos(id), cpr: topics.cpr(id) } };
    }
  }
  const room = await authorize(c?.sub ?? "public", "ViewIncidentRoom", id, { isAdmin: !!c?.isAdmin, demo: inc.demo });
  if (room) {
    return { url: await presignedUrl(clientId, { subscribe: [topics.events(id), topics.pos(id), topics.cpr(id)], publish: inc.demo ? [topics.cpr(id)] : [] }), clientId, topics: { events: topics.events(id), pos: topics.pos(id), cpr: topics.cpr(id) } };
  }
  throw new HttpError(403, "Not allowed");
}

async function liveAll(e: Event) {
  const c = requireCaller(e);
  if (!c.isAdmin) throw new HttpError(403, "Admins only");
  const clientId = `cm-admin-${newId().slice(0, 6)}`;
  return { url: await presignedUrl(clientId, { subscribe: ["cm/inc/+/events", "cm/inc/+/pos", "cm/inc/+/cpr"], publish: [] }), clientId };
}

async function practice(e: Event) {
  await rateLimit(e, "practice", 20, 600);
  const b = body(e);
  const item = {
    PK: "PRACTICE",
    SK: `${now()}#${newId().slice(0, 4)}`,
    medianRate: num(b.medianRate, "medianRate", 0, 250),
    inBandPct: num(b.inBandPct, "inBandPct", 0, 100),
    durationS: num(b.durationS, "durationS", 0, 600),
    compressions: num(b.compressions, "compressions", 0, 2000),
    device: String(b.device ?? "").slice(0, 80),
    source: b.source === "tap" ? "tap" : "sensor", // sensor-accuracy evidence uses sensor sessions only
    ttl: ttlDays(90),
  };
  await ddb.send(new PutCommand({ TableName: TABLE, Item: item }));
  await bump("practices");
  const c = caller(e);
  if (c) {
    const v = await getVolunteer(c.sub);
    if (v && (v.practiceBest ?? 0) < item.inBandPct) await putVolunteer({ ...v, practiceBest: item.inBandPct });
  }
  return { ok: true };
}

// ---------------------------------------------------------------- volunteers

async function ensureMe(c: Caller): Promise<Volunteer> {
  const v = await getVolunteer(c.sub);
  if (v) return v;
  const fresh: Volunteer = { PK: `VOL#${c.sub}`, SK: "PROFILE", volunteerId: c.sub, name: c.name, onDuty: false, certified: false, certificate: { status: "none" }, createdAt: now() };
  await putVolunteer(fresh);
  await bump("volunteers");
  return fresh;
}

function meView(v: Volunteer) {
  const { PK, SK, GSI1PK, GSI1SK, push, ...rest } = v;
  const expired = !!v.onDuty && !!v.dutyUntil && Date.parse(v.dutyUntil) < Date.now();
  return { ...rest, onDuty: v.onDuty && !expired, pushEnabled: !!push };
}

async function getMe(e: Event) {
  return meView(await ensureMe(requireCaller(e)));
}

async function putMe(e: Event) {
  const c = requireCaller(e);
  const v = await ensureMe(c);
  const b = body(e);
  const next: Volunteer = { ...v };
  if (typeof b.name === "string" && b.name.trim()) next.name = b.name.trim().slice(0, 60);
  if (typeof b.phone === "string") next.phone = b.phone.replace(/[^\d+]/g, "").slice(0, 15);
  if (b.base && typeof b.base === "object") next.base = readPoint(b.base as Record<string, unknown>);
  if (typeof b.baseLabel === "string") next.baseLabel = b.baseLabel.slice(0, 80);
  // An expired duty counts as off, so turning it on again is a fresh start.
  const wasOn = v.onDuty && (!v.dutyUntil || Date.parse(v.dutyUntil) > Date.now());
  if (typeof b.onDuty === "boolean") {
    if (b.onDuty && !next.base) throw new HttpError(400, "Set your base location before going on duty");
    if (b.onDuty !== v.onDuty) await bump("onDuty", b.onDuty ? 1 : -1);
    next.onDuty = b.onDuty;
    if (b.onDuty) next.dutyUntil = new Date(Date.now() + DUTY_HOURS * 3600_000).toISOString(); // also extends
    else delete next.dutyUntil;
    if (b.onDuty && !wasOn) next.lastSeenAt = now();
  }
  if (next.onDuty && next.base) {
    next.GSI1PK = `DUTY#${geohash(next.base)}`;
    next.GSI1SK = next.volunteerId;
  } else {
    delete next.GSI1PK;
    delete next.GSI1SK;
  }
  if (typeof b.morningReminder === "boolean" && b.morningReminder !== !!v.morningReminder) {
    await setMorningReminder(c.sub, b.morningReminder);
    next.morningReminder = b.morningReminder;
  }
  await putVolunteer(next);
  return meView(next);
}

/** EventBridge Scheduler: a 6 AM IST nudge on winter mornings (Dec–Feb). */
async function setMorningReminder(id: string, on: boolean) {
  const Name = `cm-morning-${id}`.slice(0, 64);
  if (!on) {
    await scheduler.send(new DeleteScheduleCommand({ Name, GroupName: process.env.SCHEDULE_GROUP })).catch(() => undefined);
    return;
  }
  await scheduler.send(
    new CreateScheduleCommand({
      Name,
      GroupName: process.env.SCHEDULE_GROUP,
      ScheduleExpression: "cron(0 6 * 12,1,2 ? *)",
      ScheduleExpressionTimezone: "Asia/Kolkata",
      FlexibleTimeWindow: { Mode: "OFF" },
      Target: { Arn: process.env.MORNING_FN_ARN!, RoleArn: process.env.SCHEDULER_ROLE_ARN!, Input: JSON.stringify({ volunteerId: id }) },
    }),
  ).catch((err) => logger.warn("Schedule create failed", { err: String(err) }));
}

async function savePush(e: Event) {
  const c = requireCaller(e);
  const v = await ensureMe(c);
  const b = body(e);
  if (!b.subscription || typeof b.subscription !== "object") throw new HttpError(400, "subscription required");
  await putVolunteer({ ...v, push: b.subscription });
  return { ok: true };
}

/** A presigned POST, not PUT: S3 itself enforces the type and a 10 MB cap. */
async function certificateUrl(e: Event) {
  const c = requireCaller(e);
  if ((await countHit(`cert#${c.sub}`, 3600)) > 10) throw new HttpError(429, "Too many uploads this hour. Please try again later.");
  await ensureMe(c);
  const b = body(e);
  const contentType = b.contentType === "image/png" ? "image/png" : b.contentType === "application/pdf" ? "application/pdf" : "image/jpeg";
  const key = `certs/${c.sub}/${Date.now()}.${contentType === "image/png" ? "png" : contentType === "application/pdf" ? "pdf" : "jpg"}`;
  const post = await createPresignedPost(s3, {
    Bucket: process.env.CERT_BUCKET!,
    Key: key,
    Fields: { "Content-Type": contentType },
    Conditions: [["content-length-range", 1, 10 * 1024 * 1024], ["eq", "$Content-Type", contentType]],
    Expires: 300,
  });
  return { url: post.url, fields: post.fields, key, contentType };
}

async function myOffer(e: Event) {
  const c = requireCaller(e);
  // Heartbeat: an open app counts as reachable even without push (iPhone Safari).
  const cut = new Date(Date.now() - 60_000).toISOString();
  await ddb.send(new UpdateCommand({
    TableName: TABLE, Key: { PK: `VOL#${c.sub}`, SK: "PROFILE" },
    UpdateExpression: "SET lastSeenAt = :n",
    ConditionExpression: "attribute_exists(PK) AND (attribute_not_exists(lastSeenAt) OR lastSeenAt < :cut)",
    ExpressionAttributeValues: { ":n": now(), ":cut": cut },
  })).catch(() => undefined);
  const o = await latestOfferFor(c.sub);
  if (!o || o.status !== "offered" || Date.now() - Date.parse(o.offeredAt) > 25_000) return { offer: null };
  const inc = await getIncident(o.incidentId);
  if (!inc || inc.status === "closed") return { offer: null };
  return { offer: { incidentId: o.incidentId, etaS: o.etaS, distanceM: Math.round(o.straightM), place: inc.place, offeredAt: o.offeredAt, expiresInS: Math.max(0, 20 - Math.round((Date.now() - Date.parse(o.offeredAt)) / 1000)) } };
}

/** "I'm going" / "I can't". The first acceptance completes the wave's task
 *  token; a second acceptance in the same wave joins as backup (two pairs of
 *  hands are better: compressions are swapped every two minutes). */
async function respond(e: Event, p: Record<string, string>) {
  const c = requireCaller(e);
  const inc = await mustGet(p.id);
  const offer = await getOffer(inc.incidentId, c.sub);
  if (!offer) throw new HttpError(404, "No offer for you on this incident");
  const decision = body(e).decision === "accept" ? "accept" : "decline";
  const me = await ensureMe(c);
  if (decision === "decline") {
    await setOfferStatus(inc.incidentId, c.sub, "declined").catch(() => undefined);
    await addEvent(inc.incidentId, "declined", { name: me.name });
    await publishEvent(inc.incidentId, "declined", { name: me.name });
    const wave = (await listOffers(inc.incidentId)).filter((o) => o.wave === offer.wave);
    if (wave.every((o) => o.status === "declined" || o.volunteerId === c.sub)) await taskFailure(offer.taskToken, "AllDeclined");
    return { ok: true };
  }
  const b = body(e);
  const from = b.lat !== undefined ? readPoint(b) : me.base;
  return acceptOffer(inc, offer.taskToken, me, from);
}

/** The walking route from the responder to the patient (Amazon Location),
 *  shown on both phones. Best effort: a missing route never blocks accepting. */
async function routeFor(from: Point | undefined, to: Point): Promise<[number, number][] | undefined> {
  if (!from) return undefined;
  try {
    const p = await Promise.race([walkPath(from, to), new Promise<never>((_, rej) => setTimeout(() => rej(new Error("slow")), 2500))]);
    if (p.coords.length < 2) return undefined;
    const step = Math.max(1, Math.ceil(p.coords.length / 150));
    const pts = p.coords.filter((_, i) => i % step === 0 || i === p.coords.length - 1);
    return pts.map(([x, y]) => [Math.round(x * 1e5) / 1e5, Math.round(y * 1e5) / 1e5]);
  } catch {
    return undefined;
  }
}

export async function acceptOffer(inc: Incident, taskToken: string, me: Pick<Volunteer, "volunteerId" | "name">, from?: Point) {
  const offer = await getOffer(inc.incidentId, me.volunteerId);
  const etaS = offer?.etaS ?? 0;
  const routeP = routeFor(from, inc.location);
  // Two people can tap "I'm going" in the same instant, and Step Functions may
  // accept both SendTaskSuccess calls. An atomic claim per wave picks exactly
  // one primary; everyone else becomes backup.
  const claimed = await ddb
    .send(new UpdateCommand({
      TableName: TABLE,
      Key: { PK: `INC#${inc.incidentId}`, SK: "META" },
      UpdateExpression: "SET #c = :v",
      ConditionExpression: "attribute_not_exists(#c)",
      ExpressionAttributeNames: { "#c": `claim_w${offer?.wave ?? 0}` },
      ExpressionAttributeValues: { ":v": me.volunteerId },
    }))
    .then(() => true)
    .catch((err) => { if (err?.name === "ConditionalCheckFailedException") return false; throw err; });
  // The winner's route travels with the task result, so the state machine
  // stores it with the responder in one write (no work after we return:
  // Lambda freezes then). The claim above already decided who won.
  const route = claimed ? await routeP : undefined;
  const won = claimed && (await taskSuccess(taskToken, { volunteerId: me.volunteerId, name: me.name, etaS, ...(route ? { route } : {}) }));
  if (won) {
    await setOfferStatus(inc.incidentId, me.volunteerId, "accepted").catch(() => undefined);
    return { ok: true, role: "primary", location: inc.location, place: inc.place, route };
  }
  // Someone else won this wave a moment ago. The state machine records the
  // winner within a second or two, so wait for it before joining as backup.
  let fresh = (await getIncident(inc.incidentId))!;
  for (let i = 0; i < 8 && fresh.status === "dispatching"; i++) {
    await new Promise((r) => setTimeout(r, 500));
    fresh = (await getIncident(inc.incidentId))!;
  }
  if (fresh.status === "accepted" || fresh.status === "on_scene") {
    const route = await routeP;
    let added = false;
    await updateResponders(inc.incidentId, (rs) => {
      if (rs.some((r) => r.volunteerId === me.volunteerId)) return undefined;
      added = true;
      return { responders: [...rs, { volunteerId: me.volunteerId, name: me.name, acceptedAt: now(), etaS, role: "backup" as const, ...(route ? { route } : {}) }] };
    });
    if (added) {
      await addEvent(inc.incidentId, "backup_accepted", { name: me.name, etaS });
      await publishEvent(inc.incidentId, "backup_accepted", { name: me.name, etaS });
    }
    await setOfferStatus(inc.incidentId, me.volunteerId, "accepted").catch(() => undefined);
    return { ok: true, role: "backup", location: fresh.location, place: fresh.place, route };
  }
  throw new HttpError(409, "This request has expired. Thank you for responding.");
}

async function arrived(e: Event, p: Record<string, string>) {
  const c = requireCaller(e);
  // Strongly consistent: an "I'm here" right after accepting must see that accept.
  const inc = await mustGet(p.id, true);
  return markArrived(inc, c.sub);
}

export async function markArrived(inc: Incident, volunteerId: string) {
  const r = inc.responders.find((x) => x.volunteerId === volunteerId);
  if (!r) throw new HttpError(403, "You are not a responder on this incident");
  if (r.arrivedAt) return { ok: true };
  const at = now();
  // Arrival is what matters, whether or not the state machine is still waiting for it.
  let first = false; // the auto-arrival and the button can fire together: log it once
  const fresh = (await updateResponders(inc.incidentId, (rs, cur) => {
    first = rs.some((x) => x.volunteerId === volunteerId && !x.arrivedAt);
    if (!first) return undefined;
    return {
      responders: rs.map((x) => (x.volunteerId === volunteerId ? { ...x, arrivedAt: at } : x)),
      set: cur.status === "closed" ? {} : { status: "on_scene" },
    };
  })) ?? inc;
  if (!first) return { ok: true };
  const secs = Math.round((Date.parse(at) - Date.parse(inc.createdAt)) / 1000);
  await addEvent(inc.incidentId, "arrived", { name: r.name, secondsFromSos: secs });
  await publishEvent(inc.incidentId, "arrived", { name: r.name, secondsFromSos: secs });
  if (!inc.demo) metric("SecondsToVolunteerArrival", secs);
  if (fresh.arrivalToken) await taskSuccess(fresh.arrivalToken, { volunteerId, at });
  return { ok: true };
}

/** "Send me a test alert": a judge-mode incident ~250 m from the volunteer,
 *  where they are the only real person asked (first, before any simulated
 *  volunteer). Lets anyone try the whole responder side with one phone. */
async function drill(e: Event) {
  const c = requireCaller(e);
  if ((await countHit(`drill#${c.sub}`, 3600)) > 6) throw new HttpError(429, "That's enough drills for this hour. Thank you for practising!");
  const me = await ensureMe(c);
  const b = body(e);
  const here = b.lat !== undefined ? readPoint(b) : me.base;
  if (!here) throw new HttpError(400, "Set your base location first");
  const bearing = Math.random() * 2 * Math.PI;
  const loc = {
    lat: here.lat + (250 * Math.cos(bearing)) / 111320,
    lng: here.lng + (250 * Math.sin(bearing)) / (111320 * Math.cos((here.lat * Math.PI) / 180)),
  };
  const { incidentId, s, place } = await newIncident(loc, { lang: b.lang }, true, { drill: true, drillVolunteerId: c.sub, drillFrom: here });
  // Two simulated neighbours further away who never answer, so the drill
  // still shows the next wave if the volunteer lets the offer run out.
  const bots = [["Meera (sim)", 900, 60], ["Dev (sim)", 1100, 220]] as const;
  await batchPut(bots.map(([name, dist, deg], i) => {
    const rad = (deg * Math.PI) / 180;
    const base = { lat: loc.lat + (dist * Math.cos(rad)) / 111320, lng: loc.lng + (dist * Math.sin(rad)) / (111320 * Math.cos((loc.lat * Math.PI) / 180)) };
    const id = `bot-${incidentId}-${i}`;
    return { PK: `VOL#${id}`, SK: "PROFILE", volunteerId: id, name, onDuty: true, base, certified: false, isBot: true, botBehaviour: "ignore", demoIncidentId: incidentId, GSI1PK: `DUTY#${geohash(base)}`, GSI1SK: id, createdAt: now(), ttl: ttlDays(1) };
  }));
  const executionArn = await startDispatch(incidentId, true);
  await patchIncident(incidentId, { executionArn });
  return { incidentId, place, location: loc, token: signToken(s.tokenSecret, incidentId, "bystander") };
}

// ---------------------------------------------------------------- admin

function requireAdmin(e: Event) {
  const c = requireCaller(e);
  if (!c.isAdmin) throw new HttpError(403, "Admins only");
  return c;
}

async function adminIncidents(e: Event) {
  requireAdmin(e);
  return { incidents: await queryPK("INCIDENTS", 50) };
}

async function adminVolunteers(e: Event) {
  requireAdmin(e);
  const r = await ddb.send(new ScanCommand({ TableName: TABLE, FilterExpression: "SK = :p AND attribute_not_exists(isBot)", ExpressionAttributeValues: { ":p": "PROFILE" }, Limit: 1000 }));
  return { volunteers: (r.Items ?? []).map((v) => meView(v as Volunteer)) };
}

async function adminApprove(e: Event, p: Record<string, string>) {
  requireAdmin(e);
  const v = await getVolunteer(p.id);
  if (!v) throw new HttpError(404, "No such volunteer");
  const approve = body(e).approve !== false;
  await putVolunteer({ ...v, certified: approve, certificate: { ...(v.certificate ?? { status: "none" }), status: approve ? "verified" : "rejected" } });
  return { ok: true };
}

async function policyLog(e: Event) {
  requireAdmin(e);
  return { decisions: await queryPK("POLICY", 60) };
}

export const _test = { routes };
