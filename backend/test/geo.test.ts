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

  // Anywhere in India, a volunteer within 2 km (4 km in the widened search) must be in one of the
  // patient's 9 cells, including when the patient stands right at a cell edge. The old
  // cos(lat)-scaled step skipped the east/west neighbour near edges (e.g. Panskura, 22.3° N).
  it("finds every volunteer within reach, anywhere in India, even at a cell edge", () => {
    let seed = 42;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const offset = (p: { lat: number; lng: number }, m: number, bearing: number) => ({
      lat: p.lat + (m * Math.cos(bearing)) / 111_320,
      lng: p.lng + (m * Math.sin(bearing)) / (111_320 * Math.cos((p.lat * Math.PI) / 180)),
    });
    const misses: string[] = [];
    const cell = 360 / 2 ** 13;
    const towns = [{ lat: 22.3135, lng: 87.7797 }, { lat: 22.555, lng: 88.348 }, { lat: 34.08, lng: 74.8 }, { lat: 8.5, lng: 76.95 }, { lat: 23.26, lng: 69.67 }];
    const points = [
      ...towns,
      // Points hugging every edge of a cell
      ...towns.flatMap((t) => [0.0005, 0.9995].flatMap((fx) => [0.0005, 0.5, 0.9995].map((fy) => ({
        lat: Math.floor((t.lat + 90) / cell) * cell - 90 + fy * cell,
        lng: Math.floor((t.lng + 180) / cell) * cell - 180 + fx * cell,
      })))),
      ...Array.from({ length: 300 }, () => ({ lat: 8 + rnd() * 27, lng: 68 + rnd() * 29 })),
    ];
    for (const p of points) {
      const cells = new Set(neighbourCells(p));
      for (let k = 0; k < 16; k++) {
        const reach = p.lat < 34 ? 4000 : 2000;
        const q = offset(p, reach * (k % 2 ? 1 : 0.5), (k / 16) * 2 * Math.PI);
        if (!cells.has(geohash(q))) misses.push(`${p.lat.toFixed(4)},${p.lng.toFixed(4)} → ${q.lat.toFixed(4)},${q.lng.toFixed(4)}`);
      }
    }
    expect(misses).toEqual([]);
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
