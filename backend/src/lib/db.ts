// Single-table DynamoDB access. Keys:
//   Volunteer   PK=VOL#<id>      SK=PROFILE   GSI1PK=DUTY#<geohash5> (only while on duty)
//   Incident    PK=INC#<id>      SK=META
//   Event       PK=INC#<id>      SK=EV#<iso>#<rand>
//   Offer       PK=INC#<id>      SK=OFFER#<volId>   GSI2PK=VOL#<volId> GSI2SK=OFFER#<iso>
//   Practice    PK=PRACTICE      SK=<iso>#<rand>
//   Policy log  PK=POLICY        SK=<iso>#<rand>   (ttl 7 days)
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  BatchGetCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
  BatchWriteCommand,
} from "@aws-sdk/lib-dynamodb";
import { randomUUID } from "node:crypto";
import type { Point } from "./geo.js";

export const TABLE = process.env.TABLE_NAME ?? "chaar-minute";
export const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true },
});

export interface Volunteer {
  PK: string;
  SK: "PROFILE";
  volunteerId: string;
  name: string;
  phone?: string;
  onDuty: boolean;
  base?: Point;
  baseLabel?: string;
  certified: boolean;
  certificate?: { status: "none" | "pending" | "verified" | "rejected"; name?: string; validUntil?: string; s3Key?: string; confidence?: number };
  push?: unknown;
  morningReminder?: boolean;
  practiceBest?: number;
  isBot?: boolean;
  demoIncidentId?: string;
  dutyUntil?: string;
  lastSeenAt?: string;
  GSI1PK?: string;
  GSI1SK?: string;
  createdAt: string;
  ttl?: number;
}

export type IncidentStatus = "dispatching" | "accepted" | "on_scene" | "closed" | "no_volunteers";

export interface Incident {
  PK: string;
  SK: "META";
  incidentId: string;
  status: IncidentStatus;
  location: Point;
  accuracyM?: number;
  place?: string;
  lang: "hi" | "en";
  demo: boolean;
  drill?: boolean;
  drillVolunteerId?: string;
  drillFrom?: Point;
  createdAt: string;
  executionArn?: string;
  closeRequestedAt?: string;
  outcome?: string;
  patient?: { conscious?: boolean; breathing?: boolean; note?: string };
  responders: { volunteerId: string; name: string; acceptedAt: string; etaS: number; arrivedAt?: string; role: "primary" | "backup"; route?: [number, number][] }[];
  /** Bumped on every responder change (see updateResponders). */
  respondersV?: number;
  firstCompressionAt?: string;
  firstCompressionBy?: string;
  closedAt?: string;
  arrivalToken?: string;
  closeToken?: string;
  handover?: string;
  cprStats?: CprStats;
  ttl?: number;
}

export interface CprStats {
  durationS: number;
  compressions: number;
  medianRate: number;
  inBandPct: number;
  handsOffS: number;
  switches: number;
  /** Counted by the motion sensor, or by taps on the screen (no sensor). */
  source?: "sensor" | "tap";
}

export const now = () => new Date().toISOString();
export const ttlDays = (d: number) => Math.floor(Date.now() / 1000) + d * 86400;
export const newId = () => randomUUID().replace(/-/g, "").slice(0, 12);

export async function getIncident(id: string, consistent = false): Promise<Incident | undefined> {
  const r = await ddb.send(new GetCommand({ TableName: TABLE, Key: { PK: `INC#${id}`, SK: "META" }, ConsistentRead: consistent }));
  return r.Item as Incident | undefined;
}

export type Responder = Incident["responders"][number];

/** Change the responder list without losing a concurrent change. Accepts,
 *  backups, routes and arrivals can land within the same second; each one
 *  reads the list, applies `change`, and writes only if nobody wrote in
 *  between (a version number), retrying otherwise. `change` returns the new
 *  list plus any other fields to set, or undefined to leave it alone. */
