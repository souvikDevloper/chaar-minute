// Judge mode: no login, no phone needed. A real incident runs through the
// real AWS pipeline; only the volunteers are simulated (and labelled so).
import { useState } from "react";
import { api, type NewIncident } from "../lib/api";
import type { Lang } from "../lib/i18n";
import { Nav, Toast, useToast } from "../components/Nav";
import { Emergency } from "../components/Emergency";
import { Room } from "../components/Room";

export default function Judge() {
  const [inc, setInc] = useState<NewIncident>();
  const [lang, setLang] = useState<Lang>("hi");
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useToast();

  async function start(here: boolean) {
    setBusy(true);
    try {
      let at: { lat: number; lng: number } | undefined;
      if (here) {
        at = await new Promise((res) => navigator.geolocation.getCurrentPosition((p) => res({ lat: p.coords.latitude, lng: p.coords.longitude }), () => res(undefined), { timeout: 8000 }));
        if (!at) setToast("Location unavailable, using the Kolkata demo spot");
      }
      const n = await api<NewIncident>("/demo/incidents", { body: { ...(at ?? {}), lang }, auth: false });
      setInc(n);
    } catch (e) {
      setToast(String((e as Error).message));
    } finally {
      setBusy(false);
    }
  }

  if (inc) {
    return (
      <>
        <Nav right={<><span className="pill amber">Judge mode · simulated volunteers</span><button className="btn" style={{ padding: "8px 14px", fontSize: 14 }} onClick={() => setInc(undefined)}>Restart</button></>} />
        <div className="judge">
          <div className="phone"><div className="inner"><Emergency inc={inc} lang={lang} setLang={setLang} onToast={setToast} /></div></div>
          <Room incidentId={inc.incidentId} token={inc.token} bots={inc.volunteers} />
        </div>
        <Toast msg={toast} />
      </>
    );
  }

  return (
    <>
      <Nav />
      <div className="page">
        <div className="hero" style={{ paddingTop: 24 }}>
          <div className="glow" />
          <div className="section-title" style={{ marginTop: 0 }}>Judge mode · 90 seconds · no login</div>
          <h1 style={{ fontSize: "clamp(40px, 6vw, 72px)" }}>Watch a cardiac arrest<br />get answered.</h1>
          <p className="lead">This starts a real incident on the live AWS pipeline. Six simulated volunteers are placed around the spot. Everything else is real: walking-time ranking, offer waves, the live map, the Hindi voice coach, and the handover note.</p>
          <div className="row wrap" style={{ gap: 12 }}>
            <button className="btn primary big" disabled={busy} onClick={() => start(false)}>{busy ? "Starting…" : "▶  Start the emergency"}</button>
            <button className="btn big" disabled={busy} onClick={() => start(true)}>Use my location</button>
            <button className="pill" onClick={() => setLang(lang === "hi" ? "en" : "hi")}>Coach: {lang === "hi" ? "हिंदी" : "English"}</button>
          </div>
        </div>
        <div className="grid3" style={{ marginTop: 28 }}>
          {[
            ["1", "Allow the microphone", "The coach speaks first, in Hindi. Answer it: “वो साँस नहीं ले रहे” (they're not breathing), or just tap No, No."],
            ["2", "Watch the right side", "Step Functions offers the nearest two by walking time. One ignores, one declines, the next wave accepts and walks the real route (8× speed)."],
            ["3", "Start compressions", "Feel the beat. On a phone lying on a pillow, the accelerometer counts your pushes. Ask the coach “मदद कब आएगी?” (when will help come?)."],
            ["4", "End it", "Press “Ambulance here”. Nova 2 Lite writes the bilingual handover note from logged facts only."],
          ].map(([n, h, p]) => (
            <div key={n} className="card">
              <div className="mono" style={{ color: "var(--red)", fontWeight: 800, fontSize: 28 }}>{n}</div>
              <h3>{h}</h3>
              <div className="muted small" style={{ lineHeight: 1.5 }}>{p}</div>
            </div>
          ))}
        </div>
      </div>
      <Toast msg={toast} />
    </>
  );
}
