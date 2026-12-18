// Judge mode: no login, no phone needed. A real incident runs through the
// real AWS pipeline; only the volunteers are simulated (and labelled so).
import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { api, type NewIncident, type IncidentView } from "../lib/api";
import { unlockAudio } from "../lib/audio";
import type { Lang } from "../lib/i18n";
import { Nav, Toast, useToast } from "../components/Nav";
import { Emergency } from "../components/Emergency";
import { Room } from "../components/Room";
import { Play, Pin, Check } from "../components/Icons";

const CHECKS: [string, string, (types: Set<string>) => boolean][] = [
  ["Ranked by walking time", "Amazon Location", (s) => s.has("ranked")],
  ["Offer waves", "Step Functions", (s) => s.has("offered")],
  ["A neighbour accepts", "Task token + Cedar", (s) => s.has("accepted")],
  ["Compressions started", "Coach + beat", (s) => s.has("cpr_started")],
  ["On scene, live", "IoT Core", (s) => s.has("arrived")],
  ["Handover note", "Nova 2 Lite", (s) => s.has("handover_ready")],
];

export default function Judge() {
  const [inc, setInc] = useState<NewIncident>();
  const [lang, setLang] = useState<Lang>("hi");
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<"phone" | "room">("phone");
  const [types, setTypes] = useState<Set<string>>(new Set());
  const [toast, setToast] = useToast();

  useEffect(() => {
    if (!inc) return;
    const poll = () => api<IncidentView>(`/incidents/${inc.incidentId}`, { token: inc.token }).then((v) => setTypes(new Set(v.events.map((e) => e.type)))).catch(() => undefined);
    poll();
    const iv = window.setInterval(poll, 3000);
    return () => clearInterval(iv);
  }, [inc]);

  async function start(here: boolean) {
    unlockAudio(); // inside the tap, so the coach can speak on iPhone
    setBusy(true);
    try {
      let at: { lat: number; lng: number } | undefined;
      if (here) {
        at = await new Promise((res) => navigator.geolocation.getCurrentPosition((p) => res({ lat: p.coords.latitude, lng: p.coords.longitude }), () => res(undefined), { timeout: 8000 }));
        if (!at) setToast("Location unavailable, using the Kolkata demo spot");
      }
      setTypes(new Set());
      setInc(await api<NewIncident>("/demo/incidents", { body: { ...(at ?? {}), lang }, auth: false }));
      setTab("phone");
    } catch (e) {
      setToast(String((e as Error).message));
    } finally {
      setBusy(false);
    }
  }

  if (inc) {
    const done = CHECKS.filter(([, , f]) => f(types)).length;
    return (
      <>
        <Nav right={<><span className="pill amber hide-sm">Simulated volunteers · real AWS</span><span className="pill green"><span className="mono">{done}/6</span><span className="hide-sm">proven</span></span><button className="btn sm" onClick={() => setInc(undefined)}>Restart</button></>} />
        <div className="checklist" style={{ paddingTop: 12 }}>
          {CHECKS.map(([h, svc, f]) => (
            <div key={h} className={`check ${f(types) ? "on" : ""}`} title={svc}><i>{f(types) && <Check size={10} />}</i><span>{h}<span className="dim" style={{ fontWeight: 550 }}> · {svc}</span></span></div>
          ))}
        </div>
        <div className="tabs seg">
          <button className={tab === "phone" ? "on" : ""} onClick={() => setTab("phone")}>Bystander phone</button>
          <button className={tab === "room" ? "on" : ""} onClick={() => setTab("room")}>Dispatch room · {done}/6</button>
        </div>
        <div className="judge" data-tab={tab}>
          <div className="phone-wrap"><div className="phone"><div className="inner"><Emergency inc={inc} lang={lang} setLang={setLang} onToast={setToast} onAgain={() => setInc(undefined)} /></div></div></div>
          <div className="room-wrap"><Room incidentId={inc.incidentId} token={inc.token} bots={inc.volunteers} /></div>
        </div>
        <Toast msg={toast} />
      </>
    );
  }

  return (
    <>
      <Nav />
      <main className="wrap">
        <section className="hero hero-grid" style={{ paddingBottom: 0 }}>
          <div className="aura a1" />
          <div>
          <span className="pill amber">Judge mode · 90 seconds · no login</span>
          <h1 style={{ fontSize: "clamp(44px, 6.4vw, 84px)" }}>Watch a cardiac arrest <span className="serif">get answered.</span></h1>
          <p className="lead">This starts a <b>real incident on the live AWS pipeline</b>. Six simulated volunteers are placed around the spot. Everything else is real: walking-time ranking, offer waves, the live map, the Hindi voice coach, and the handover note.</p>
          <div className="row wrapflex">
            <button className="btn primary lg" disabled={busy} onClick={() => start(false)}><Play size={16} /> {busy ? "Starting…" : "Start the emergency"}</button>
            <button className="btn lg" disabled={busy} onClick={() => start(true)}><Pin size={18} /> At my location</button>
            <div className="seg">
              <button className={lang === "hi" ? "on" : ""} onClick={() => setLang("hi")}>हिंदी coach</button>
              <button className={lang === "en" ? "on" : ""} onClick={() => setLang("en")}>English</button>
            </div>
          </div>
          </div>
          <JudgeSide />
        </section>
        <section className="section" style={{ paddingTop: 56 }}>
          <div className="grid g4">
            {[
              ["01", "Allow the microphone", "The coach speaks first, in Hindi. Answer it: “वो साँस नहीं ले रहे” (they're not breathing), or tap No, No."],
              ["02", "Watch the dispatch", "The two nearest by walking time get a push. One ignores, one declines, the next wave accepts and walks the real route at 8× speed."],
              ["03", "Push on the beat", "Phone on a pillow, hands on the phone: it counts. The coach announces when help is near, unprompted."],
              ["04", "End it", "Press “Ambulance here”. Nova 2 Lite writes a bilingual handover note from logged facts only."],
            ].map(([n, h, p]) => (
              <div key={n} className="card lift">
                <div className="mono" style={{ color: "var(--red2)", fontWeight: 800, fontSize: 14 }}>{n}</div>
                <h3 style={{ margin: "10px 0 8px", letterSpacing: "-0.01em" }}>{h}</h3>
                <div className="muted small" style={{ lineHeight: 1.6 }}>{p}</div>
              </div>
            ))}
          </div>
        </section>
      </main>
      <Toast msg={toast} />
    </>
  );
}

