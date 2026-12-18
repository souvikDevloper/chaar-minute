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
    if (s.compressions >= 10) api("/practice", { body: { medianRate: s.medianRate, inBandPct: s.inBandPct, durationS: s.durationS, compressions: s.compressions, source: s.source, device: navigator.userAgent.slice(0, 80) } }).catch(() => undefined);
  }

  return (
    <>
      <Nav />
      <div className="page" style={{ maxWidth: 640 }}>
        <div className="eyebrow" style={{ marginTop: 8 }}>Practice · 30 seconds</div>
        <h1 className="page-h">Push on the beat. <span className="serif">The phone counts.</span></h1>
        <p className="soft" style={{ fontSize: 17, lineHeight: 1.6, marginTop: 0 }}>The same detector that coaches in a real emergency. Your practice data becomes evidence of how well it measures.</p>
        <div className="card col" style={{ gap: 16, margin: "22px 0" }}>
          {[
            ["Pillow on the floor", "A firm pillow, the phone flat on top of it, screen up."],
            ["Hands on the phone", "One palm on the phone, the other on top. Arms straight, shoulders above."],
            ["Push with every beep", "100 to 120 a minute, about 5 cm deep. Let it rise fully between pushes."],
          ].map(([h, p], i) => (
            <div key={h} className="pstep"><span className="n">{i + 1}</span><div><b>{h}</b><div className="small muted" style={{ marginTop: 3, lineHeight: 1.5 }}>{p}</div></div></div>
          ))}
        </div>
        <div className="row" style={{ margin: "18px 0" }}>
          <button className="btn primary lg grow" onClick={() => { setRes(undefined); setRun(true); }}>Start practice</button>
          <div className="seg">
            <button className={lang === "hi" ? "on" : ""} onClick={() => { setLang("hi"); localStorage.setItem("cm-lang", "hi"); }}>हिंदी</button>
            <button className={lang === "en" ? "on" : ""} onClick={() => { setLang("en"); localStorage.setItem("cm-lang", "en"); }}>EN</button>
          </div>
        </div>
        {res && (
          <div className={`card col ${res.compressions ? (res.inBandPct >= 70 ? "ring-green" : "") : ""}`} style={{ gap: 14 }}>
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
