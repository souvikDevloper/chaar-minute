import { describe, it, expect } from "vitest";
import { handoverFacts, factsNote, unsupportedNumbers, mixedScriptWords } from "../src/handlers/dispatch.js";
import type { Incident } from "../src/lib/db.js";

const base = {
  incidentId: "x", status: "closed", createdAt: "2026-12-17T03:59:25.000Z",
  location: { lat: 22.55, lng: 88.35 }, place: "Maidan, Kolkata",
  responders: [{ volunteerId: "v1", name: "Ananya", role: "primary", etaS: 240, acceptedAt: "2026-12-17T03:59:53.000Z", arrivedAt: "2026-12-17T04:00:40.000Z" }],
  patient: { conscious: false, breathing: false },
  firstCompressionAt: "2026-12-17T04:00:08.000Z",
  cprStats: { compressions: 0, medianRate: 0, inBandPct: 0, handsOffS: 0, durationS: 64, switches: 0 },
} as unknown as Incident;

describe("handover facts", () => {
  it("uses India time and never turns 'not measured' into 'no CPR'", () => {
    const f = handoverFacts(base);
    expect(f["SOS pressed"]).toMatch(/^09:29:25/);
    expect(f["CPR given"]).toMatch(/^yes/);
    expect(f["Compressions counted by phone sensor"]).toMatch(/not measured/);
    expect(f["Seconds from SOS to first compression"]).toBe(43);
  });

  it("template note carries only fact numbers, in both languages", () => {
    const f = handoverFacts(base);
    const note = factsNote(f);
    expect(note).toContain("Maidan, Kolkata");
    expect(note).toMatch(/[ऀ-ॿ]/);
    expect(note).not.toMatch(/no CPR/i);
    expect(unsupportedNumbers(note, f)).toEqual([]);
  });
});

describe("number check", () => {
  const f = handoverFacts(base);
  it("accepts leading-zero variants and 108", () => {
    expect(unsupportedNumbers("SOS at 9:29:25. Call 108. CPR 64 s.", f)).toEqual([]);
  });
  it("catches an invented number", () => {
    expect(unsupportedNumbers("Gave 120 compressions per minute", f)).toEqual(["120"]);
  });

  it("catches words half in Latin, half in Devanagari", () => {
    expect(mixedScriptWords("बystander ने 10:54:51 बजे SOS दबाया।")).toEqual(["बystander"]);
    expect(mixedScriptWords("पास खड़े व्यक्ति ने SOS दबाया। Place: Maidan, Kolkata. स्थान: Maidan")).toEqual([]);
  });
});
