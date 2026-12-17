// The bystander's screen after SOS: who is coming and when, the live Hindi
// voice coach, the IRC compression-only steps, compression mode, and the
// handover note for the ambulance crew. One action per screen, huge text.
import { useEffect, useMemo, useRef, useState } from "react";
import { api, type IncidentView, type NewIncident, type Point, type CprStats } from "../lib/api";
import { connectLive, type Live } from "../lib/live";
import { VoiceCoach } from "../lib/voice";
import { playClip } from "../lib/rhythm";
import { t, fmtEta, type Lang } from "../lib/i18n";
import { MapView, type Mk } from "./MapView";
import { Rhythm } from "./Rhythm";

type Step = "check" | "cpr" | "done";

export function Emergency({ inc, lang, setLang, onToast }: { inc: NewIncident; lang: Lang; setLang: (l: Lang) => void; onToast: (s: string) => void }) {
  const [view, setView] = useState<IncidentView>();
  const [step, setStep] = useState<Step>("check");
  const [conscious, setConscious] = useState<boolean>();
  const [breathing, setBreathing] = useState<boolean>();
  const [pos, setPos] = useState<{ name: string; at: Point; etaS?: number }>();
  const [trail, setTrail] = useState<Point[]>([]);
  const [voice, setVoice] = useState<"off" | "connecting" | "live" | "ended" | "error">("off");
  const [coachLine, setCoachLine] = useState("");
  const [userLine, setUserLine] = useState("");
  const [speaking, setSpeaking] = useState(false);
  const [level, setLevel] = useState(0);
  const [now, setNow] = useState(Date.now());
  const live = useRef<Live | undefined>(undefined);
  const coach = useRef<VoiceCoach | undefined>(undefined);
  const lastCpr = useRef(0);

  const refresh = () => api<IncidentView>(`/incidents/${inc.incidentId}`, { token: inc.token }).then(setView).catch(() => undefined);

  useEffect(() => {
    refresh();
    const iv = window.setInterval(refresh, 4000);
    const clock = window.setInterval(() => setNow(Date.now()), 1000);
    live.current = connectLive(inc.incidentId, inc.token, {
      event: () => refresh(),
      pos: (p) => {
        const at = { lat: p.lat, lng: p.lng };
        setPos({ name: p.name, at, etaS: p.etaS });
        setTrail((tr) => [...tr.slice(-400), at]);
      },
    });
    startVoice();
    return () => { clearInterval(iv); clearInterval(clock); live.current?.close(); coach.current?.stop(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inc.incidentId]);

  async function startVoice() {
    coach.current?.stop();
    const c = new VoiceCoach({
      state: (s) => setVoice(s),
      transcript: (role, text) => (role === "ASSISTANT" ? setCoachLine((l) => (l.length > 220 ? text : `${l} ${text}`.trim())) : (setUserLine(text), setCoachLine(""))),
      tool: (name, input) => {
        if (name === "record_patient_status") {
          setConscious(!!input.conscious);
          setBreathing(!!input.breathing);
        }
      },
      speaking: setSpeaking,
      level: setLevel,
      blocked: () => playClip(step === "check" ? "check" : "push", lang),
    });
    coach.current = c;
    try { await c.start(inc.incidentId, inc.voiceToken, lang); } catch { setVoice("error"); }
  }

  function answer(q: "c" | "b", v: boolean) {
    const c = q === "c" ? v : conscious;
    const b = q === "b" ? v : breathing;
    if (q === "c") setConscious(v); else setBreathing(v);
    if (c !== undefined && b !== undefined) api(`/incidents/${inc.incidentId}/events`, { token: inc.token, body: { type: "patient", conscious: c, breathing: b } }).catch(() => undefined);
  }

  async function finish(stats: CprStats) {
    setStep("done");
    await api(`/incidents/${inc.incidentId}/close`, { token: inc.token, body: { outcome: "handed_to_ambulance", cprStats: stats } }).catch(() => undefined);
    coach.current?.stop();
    refresh();
  }

  const r = view?.responders?.[0];
  const elapsed = r ? (now - Date.parse(r.acceptedAt)) / 1000 : 0;
  const eta = pos?.etaS ?? (r ? Math.max(0, r.etaS - elapsed) : undefined);
  const offered = (view?.events ?? []).filter((e) => e.type === "offered").reduce((n, e) => n + ((e.to as unknown[])?.length ?? 0), 0);
  const center = view?.location ?? inc.location ?? { lat: 22.555, lng: 88.348 };
  const markers: Mk[] = useMemo(() => {
    const m: Mk[] = [{ id: "p", at: center, kind: "patient" }];
    if (pos) m.push({ id: "r", at: pos.at, kind: "vol", state: "going", label: pos.name.replace(" (sim)", "") });
    return m;
  }, [center, pos]);
  const needCpr = conscious === false || breathing === false;
  const demo = !!view?.demo || !!inc.volunteers;

  return (
    <div className="emg">
      <div className="emg-top">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <span className="pill red"><span className="livedot" /> SOS · <span className="mono">{view ? clock((now - Date.parse(view.createdAt)) / 1000) : "0:00"}</span></span>
          <div className="row" style={{ gap: 6 }}>
            {demo && <span className="pill amber">DEMO</span>}
            <button className="pill" onClick={() => setLang(lang === "hi" ? "en" : "hi")}>{lang === "hi" ? "EN" : "हिं"}</button>
          </div>
        </div>
        <div className="status glass">
          {view?.status === "no_volunteers" ? (
            <div className="grow" lang={lang}><b>{t("noVol", lang)}</b></div>
          ) : r ? (
            <>
              <div className="avatar">{r.name[0]}</div>
              <div className="grow">
                <div style={{ fontWeight: 700 }}>{r.name.replace(" (sim)", "")} {r.arrivedAt ? t("arrivedBanner", lang) : t("coming", lang)}</div>
                <div className="small muted">{r.role === "primary" ? "CPR-trained volunteer" : "Backup"}{view!.responders.length > 1 ? ` · +${view!.responders.length - 1} backup` : ""}</div>
              </div>
              {!r.arrivedAt && eta !== undefined && <div className="eta mono">{fmtEta(eta, lang)}</div>}
              {r.arrivedAt && <span className="pill green">✓</span>}
            </>
          ) : (
            <>
              <span className="livedot" style={{ color: "var(--red)" }} />
              <div className="grow">
                <div style={{ fontWeight: 700 }} lang={lang}>{t("searching", lang)}</div>
                <div className="small muted">{inc.place ?? view?.place ?? ""}{offered ? ` · ${offered} alerted` : ""}</div>
              </div>
            </>
          )}
        </div>
      </div>

      <div className="emg-body">
        <div className="minimap"><MapView center={center} markers={markers} trail={trail} fit zoom={15.5} interactive={false} /></div>

        <a className="call108" href={demo ? undefined : "tel:108"} onClick={demo ? () => onToast("Demo: this would dial 108") : undefined}>
          📞 {t("call108", lang)} <span style={{ fontSize: 14, fontWeight: 600, opacity: 0.7 }}>· {t("speaker", lang)}</span>
        </a>

        <div className="card" style={{ padding: 16 }}>
          <div className="row" style={{ marginBottom: 8 }}>
            <Wave level={level} speaking={speaking} on={voice === "live"} />
            <span className="small" style={{ fontWeight: 700, color: voice === "live" ? "var(--green)" : "var(--muted)" }}>
              {voice === "live" ? t("coachLive", lang) : voice === "connecting" ? "…" : "Voice coach off"}
            </span>
            <span className="grow" />
            {(voice === "ended" || voice === "error" || voice === "off") && <button className="pill" onClick={startVoice}>{t("coachOff", lang)}</button>}
          </div>
          <div className="caption" lang={lang}>
            {userLine && <span className="small dim">“{userLine}”<br /></span>}
            {coachLine || (voice === "live" ? "…" : "")}
          </div>
        </div>

        {step === "check" && (
          <div className="col" style={{ gap: 14 }}>
            <div>
              <div className="step" lang={lang}>{t("step0", lang)}</div>
              {lang === "hi" && <div className="step-en">{t("step0", "en")}</div>}
            </div>
            <div className="col" style={{ gap: 8 }}>
              <div style={{ fontWeight: 700, fontSize: 18 }} lang={lang}>{t("step1q1", lang)}</div>
              <div className="yn">
                <button className={conscious === true ? "sel" : ""} onClick={() => answer("c", true)}>{t("yes", lang)}</button>
                <button className={conscious === false ? "sel" : ""} onClick={() => answer("c", false)}>{t("no", lang)}</button>
              </div>
              <div style={{ fontWeight: 700, fontSize: 18 }} lang={lang}>{t("step1q2", lang)}</div>
              <div className="yn">
                <button className={breathing === true ? "sel" : ""} onClick={() => answer("b", true)}>{t("yes", lang)}</button>
                <button className={breathing === false ? "sel" : ""} onClick={() => answer("b", false)}>{t("no", lang)}</button>
              </div>
            </div>
            {needCpr && (
              <div className="col" style={{ gap: 10 }}>
                <div className="step" style={{ fontSize: 22 }} lang={lang}>{t("hands", lang)}</div>
                <button className="btn primary big block" onClick={() => setStep("cpr")}>{t("startCpr", lang)} →</button>
              </div>
            )}
            {conscious && breathing && <div className="card small" lang={lang}>{lang === "hi" ? "साँस पर नज़र रखिए। साँस रुके तो तुरंत दबाना शुरू करें।" : "Keep watching their breathing. If it stops, start compressions at once."} <button className="btn block" style={{ marginTop: 10 }} onClick={() => setStep("cpr")}>{t("startCpr", lang)}</button></div>}
            {conscious === undefined && <button className="btn ghost small" onClick={() => setStep("cpr")} lang={lang}>{lang === "hi" ? "सीधे दबाना शुरू करें" : "Skip to compressions"}</button>}
          </div>
        )}

        {step === "done" && (
          <div className="col">
            <div className="tiny" style={{ color: "var(--red2)" }} lang={lang}>{t("handover", lang)}</div>
            <div className="card handover" lang="hi">{view?.handover ?? (lang === "hi" ? "हैंडओवर नोट बन रहा है…" : "Writing the handover note…")}</div>
            {view?.cprStats && (
              <div className="kpis" style={{ maxWidth: "none" }}>
                <div className="kpi"><b>{view.cprStats.compressions || "—"}</b><span>pushes</span></div>
                <div className="kpi"><b>{view.cprStats.medianRate || "—"}</b><span>median /min</span></div>
                <div className="kpi"><b>{clock(view.cprStats.durationS)}</b><span>CPR time</span></div>
              </div>
            )}
          </div>
        )}
      </div>

      {step === "cpr" && (
        <Rhythm
          lang={lang}
          onFirst={() => api(`/incidents/${inc.incidentId}/events`, { token: inc.token, body: { type: "cpr_started" } }).catch(() => undefined)}
          onTick={(rate) => {
            if (rate && Date.now() - lastCpr.current > 2000) {
              lastCpr.current = Date.now();
              live.current?.publishCpr({ by: "bystander", rate, at: new Date().toISOString() });
            }
          }}
          onSwap={(s) => api(`/incidents/${inc.incidentId}/events`, { token: inc.token, body: { type: "cpr_switch", data: { switches: s.switches } } }).catch(() => undefined)}
          onEnd={finish}
        />
      )}
    </div>
  );
}

function Wave({ level, speaking, on }: { level: number; speaking: boolean; on: boolean }) {
  const bars = [0.5, 0.9, 0.6, 1, 0.7];
  const amp = speaking ? 1 : Math.min(1, level * 4);
  return (
    <div className="row" style={{ gap: 3, height: 22, alignItems: "center" }}>
      {bars.map((b, i) => (
        <span key={i} style={{ width: 4, borderRadius: 4, height: `${on ? 6 + b * amp * 16 : 6}px`, background: speaking ? "var(--green)" : on ? "#c4c9d6" : "var(--dim)", transition: "height .12s", animation: speaking ? `pulse ${0.4 + i * 0.08}s infinite` : undefined }} />
      ))}
    </div>
  );
}

function clock(s: number) {
  s = Math.max(0, Math.floor(s));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
