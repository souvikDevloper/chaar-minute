// The incident room: what the dispatch engine is doing, live. Every timeline
// line names the AWS service that did the work, so a judge can see the
// architecture run instead of reading a diagram.
import { useEffect, useMemo, useRef, useState } from "react";
import { api, type IncidentView, type Point } from "../lib/api";
import { connectLive, type Live } from "../lib/live";
import { MapView, type Mk } from "./MapView";
import { svc, describe } from "../lib/timeline";

interface Bot { name: string; base: Point; certified: boolean }

export function Room({ incidentId, token, bots }: { incidentId: string; token?: string; bots?: Bot[] }) {
  const [view, setView] = useState<IncidentView>();
  const [pos, setPos] = useState<Record<string, { at: Point; etaS?: number }>>({});
  const [trails, setTrails] = useState<Record<string, Point[]>>({});
  const [cpr, setCpr] = useState<{ by: string; rate: number; simulated?: boolean; t: number }>();
  const [connected, setConnected] = useState(false);
  const [err, setErr] = useState("");
  const live = useRef<Live | undefined>(undefined);
  const [, tick] = useState(0);

  const refresh = () => api<IncidentView>(`/incidents/${incidentId}`, { token }).then((v) => { setView(v); setErr(""); }).catch((e) => setErr(String(e.message)));

  useEffect(() => {
    refresh();
    const iv = window.setInterval(refresh, 5000);
    const clk = window.setInterval(() => tick((x) => x + 1), 1000);
    live.current = connectLive(incidentId, token, {
      status: setConnected,
      event: () => refresh(),
      pos: (p) => {
        const at = { lat: p.lat, lng: p.lng };
        setPos((m) => ({ ...m, [p.name]: { at, etaS: p.etaS } }));
        setTrails((m) => ({ ...m, [p.name]: [...(m[p.name] ?? []).slice(-400), at] }));
      },
      cpr: (c) => setCpr({ ...c, t: Date.now() }),
    });
    return () => { clearInterval(iv); clearInterval(clk); live.current?.close(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incidentId]);

  const events = view?.events ?? [];
  const states = useMemo(() => {
    const s: Record<string, string> = {};
    for (const e of events) {
      if (e.type === "offered") for (const x of (e.to as { name: string }[]) ?? []) s[x.name] ??= "offered";
      if (e.type === "declined") s[String(e.name)] = "declined";
      // no answer in 20 s, or someone else took it: back to grey
      if (e.type === "wave_timeout" || e.type === "accepted") for (const k of Object.keys(s)) if (s[k] === "offered" && k !== e.name) s[k] = e.type === "wave_timeout" ? "declined" : "";
      if (e.type === "accepted" || e.type === "backup_accepted") s[String(e.name)] = "going";
    }
    return s;
  }, [events]);

  const center = view?.location;
  const markers: Mk[] = [];
  if (center) markers.push({ id: "patient", at: center, kind: "patient" });
  for (const b of bots ?? []) {
    if (pos[b.name]) continue;
    markers.push({ id: b.name, at: b.base, kind: "vol", certified: b.certified, state: states[b.name], label: b.name.replace(" (sim)", "") });
  }
  for (const [name, p] of Object.entries(pos)) markers.push({ id: name, at: p.at, kind: "vol", state: "going", label: `${name.replace(" (sim)", "")}${p.etaS ? ` · ${Math.ceil(p.etaS / 60)} min` : " · here"}` });

  // Planned walking routes (Amazon Location) for everyone who said "I'm going".
  const routes = useMemo(() => (view?.responders ?? []).filter((r) => r.route?.length).map((r) => r.route!.map(([lng, lat]) => ({ lat, lng }))), [view?.responders]);

  const t0 = view ? Date.parse(view.createdAt) : 0;
  const since = (iso?: string) => (iso && t0 ? Math.round((Date.parse(iso) - t0) / 1000) : undefined);
  const acc = events.find((e) => e.type === "accepted");
  const arr = events.find((e) => e.type === "arrived");
  const first = events.find((e) => e.type === "cpr_started");
  const elapsed = t0 ? Math.round((Date.now() - t0) / 1000) : 0;
  const cprFresh = cpr && Date.now() - cpr.t < 5000;

  return (
    <div className="room">
      <div className="mapbox">
        {center ? <MapView center={center} markers={markers} trail={Object.values(trails)} route={routes} fit zoom={15} /> : <div className="center muted" style={{ paddingTop: 80 }}>{err || "Loading…"}</div>}
        <div className="overlay">
          <span className="pill red glass"><span className="livedot" /> {view?.status?.replace("_", " ") ?? "…"} · <span className="mono">{clock(elapsed)}</span></span>
          <span className={`pill glass ${connected ? "green" : ""}`}>{connected ? "● IoT Core live" : "○ connecting"}</span>
          {view?.demo && <span className="pill amber glass">Simulated volunteers</span>}
          {cprFresh && <span className="pill glass" style={{ color: cpr!.rate >= 100 && cpr!.rate <= 120 ? "var(--green)" : "var(--amber)" }}>♥ {cpr!.rate}/min · {cpr!.by.replace(" (sim)", "")}{cpr!.simulated ? " (sim)" : ""}</span>}
        </div>
      </div>
      <div className="side">
        <div className="card" style={{ padding: 16 }}>
          <div className="tiny muted">Incident</div>
          <div style={{ fontWeight: 800, fontSize: 18, margin: "4px 0 12px" }}>{view?.place ?? "…"}</div>
          <div className="kpis" style={{ maxWidth: "none" }}>
            <div className="kpi"><b>{fmt(since(acc?.at))}</b><span>to accept</span></div>
            <div className="kpi"><b>{fmt(since(first?.at))}</b><span>first push</span></div>
            <div className="kpi"><b>{fmt(since(arr?.at))}</b><span>on scene</span></div>
          </div>
        </div>
        <div className="card" style={{ padding: 16 }}>
          <div className="tiny muted" style={{ marginBottom: 8 }}>Live timeline</div>
          <div className="timeline">
            {events.map((e, i) => {
              const d = describe(e);
              return (
                <div key={i} className={`tl ${d.tone}`}>
                  <span className="t">+{clock(since(e.at) ?? 0)}</span>
                  <span className="d" />
                  <div>
                    <div>{d.text}</div>
                    {(e.type === "patient" || svc[e.type]) && <div className="svc">{e.type === "patient" ? (e.by === "voice coach" ? "Heard by Nova 2 Sonic → tool call → DynamoDB" : "Bystander tapped → DynamoDB → IoT Core") : svc[e.type]}</div>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        {view?.handover && (
          <div className="card" style={{ padding: 16, borderColor: "rgba(90,169,255,.4)" }}>
            <div className="tiny" style={{ color: "var(--blue)", marginBottom: 8 }}>Handover note · Nova 2 Lite</div>
            <div className="handover">{view.handover}</div>
          </div>
        )}
      </div>
    </div>
  );
}

const clock = (s: number) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.max(0, s) % 60).padStart(2, "0")}`;
const fmt = (s?: number) => (s === undefined ? "—" : clock(s));