export async function updateResponders(
  id: string,
  change: (rs: Responder[], inc: Incident) => { responders: Responder[]; set?: Record<string, unknown> } | undefined,
): Promise<Incident | undefined> {
  for (let attempt = 0; attempt < 10; attempt++) {
    const inc = await getIncident(id, true);
    if (!inc) return undefined;
    const next = change(inc.responders ?? [], inc);
    if (!next) return inc;
    const v = inc.respondersV ?? 0;
    const extra = Object.entries(next.set ?? {});
    try {
      await ddb.send(new UpdateCommand({
        TableName: TABLE,
        Key: { PK: `INC#${id}`, SK: "META" },
        UpdateExpression: `SET responders = :r, respondersV = :n${extra.map((_, i) => `, #x${i} = :x${i}`).join("")}`,
        ConditionExpression: "attribute_not_exists(respondersV) OR respondersV = :v",
        ExpressionAttributeNames: extra.length ? Object.fromEntries(extra.map(([k], i) => [`#x${i}`, k])) : undefined,
        ExpressionAttributeValues: { ":r": next.responders, ":n": v + 1, ":v": v, ...Object.fromEntries(extra.map(([, x], i) => [`:x${i}`, x])) },
      }));
      return { ...inc, ...next.set, responders: next.responders, respondersV: v + 1 } as Incident;
    } catch (err) {
      if ((err as { name?: string }).name !== "ConditionalCheckFailedException") throw err;
      await new Promise((r) => setTimeout(r, 40 + Math.random() * 120 * (attempt + 1)));
    }
  }
  throw new Error(`Responders of ${id} kept changing; gave up`);
}

export async function putIncident(i: Incident) {
  await ddb.send(new PutCommand({ TableName: TABLE, Item: i }));
}

export async function patchIncident(id: string, fields: Record<string, unknown>) {
  const names: Record<string, string> = {};
  const values: Record<string, unknown> = {};
  const sets = Object.entries(fields).map(([k, v], i) => {
    names[`#k${i}`] = k;
    values[`:v${i}`] = v;
    return `#k${i} = :v${i}`;
  });
  await ddb.send(
    new UpdateCommand({
      TableName: TABLE,
      Key: { PK: `INC#${id}`, SK: "META" },
      UpdateExpression: `SET ${sets.join(", ")}`,
      ExpressionAttributeNames: names,
      ExpressionAttributeValues: values,
    }),
  );
}

export async function addEvent(incidentId: string, type: string, data: Record<string, unknown> = {}) {
  const at = now();
  const item = { PK: `INC#${incidentId}`, SK: `EV#${at}#${newId().slice(0, 4)}`, type, at, ...data, ttl: ttlDays(30) };
  await ddb.send(new PutCommand({ TableName: TABLE, Item: item }));
  return item;
}

export async function listEvents(incidentId: string) {
  const r = await ddb.send(
    new QueryCommand({
      TableName: TABLE,
      KeyConditionExpression: "PK = :p AND begins_with(SK, :s)",
      ExpressionAttributeValues: { ":p": `INC#${incidentId}`, ":s": "EV#" },
    }),
  );
  return (r.Items ?? []).map(({ PK, SK, ttl, ...rest }) => rest);
}

export async function getVolunteer(id: string): Promise<Volunteer | undefined> {
  const r = await ddb.send(new GetCommand({ TableName: TABLE, Key: { PK: `VOL#${id}`, SK: "PROFILE" } }));
  return r.Item as Volunteer | undefined;
}

export async function putVolunteer(v: Volunteer) {
  await ddb.send(new PutCommand({ TableName: TABLE, Item: v }));
}

/** Read volunteers by id with a strongly consistent read. The on-duty index
 *  (GSI1) is eventually consistent: under load a volunteer written a second
 *  ago may not be in it yet, so a demo's own simulated volunteers are read
 *  this way instead of trusting the index. */
export async function volunteersById(ids: string[]): Promise<Volunteer[]> {
  if (!ids.length) return [];
  const r = await ddb.send(new BatchGetCommand({
    RequestItems: { [TABLE]: { Keys: ids.map((id) => ({ PK: `VOL#${id}`, SK: "PROFILE" })), ConsistentRead: true } },
  }));
  return (r.Responses?.[TABLE] ?? []) as Volunteer[];
}

