// 30-second practice on a pillow: the same detector that coaches in a real
// emergency, so practice data doubles as evidence of the sensor's accuracy.
import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import type { CprStats } from "../lib/cpr";
import { Nav } from "../components/Nav";
import { Rhythm } from "../components/Rhythm";
import type { Lang } from "../lib/i18n";

interface Run { at: number; rate: number; pct: number; n: number; s: number }
const KEY = "cm-practice";
const loadRuns = (): Run[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? "[]"); } catch { return []; } };

/** A plain-language verdict: what a trainer would say, not a number. */
function verdict(r: CprStats, hi: boolean) {
  if (!r.compressions) return hi ? ["कोई दबाव नहीं गिना गया", "फ़ोन पर हाथ रखकर दबाइए, या लैपटॉप पर गोले को टैप करें।"] : ["No pushes counted", "Push with the phone under your hands, or tap the circle on a laptop."];
  if (r.inBandPct >= 70) return hi ? ["बिल्कुल सही गति", "असली इमरजेंसी में यही रफ़्तार दिमाग़ तक खून पहुँचाती है।"] : ["Right on the beat", "This is the pace that keeps blood reaching the brain in a real arrest."];
  if (r.medianRate < 100) return hi ? ["थोड़ा धीमा", "बीप के साथ चलिए: हर बीप पर एक दबाव।"] : ["A little slow", "Follow the beep: one push for every beep."];
  if (r.medianRate > 120) return hi ? ["थोड़ा तेज़", "जल्दी मत कीजिए: छाती को हर बार पूरा ऊपर आने दें।"] : ["A little fast", "Don't rush: let the chest come all the way up each time."];
  return hi ? ["लगभग सही", "बीप के साथ बने रहिए, बीच में रुकिए मत।"] : ["Nearly there", "Stay with the beep and don't pause."];
}

function Gauge({ rate }: { rate: number }) {
  const x = (v: number) => `${Math.min(100, Math.max(0, ((v - 60) / 100) * 100))}%`;
  return (
    <div className="gauge" aria-label={`Median rate ${rate} per minute; target 100 to 120`}>
      <div className="gauge-band" style={{ left: x(100), width: `calc(${x(120)} - ${x(100)})` }} />
      {rate > 0 && <div className="gauge-pin" style={{ left: x(rate) }}><span>{rate}</span></div>}
      <div className="gauge-scale"><span>60</span><span style={{ left: x(100) }}>100</span><span style={{ left: x(120) }}>120</span><span style={{ left: "100%" }}>160</span></div>
    </div>
  );
}

export default function Practice() {
  const [lang, setLang] = useState<Lang>((localStorage.getItem("cm-lang") as Lang) ?? "hi");
  const [run, setRun] = useState(false);
  const [res, setRes] = useState<CprStats>();
  const [runs, setRuns] = useState<Run[]>(loadRuns);
  const hi = lang === "hi";

  function end(s: CprStats) {
    setRun(false);
    setRes(s);
    if (s.compressions >= 10) {
      const next = [{ at: Date.now(), rate: s.medianRate, pct: s.inBandPct, n: s.compressions, s: s.durationS }, ...runs].slice(0, 5);
      setRuns(next);
      localStorage.setItem(KEY, JSON.stringify(next));
    }
    if (s.compressions >= 10) api("/practice", { body: { medianRate: s.medianRate, inBandPct: s.inBandPct, durationS: s.durationS, compressions: s.compressions, source: s.source, device: navigator.userAgent.slice(0, 80) } }).catch(() => undefined);
  }

  return (
    <>
      <Nav />
      <div className="page practice-grid">
        <div>
          <div className="eyebrow" style={{ marginTop: 8 }}>Practice · 30 seconds</div>
          <h1 className="page-h">Push on the beat. <span className="serif">The phone counts.</span></h1>
          <p className="soft" style={{ fontSize: 17, lineHeight: 1.6, marginTop: 0 }}>The same detector that coaches in a real emergency. No phone sensor? Tap the circle or press Space on each push.</p>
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
            <button className="btn primary lg grow" onClick={() => { setRes(undefined); setRun(true); }}>{res ? (hi ? "फिर से कोशिश करें" : "Try again") : "Start practice"}</button>
            <div className="seg">
              <button className={lang === "hi" ? "on" : ""} onClick={() => { setLang("hi"); localStorage.setItem("cm-lang", "hi"); }}>हिंदी</button>
              <button className={lang === "en" ? "on" : ""} onClick={() => { setLang("en"); localStorage.setItem("cm-lang", "en"); }}>EN</button>
            </div>
          </div>
        </div>

        <aside className="card col practice-side" aria-live="polite">
          {res ? (() => {
            const [h, sub] = verdict(res, hi);
            const good = res.compressions > 0 && res.inBandPct >= 70;
            return (
              <>
                <div className="tiny muted">{hi ? "आपका नतीजा" : "Your result"}{res.source === "tap" ? (hi ? " · टैप से" : " · counted from taps") : ""}</div>
                <div className="verdict" style={{ color: good ? "var(--green)" : res.compressions ? "var(--amber)" : "var(--soft)" }} lang={lang}>{h}</div>
                <div className="soft" lang={lang}>{sub}</div>
                {res.compressions > 0 && <>
                  <Gauge rate={res.medianRate} />
                  <div className="kpis" style={{ maxWidth: "none" }}>
                    <div className="kpi"><b>{res.inBandPct}%</b><span>{hi ? "सही गति" : "on target"}</span></div>
                    <div className="kpi"><b>{res.compressions}</b><span>{hi ? "दबाव" : "pushes"}</span></div>
                    <div className="kpi"><b>{res.durationS}s</b><span>{hi ? "समय" : "time"}</span></div>
                  </div>
                </>}
                {good && <Link to="/v" className="btn block" style={{ marginTop: 4 }}>{hi ? "अब वॉलंटियर बनिए →" : "Now become a volunteer →"}</Link>}
              </>
            );
          })() : (
            <>
              <div className="tiny muted">{hi ? "लक्ष्य" : "The target"}</div>
              <div className="verdict">100–120<span className="muted" style={{ fontSize: 18, fontWeight: 600 }}> /min</span></div>
              <div className="soft">{hi ? "लगभग 5 सेमी गहरा, हर दबाव के बाद छाती पूरी ऊपर। हरे हिस्से में रहिए।" : "About 5 cm deep, full recoil after each push. Stay in the green."}</div>
              <Gauge rate={0} />
            </>
          )}
          {runs.length > 0 && (
            <div className="history">
              <div className="tiny muted" style={{ marginBottom: 8 }}>{hi ? "पिछले अभ्यास" : "Your last sessions"}</div>
              {runs.map((r) => (
                <div key={r.at} className="hrow">
                  <span className="mono dim">{new Date(r.at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</span>
                  <span className="hbar"><i style={{ width: `${r.pct}%`, background: r.pct >= 70 ? "var(--green)" : "var(--amber)" }} /></span>
                  <span className="mono">{r.pct}% · {r.rate}/min</span>
                </div>
              ))}
            </div>
          )}
        </aside>
      </div>
      {run && <Rhythm lang={lang} practice onEnd={end} endLabel={lang === "hi" ? "रोकें" : "Stop"} />}
    </>
  );
}
