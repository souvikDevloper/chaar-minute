// Volunteer app: sign in, set a base location, go on duty, get offers,
// walk there with live location, then do CPR with the same rhythm coach.
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api, config, type Point } from "../lib/api";
import { signIn, signUp, signOut, onAuth, signedInEmail } from "../lib/auth";
import { connectLive, type Live } from "../lib/live";
import { Nav, Toast, useToast } from "../components/Nav";
import { Walk, Bell, Sun, Badge, Pin, Heart, Arrow } from "../components/Icons";
import { MapView } from "../components/MapView";
import { Rhythm } from "../components/Rhythm";

interface Me { volunteerId: string; name: string; onDuty: boolean; base?: Point; baseLabel?: string; certified: boolean; certificate?: { status: string; extracted?: Record<string, string> }; morningReminder?: boolean; practiceBest?: number; pushEnabled: boolean }
interface Offer { incidentId: string; etaS: number; distanceM: number; place?: string; expiresInS: number }
interface Mission { incidentId: string; location: Point; place?: string; role: string }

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
  const [mission, setMission] = useState<Mission>();
  const [busy, setBusy] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const load = () => api<Me>("/me").then(setMe).catch((e) => toast(e.message));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Offers arrive by Web Push; while this page is open we also poll so nothing is missed.
  useEffect(() => {
    if (!me?.onDuty || mission) return;
    const iv = window.setInterval(() => api<{ offer: Offer | null }>("/me/offer").then((r) => setOffer(r.offer ?? undefined)).catch(() => undefined), 3000);
    return () => clearInterval(iv);
  }, [me?.onDuty, mission]);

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
      const r = await api<{ url: string }>("/me/certificate", { body: { contentType: f.type || "image/jpeg" } });
      const put = await fetch(r.url, { method: "PUT", body: f, headers: { "content-type": f.type || "image/jpeg" } });
      if (!put.ok) throw new Error("Upload failed");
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
    try {
      const r = await api<{ role: string; location: Point; place?: string }>(`/incidents/${o.incidentId}/respond`, { body: { decision } });
      if (decision === "accept") setMission({ incidentId: o.incidentId, location: r.location, place: r.place, role: r.role });
    } catch (e) { toast((e as Error).message); }
  }

  if (mission) return <MissionView m={mission} me={me!} done={() => setMission(undefined)} toast={toast} />;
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
            <div className="small muted">{me.onDuty ? "You can be alerted for emergencies within a 2 km walk of your base." : "Go on duty when you're home and free."}</div>
          </div>
          <button className={`switch ${me.onDuty ? "on" : ""}`} aria-label="duty" disabled={!!busy} onClick={() => update({ onDuty: !me.onDuty }, "duty")} />
        </div>
        {me.onDuty && (!me.base || !me.pushEnabled) && <div className="small" style={{ color: "var(--amber)", marginTop: 10 }}>{!me.base ? "Set your base location below so you can be ranked." : "Turn on alerts below so we can reach you."}</div>}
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
    if ("vibrate" in navigator) navigator.vibrate([300, 120, 300, 120, 600]);
    const iv = window.setInterval(() => setLeft((l) => Math.max(0, l - 1)), 1000);
    return () => clearInterval(iv);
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
  const [here, setHere] = useState<Point>();
  const [arrived, setArrived] = useState(false);
  const [cpr, setCpr] = useState(false);
  const live = useRef<Live | undefined>(undefined);
  useEffect(() => {
    live.current = connectLive(m.incidentId, undefined, {});
    const w = navigator.geolocation.watchPosition(
      (p) => {
        const at = { lat: p.coords.latitude, lng: p.coords.longitude };
        setHere(at);
        const d = dist(at, m.location);
        live.current?.publishPos({ name: me.name, lat: at.lat, lng: at.lng, etaS: Math.round(d / 1.3), at: new Date().toISOString() });
      },
      () => undefined,
      { enableHighAccuracy: true, maximumAge: 2000 },
    );
    return () => { navigator.geolocation.clearWatch(w); live.current?.close(); };
  }, [m, me.name]);

  async function markArrived() {
    try { await api(`/incidents/${m.incidentId}/arrived`, { body: {} }); setArrived(true); setCpr(true); } catch (e) { toast((e as Error).message); }
  }

  const left = here ? dist(here, m.location) : undefined;
  const markers = [{ id: "p", at: m.location, kind: "patient" as const }, ...(here ? [{ id: "me", at: here, kind: "vol" as const, state: "going", label: "You" }] : [])];
  return (
    <div className="col" style={{ gap: 12 }}>
      <div className="row"><span className="pill green"><span className="livedot" /> {m.role === "primary" ? "You're the responder" : "You're backup"}</span><span className="grow" />{left !== undefined && <span className="mono" style={{ fontWeight: 800, fontSize: 22 }}>{Math.round(left)} m</span>}</div>
      <div style={{ height: "50svh", borderRadius: 22, overflow: "hidden", border: "1px solid var(--line)" }}><MapView center={m.location} markers={markers} fit zoom={16} /></div>
      <div className="muted">{m.place}</div>
      <a className="btn block" href={`https://www.google.com/maps/dir/?api=1&destination=${m.location.lat},${m.location.lng}&travelmode=walking`} target="_blank" rel="noreferrer">Open walking directions</a>
      {!arrived ? <button className="btn green lg block" onClick={markArrived}>I've arrived</button> : <button className="btn block" onClick={done}>Done</button>}
      {cpr && (
        <Rhythm
          lang="en"
          onFirst={() => api(`/incidents/${m.incidentId}/events`, { body: { type: "cpr_started" } }).catch(() => undefined)}
          onTick={(rate) => rate && live.current?.publishCpr({ by: me.name, rate, at: new Date().toISOString() })}
          onSwap={(s) => api(`/incidents/${m.incidentId}/events`, { body: { type: "cpr_switch", data: { switches: s.switches } } }).catch(() => undefined)}
          onEnd={async (stats) => { setCpr(false); await api(`/incidents/${m.incidentId}/close`, { body: { outcome: "handed_to_ambulance", cprStats: stats } }).catch(() => undefined); done(); }}
        />
      )}
    </div>
  );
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
