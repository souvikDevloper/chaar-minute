// Volunteer app: sign in, set a base location, go on duty, get offers,
// walk there with live location, then do CPR with the same rhythm coach.
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api, config, type Point, type IncidentView } from "../lib/api";
import { unlockAudio, ring } from "../lib/audio";
import { holdWakeLock } from "../lib/wakelock";
import type { Lang } from "../lib/i18n";
import { signIn, signUp, signOut, onAuth, signedInEmail } from "../lib/auth";
import { connectLive, type Live } from "../lib/live";
import { Nav, Toast, useToast } from "../components/Nav";
import { Walk, Bell, Sun, Badge, Pin, Heart, Arrow } from "../components/Icons";
import { MapView } from "../components/MapView";
import { Rhythm } from "../components/Rhythm";

interface Me { volunteerId: string; name: string; onDuty: boolean; dutyUntil?: string; base?: Point; baseLabel?: string; certified: boolean; certificate?: { status: string; extracted?: Record<string, string> }; morningReminder?: boolean; practiceBest?: number; pushEnabled: boolean }
interface Offer { incidentId: string; etaS: number; distanceM: number; place?: string; expiresInS: number }
interface Mission { incidentId: string; location: Point; place?: string; role: string; route?: [number, number][] }

/** A mission survives a reload or a locked phone: it lives in localStorage
 *  until the volunteer finishes it or the incident closes. */
const missionStore = {
  save(m: Mission) { localStorage.setItem("cm-mission", JSON.stringify({ m, at: Date.now() })); },
  load(): Mission | undefined {
    try { const v = JSON.parse(localStorage.getItem("cm-mission") ?? "null"); return v && Date.now() - v.at < 2 * 3600_000 ? v.m : undefined; } catch { return undefined; }
  },
  clear() { localStorage.removeItem("cm-mission"); },
};

const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const standalone = () => window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

/** Where am I, fast: a recent fix if there is one, never more than ~2 s. */
function quickPosition(): Promise<Point | undefined> {
  return new Promise((res) => {
    const t = setTimeout(() => res(undefined), 2000);
    navigator.geolocation.getCurrentPosition(
      (p) => { clearTimeout(t); res({ lat: p.coords.latitude, lng: p.coords.longitude }); },
      () => { clearTimeout(t); res(undefined); },
      { enableHighAccuracy: false, maximumAge: 120_000, timeout: 2000 },
    );
  });
}

export default function Volunteer() {
  const [email, setEmail] = useState(signedInEmail());
  useEffect(() => onAuth(() => setEmail(signedInEmail())), []);
  const [toast, setToast] = useToast();
  return (
    <>
      <Nav right={email ? <button className="btn sm" onClick={signOut}>Sign out</button> : undefined} />
      <div className="page" style={{ maxWidth: email ? 600 : 1080 }}>{email ? <Dashboard toast={setToast} /> : <AuthForm toast={setToast} />}</div>
      <Toast msg={toast} />
    </>
  );
}

