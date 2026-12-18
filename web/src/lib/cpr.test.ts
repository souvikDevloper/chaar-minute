import { describe, it, expect } from "vitest";
import { CompressionDetector, cue, type Sample } from "./cpr";

// Synthetic chest motion: a phone lying flat (gravity on z) moving up and
// down sinusoidally at a given rate and depth, sampled at 60 Hz, with sensor
// noise and a small tilt so the projection onto gravity is exercised.
function motion(bpm: number, seconds: number, depthCm = 5.5, noise = 0.6, seed = 1, startT = 0): Sample[] {
  let r = seed;
  const rnd = () => ((r = (r * 16807) % 2147483647) / 2147483647 - 0.5) * 2;
  const f = bpm / 60;
  const w = 2 * Math.PI * f;
  const A = depthCm / 100 / 2; // amplitude in metres
  const out: Sample[] = [];
  for (let i = 0; i < seconds * 60; i++) {
    const t = startT + (i * 1000) / 60;
    const acc = -A * w * w * Math.sin((w * t) / 1000); // d²/dt² of A sin(wt)
    const tilt = 0.15;
    out.push({
      t,
      x: 9.81 * Math.sin(tilt) + acc * Math.sin(tilt) + noise * rnd(),
      y: noise * rnd(),
      z: 9.81 * Math.cos(tilt) + acc * Math.cos(tilt) + noise * rnd(),
    });
  }
  return out;
}

function run(samples: Sample[]) {
  const d = new CompressionDetector();
  for (const s of samples) d.push(s);
  return d;
}

describe("CompressionDetector", () => {
  for (const bpm of [80, 100, 110, 120, 140]) {
    it(`measures ${bpm}/min within ±3`, () => {
      const d = run(motion(bpm, 30));
      const st = d.stats();
      expect(Math.abs(st.medianRate - bpm)).toBeLessThanOrEqual(3);
      // count: one compression per cycle, allowing for the warm-up second
      expect(st.compressions).toBeGreaterThan((bpm / 60) * 30 * 0.9);
      expect(st.compressions).toBeLessThanOrEqual((bpm / 60) * 30 + 1);
    });
  }

  it("estimates depth roughly (experimental)", () => {
    const d = run(motion(110, 20, 5.5, 0.3));
    const depths = d.compressions.slice(5).map((c) => c.depthCm);
    const avg = depths.reduce((a, b) => a + b, 0) / depths.length;
    expect(avg).toBeGreaterThan(3.5);
    expect(avg).toBeLessThan(8);
  });

  it("ignores a phone lying still (noise only)", () => {
    const d = run(motion(110, 20, 0, 0.6));
    expect(d.stats().compressions).toBeLessThan(3);
  });

  it("detects a pause as hands-off time", () => {
    const a = motion(110, 15, 5.5, 0.5, 1, 0);
    const still = motion(110, 6, 0, 0.3, 2, 15000);
    const b = motion(110, 15, 5.5, 0.5, 3, 21000);
    const d = run([...a, ...still, ...b]);
    const st = d.stats();
    expect(st.handsOffS).toBeGreaterThanOrEqual(4);
    expect(st.handsOffS).toBeLessThanOrEqual(7);
    expect(Math.abs(st.medianRate - 110)).toBeLessThanOrEqual(3);
  });

  it("gives the right cue", () => {
    expect(cue(0)).toBe("start");
    expect(cue(85)).toBe("faster");
    expect(cue(110)).toBe("good");
    expect(cue(140)).toBe("slower");
  });
});

describe("tap mode (no motion sensor)", () => {
  it("measures the rate from taps and notices a pause", () => {
    const d = new CompressionDetector();
    for (let i = 0; i < 20; i++) d.tap(1000 + i * 545); // 110/min
    expect(d.rate).toBeGreaterThanOrEqual(108);
    expect(d.rate).toBeLessThanOrEqual(112);
    expect(d.stats().compressions).toBe(20);
    expect(d.stats().inBandPct).toBeGreaterThan(90);
    d.tick(1000 + 19 * 545 + 3000);
    expect(d.rate).toBe(0);
  });
  it("ignores double taps faster than 200/min", () => {
    const d = new CompressionDetector();
    d.tap(1000); d.tap(1100); d.tap(1545);
    expect(d.stats().compressions).toBe(2);
  });
});