export async function volunteersInCells(cells: string[]): Promise<Volunteer[]> {
  const out: Volunteer[] = [];
  await Promise.all(
    cells.map(async (c) => {
      let start: Record<string, unknown> | undefined;
      do {
        const r = await ddb.send(
          new QueryCommand({
            TableName: TABLE,
            IndexName: "GSI1",
            KeyConditionExpression: "GSI1PK = :c",
            ExpressionAttributeValues: { ":c": `DUTY#${c}` },
            ExclusiveStartKey: start,
          }),
        );
        out.push(...((r.Items ?? []) as Volunteer[]));
        start = r.LastEvaluatedKey;
      } while (start);
    }),
  );
  return out;
}

export interface Offer {
  PK: string;
  SK: string;
  incidentId: string;
  volunteerId: string;
  wave: number;
  taskToken: string;
  status: "offered" | "accepted" | "declined" | "expired" | "superseded";
  etaS: number;
  straightM: number;
  offeredAt: string;
  GSI2PK: string;
  GSI2SK: string;
  ttl: number;
}

export async function putOffer(o: Offer) {
  await ddb.send(new PutCommand({ TableName: TABLE, Item: o }));
}

export async function getOffer(incidentId: string, volunteerId: string): Promise<Offer | undefined> {
  const r = await ddb.send(new GetCommand({ TableName: TABLE, Key: { PK: `INC#${incidentId}`, SK: `OFFER#${volunteerId}` } }));
  return r.Item as Offer | undefined;
}

export async function listOffers(incidentId: string): Promise<Offer[]> {
  const r = await ddb.send(
    new QueryCommand({
      TableName: TABLE,
      KeyConditionExpression: "PK = :p AND begins_with(SK, :s)",
      ExpressionAttributeValues: { ":p": `INC#${incidentId}`, ":s": "OFFER#" },
    }),
  );
  return (r.Items ?? []) as Offer[];
}

export async function latestOfferFor(volunteerId: string): Promise<Offer | undefined> {
  const r = await ddb.send(
    new QueryCommand({
      TableName: TABLE,
      IndexName: "GSI2",
      KeyConditionExpression: "GSI2PK = :v",
      ExpressionAttributeValues: { ":v": `VOL#${volunteerId}` },
      ScanIndexForward: false,
      Limit: 1,
    }),
  );
  return r.Items?.[0] as Offer | undefined;
}

export async function setOfferStatus(incidentId: string, volunteerId: string, status: Offer["status"], onlyIf?: Offer["status"]) {
  await ddb.send(
    new UpdateCommand({
      TableName: TABLE,
      Key: { PK: `INC#${incidentId}`, SK: `OFFER#${volunteerId}` },
      UpdateExpression: "SET #s = :s",
      ConditionExpression: onlyIf ? "#s = :o" : undefined,
      ExpressionAttributeNames: { "#s": "status" },
      ExpressionAttributeValues: onlyIf ? { ":s": status, ":o": onlyIf } : { ":s": status },
    }),
  );
}

export async function batchPut(items: Record<string, unknown>[]) {
  for (let i = 0; i < items.length; i += 25) {
    await ddb.send(
      new BatchWriteCommand({
        RequestItems: { [TABLE]: items.slice(i, i + 25).map((Item) => ({ PutRequest: { Item } })) },
      }),
    );
  }
}

export async function queryPK(pk: string, limit = 200, forward = false) {
  const r = await ddb.send(
    new QueryCommand({
      TableName: TABLE,
      KeyConditionExpression: "PK = :p",
      ExpressionAttributeValues: { ":p": pk },
      ScanIndexForward: forward,
      Limit: limit,
    }),
  );
  return r.Items ?? [];
}

/** Fixed-window counter for rate limits (one item per key per window, expires itself). */
export async function countHit(key: string, windowS: number): Promise<number> {
  const bucket = Math.floor(Date.now() / 1000 / windowS);
  const r = await ddb.send(new UpdateCommand({
    TableName: TABLE,
    Key: { PK: `RATE#${key}`, SK: String(bucket) },
    UpdateExpression: "ADD c :one SET #t = if_not_exists(#t, :ttl)",
    ExpressionAttributeNames: { "#t": "ttl" },
    ExpressionAttributeValues: { ":one": 1, ":ttl": (bucket + 2) * windowS },
    ReturnValues: "UPDATED_NEW",
  }));
  return Number(r.Attributes?.c ?? 1);
}
