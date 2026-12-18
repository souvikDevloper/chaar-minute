// Accepts, backups and arrivals can land within the same second. Every one
// of them must survive. An in-memory table that enforces the same conditional
// write DynamoDB does, with random delays so the writers really interleave.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { GetCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, updateResponders, type Incident } from "../src/lib/db.js";

let item: Record<string, unknown>;
const jitter = () => new Promise((r) => setTimeout(r, Math.random() * 8));

beforeEach(() => {
  item = { PK: "INC#x", SK: "META", incidentId: "x", status: "accepted", responders: [] };
  vi.spyOn(ddb, "send").mockImplementation((async (cmd: unknown) => {
    await jitter();
    if (cmd instanceof GetCommand) return { Item: structuredClone(item) };
    if (cmd instanceof UpdateCommand) {
      const v = cmd.input.ExpressionAttributeValues!;
      const names = cmd.input.ExpressionAttributeNames ?? {};
      if (item.respondersV !== undefined && item.respondersV !== v[":v"]) {
        throw Object.assign(new Error("conditional"), { name: "ConditionalCheckFailedException" });
      }
      item.responders = structuredClone(v[":r"]);
      item.respondersV = v[":n"];
      for (const [k, name] of Object.entries(names)) item[name] = v[`:x${k.slice(2)}`];
      return {};
    }
    throw new Error("unexpected command");
  }) as never);
});

const r = (id: string) => ({ volunteerId: id, name: id, acceptedAt: "t", etaS: 60, role: "backup" as const });

describe("updateResponders", () => {
  it("keeps every change when ten volunteers join at once", async () => {
    await Promise.all(Array.from({ length: 10 }, (_, i) =>
      updateResponders("x", (rs) => ({ responders: [...rs, r(`v${i}`)] }))));
    const ids = (item.responders as Incident["responders"]).map((x) => x.volunteerId).sort();
    expect(ids).toEqual(Array.from({ length: 10 }, (_, i) => `v${i}`).sort());
    expect(item.respondersV).toBe(10);
  });

  it("an arrival racing a backup and a route: nothing is lost", async () => {
    item.responders = [r("priya")];
    item.respondersV = 1;
    await Promise.all([
      updateResponders("x", (rs) => ({ responders: rs.map((x) => (x.volunteerId === "priya" ? { ...x, arrivedAt: "now" } : x)), set: { status: "on_scene" } })),
      updateResponders("x", (rs) => ({ responders: [...rs, r("arjun")] })),
      updateResponders("x", (rs) => ({ responders: rs.map((x) => (x.volunteerId === "priya" ? { ...x, route: [[1, 2], [3, 4]] as [number, number][] } : x)) })),
    ]);
    const rs = item.responders as Incident["responders"];
    const priya = rs.find((x) => x.volunteerId === "priya")!;
    expect(priya.arrivedAt).toBe("now");
    expect(priya.route).toHaveLength(2);
    expect(rs.some((x) => x.volunteerId === "arjun")).toBe(true);
    expect(item.status).toBe("on_scene");
  });

  it("leaves the record alone when the change says so", async () => {
    item.responders = [r("priya")];
    await updateResponders("x", () => undefined);
    expect(item.respondersV).toBeUndefined();
  });
});