function AuthForm({ toast }: { toast: (s: string) => void }) {
  const [mode, setMode] = useState<"up" | "in">("up");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const c = await config();
      if (mode === "up") await signUp(c.userPoolClientId, email.trim(), pw, name.trim());
      else await signIn(c.userPoolClientId, email.trim(), pw);
    } catch (err) {
      toast((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="vol-auth">
      <div className="col" style={{ gap: 22 }}>
        <div>
          <div className="eyebrow">For CPR-trained neighbours</div>
          <h1 className="page-h">Be the <span className="serif">four-minute</span> neighbour.</h1>
          <p className="soft" style={{ lineHeight: 1.6, fontSize: 17, margin: 0 }}>When someone near you collapses, you get an alert with how far it is <i>on foot</i>. You have 20 seconds to say “I'm going”. Nobody sees where you are, and you see nothing about them, until you accept.</p>
        </div>
        <div className="col" style={{ gap: 10 }}>
          {[
            [<Walk key="w" />, "Ranked by real walking routes", "Not straight lines: a rail line or a wall changes who is closest."],
            [<Bell key="b" />, "Two at a time, 20 seconds each", "No answer? The next two are asked. You are never the only hope."],
            [<Sun key="s" />, "Winter-morning reminder", "6 AM, Dec–Feb, one tap to go on duty when risk peaks."],
            [<Badge key="c" />, "Certificate read by Textract", "Upload your CPR card; verified volunteers are asked first."],
          ].map(([i, h, p]) => (
            <div key={String(h)} className="row" style={{ alignItems: "flex-start", gap: 14 }}>
              <span className="ico">{i}</span>
              <div><b>{h}</b><div className="small muted" style={{ marginTop: 2, lineHeight: 1.5 }}>{p}</div></div>
            </div>
          ))}
        </div>
      </div>
      <div className="col" style={{ gap: 16 }}>
        <div className="notif glass" aria-hidden>
          <div className="row" style={{ gap: 10 }}><span className="heart"><i /></span><b className="small">Chaar Minute</b><span className="small dim" style={{ marginLeft: "auto" }}>now</span></div>
          <div style={{ fontWeight: 800, marginTop: 8 }}>Cardiac arrest · 4 min walk</div>
          <div className="small soft">Someone needs CPR near Park Street. Can you go?</div>
        </div>
        <form className="card col" onSubmit={submit} style={{ gap: 14 }}>
          <div className="seg" style={{ alignSelf: "flex-start" }}>
            <button type="button" className={mode === "up" ? "on" : ""} onClick={() => setMode("up")}>Sign up</button>
            <button type="button" className={mode === "in" ? "on" : ""} onClick={() => setMode("in")}>Sign in</button>
          </div>
          {mode === "up" && <div className="field"><label>Your name</label><input required value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></div>}
          <div className="field"><label>Email</label><input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" /></div>
          <div className="field"><label>Password</label><input required type="password" minLength={8} value={pw} onChange={(e) => setPw(e.target.value)} autoComplete={mode === "up" ? "new-password" : "current-password"} /></div>
          <button className="btn primary lg block" disabled={busy}>{busy ? "…" : mode === "up" ? "Create account" : "Sign in"}</button>
          <div className="small dim center">Judges: no account needed. <Link to="/judge">Try judge mode →</Link></div>
        </form>
      </div>
    </div>
  );
}

function Dashboard({ toast }: { toast: (s: string) => void }) {
  const [me, setMe] = useState<Me>();
  const [offer, setOffer] = useState<Offer>();
  const [mission, setMissionState] = useState<Mission>();
  const [drillUntil, setDrillUntil] = useState(0);
  const setMission = (m?: Mission) => { if (m) missionStore.save(m); else missionStore.clear(); setMissionState(m); };
  const [busy, setBusy] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const load = () => api<Me>("/me").then(setMe).catch((e) => toast(e.message));
  useEffect(() => {
    load();
    // Back after a reload mid-mission? Resume it if the incident is still open.
    const saved = missionStore.load();
    if (saved) api<IncidentView>(`/incidents/${saved.incidentId}`).then((v) => (v.status === "closed" ? missionStore.clear() : setMissionState(saved))).catch(() => missionStore.clear());
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Offers arrive by Web Push; while this page is open we also poll (which also
  // tells the server this phone can be reached right now). Opened from a push?
  // Check at once rather than after the first interval.
  const polling = !mission && (!!me?.onDuty || drillUntil > Date.now());
  // Any tap on this page lets a later alert ring (browsers only allow sound after a tap).
  useEffect(() => {
    const unlock = () => unlockAudio();
    document.addEventListener("pointerdown", unlock, { once: true });
    return () => document.removeEventListener("pointerdown", unlock);
  }, []);
  useEffect(() => {
    if (!polling) return;
    const check = () => api<{ offer: Offer | null }>("/me/offer").then((r) => setOffer(r.offer ?? undefined)).catch(() => undefined);
    check();
    const iv = window.setInterval(check, 2500);
    return () => clearInterval(iv);
  }, [polling]);

  async function startDrill() {
    setBusy("drill");
    try {
      const at = await quickPosition();
      await api("/me/drill", { body: { ...(at ?? {}), lang: (localStorage.getItem("cm-lang") as Lang) ?? "hi" } });
      setDrillUntil(Date.now() + 3 * 60_000);
      toast("Test emergency started about 250 m away. Your alert is coming.");
    } catch (e) { toast((e as Error).message); } finally { setBusy(""); }
  }

  async function update(patch: Record<string, unknown>, label: string) {
    setBusy(label);
    try { setMe(await api<Me>("/me", { method: "PUT", body: patch })); } catch (e) { toast((e as Error).message); } finally { setBusy(""); }
  }

  async function setBaseHere() {
    setBusy("base");
    navigator.geolocation.getCurrentPosition(
      (p) => update({ base: { lat: p.coords.latitude, lng: p.coords.longitude } }, "base"),
      () => { toast("Location permission is needed"); setBusy(""); },
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  }

  async function enablePush() {
    if (!pushSupported()) {
      toast(isIos() && !standalone() ? "On iPhone: tap Share, then Add to Home Screen, and open Chaar Minute from there." : "This browser can't receive alerts. Try Chrome.");
      return;
    }
    setBusy("push");
    try {
      const c = await config();
      const reg = await navigator.serviceWorker.register("/sw.js");
      const perm = await Notification.requestPermission();
      if (perm !== "granted") throw new Error("Notifications were blocked");
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64(c.vapidPublic) });
      await api("/me/push", { body: { subscription: sub.toJSON() } });
      await load();
      toast("Alerts on. You'll be pinged even with the app closed.");
    } catch (e) { toast((e as Error).message); } finally { setBusy(""); }
  }

  async function uploadCert(f: File) {
    setBusy("cert");
    try {
      if (f.size > 10 * 1024 * 1024) throw new Error("That file is over 10 MB. A phone photo of the certificate is enough.");
      const r = await api<{ url: string; fields: Record<string, string> }>("/me/certificate", { body: { contentType: f.type || "image/jpeg" } });
      const form = new FormData();
      Object.entries(r.fields).forEach(([k, v]) => form.append(k, v));
      form.append("file", f); // must come last
      const up = await fetch(r.url, { method: "POST", body: form });
      if (!up.ok) throw new Error("Upload failed. Try a JPG or PNG photo under 10 MB.");
      toast("Reading your certificate with Textract…");
      for (let i = 0; i < 10; i++) {
        await new Promise((res) => setTimeout(res, 2500));
        const m = await api<Me>("/me");
        setMe(m);
        if (m.certificate && m.certificate.status !== "processing" && m.certificate.status !== "none") break;
      }
    } catch (e) { toast((e as Error).message); } finally { setBusy(""); }
  }

  async function respond(decision: "accept" | "decline") {
    if (!offer) return;
    const o = offer;
    setOffer(undefined);
    unlockAudio(); // the beat may be needed on arrival
    try {
      // Where the volunteer actually is, so Amazon Location can draw their walking route.
      const at = decision === "accept" ? await quickPosition() : undefined;
      const r = await api<{ role: string; location: Point; place?: string; route?: [number, number][] }>(`/incidents/${o.incidentId}/respond`, { body: { decision, ...(at ?? {}) } });
      if (decision === "accept") setMission({ incidentId: o.incidentId, location: r.location, place: r.place, role: r.role, route: r.route });
    } catch (e) { toast((e as Error).message); }
  }

  if (mission && me) return <MissionView m={mission} me={me} done={() => setMission(undefined)} toast={toast} />;
  if (!me) return <div className="muted">Loading…</div>;

  const certStatus = me.certificate?.status ?? "none";
  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="row">
        <div className="grow">
          <div className="tiny muted">Volunteer</div>
          <div className="page-h" style={{ fontSize: 34, margin: "4px 0 0" }}>{me.name}</div>
        </div>
        {me.certified ? <span className="pill green"><Badge size={14} /> CPR certified</span> : <span className="pill">Not verified</span>}
      </div>

      <div className={`card duty ${me.onDuty ? "on ring-green" : ""}`}>
        <div className="row">
          <div className={`duty-dot ${me.onDuty ? "on" : ""}`} />
          <div className="grow">
            <div style={{ fontWeight: 800, fontSize: 22, letterSpacing: "-0.02em" }}>{me.onDuty ? "On duty" : "Off duty"}</div>
            <div className="small muted">{me.onDuty ? `Alerts within a 2 km walk of your base${me.dutyUntil ? `, until ${new Date(me.dutyUntil).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : ""}.` : "Go on duty when you're home and free. Duty lasts 12 hours."}</div>
          </div>
          <button className={`switch ${me.onDuty ? "on" : ""}`} aria-label="duty" disabled={!!busy} onClick={() => update({ onDuty: !me.onDuty }, "duty")} />
        </div>
        {me.onDuty && (!me.base || !me.pushEnabled) && <div className="small" style={{ color: "var(--amber)", marginTop: 10 }}>{!me.base ? "Set your base location below so you can be ranked." : "Alerts are off: you'll only be asked while this page is open."}</div>}
        {me.onDuty && me.dutyUntil && Date.parse(me.dutyUntil) - Date.now() < 3 * 3600_000 && <button className="btn sm" style={{ marginTop: 10 }} onClick={() => update({ onDuty: true }, "duty")}>Extend 12 hours</button>}
      </div>

      {isIos() && !standalone() && !me.pushEnabled && (
        <div className="card pad-sm" style={{ borderColor: "rgba(108,178,255,.35)" }}>
          <b>On iPhone, alerts need one step</b>
          <div className="small muted" style={{ marginTop: 4, lineHeight: 1.55 }}>Tap <b>Share</b>, then <b>Add to Home Screen</b>, and open Chaar Minute from your home screen. Then turn on alerts below. Until then you'll only be asked while this page is open.</div>
        </div>
      )}

      <div className="card row">
        <span className="ico"><Walk /></span>
        <div className="grow"><div style={{ fontWeight: 700 }}>Try a test alert</div><div className="small muted">A practice emergency about 250 m from you, with simulated neighbours. You get the real alert, route and coach. Nobody else is alerted.</div></div>
        <button className="btn" onClick={startDrill} disabled={!!busy}>{busy === "drill" ? "…" : drillUntil > Date.now() ? "Waiting…" : "Start"}</button>
      </div>

      <div className="card col" style={{ gap: 10 }}>
        <div className="row"><span className="ico"><Pin /></span><div className="grow" style={{ fontWeight: 700 }}>Base location</div><button className="pill" onClick={setBaseHere} disabled={!!busy}>{busy === "base" ? "…" : me.base ? "Update to here" : "Use where I am"}</button></div>
        {me.base ? <div className="minimap"><MapView center={me.base} markers={[{ id: "me", at: me.base, kind: "vol", state: "going", label: "Your base" }]} zoom={15} interactive={false} /></div> : <div className="small muted">Only the ranking engine reads this. It is never shown to anyone.</div>}
      </div>

      <div className="card row">
        <span className="ico"><Bell /></span>
        <div className="grow"><div style={{ fontWeight: 700 }}>Emergency alerts</div><div className="small muted">{me.pushEnabled ? "On, for this device" : "Needed to reach you when the app is closed"}</div></div>
        {me.pushEnabled ? <span className="pill green">On</span> : <button className="btn" onClick={enablePush} disabled={!!busy}>{busy === "push" ? "…" : "Turn on"}</button>}
      </div>

      <div className="card row">
        <span className="ico"><Sun /></span>
        <div className="grow"><div style={{ fontWeight: 700 }}>Winter-morning reminder</div><div className="small muted">6 AM, Dec–Feb: cardiac arrests peak on cold mornings. One tap to go on duty.</div></div>
        <button className={`switch ${me.morningReminder ? "on" : ""}`} aria-label="morning reminder" disabled={!!busy} onClick={() => update({ morningReminder: !me.morningReminder }, "morning")} />
      </div>

      <div className="card col" style={{ gap: 10 }}>
        <div className="row">
          <span className="ico"><Badge /></span>
          <div className="grow"><div style={{ fontWeight: 700 }}>CPR certificate</div><div className="small muted">Photo of your card. Textract reads the name, course and validity.</div></div>
          <button className="btn" onClick={() => fileRef.current?.click()} disabled={!!busy}>{busy === "cert" ? "Reading…" : "Upload"}</button>
          <input ref={fileRef} type="file" accept="image/*,application/pdf" hidden onChange={(e) => e.target.files?.[0] && uploadCert(e.target.files[0])} />
        </div>
        {certStatus !== "none" && <div className="small"><span className={`pill ${certStatus === "verified" ? "green" : certStatus === "pending" ? "amber" : ""}`}>{certStatus}</span> {me.certificate?.extracted && <span className="muted">{Object.entries(me.certificate.extracted).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join(" · ")}</span>}</div>}
      </div>

      <Link to="/practice" className="card row lift" style={{ textDecoration: "none" }}>
        <span className="ico"><Heart /></span>
        <div className="grow"><div style={{ fontWeight: 700 }}>Practice on a pillow</div><div className="small muted">{me.practiceBest ? `Best: ${me.practiceBest}% in the 100–120 band` : "30 seconds. The phone measures your rate."}</div></div>
        <Arrow />
      </Link>

      {offer && <OfferSheet o={offer} respond={respond} />}
    </div>
  );
}

function OfferSheet({ o, respond }: { o: Offer; respond: (d: "accept" | "decline") => void }) {
  const [left, setLeft] = useState(o.expiresInS);
  useEffect(() => {
    // Ring and buzz until answered: with alerts off, the open page is the only way to reach them.
    const alert = () => { ring(); if ("vibrate" in navigator) navigator.vibrate([300, 120, 300, 120, 600]); };
    alert();
    const buzz = window.setInterval(alert, 2000);
    const iv = window.setInterval(() => setLeft((l) => Math.max(0, l - 1)), 1000);
    return () => { clearInterval(iv); clearInterval(buzz); if ("vibrate" in navigator) navigator.vibrate(0); };
  }, []);
  return (
    <div className="sheet">
      <div className="card col" style={{ gap: 14 }}>
        <div className="row"><span className="pill red"><span className="livedot" /> Cardiac arrest nearby</span><span className="grow" /><span className="mono muted">{left}s</span></div>
        <div style={{ fontSize: 44, fontWeight: 800, letterSpacing: "-0.04em", lineHeight: 1 }}>{Math.max(1, Math.round(o.etaS / 60))} min walk</div>
        <div className="muted">{o.distanceM} m away{o.place ? ` · ${o.place}` : ""}</div>
        <div className="countdown"><div style={{ width: `${(left / 20) * 100}%` }} /></div>
        <div className="row">
          <button className="btn grow" onClick={() => respond("decline")}>Can't go</button>
          <button className="btn green lg grow" onClick={() => respond("accept")}>I'm going</button>
        </div>
      </div>
    </div>
  );
}

function MissionView({ m, me, done, toast }: { m: Mission; me: Me; done: () => void; toast: (s: string) => void }) {
  const [here, setHere] = useState<{ at: Point; acc: number }>();
  const [arrived, setArrived] = useState(false);
  const [cpr, setCpr] = useState(false);
  const [over, setOver] = useState(false);
  const [scene, setScene] = useState<{ patient?: string; bystanderRate?: number; cprSince?: number; others: string[] }>({ others: [] });
  const live = useRef<Live | undefined>(undefined);
  const arriving = useRef(false);
  const lang = ((localStorage.getItem("cm-lang") as Lang) ?? "hi");

  useEffect(() => {
    const release = holdWakeLock();
    // What is happening at the patient's side, so the volunteer walks in prepared.
    const sync = () => api<IncidentView>(`/incidents/${m.incidentId}`).then((v) => {
      if (v.status === "closed") setOver(true);
      const p = v.patient;
      setScene((s) => ({
        ...s,
        patient: p ? `${p.conscious === false ? "Unresponsive" : p.conscious ? "Responsive" : "Unknown"}, ${p.breathing === false ? "not breathing normally" : p.breathing ? "breathing" : "breathing unknown"}` : undefined,
        cprSince: v.firstCompressionAt ? Date.parse(v.firstCompressionAt) : undefined,
        others: v.responders.filter((r) => r.volunteerId !== me.volunteerId).map((r) => `${r.name.replace(" (sim)", "")}${r.arrivedAt ? " (there)" : ""}`),
      }));
    }).catch(() => undefined);
    sync();
    const iv = window.setInterval(sync, 6000);
    live.current = connectLive(m.incidentId, undefined, {
      event: (e) => { if (e.type === "closed" || e.type === "close_requested") setOver(true); else sync(); },
      cpr: (c) => { if (c.by === "bystander") setScene((s) => ({ ...s, bystanderRate: c.rate })); },
    });
    const w = navigator.geolocation.watchPosition(
      (p) => {
        const at = { lat: p.coords.latitude, lng: p.coords.longitude };
        setHere({ at, acc: p.coords.accuracy });
        const d = dist(at, m.location);
        live.current?.publishPos({ name: me.name, lat: at.lat, lng: at.lng, etaS: Math.round(d / 1.3), at: new Date().toISOString() });
      },
      () => undefined,
      { enableHighAccuracy: true, maximumAge: 2000 },
    );
    return () => { release(); clearInterval(iv); navigator.geolocation.clearWatch(w); live.current?.close(); };
  }, [m, me.name, me.volunteerId]);

  async function markArrived() {
    if (arriving.current) return;
    arriving.current = true;
    try { await api(`/incidents/${m.incidentId}/arrived`, { body: {} }); setArrived(true); } catch (e) { arriving.current = false; toast((e as Error).message); }
  }

  const left = here ? dist(here.at, m.location) : undefined;
  // Within 35 m with a good fix counts as arrived: hands are busy, nobody should have to tap.
  useEffect(() => {
    if (!arrived && !over && left !== undefined && here && left < 35 && here.acc < 40) { markArrived(); toast("You're there. Marked as arrived."); }
  }, [left]); // eslint-disable-line react-hooks/exhaustive-deps

  const route = (m.route ?? []).map(([lng, lat]) => ({ lat, lng }));
  const markers = [{ id: "p", at: m.location, kind: "patient" as const }, ...(here ? [{ id: "me", at: here.at, kind: "vol" as const, state: "going", label: "You" }] : [])];
  const cprFor = scene.cprSince ? Math.round((Date.now() - scene.cprSince) / 1000) : undefined;

  if (over && !cpr) {
    return (
      <div className="col" style={{ gap: 14 }}>
        <div className="card ring-green col" style={{ gap: 8 }}>
          <div className="tiny" style={{ color: "var(--green)" }}>Handed over</div>
          <div style={{ fontSize: 26, fontWeight: 800, letterSpacing: "-0.02em" }}>The patient is with the ambulance team.</div>
          <div className="muted">Thank you for going. You can stand down.</div>
        </div>
        <button className="btn block" onClick={done}>Back to duty</button>
      </div>
    );
  }

  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="row"><span className="pill green"><span className="livedot" /> {m.role === "primary" ? "You're the responder" : "You're backup"}</span><span className="grow" />{left !== undefined && !arrived && <span className="mono" style={{ fontWeight: 800, fontSize: 22 }}>{Math.round(left)} m</span>}</div>
      <div className="card pad-sm col" style={{ gap: 4 }} aria-live="polite">
        <div className="tiny muted">At the scene</div>
        <div style={{ fontWeight: 700 }}>{scene.patient ?? "Waiting for the bystander's answers"}</div>
        <div className="small soft">{cprFor !== undefined ? `Bystander has been doing CPR for ${Math.floor(cprFor / 60)}:${String(cprFor % 60).padStart(2, "0")}${scene.bystanderRate ? ` · ${scene.bystanderRate}/min` : ""}` : "Compressions not started yet"}{scene.others.length ? ` · Also coming: ${scene.others.join(", ")}` : ""}</div>
      </div>
      <div style={{ height: "46svh", borderRadius: 22, overflow: "hidden", border: "1px solid var(--line)" }}><MapView center={m.location} markers={markers} route={route} fit zoom={16} /></div>
      <div className="muted">{m.place}{route.length ? " · walking route by Amazon Location" : ""}</div>
      <a className="btn block" href={`https://www.google.com/maps/dir/?api=1&destination=${m.location.lat},${m.location.lng}&travelmode=walking`} target="_blank" rel="noreferrer">Open in Google Maps</a>
      {!arrived ? <button className="btn green lg block" onClick={markArrived}>I've arrived</button> : !cpr && <button className="btn primary lg block" onClick={() => { unlockAudio(); setCpr(true); }}>Take over compressions</button>}
      {arrived && !cpr && <button className="btn block" onClick={() => { setMission(); done(); }}>Done</button>}
      {cpr && (
        <Rhythm
          lang={lang}
          onFirst={() => api(`/incidents/${m.incidentId}/events`, { body: { type: "cpr_started" } }).catch(() => undefined)}
          onTick={(rate) => rate && live.current?.publishCpr({ by: me.name, rate, at: new Date().toISOString() })}
          onSwap={(s) => api(`/incidents/${m.incidentId}/events`, { body: { type: "cpr_switch", data: { switches: s.switches } } }).catch(() => undefined)}
          onEnd={async (stats) => { setCpr(false); await api(`/incidents/${m.incidentId}/close`, { body: { outcome: "handed_to_ambulance", cprStats: stats } }).catch(() => undefined); setOver(true); }}
        />
      )}
    </div>
  );

  function setMission() { missionStore.clear(); }
}

function dist(a: Point, b: Point) {
  const R = 6371000, r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function urlB64(s: string) {
  const pad = "=".repeat((4 - (s.length % 4)) % 4);
  const raw = atob((s + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
