// The bystander's screen after SOS. One job per screen, huge text, the coach
// always audible, help always visible:
//   header  — SOS clock, who is coming and when (ETA ring), step tracker
//   body    — the one thing to do now (check → compressions → handover)
//   dock    — the live voice coach with captions (falls back to recorded clips)
import { useEffect, useMemo, useRef, useState } from "react";
import { api, bestResponder, type IncidentView, type NewIncident, type Point, type CprStats } from "../lib/api";
import { connectLive, type Live } from "../lib/live";
import { VoiceCoach } from "../lib/voice";
import { playClip, unlockAudio } from "../lib/audio";
import { holdWakeLock } from "../lib/wakelock";
import { t, type Lang } from "../lib/i18n";
import { MapView, type Mk } from "./MapView";
import { Rhythm } from "./Rhythm";
import { Recap } from "./Recap";
import { rehearsal, rehearsalNote, rehearsalToast } from "../lib/rehearsal";
import { Phone, Mic, MicOff, Walk, Check } from "./Icons";

type Step = "check" | "cpr" | "done";
type VoiceState = "off" | "connecting" | "live" | "ended" | "error" | "denied";

/** Recorded encouragements, played in turn (scripts/make-clips.py). */
const KEEP = ["keepgoing", "keep2", "keep3", "keep4", "keep5"];

