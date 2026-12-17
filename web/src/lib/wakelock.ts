// Keep the screen on for the whole emergency: a sleeping phone mid-CPR loses
// the beat, the coach and the map. Re-acquired when the tab becomes visible.
export function holdWakeLock(): () => void {
  type WL = { release(): Promise<void> };
  const nav = navigator as Navigator & { wakeLock?: { request(t: "screen"): Promise<WL> } };
  let lock: WL | undefined;
  let gone = false;
  const get = () => { if (!gone && nav.wakeLock && document.visibilityState === "visible") nav.wakeLock.request("screen").then((l) => { lock = l; }).catch(() => undefined); };
  get();
  document.addEventListener("visibilitychange", get);
  return () => { gone = true; document.removeEventListener("visibilitychange", get); lock?.release().catch(() => undefined); };
}