/** Right of the intro: where to run it, and exactly what is real. */
function JudgeSide() {
  const [qr, setQr] = useState("");
  useEffect(() => {
    QRCode.toDataURL(`${location.origin}/judge`, { margin: 0, width: 360, color: { dark: "#0b0b0f", light: "#ffffff" } }).then(setQr).catch(() => undefined);
  }, []);
  const real = ["Step Functions offer waves with task tokens", "Amazon Location walking times and routes", "Nova 2 Sonic voice coach (Hindi / English)", "IoT Core live map and CPR rate", "Cedar permissions on every location read", "Nova 2 Lite + Guardrails handover note"];
  return (
    <div className="col judge-side" style={{ gap: 14 }}>
      <div className="card row hide-sm" style={{ gap: 18, alignItems: "center" }}>
        {qr && <img src={qr} alt="QR code: open judge mode on your phone" style={{ width: 112, height: 112, borderRadius: 12, background: "#fff", padding: 8, flex: "none" }} />}
        <div>
          <div style={{ fontWeight: 750, fontSize: 18 }}>Best on a phone</div>
          <div className="small muted" style={{ marginTop: 6, lineHeight: 1.55 }}>Scan to run it on your phone: the coach talks to you, and with the phone on a pillow the accelerometer counts your pushes. On a laptop, tap the circle or press Space on each push instead.</div>
        </div>
      </div>
      <div className="card">
        <div className="tiny muted">Real on this run</div>
        <div className="col" style={{ gap: 8, marginTop: 10 }}>
          {real.map((r) => <div key={r} className="row small" style={{ gap: 10 }}><span style={{ color: "var(--green)" }}><Check size={15} /></span>{r}</div>)}
        </div>
        <div className="small dim" style={{ marginTop: 12, lineHeight: 1.5 }}>Simulated, and labelled: the six volunteers and their walking (8× speed). 108 is never dialled in judge mode.</div>
      </div>
    </div>
  );
}
