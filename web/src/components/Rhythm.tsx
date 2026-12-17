// Compression mode: the beat (sound + vibration), the live rate from the
// accelerometer, and the coaching cue. Big enough to read from arm's length.
import { useEffect, useRef, useState } from "react";
import { CompressionDetector, cue, BAND, type CprStats } from "../lib/cpr";
import { Metronome, motionPermission } from "../lib/rhythm";
import { t, fmtClock, type Lang } from "../lib/i18n";

export function Rhythm({ lang, onFirst, onTick, onSwap, onEnd, endLabel, practice }: {
  lang: Lang;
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
      <div className="col center" style={{ width: "100%", maxWidth: 420, gap: 6 }}>
        <div className="row" style={{ justifyContent: "space-between" }}>
          <span className="pill red"><span className="livedot" /> {practice ? "PRACTICE" : "CPR"} · <span className="mono">{fmtClock(secs)}</span></span>
          <span className="pill">{sensor === "on" ? "📳 sensor on" : sensor === "off" ? "🎵 beat only" : "…"}</span>
        </div>
        <div className="small muted" lang={lang}>{t("hands", lang)}</div>
      </div>

      <div className={`beat ${hit || (sensor !== "on" && beat % 2 === 0) ? "hit" : ""}`}>
        <svg viewBox="0 0 100 100">
          <circle cx="50" cy="50" r={R} fill="none" stroke="#232835" strokeWidth="3" />
          <circle cx="50" cy="50" r={R} fill="none" stroke="#ff3b3b" strokeWidth="3" strokeLinecap="round" strokeDasharray={`${prog} 999`} />
        </svg>
        <div className="core" />
        <div className="num">
          <b className="mono">{sensor === "on" ? rate || "—" : 110}</b>
          <span>{t("perMin", lang)}</span>
        </div>
      </div>

      <div className="col" style={{ alignItems: "center", width: "100%", gap: 14 }}>
        <div className={`cue ${c}`} lang={lang}>{cueText}</div>
        {sensor === "on" && (
          <div className="meter">
            <div className="band" style={{ left: `${((BAND.min - 60) / 100) * 100}%`, width: `${((BAND.max - BAND.min) / 100) * 100}%` }} />
            <div className="needle" style={{ left: `calc(${pct}% - 2px)` }} />
          </div>
        )}
        <div className="kpis">
          <div className="kpi"><b>{sensor === "on" ? count : Math.floor(beat)}</b><span>pushes</span></div>
          <div className="kpi"><b>{fmtClock(secs)}</b><span>time</span></div>
          <div className="kpi"><b>{det.current.switches}</b><span>swaps</span></div>
        </div>
        {sensor === "on" && <div className="small dim center" lang={lang}>{t("phoneTip", lang)}</div>}
        <div className="row" style={{ width: "100%", maxWidth: 420 }}>
          {onSwap && <button className="btn grow" onClick={() => { det.current.switches++; onSwap(det.current.stats()); }}>{t("swap", lang)}</button>}
          <button className="btn grow" onClick={() => onEnd(finalStats())}>{endLabel ?? t("end", lang)}</button>
        </div>
      </div>
    </div>
  );
}
