// Chest-compression detector for a phone lying on the chest (or a pillow)
// under the rescuer's hands. Input: raw accelerationIncludingGravity samples
// from DeviceMotion. Output: each compression, the live rate, and summary
// stats. Pure and synchronous, so it is unit-tested with synthetic motion.
//
// Method: estimate gravity with a slow low-pass filter, project the linear
// acceleration onto it (works whatever the phone's orientation), remove
// drift with a ~1 s moving average, smooth lightly, then count one
// compression per full swing using hysteresis thresholds that adapt to the
// signal's own strength. Depth is an estimate from the swing amplitude
// (assuming sinusoidal motion) and is labelled experimental in the UI.

export interface Sample {
  t: number; // ms
  x: number;
  y: number;
  z: number; // accelerationIncludingGravity, m/s²
}

export interface Compression {
  t: number;
  rate: number; // instantaneous, per minute
  depthCm: number; // estimate
}

export interface CprStats {
  durationS: number;
  compressions: number;
  medianRate: number;
  inBandPct: number;
  handsOffS: number;
  switches: number;
  /** How compressions were counted: the motion sensor, taps, or not at all. */
  source?: "sensor" | "tap" | "none";
}

export const BAND = { min: 100, max: 120 };
const PAUSE_MS = 2000;

export class CompressionDetector {
  private g = { x: 0, y: 0, z: 0 };
  private gReady = 0;
  private hist: { t: number; v: number }[] = [];
  private smooth: number[] = [];
  private state: "low" | "high" | "idle" = "idle";
  private swingMax = 0;
  private swingMin = 0;
  private lastCompression = 0;
  private intervals: number[] = [];
  private rms = 0;
  readonly compressions: Compression[] = [];
  private startT = 0;
  private lastT = 0;
  private handsOffMs = 0;
  switches = 0;
  private tapped = false;

  /** Feed one motion sample. Returns a Compression when one just completed. */
  push(s: Sample): Compression | undefined {
    if (!this.startT) this.startT = s.t;
    this.lastT = s.t;
    // 1. gravity estimate (slow low-pass, ~0.5 s time constant)
    const a = this.gReady < 30 ? 0.5 : 0.97;
    this.g.x = a * this.g.x + (1 - a) * s.x;
    this.g.y = a * this.g.y + (1 - a) * s.y;
    this.g.z = a * this.g.z + (1 - a) * s.z;
    this.gReady++;
    const gn = Math.hypot(this.g.x, this.g.y, this.g.z) || 1;
    // 2. linear acceleration along gravity
    const v = ((s.x - this.g.x) * this.g.x + (s.y - this.g.y) * this.g.y + (s.z - this.g.z) * this.g.z) / gn;
    // 3. drift removal: subtract 1 s moving average
    this.hist.push({ t: s.t, v });
    while (this.hist.length && s.t - this.hist[0].t > 1000) this.hist.shift();
    const mean = this.hist.reduce((acc, h) => acc + h.v, 0) / this.hist.length;
    const hp = v - mean;
    // 4. light smoothing (3-sample moving average)
    this.smooth.push(hp);
    if (this.smooth.length > 3) this.smooth.shift();
    const y = this.smooth.reduce((acc, q) => acc + q, 0) / this.smooth.length;
    // 5. adaptive threshold from running RMS
    this.rms = Math.sqrt(0.98 * this.rms * this.rms + 0.02 * y * y);
    const th = Math.max(0.8, 0.45 * this.rms * Math.SQRT2);
    if (this.gReady < 30) return undefined;

    let done: Compression | undefined;
    if (this.state === "idle" || this.state === "low") {
      this.swingMin = Math.min(this.swingMin, y);
      if (y > th) {
        this.state = "high";
        this.swingMax = y;
      }
    } else {
      this.swingMax = Math.max(this.swingMax, y);
      if (y < -th) {
        // one full swing = one compression
        this.state = "low";
        done = this.record(s.t, this.swingMax - this.swingMin); // peak-to-peak acceleration
        this.swingMin = y;
        this.swingMax = 0;
      }
    }
    return done;
  }

  /** Count one compression at time t. `app` (peak-to-peak acceleration)
   *  gives a depth estimate; a tap has none. */
  private record(t: number, app?: number): Compression | undefined {
    const dt = this.lastCompression ? t - this.lastCompression : 0;
    if (this.lastCompression && dt > 300 && dt < 1500) {
      this.intervals.push(dt);
      if (this.intervals.length > 6) this.intervals.shift();
    } else if (dt >= PAUSE_MS) {
      this.handsOffMs += dt - 545; // count the gap beyond one normal interval at 110/min
      this.intervals = [];
    }
    if (dt !== 0 && dt <= 300) return undefined; // faster than 200/min: a bounce, not a push
    this.lastCompression = t;
    const rate = this.intervals.length ? Math.round(60000 / median(this.intervals)) : 0;
    const f = rate ? rate / 60 : 1.83;
    const depthCm = app === undefined ? 0 : Math.round(((app / 2) / (2 * Math.PI * f) ** 2) * 2 * 100 * 10) / 10;
    const c = { t, rate, depthCm };
    this.compressions.push(c);
    return c;
  }

  /** A compression counted by hand: a tap or a key press with each push, for
   *  laptops and phones without a motion sensor. Same rate and stats logic. */
  tap(t: number): Compression | undefined {
    if (!this.startT) this.startT = t;
    this.lastT = Math.max(this.lastT, t);
    this.tapped = true;
    return this.record(t);
  }

  /** Advance the clock without a sample, so pauses show up in tap mode. */
  tick(t: number) {
    if (this.startT) this.lastT = Math.max(this.lastT, t);
  }

  /** Live rate: 0 when the hands have stopped. */
  get rate(): number {
    if (!this.lastCompression || this.lastT - this.lastCompression > PAUSE_MS) return 0;
    return this.intervals.length >= 2 ? Math.round(60000 / median(this.intervals)) : 0;
  }

  get paused(): boolean {
    return !!this.lastCompression && this.lastT - this.lastCompression > PAUSE_MS;
  }

  stats(): CprStats {
    const rates = this.compressions.map((c) => c.rate).filter((r) => r > 0);
    const inBand = rates.filter((r) => r >= BAND.min && r <= BAND.max).length;
    const trailingPause = this.paused ? this.lastT - this.lastCompression : 0;
    return {
      durationS: Math.round((this.lastT - this.startT) / 1000),
      compressions: this.compressions.length,
      medianRate: rates.length ? Math.round(median(rates)) : 0,
      inBandPct: rates.length ? Math.round((inBand * 100) / rates.length) : 0,
      handsOffS: Math.round((this.handsOffMs + trailingPause) / 1000),
      switches: this.switches,
      source: !this.compressions.length ? "none" : this.tapped ? "tap" : "sensor",
    };
  }
}

export function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Coaching cue for the current rate. */
export function cue(rate: number): "start" | "faster" | "slower" | "good" {
  if (!rate) return "start";
  if (rate < BAND.min - 3) return "faster";
  if (rate > BAND.max + 5) return "slower";
  return "good";
}
