// Small, dependency-free geo helpers: distance, geohash cells, and the
// walking-time ranking rule. Pure functions, so they are unit-tested.

export interface Point {
  lat: number;
  lng: number;
}

const R = 6371000; // metres

export function haversine(a: Point, b: Point): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

const BASE32 = "0123456789bcdefghjkmnpqrstuvwxyz";

export function geohash(p: Point, precision = 5): string {
  let latLo = -90, latHi = 90, lngLo = -180, lngHi = 180;
  let hash = "", bit = 0, ch = 0, even = true;
  while (hash.length < precision) {
    if (even) {
      const mid = (lngLo + lngHi) / 2;
      if (p.lng >= mid) { ch = (ch << 1) | 1; lngLo = mid; } else { ch = ch << 1; lngHi = mid; }
    } else {
      const mid = (latLo + latHi) / 2;
      if (p.lat >= mid) { ch = (ch << 1) | 1; latLo = mid; } else { ch = ch << 1; latHi = mid; }
    }
    even = !even;
    if (++bit === 5) { hash += BASE32[ch]; bit = 0; ch = 0; }
  }
  return hash;
}

/** The cell of a point plus its 8 neighbours. Geohash cells have the same
 *  size in degrees everywhere (precision 5: 0.0439° x 0.0439°), so stepping
 *  exactly one cell in each direction always lands in the adjacent cell, at
 *  any latitude and wherever the point sits inside its cell. That covers at
 *  least one full cell (about 4.9 km north-south, 4.9 km x cos(lat) east-west,
 *  so 4.4 km in Kolkata and 4 km in Srinagar) around the patient: more than
 *  the 2 km walk we normally ask, and the 4 km widened search anywhere in India. */
export function neighbourCells(p: Point, precision = 5): string[] {
  const bits = precision * 5;
  const lngStep = 360 / 2 ** Math.ceil(bits / 2);
  const latStep = 180 / 2 ** Math.floor(bits / 2);
  const cells = new Set<string>();
  for (const dy of [-1, 0, 1]) {
    for (const dx of [-1, 0, 1]) {
      cells.add(geohash({ lat: p.lat + dy * latStep, lng: p.lng + dx * lngStep }, precision));
    }
  }
  return [...cells];
}

export interface Candidate {
  volunteerId: string;
  name: string;
  base: Point;
  certified: boolean;
  isBot?: boolean;
  straightM: number;
  routeM?: number;
  routeS?: number;
}

export interface Ranked extends Candidate {
  etaS: number;
  etaSource: "route" | "straight-line";
}

export const WALK_SPEED_MS = 1.3; // brisk walk, m/s
export const DETOUR_LIMIT = 1.8; // route longer than this x straight line => map lacks a path
export const DETOUR_FACTOR = 1.3; // typical urban detour for the fallback
export const MAX_STRAIGHT_M = 2000;

/** Rank candidates by walking time. When the map's route is implausibly long
 *  compared with the straight line (missing footpaths, gated lanes), fall back
 *  to straight line x 1.3 at a brisk walk. Certified volunteers win ties. */
export function rankCandidates(cands: Candidate[]): Ranked[] {
  return cands
    .filter((c) => c.straightM <= MAX_STRAIGHT_M)
    .map((c): Ranked => {
      const fallbackS = (c.straightM * DETOUR_FACTOR) / WALK_SPEED_MS;
      const useRoute =
        c.routeM !== undefined &&
        c.routeS !== undefined &&
        c.routeM <= Math.max(c.straightM * DETOUR_LIMIT, c.straightM + 150);
      return useRoute
        ? { ...c, etaS: Math.round(c.routeS!), etaSource: "route" }
        : { ...c, etaS: Math.round(fallbackS), etaSource: "straight-line" };
    })
    .sort((a, b) => a.etaS - b.etaS || Number(b.certified) - Number(a.certified));
}

/** Split a ranked list into offer waves: two people at a time. */
export function waves<T>(ranked: T[], size = 2, maxWaves = 4): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < ranked.length && out.length < maxWaves; i += size) {
    out.push(ranked.slice(i, i + size));
  }
  return out;
}