export function Emergency({ inc, lang, setLang, onToast, onAgain }: { inc: NewIncident; lang: Lang; setLang: (l: Lang) => void; onToast: (s: string) => void; onAgain?: () => void }) {
  const [view, setView] = useState<IncidentView>();
  const [step, setStep] = useState<Step>("check");
  const [conscious, setConscious] = useState<boolean>();
  const [breathing, setBreathing] = useState<boolean>();
  const [called, setCalled] = useState(false);
  // Live positions and trails per responder: a primary and a backup can both be walking.
  const [pos, setPos] = useState<Record<string, { at: Point; etaS?: number }>>({});
  const [trails, setTrails] = useState<Record<string, Point[]>>({});
  const [voice, setVoice] = useState<VoiceState>("off");
  const [coachLine, setCoachLine] = useState("");
  const [userLine, setUserLine] = useState("");
  const [speaking, setSpeaking] = useState(false);
  const [muted, setMuted] = useState(false);
  const [now, setNow] = useState(Date.now());
  const live = useRef<Live | undefined>(undefined);
  const coach = useRef<VoiceCoach | undefined>(undefined);
  const stepRef = useRef<Step>("check");
  const retries = useRef(0);
  const reconnecting = useRef<number | undefined>(undefined);
  const stopped = useRef(false);
  const lastCpr = useRef(0);
  const lastRate = useRef({ rate: 0, n: 0 });
  const lastCoachTick = useRef(0);
  stepRef.current = step;
  const demo = !!view?.demo || !!inc.volunteers;
  const [rehearsing] = useState(rehearsal);

  const refresh = () => api<IncidentView>(`/incidents/${inc.incidentId}`, { token: inc.token }).then(setView).catch(() => undefined);

  useEffect(() => {
    stopped.current = false;
    refresh();
    const iv = window.setInterval(refresh, 4000);
    const clock = window.setInterval(() => setNow(Date.now()), 1000);
    const release = holdWakeLock();
    live.current = connectLive(inc.incidentId, inc.token, {
      event: () => refresh(),
      pos: (p) => {
        const at = { lat: p.lat, lng: p.lng };
        setPos((m) => ({ ...m, [p.name]: { at, etaS: p.etaS } }));
        setTrails((m) => ({ ...m, [p.name]: [...(m[p.name] ?? []).slice(-400), at] }));
      },
    });
    startVoice(false);
    return () => { stopped.current = true; clearTimeout(reconnecting.current); clearInterval(iv); clearInterval(clock); release(); live.current?.close(); coach.current?.stop(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inc.incidentId]);

  async function startVoice(resume: boolean) {
    const old = coach.current;
    coach.current = undefined;
    old?.stop();
    const c = new VoiceCoach({
      state: (s) => {
        if (coach.current !== c) return; // an old session closing
        setVoice(s);
        if (s === "live") retries.current = 0;
        // Sonic sessions are time-limited and phones drop data: reconnect quietly.
        if ((s === "ended" || s === "error") && !stopped.current && stepRef.current !== "done" && retries.current < 6 && !reconnecting.current) {
          retries.current++;
          reconnecting.current = window.setTimeout(() => { reconnecting.current = undefined; if (!stopped.current) startVoice(true); }, 1200 * retries.current);
        }
      },
      transcript: (role, text) => {
        if (role === "ASSISTANT") setCoachLine((l) => (l.length > 160 ? text : `${l} ${text}`.trim()));
        else if (!text.startsWith("[")) { setUserLine(text); setCoachLine(""); } // [app updates] are not the caller
      },
      tool: (name, input) => {
        if (name === "record_patient_status") { setConscious(!!input.conscious); setBreathing(!!input.breathing); }
      },
      speaking: setSpeaking,
      blocked: () => playClip(stepRef.current === "check" ? "check" : "push", lang),
    });
    coach.current = c;
    c.setMuted(muted);
    try {
      await c.start(inc.incidentId, inc.voiceToken, lang, resume);
    } catch (e) {
      const denied = (e as DOMException)?.name === "NotAllowedError" || (e as DOMException)?.name === "NotFoundError";
      setVoice(denied ? "denied" : "error");
    }
  }

  // No live coach (mic denied, no data)? Recorded steps play instead.
  const clipsMode = voice === "denied" || (voice === "error" && retries.current >= 6);
  useEffect(() => {
    if (!clipsMode) return;
    if (step === "check") { playClip("safe", lang); const t1 = window.setTimeout(() => playClip("check", lang), 4500); return () => clearTimeout(t1); }
    if (step === "cpr") {
      playClip("hands", lang);
      const t1 = window.setTimeout(() => playClip("push", lang), 5000);
      // Recorded fallback: correct the real rate first, otherwise rotate
      // through different encouragements, never the same line twice in a row.
      let k = 0;
      const iv = window.setInterval(() => {
        const { rate, n } = lastRate.current;
        if (n && rate && rate < 97) playClip("faster", lang);
        else if (n && rate > 125) playClip("slower", lang);
        else playClip(KEEP[k++ % KEEP.length], lang);
      }, 20000);
      return () => { clearTimeout(t1); clearInterval(iv); };
    }
  }, [clipsMode, step, lang]);

  function answer(q: "c" | "b", v: boolean) {
    const c = q === "c" ? v : conscious;
    const b = q === "b" ? v : breathing;
    if (q === "c") setConscious(v); else setBreathing(v);
    // Saved on every tap: a panicking bystander may answer one question and go
    // straight to compressions, and the crew should still get that answer.
    api(`/incidents/${inc.incidentId}/events`, { token: inc.token, body: { type: "patient", conscious: c, breathing: b } }).catch(() => undefined);
  }

  async function finish(stats: CprStats) {
    setStep("done");
    stopped.current = true;
    await api(`/incidents/${inc.incidentId}/close`, { token: inc.token, body: { outcome: "handed_to_ambulance", cprStats: stats } }).catch(() => undefined);
    coach.current?.stop();
    refresh();
  }

  function call108() {
    setCalled(true);
    if (demo) onToast(lang === "hi" ? "डेमो: यहाँ 108 डायल होता" : "Demo: this would dial 108");
    else if (rehearsing) onToast(rehearsalToast(lang));
  }

  const r = bestResponder(view?.responders ?? [], now);
  const elapsedAcc = r ? (now - Date.parse(r.acceptedAt)) / 1000 : 0;
  const eta = (r && pos[r.name]?.etaS) ?? (r ? Math.max(0, r.etaS - elapsedAcc) : undefined);
  const etaFrac = r && eta !== undefined && r.etaS ? Math.min(1, Math.max(0, 1 - eta / r.etaS)) : 0;
  const offered = (view?.events ?? []).filter((e) => e.type === "offered").reduce((n, e) => n + ((e.to as unknown[])?.length ?? 0), 0);
  const center = view?.location ?? inc.location ?? { lat: 22.555, lng: 88.348 };
  const markers: Mk[] = useMemo(() => {
    const m: Mk[] = [{ id: "p", at: center, kind: "patient" }];
    for (const [name, p] of Object.entries(pos)) m.push({ id: `r-${name}`, at: p.at, kind: "vol", state: "going", label: name.replace(" (sim)", "") });
    return m;
  }, [center, pos]);
  const route = useMemo(() => (r?.route ?? []).map(([lng, lat]) => ({ lat, lng })), [r?.route]);
  const needCpr = conscious === false || breathing === false;
  const helperName = r?.name.replace(" (sim)", "");
  const sosSecs = view ? (now - Date.parse(view.createdAt)) / 1000 : 0;
  const stepIdx = step === "check" ? (needCpr ? 1 : 0) : step === "cpr" ? 2 : 3;

  return (
    <div className="emg">
      <header className="emg-head">
        <div className="row between" style={{ marginBottom: 10 }}>
          <span className="pill red"><span className="livedot" /> SOS <span className="mono">{clock(sosSecs)}</span></span>
          <div className="row" style={{ gap: 6 }}>
            {demo && <span className="pill amber">DEMO</span>}
            <button className="pill" onClick={() => setLang(lang === "hi" ? "en" : "hi")} aria-label="Switch language">{lang === "hi" ? "EN" : "हिं"}</button>
          </div>
        </div>

        <div className={`resp glass ${r ? "ring-green" : ""}`} aria-live="polite">
          {view?.status === "no_volunteers" ? (
            <div className="grow" lang={lang}><b>{t("noVol", lang)}</b></div>
          ) : r ? (
            <>
              <div className="av">
                {helperName?.[0]}
                <svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="30" fill="none" stroke="rgba(62,230,154,.18)" strokeWidth="3" /><circle cx="32" cy="32" r="30" fill="none" stroke="#3ee69a" strokeWidth="3" strokeLinecap="round" strokeDasharray={`${(r.arrivedAt ? 1 : etaFrac) * 188.5} 999`} /></svg>
              </div>
              <div className="grow">
                <div style={{ fontWeight: 800, fontSize: 17 }} lang={lang}>{helperName} {r.arrivedAt ? t("arrivedBanner", lang) : t("coming", lang)}</div>
                <div className="small muted" lang={lang}>{lang === "hi" ? "CPR-प्रशिक्षित पड़ोसी" : "CPR-trained neighbour"} · <Walk size={13} /> {lang === "hi" ? "पैदल" : "on foot"}{view!.responders.length > 1 ? (lang === "hi" ? ` · +${view!.responders.length - 1} और` : ` · +${view!.responders.length - 1} more`) : ""}</div>
              </div>
              {r.arrivedAt ? <span className="pill green"><Check size={14} /> {lang === "hi" ? "यहाँ" : "Here"}</span> : eta !== undefined && <div className="eta mono">{clock(eta)}<small>ETA</small></div>}
            </>
          ) : (
            <>
              <div className="scan"><i /></div>
              <div className="grow">
                <div style={{ fontWeight: 800, fontSize: 16 }} lang={lang}>{t("searching", lang)}</div>
                <div className="small muted">{offered ? `${offered} ${lang === "hi" ? "को सूचना भेजी" : "alerted"} · ` : ""}{inc.place ?? view?.place ?? ""}</div>
              </div>
            </>
          )}
        </div>

        <div className="steps" style={{ marginTop: 12 }} aria-label="progress">
          {[0, 1, 2].map((i) => <span key={i} className={i < stepIdx ? "done" : i === stepIdx ? "on" : ""} />)}
        </div>
      </header>

      <div className="emg-body">
        {step === "check" && (
          <div className="card step-card">
            <div className="tiny muted">{lang === "hi" ? "चरण 1 · जाँचें" : "Step 1 · Check"}</div>
            <div className="step-title" lang={lang}>{t("step0", lang)}</div>
            {lang === "hi" && <div className="step-en">{t("step0", "en")}</div>}
            <div className="q" lang={lang}>{t("step1q1", lang)}</div>
            <div className="yn">
              <button className={`yes ${conscious === true ? "sel" : ""}`} onClick={() => answer("c", true)}>{t("yes", lang)}</button>
              <button className={`no ${conscious === false ? "sel" : ""}`} onClick={() => answer("c", false)}>{t("no", lang)}</button>
            </div>
            <div className="q" lang={lang}>{t("step1q2", lang)}</div>
            <div className="yn">
              <button className={`yes ${breathing === true ? "sel" : ""}`} onClick={() => answer("b", true)}>{t("yes", lang)}</button>
              <button className={`no ${breathing === false ? "sel" : ""}`} onClick={() => answer("b", false)}>{t("no", lang)}</button>
            </div>
            {conscious && breathing && (
              <div className="small soft" style={{ marginTop: 14, lineHeight: 1.5 }} lang={lang}>
                {lang === "hi" ? "साँस पर नज़र रखिए। साँस रुके तो तुरंत दबाना शुरू करें।" : "Keep watching their breathing. If it stops, start compressions at once."}
              </div>
            )}
          </div>
        )}

        {step === "check" && (
          <a className="call108" href={demo || rehearsing ? undefined : "tel:108"} onClick={call108} role="button">
            <Phone size={22} /> {t("call108", lang)} <small>· {rehearsing && !demo ? rehearsalNote(lang) : t("speaker", lang)}</small>
          </a>
        )}

        {step === "check" && (
          <div className="card pad-sm addr">
            <div className="tiny muted" lang={lang}>{lang === "hi" ? "108 को यह पता बताइए" : "Tell 108 this address"}</div>
            <div className="addr-line" lang={lang}>{view?.place ?? inc.place ?? (lang === "hi" ? "पता ढूँढ रहे हैं…" : "Finding the address…")}</div>
            <div className="row between" style={{ marginTop: 6 }}>
              <span className="mono small dim">{center.lat.toFixed(5)}, {center.lng.toFixed(5)}</span>
              <button className="btn sm" onClick={() => shareLocation(center, view?.place ?? inc.place, lang, onToast)}>{lang === "hi" ? "लोकेशन भेजें" : "Share location"}</button>
            </div>
          </div>
        )}

        {step === "check" && (needCpr || (conscious && breathing)) && (
          <div className="card step-card ring-red">
            <div className="tiny" style={{ color: "var(--red2)" }}>{lang === "hi" ? "चरण 2 · छाती दबाएँ" : "Step 2 · Compressions"}</div>
            <div className="step-title" style={{ fontSize: 22 }} lang={lang}>{t("hands", lang)}</div>
            <button className="btn primary xl block" style={{ marginTop: 14 }} onClick={() => setStep("cpr")}>{t("startCpr", lang)}</button>
            {!called && !demo && <div className="small muted" style={{ marginTop: 10 }} lang={lang}>{lang === "hi" ? "किसी और से 108 पर कॉल करवाइए।" : "Ask someone else to call 108."}</div>}
          </div>
        )}
        {step === "check" && conscious === undefined && (
          <button className="btn ghost sm" style={{ alignSelf: "center" }} onClick={() => setStep("cpr")} lang={lang}>{lang === "hi" ? "सीधे दबाना शुरू करें →" : "Skip to compressions →"}</button>
        )}

        <div className="minimap"><MapView center={center} markers={markers} trail={Object.values(trails)} route={route} fit zoom={15.5} interactive={false} /></div>

        {step === "done" && (
          <div className="col">
            <div className="card ring-green" style={{ padding: 20 }}>
              <div className="tiny" style={{ color: "var(--green)" }} lang={lang}>{t("handover", lang)}</div>
              {view?.handover
                ? <div className="handover" style={{ marginTop: 10 }}>{view.handover}</div>
                : <div className="col" style={{ marginTop: 12, gap: 8 }}><div className="skeleton" style={{ height: 14 }} /><div className="skeleton" style={{ height: 14, width: "85%" }} /><div className="skeleton" style={{ height: 14, width: "70%" }} /><div className="small dim">{lang === "hi" ? "हैंडओवर नोट बन रहा है…" : "Writing the handover note…"}</div></div>}
            </div>
            {view?.cprStats && (
              <div className="kpis" style={{ maxWidth: "none" }}>
                <div className="kpi"><b>{view.cprStats.compressions || "—"}</b><span>pushes</span></div>
                <div className="kpi"><b>{view.cprStats.medianRate || "—"}</b><span>median/min</span></div>
                <div className="kpi"><b>{clock(view.cprStats.durationS)}</b><span>CPR time</span></div>
              </div>
            )}
            <Recap view={view} lang={lang} demo={demo} onAgain={onAgain} />
            <div className="small dim center" lang={lang}>{lang === "hi" ? "आपने किसी की जान बचाने की कोशिश की। धन्यवाद।" : "You tried to save a life. Thank you."}</div>
          </div>
        )}
      </div>

      {step !== "done" && (
        <div className="dock">
          <div className="dock-in glass">
            <button className={`orb ${voice === "live" && !muted ? "" : "off"} ${speaking ? "talk" : ""}`} aria-label={muted ? "Unmute" : "Mute"} onClick={() => {
              unlockAudio();
              if (voice === "denied" || voice === "error" || voice === "ended" || voice === "off") { retries.current = 0; startVoice(false); return; }
              const m = !muted; setMuted(m); coach.current?.setMuted(m);
            }}>
              {voice === "live" && !muted ? <Mic /> : <MicOff />}
            </button>
            <div className="grow">
              <div className="who" style={{ color: voice === "live" ? "var(--green)" : "var(--muted)" }}>
                {voice === "live" ? (speaking ? (lang === "hi" ? "कोच बोल रहा है" : "Coach speaking") : muted ? "Muted" : t("coachLive", lang)) : voice === "connecting" ? "Connecting…" : clipsMode ? (lang === "hi" ? "रिकॉर्ड किए निर्देश" : "Recorded coaching") : (lang === "hi" ? "कोच जोड़ने के लिए टैप करें" : "Tap to connect the coach")}
              </div>
              <div className="cap" lang={lang} aria-live="polite">{coachLine || (userLine ? `“${userLine}”` : voice === "live" ? "…" : t("step0", lang))}</div>
            </div>
          </div>
        </div>
      )}

      {step === "cpr" && (
        <Rhythm
          tapHint={demo}
          lang={lang}
          helper={r ? { name: helperName!, etaS: eta, arrived: !!r.arrivedAt } : undefined}
          caption={coachLine}
          onFirst={() => api(`/incidents/${inc.incidentId}/events`, { token: inc.token, body: { type: "cpr_started" } }).catch(() => undefined)}
          onTick={(rate, stats) => {
            lastRate.current = { rate, n: stats.compressions };
            if (Date.now() - lastCoachTick.current > 2000) { lastCoachTick.current = Date.now(); coach.current?.cpr(rate, stats.compressions); }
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

/** Send the patient's location to family or a neighbour (WhatsApp, SMS...). */
async function shareLocation(p: Point, place: string | undefined, lang: Lang, toast: (s: string) => void) {
  const url = `https://maps.google.com/?q=${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;
  const text = lang === "hi" ? `इमरजेंसी: कोई बेहोश है, CPR चल रहा है। ${place ?? ""}` : `Emergency: someone collapsed, CPR in progress. ${place ?? ""}`;
  try {
    if (navigator.share) await navigator.share({ title: "Chaar Minute", text, url });
    else { await navigator.clipboard.writeText(`${text} ${url}`); toast(lang === "hi" ? "लोकेशन कॉपी हो गई" : "Location copied"); }
  } catch { /* the share sheet was closed */ }
}

function clock(s: number) {
  s = Math.max(0, Math.floor(s));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
