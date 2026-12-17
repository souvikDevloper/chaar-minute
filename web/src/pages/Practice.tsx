// 30-second practice on a pillow: the same detector that coaches in a real
// emergency, so practice data doubles as evidence of the sensor's accuracy.
import { useState } from "react";
import { api } from "../lib/api";
import type { CprStats } from "../lib/cpr";
import { Nav } from "../components/Nav";
import { Rhythm } from "../components/Rhythm";
import type { Lang } from "../lib/i18n";

export default function Practice() {
  const [lang, setLang] = useState<Lang>((localStorage.getItem("cm-lang") as Lang) ?? "hi");
  const [run, setRun] = useState(false);
  const [res, setRes] = useState<CprStats>();

  function end(s: CprStats) {
    setRun(false);
    setRes(s);
    if (s.compressions >= 10) api("/practice", { body: { medianRate: s.medianRate, inBandPct: s.inBandPct, durationS: s.durationS, compressions: s.compressions, device: navigator.userAgent.slice(0, 80) } }).catch(() => undefined);
  }

  return (
    <>
      <Nav />
      <div className="page" style={{ maxWidth: 560 }}>
        <div className="section-title" style={{ marginTop: 8 }}>Practice</div>
        <h2>Push on the beat. The phone counts.</h2>
        <ol className="muted" style={{ lineHeight: 1.8, paddingLeft: 20 }}>
          <li>Put a firm pillow on the floor and the phone flat on top of it.</li>
          <li>One palm on the phone, the other on top, arms straight.</li>
          <li>Push with every beep for 30 seconds: 100 to 120 a minute.</li>
        </ol>
        <div className="row" style={{ margin: "18px 0" }}>
          <button className="btn primary big grow" onClick={() => { setRes(undefined); setRun(true); }}>Start practice</button>
          <button className="pill" onClick={() => { const l = lang === "hi" ? "en" : "hi"; setLang(l); localStorage.setItem("cm-lang", l); }}>{lang === "hi" ? "हिंदी" : "English"}</button>
        </div>
        {res && (
          <div className="card col" style={{ gap: 14 }}>
            <div className="tiny muted">Your result</div>
            <div style={{ fontSize: 52, fontWeight: 800, letterSpacing: "-0.04em", color: res.inBandPct >= 70 ? "var(--green)" : "var(--amber)" }}>{res.compressions ? `${res.inBandPct}%` : "—"}</div>
            <div className="muted">{res.compressions ? `of pushes in the 100–120/min band · median ${res.medianRate}/min · ${res.compressions} pushes in ${res.durationS}s` : "No motion sensor detected on this device. Try it on a phone."}</div>
          </div>
        )}
      </div>
      {run && <Rhythm lang={lang} practice onEnd={end} endLabel={lang === "hi" ? "रोकें" : "Stop"} />}
    </>
  );
}
