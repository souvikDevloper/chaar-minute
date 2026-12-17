// The beat: a WebAudio click at 110/min (middle of the 100–120 guideline band)
// plus a vibration pulse, scheduled ahead on the audio clock so it never drifts.
export class Metronome {
  private ctx?: AudioContext;
  private timer?: number;
  private next = 0;
  private beat = 0;
  onBeat?: (n: number) => void;

  bpm: number;
  constructor(bpm = 110) { this.bpm = bpm; }

  start() {
    if (this.timer) return;
    this.ctx ??= new AudioContext();
    this.ctx.resume();
    this.next = this.ctx.currentTime + 0.1;
    const tick = () => {
      const ctx = this.ctx!;
      while (this.next < ctx.currentTime + 0.12) {
        this.click(this.next, this.beat % 30 === 0);
        const n = ++this.beat;
        const delay = Math.max(0, (this.next - ctx.currentTime) * 1000);
        window.setTimeout(() => {
          this.onBeat?.(n);
          if ("vibrate" in navigator) navigator.vibrate(40);
        }, delay);
        this.next += 60 / this.bpm;
      }
    };
    tick();
    this.timer = window.setInterval(tick, 25);
  }

  private click(t: number, accent: boolean) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = accent ? 1320 : 880;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.6, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
    o.connect(g).connect(ctx.destination);
    o.start(t);
    o.stop(t + 0.08);
  }

  stop() {
    clearInterval(this.timer);
    this.timer = undefined;
    this.beat = 0;
  }

  get running() { return !!this.timer; }
}

/** DeviceMotion needs a user gesture permission on iOS. */
export async function motionPermission(): Promise<boolean> {
  const DM = (window as unknown as { DeviceMotionEvent?: { requestPermission?: () => Promise<string> } }).DeviceMotionEvent;
  if (!DM) return false;
  if (typeof DM.requestPermission === "function") {
    try { return (await DM.requestPermission()) === "granted"; } catch { return false; }
  }
  return true;
}

/** Play a recorded coaching line (offline fallback when the live coach is unavailable). */
let clip: HTMLAudioElement | undefined;
export function playClip(name: string, lang: "hi" | "en") {
  clip?.pause();
  clip = new Audio(`/audio/${lang}/${name}.mp3`);
  clip.play().catch(() => undefined);
}
