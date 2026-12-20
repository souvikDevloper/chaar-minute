// One AudioContext for the whole app: the voice coach, the 110/min beat and the
// recorded clips. iPhone Safari only lets a page make sound from a context that
// was started inside a tap, and a context made later (after a network call)
// stays silent. So every button that leads to sound calls unlockAudio() first,
// synchronously, and everything else plays through the same context.
let ctx: AudioContext | undefined;

export function audioCtx(): AudioContext {
  ctx ??= new AudioContext({ latencyHint: "interactive" });
  return ctx;
}

/** Call at the very start of a click/tap handler, before any await. */
export function unlockAudio() {
  const c = audioCtx();
  if (c.state !== "running") c.resume().catch(() => undefined);
  // Playing one silent sample completes the unlock on older iOS versions.
  const b = c.createBuffer(1, 1, 22050);
  const s = c.createBufferSource();
  s.buffer = b;
  s.connect(c.destination);
  s.start(0);
}

/** A phone-style ring (two short tones), for an alert that arrives while the
 *  page is open. Silent if the page was never tapped (the browser forbids it);
 *  the vibration still runs. */
export function ring() {
  const c = audioCtx();
  if (c.state !== "running") return;
  const t0 = c.currentTime;
  for (const [i, f] of [880, 1175, 880, 1175].entries()) {
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = "sine";
    o.frequency.value = f;
    const t = t0 + i * 0.18;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.35, t + 0.02);
    g.gain.linearRampToValueAtTime(0, t + 0.16);
    o.connect(g).connect(c.destination);
    o.start(t);
    o.stop(t + 0.17);
  }
}

/** resume(), but never hang: on iOS it stays pending forever outside a tap. */
export async function ensureRunning(timeoutMs = 1500) {
  const c = audioCtx();
  if (c.state === "running") return true;
  await Promise.race([c.resume().catch(() => undefined), new Promise((r) => setTimeout(r, timeoutMs))]);
  return (c.state as AudioContextState) === "running"; // state changed during the await
}

// ---------------------------------------------------------------- clips
const buffers = new Map<string, Promise<AudioBuffer | undefined>>();
let current: AudioBufferSourceNode | undefined;

function load(url: string) {
  let p = buffers.get(url);
  if (!p) {
    p = fetch(url)
      .then((r) => r.arrayBuffer())
      .then((ab) => audioCtx().decodeAudioData(ab))
      .catch(() => undefined);
    buffers.set(url, p);
  }
  return p;
}

/** Warm the cache (the service worker also keeps these for offline use). */
export function preloadClips(lang: "hi" | "en", names: string[]) {
  names.forEach((n) => load(`/audio/${lang}/${n}.mp3`));
}

/** A recorded coaching line. Through Web Audio, so it plays from timers too. */
export async function playClip(name: string, lang: "hi" | "en") {
  const b = await load(`/audio/${lang}/${name}.mp3`);
  if (!b) return;
  await ensureRunning();
  try { current?.stop(); } catch { /* already ended */ }
  const s = audioCtx().createBufferSource();
  s.buffer = b;
  s.connect(audioCtx().destination);
  s.start();
  current = s;
}
