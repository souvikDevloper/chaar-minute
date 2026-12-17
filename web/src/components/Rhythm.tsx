// Compression mode: the beat (sound + vibration), the live rate from the
// accelerometer, and the coaching cue. Big enough to read from arm's length.
import { useEffect, useRef, useState } from "react";
import { CompressionDetector, cue, BAND, type CprStats } from "../lib/cpr";
import { Metronome, motionPermission } from "../lib/rhythm";
import { t, fmtClock, type Lang } from "../lib/i18n";

export function Rhythm({ lang, onFirst, onTick, onSwap, onEnd, endLabel, practice, helper, caption }: {
  lang: Lang;
  helper?: { name: string; etaS?: number; arrived: boolean };
  caption?: string;
  onFirst?: () => void;
  onTick?: (rate: number, stats: CprStats) => void;
  onSwap?: (stats: CprStats) => void;
  onEnd: (stats: CprStats) => void;
  endLabel?: string;
  practice?: boolean;
}) {
  const det = useRef(new CompressionDetector());
  const met = useRef(new Metronome(110));
  const [rate, setRate] = useState(0);
  const [count, setCount] = useState(0);
  const [hit, setHit] = useState(false);
  const [beat, setBeat] = useState(0);
  const [secs, setSecs] = useState(0);
  const [sensor, setSensor] = useState<"wait" | "on" | "off">("wait");
  const first = useRef(false);
  const t0 = useRef(Date.now());

  useEffect(() => {
    const m = met.current;
    m.onBeat = (n) => setBeat(n);
    m.start();
    let gotMotion = false;
    const onMotion = (e: DeviceMotionEvent) => {
      const a = e.accelerationIncludingGravity;
      if (!a || a.x == null || a.y == null || a.z == null) return;
      gotMotion = true;
      const c = det.current.push({ t: e.timeStamp || performance.now(), x: a.x, y: a.y, z: a.z });
      if (c) {
        setCount(det.current.compressions.length);
        setHit(true);
        window.setTimeout(() => setHit(false), 110);
        if (!first.current) { first.current = true; onFirst?.(); }
      }
    };
    motionPermission().then((ok) => {
      if (!ok) { setSensor("off"); return; }
      window.addEventListener("devicemotion", onMotion);
      window.setTimeout(() => setSensor(gotMotion ? "on" : "off"), 1500);
    });
    const iv = window.setInterval(() => {
      const r = det.current.rate;
      setRate(r);
      setSecs(Math.round((Date.now() - t0.current) / 1000));
      onTick?.(r, det.current.stats());
    }, 1000);
    // Without a motion sensor (laptop, judge mode) the first beat counts as the start.
    const noSensorStart = window.setTimeout(() => { if (!first.current) { first.current = true; onFirst?.(); } }, 2500);
    return () => {
      m.stop();
      window.removeEventListener("devicemotion", onMotion);
      clearInterval(iv);
      clearTimeout(noSensorStart);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Without a sensor we still know how long CPR ran; the count stays 0 = "not measured".
  const finalStats = (): CprStats => {
    const st = det.current.stats();
    return sensor === "on" ? st : { ...st, durationS: Math.round((Date.now() - t0.current) / 1000) };
  };
  const c = sensor === "on" ? cue(rate) : "good";
  const cueText = sensor !== "on" ? t("push", lang) : c === "start" ? t("start", lang) : t(c, lang);
  const pct = Math.min(100, Math.max(0, ((rate - 60) / (160 - 60)) * 100));
  const R = 47;
  const prog = ((beat % 30) / 30) * 2 * Math.PI * R;

  return (
    <div className="rhythm">
      <div className="rhythm-top">
        <div className="row between">
          <span className="pill red"><span className="livedot" /> {practice ? (lang === "hi" ? "अभ्यास" : "PRACTICE") : "CPR"} · <span className="mono">{fmtClock(secs)}</span></span>
          <span className="pill">{sensor === "on" ? (lang === "hi" ? "सेंसर चालू" : "Sensor on") : sensor === "off" ? (lang === "hi" ? "सिर्फ़ धुन" : "Beat only") : "…"}</span>
        </div>
        {helper && (
          <div className={`helper-chip glass ${helper.arrived ? "ring-green" : ""}`}>
            <span style={{ width: 28, height: 28, borderRadius: "50%", background: "var(--green)", color: "#03140b", display: "grid", placeItems: "center", fontWeight: 800 }}>{helper.name[0]}</span>
            <span lang={lang}>{helper.name} {helper.arrived ? (lang === "hi" ? "पहुँच गए · हाथ बदलें" : "is here · swap when ready") : (lang === "hi" ? "आ रहे हैं" : "is coming")}</span>
            {!helper.arrived && helper.etaS !== undefined && <span className="eta">{fmtClock(helper.etaS)}</span>}
          </div>
        )}
        {caption ? <div className="small soft center" lang={lang} style={{ minHeight: 20, lineHeight: 1.4 }}>{caption}</div> : <div className="small muted center" lang={lang}>{t("hands", lang)}</div>}
      </div>

      <div className={`beat ${hit || (sensor !== "on" && beat % 2 === 0) ? "hit" : ""}`}>
        <svg viewBox="0 0 100 100">
          <circle cx="50" cy="50" r={R} fill="none" stroke="rgba(255,255,255,.08)" strokeWidth="2.5" />
          <circle cx="50" cy="50" r={R} fill="none" stroke="#ff5a3c" strokeWidth="2.5" strokeLinecap="round" strokeDasharray={`${prog} 999`} />
        </svg>
        <div className="core" />
        <div className="shock" />
        <div className="num">
          <b className="mono">{sensor === "on" ? rate || "—" : 110}</b>
          <span>{t("perMin", lang)}</span>
        </div>
      </div>

      <div className="col" style={{ alignItems: "center", width: "100%", gap: 12 }}>
        <div className={`cue ${c}`} lang={lang}>{cueText}</div>
        {sensor === "on" && (
          <div className="meter">
            <div className="band" style={{ left: `${((BAND.min - 60) / 100) * 100}%`, width: `${((BAND.max - BAND.min) / 100) * 100}%` }} />
            <div className="needle" style={{ left: `calc(${pct}% - 2px)` }} />
          </div>
        )}
        <div className="kpis">
          <div className="kpi"><b>{sensor === "on" ? count : "—"}</b><span>{lang === "hi" ? "दबाव" : "pushes"}</span></div>
          <div className="kpi"><b>{sensor === "on" ? (det.current.stats().inBandPct || "—") : "—"}{sensor === "on" && det.current.stats().inBandPct ? "%" : ""}</b><span>{lang === "hi" ? "सही गति" : "in band"}</span></div>
          <div className="kpi"><b>{det.current.switches}</b><span>{lang === "hi" ? "बदलाव" : "swaps"}</span></div>
        </div>
        {sensor === "on" && <div className="small dim center" lang={lang}>{t("phoneTip", lang)}</div>}
        <div className="row" style={{ width: "100%", maxWidth: 440 }}>
          {onSwap && <button className="btn lg grow" onClick={() => { det.current.switches++; onSwap(det.current.stats()); }}>{t("swap", lang)}</button>}
          <button className="btn lg grow" onClick={() => onEnd(finalStats())}>{endLabel ?? t("end", lang)}</button>
        </div>
      </div>
    </div>
  );
}
