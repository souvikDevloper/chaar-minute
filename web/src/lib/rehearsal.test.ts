import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rehearsal } from "./rehearsal";

function stub(search: string) {
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
  vi.stubGlobal("location", { search });
}
const go = (search: string) => vi.stubGlobal("location", { search });

describe("rehearsal switch", () => {
  beforeEach(() => { vi.useFakeTimers(); stub(""); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("is off unless asked for", () => expect(rehearsal()).toBe(false));
  it("turns on with ?rehearsal=1 and survives a reload without the query", () => {
    go("?rehearsal=1"); expect(rehearsal()).toBe(true);
    go(""); expect(rehearsal()).toBe(true);
  });
  it("expires after 8 hours, so 108 dials again", () => {
    go("?rehearsal=1"); rehearsal(); go("");
    vi.advanceTimersByTime(8 * 3600_000 + 1);
    expect(rehearsal()).toBe(false);
  });
  it("?rehearsal=0 ends it at once", () => {
    go("?rehearsal=1"); rehearsal();
    go("?rehearsal=0"); expect(rehearsal()).toBe(false);
  });
});
