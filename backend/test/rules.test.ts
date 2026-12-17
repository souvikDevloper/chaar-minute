import { describe, it, expect } from "vitest";
import { eligible, arrivalWindowS, bestResponder, clientIp } from "../src/lib/rules.js";
import type { Volunteer } from "../src/lib/db.js";

const NOW = Date.parse("2026-12-17T10:00:00Z");
const vol = (x: Partial<Volunteer>): Volunteer => ({
  PK: "VOL#v", SK: "PROFILE", volunteerId: "v", name: "V", onDuty: true, certified: false, createdAt: "",
  base: { lat: 22.55, lng: 88.35 }, push: { endpoint: "x" }, ...x,
});
const real = { incidentId: "inc1", demo: false };
const demo = { incidentId: "inc1", demo: true };

describe("who may be asked", () => {
  it("a judge-mode demo never alerts a real volunteer", () => {
    expect(eligible(vol({}), demo, NOW)).toBe(false);
  });
  it("a demo reaches only its own simulated volunteers", () => {
    expect(eligible(vol({ isBot: true, demoIncidentId: "inc1" }), demo, NOW)).toBe(true);
    expect(eligible(vol({ isBot: true, demoIncidentId: "other" }), demo, NOW)).toBe(false);
  });
  it("a drill reaches exactly the volunteer who asked for it", () => {
    const drill = { ...demo, drillVolunteerId: "v" };
    expect(eligible(vol({ onDuty: false }), drill, NOW)).toBe(true);
    expect(eligible(vol({ volunteerId: "someone-else" }), drill, NOW)).toBe(false);
  });
  it("a real incident never reaches a simulated volunteer", () => {
    expect(eligible(vol({ isBot: true, demoIncidentId: "inc1" }), real, NOW)).toBe(false);
  });
  it("needs on duty, a base and a way to be reached", () => {
    expect(eligible(vol({}), real, NOW)).toBe(true);
    expect(eligible(vol({ onDuty: false }), real, NOW)).toBe(false);
    expect(eligible(vol({ base: undefined }), real, NOW)).toBe(false);
    expect(eligible(vol({ push: undefined }), real, NOW)).toBe(false);
    expect(eligible(vol({ push: undefined, lastSeenAt: new Date(NOW - 30_000).toISOString() }), real, NOW)).toBe(true);
    expect(eligible(vol({ push: undefined, lastSeenAt: new Date(NOW - 300_000).toISOString() }), real, NOW)).toBe(false);
  });
  it("duty expires", () => {
    expect(eligible(vol({ dutyUntil: new Date(NOW + 60_000).toISOString() }), real, NOW)).toBe(true);
    expect(eligible(vol({ dutyUntil: new Date(NOW - 60_000).toISOString() }), real, NOW)).toBe(false);
  });
});

describe("overdue window", () => {
  it("scales with the walk, within 4 and 20 minutes", () => {
    expect(arrivalWindowS(60)).toBe(240);
    expect(arrivalWindowS(300)).toBe(570);
    expect(arrivalWindowS(5000)).toBe(1200);
  });
});

describe("responder to show", () => {
  const at = (s: number) => new Date(NOW - s * 1000).toISOString();
  it("prefers whoever has arrived", () => {
    const r = bestResponder([
      { volunteerId: "a", name: "A", acceptedAt: at(600), etaS: 300, role: "primary" },
      { volunteerId: "b", name: "B", acceptedAt: at(60), etaS: 400, role: "backup", arrivedAt: at(5) },
    ], NOW);
    expect(r?.name).toBe("B");
  });
  it("otherwise whoever is soonest", () => {
    const r = bestResponder([
      { volunteerId: "a", name: "A", acceptedAt: at(10), etaS: 600, role: "primary" },
      { volunteerId: "b", name: "B", acceptedAt: at(10), etaS: 200, role: "backup" },
    ], NOW);
    expect(r?.name).toBe("B");
  });
});

describe("client IP behind CloudFront", () => {
  it("trusts CloudFront's viewer address header", () => {
    expect(clientIp({ "cloudfront-viewer-address": "49.36.10.20:51234", "x-forwarded-for": "1.1.1.1, 9.9.9.9, 3.172.70.1" })).toBe("49.36.10.20");
    expect(clientIp({ "cloudfront-viewer-address": "2401:4900:1c2a::5:443" })).toBe("2401:4900:1c2a::5");
  });
  it("otherwise takes the entry CloudFront appended, ignoring spoofed ones and the edge", () => {
    expect(clientIp({ "x-forwarded-for": "49.36.10.20, 3.172.70.228" })).toBe("49.36.10.20");
    expect(clientIp({ "x-forwarded-for": "1.1.1.1, 49.36.10.20, 3.172.70.228" })).toBe("49.36.10.20");
    expect(clientIp({}, "3.172.70.1")).toBe("3.172.70.1");
  });
});
