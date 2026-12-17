import { describe, it, expect } from "vitest";
import { signToken, verifyToken } from "../src/lib/secrets";
import { similar } from "../src/handlers/small";

describe("incident capability tokens", () => {
  const S = "test-secret";
  it("round-trips for the right incident", () => {
    expect(verifyToken(S, signToken(S, "abc123def456", "bystander"), "abc123def456")?.role).toBe("bystander");
  });
  it("rejects another incident's token", () => {
    expect(verifyToken(S, signToken(S, "abc123def456", "bystander"), "zzz999zzz999")).toBeUndefined();
  });
  it("rejects a tampered role", () => {
    const t = signToken(S, "abc123def456", "voice").replace(".voice.", ".bystander.");
    expect(verifyToken(S, t, "abc123def456")).toBeUndefined();
  });
  it("rejects an expired token", () => {
    expect(verifyToken(S, signToken(S, "abc123def456", "bystander", -10), "abc123def456")).toBeUndefined();
  });
  it("rejects a token signed with another secret", () => {
    expect(verifyToken(S, signToken("other", "abc123def456", "bystander"), "abc123def456")).toBeUndefined();
  });
});

describe("certificate name match", () => {
  it("matches the volunteer's name on the card", () => {
    expect(similar("SOUMYA DAS", "Soumya Das")).toBe(true);
  });
  it("does not match a different person", () => {
    expect(similar("Rahul Verma", "Soumya Das")).toBe(false);
  });
});
