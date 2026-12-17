import { describe, it, expect } from "vitest";
import { haversine, geohash, neighbourCells, rankCandidates, waves, type Candidate } from "../src/lib/geo";

const c = (id: string, straightM: number, routeM?: number, routeS?: number, certified = false): Candidate =>
  ({ volunteerId: id, name: id, base: { lat: 0, lng: 0 }, certified, straightM, routeM, routeS }) as Candidate;

describe("geo", () => {
  it("haversine matches a known distance (Howrah Bridge → Victoria Memorial ≈ 3.6 km)", () => {
    const d = haversine({ lat: 22.5851, lng: 88.3468 }, { lat: 22.5448, lng: 88.3426 });
    expect(d).toBeGreaterThan(4400);
    expect(d).toBeLessThan(4600);
  });

  it("geohash cells and their 8 neighbours", () => {
    const p = { lat: 22.555, lng: 88.348 };
    expect(geohash(p)).toHaveLength(5);
    const n = neighbourCells(p);
    expect(n).toContain(geohash(p));
    expect(new Set(n).size).toBe(9);
  });
});

describe("rankCandidates", () => {
  it("ranks by walking time, not straight-line distance", () => {
    // B is closer as the crow flies, but the streets wind (1.7× detour): A walks there first.
    const r = rankCandidates([c("A", 400, 450, 346), c("B", 300, 520, 400)]);
    expect(r.map((x) => x.volunteerId)).toEqual(["A", "B"]);
  });

  it("falls back to straight line × 1.3 when the map has no footpath (detour > 1.8×)", () => {
    const [r] = rankCandidates([c("campus", 450, 1488, 1150)]);
    expect(r.etaSource).toBe("straight-line");
    expect(r.etaS).toBe(Math.round((450 * 1.3) / 1.3));
  });

  it("drops anyone further than 2 km in a straight line", () => {
    expect(rankCandidates([c("far", 2100, 2300, 1700)])).toHaveLength(0);
  });

  it("breaks ties in favour of certified volunteers", () => {
    const r = rankCandidates([c("x", 300, 350, 270, false), c("y", 300, 350, 270, true)]);
    expect(r[0].volunteerId).toBe("y");
  });

  it("makes waves of two, at most four waves", () => {
    const w = waves([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(w).toEqual([[1, 2], [3, 4], [5, 6], [7, 8]]);
  });
});
