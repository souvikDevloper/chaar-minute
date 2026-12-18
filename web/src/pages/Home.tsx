import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import QRCode from "qrcode";
import { api } from "../lib/api";
import { Nav } from "../components/Nav";
import { Radar } from "../components/Radar";
import { Arrow, Play } from "../components/Icons";

interface Stats { volunteers: number; onDuty: number; practices: number; incidents: number; runs?: number; medianPracticeRate: number | null; practiceInBandPct: number | null }

const TIMELINE = [
  { t: "0:00", h: "One tap", p: "No login, no form. The phone sends GPS; the coach starts talking.", svc: "API Gateway · Lambda · DynamoDB" },
  { t: "0:01", h: "Ranked by walking time", p: "On-duty neighbours within 2 km, ordered by real street routes, not straight lines.", svc: "Amazon Location route matrix" },
  { t: "0:01–0:27", h: "Waves of two", p: "Two get a push. 20 s of silence or both say no? The next two. First “I'm going” wins.", svc: "Step Functions task tokens · Web Push" },
  { t: "0:47", h: "Hands on the chest", p: "Coached in Hindi by voice. The phone keeps a 110/min beat and counts pushes.", svc: "Nova 2 Sonic · accelerometer" },
  { t: "1:14", h: "Trained help arrives", p: "Live walk on the map. The coach announces it. A handover note is ready for 108.", svc: "IoT Core · Nova 2 Lite + Guardrails" },
];

const AWS = [
  { h: "Dispatch", items: [["Step Functions", "Offer waves with task tokens, 20 s timeouts, widening, re-dispatch if overdue"], ["Amazon Location", "Pedestrian route matrix, reverse geocoding, map tiles"], ["DynamoDB", "Geohash index of on-duty volunteers, atomic claims"]] },
  { h: "Voice", items: [["Nova 2 Sonic", "Live Hindi speech-to-speech coach with tools for patient status and ETA"], ["ECS Fargate + ALB", "Long-lived WebSocket bridge behind CloudFront"], ["Polly", "Recorded steps cached offline as a fallback"]] },
  { h: "Live", items: [["IoT Core", "MQTT over WebSocket, presigned per incident"], ["Nova 2 Lite + Guardrails", "Bilingual handover note, every number checked"], ["CloudWatch + X-Ray", "Seconds-to-first-compression, traces, alarms"]] },
  { h: "Trust", items: [["Verified Permissions", "Cedar: location visible only after accepting, only while open"], ["Cognito", "Volunteer accounts; bystanders need none"], ["Textract", "Reads CPR certificates to verify volunteers"]] },
];

const SHOTS: [string, string, string, string][] = [
  ["/shots/sos.webp", "01", "One button", "Hindi first. 108 one tap below it."],
  ["/shots/cpr.webp", "02", "A beat to push to", "Sound, vibration and a pulse at 110/min. The phone counts."],
  ["/shots/handover.webp", "03", "A note for the crew", "Times and facts from the log, in English and Hindi."],
];

export default function Home() {
  const [stats, setStats] = useState<Stats>();
  const [qr, setQr] = useState("");
  useEffect(() => {
    api<Stats>("/stats", { auth: false }).then(setStats).catch(() => undefined);
    QRCode.toDataURL(`${location.origin}/judge`, { margin: 0, width: 400, color: { dark: "#0b0b0f", light: "#ffffff" } }).then(setQr);
  }, []);

  return (
    <>
      <Nav />
      <main className="wrap">
        <section className="hero">
          <div className="aura a1" />
          <div className="aura a2" />
          <div className="hero-grid">
            <div>
              <span className="pill red"><span className="livedot" /> Winter is cardiac-arrest season</span>
              <h1>
                Four <span className="serif">minutes.</span>
                <span className="deva">चार मिनट।</span>
              </h1>
              <p className="lead">
                When a heart stops, the brain starts dying in about four minutes. City ambulances take far longer. <b>Chaar Minute</b> finds the CPR-trained neighbour who can <i>walk</i> there first, and a live Hindi voice coaches the bystander until they arrive.
              </p>
              <div className="row wrapflex">
                <Link to="/judge" className="btn primary lg"><Play size={16} /> Watch it run live <Arrow size={18} className="arrow" /></Link>
                <Link to="/v" className="btn lg">Become a volunteer</Link>
              </div>
              <div className="trust">
                <span>Running on AWS now</span>
                <span>No login for bystanders</span>
                <span>Hindi + English</span>
              </div>
            </div>
            <Radar />
          </div>
        </section>

        <section className="section">
          <div className="eyebrow">Why this season</div>
          <h2>Winter is when hearts stop most, <span className="serif">and help arrives slowest.</span></h2>
          <div className="grid g3" style={{ marginTop: 30 }}>
            <div className="card stat-card">
              <div className="bignum">+19<span className="unit">%</span></div>
              <p>Short-term risk of cardiac arrest outside hospital on cold days, across 23 studies in Asia, Europe and North America.</p>
              <div className="src">BMC Cardiovasc Disord 2026, meta-analysis · <a href="https://pmc.ncbi.nlm.nih.gov/articles/PMC13251177/" target="_blank" rel="noreferrer">PMC13251177</a></div>
            </div>
            <div className="card stat-card">
              <div className="bignum">1 <span className="unit">in</span> 5</div>
              <p>Callers who actually did CPR in Telangana, even with a 108 dispatcher guiding them on the phone (117 of 599). People freeze.</p>
              <div className="src">Indian J Community Med 2020 · <a href="https://pmc.ncbi.nlm.nih.gov/articles/PMC7467192/" target="_blank" rel="noreferrer">PMC7467192</a></div>
            </div>
            <div className="card stat-card">
              <div className="bignum">44<span className="unit">/45</span></div>
              <p>Deaths at Sabarimala in the 2025–26 pilgrim season that were cardiac. Add cold-morning walks and wedding-season dance floors.</p>
              <div className="src">Kerala High Court, 2025–26 · deaths before hospital peak in winter: Heart 1999 · <a href="https://pmc.ncbi.nlm.nih.gov/articles/PMC1729204/" target="_blank" rel="noreferrer">PMC1729204</a></div>
            </div>
          </div>
        </section>

        <section className="section">
          <div className="eyebrow">Two things at once</div>
          <h2>A voice that never stops. <span className="serif">A neighbour on the way.</span></h2>
          <p className="sub">Instructions alone fail; a trained person alone arrives too late. Chaar Minute does both from the same tap.</p>
          <div className="duo">
            <div className="card col" style={{ gap: 10, minHeight: 320 }}>
              <div className="row between"><b>Live voice coach</b><span className="pill green"><span className="livedot" /> Nova 2 Sonic · real lines</span></div>
              <div className="bubble coach" lang="hi">जगह सुरक्षित है? उनके कंधे थपथपाकर ज़ोर से पुकारिए।<span className="en">Is it safe? Tap their shoulders and shout.</span></div>
              <div className="bubble user" lang="hi">वो साँस नहीं ले रहे!<span className="en">They're not breathing!</span></div>
              <div className="bubble coach" lang="hi">दोनों हथेलियाँ छाती के बीच में। बीप के साथ दबाइए।<span className="en">Both palms mid-chest. Push with the beep.</span></div>
              <div className="bubble app">app → coach: Ananya accepted · 4 min on foot</div>
              <div className="bubble coach" lang="hi">अनन्या आ रही हैं, चार मिनट में। दबाते रहिए।<span className="en">Ananya is coming, four minutes. Keep pushing.</span></div>
            </div>
            <div className="card col" style={{ gap: 14, minHeight: 320 }}>
              <div className="row between"><b>Nearest by walking time</b><span className="pill amber">Example</span></div>
              {[
                ["Ananya", "certified", "4 min", "going", "500 m by road"],
                ["Kabir", "", "6 min", "backup", "650 m by road"],
                ["Riya", "certified", "—", "no answer", "280 m · silent for 20 s"],
                ["Imran", "", "—", "declined", "380 m"],
              ].map(([n, c, eta, st, d]) => (
                <div key={n} className="row" style={{ padding: "10px 12px", borderRadius: 14, background: "rgba(255,255,255,.03)", border: "1px solid var(--line)" }}>
                  <div style={{ width: 34, height: 34, borderRadius: "50%", display: "grid", placeItems: "center", fontWeight: 800, background: st === "going" ? "var(--green)" : st === "backup" ? "var(--blue)" : "#2a2a33", color: st === "going" || st === "backup" ? "#03140b" : "var(--muted)" }}>{n[0]}</div>
                  <div className="grow"><b>{n}</b> {c && <span className="small" style={{ color: "var(--blue)" }}>· {c}</span>}<div className="small muted">{d}</div></div>
                  <div style={{ textAlign: "right" }}><div className="mono" style={{ fontWeight: 800 }}>{eta}</div><div className="small" style={{ color: st === "going" ? "var(--green)" : "var(--dim)" }}>{st}</div></div>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="section">
          <div className="eyebrow">What the bystander sees</div>
          <h2>Three screens. <span className="serif">Nothing to read.</span></h2>
          <p className="muted" style={{ maxWidth: 640 }}>Someone panicking can't fill a form or read a paragraph. One button, then a beat to push to, then a note for the ambulance crew. Real screens from the live app.</p>
          <div className="shots">
            {SHOTS.map(([src, n, title, sub]) => (
              <figure key={src} className="shot">
                <img src={src} alt={`${title}: ${sub}`} loading="lazy" width={390} height={844} />
                <figcaption><span className="mono">{n}</span><b>{title}</b><span>{sub}</span></figcaption>
              </figure>
            ))}
          </div>
        </section>

        <section className="section">
          <div className="eyebrow">How it works · times from a real run</div>
          <h2>From tap to trained hands <span className="serif">in 74 seconds.</span></h2>
          <p className="sub">Measured on the live stack in judge mode, with simulated volunteers 400–950 m away walking at 8× speed.</p>
          <div className="timeline-h">
            {TIMELINE.map((s, i) => (
              <div key={s.h} className="tstep" style={{ color: i < 2 ? "var(--red)" : i < 4 ? "var(--amber)" : "var(--green)" }}>
                <div className="dot" style={{ borderColor: "currentColor" }}><i /></div>
                <div className="t">{s.t}</div>
                <h4 style={{ color: "var(--text)" }}>{s.h}</h4>
                <p>{s.p}</p>
                <div className="svc">{s.svc}</div>
              </div>
            ))}
          </div>
        </section>

        <section className="section">
          <div className="eyebrow">Built on AWS</div>
          <h2>Every step runs on AWS. <span className="serif">One tap.</span></h2>
          <p className="sub">Code decides who is asked, when to move on and who may see a location. AI only talks and writes, and always from logged facts.</p>
          <div className="aws-grid">
            {AWS.map((c) => (
              <div key={c.h} className="aws-col">
                <h4>{c.h}</h4>
                {c.items.map(([b, s]) => <div key={b} className="svc-card"><b>{b}</b><span>{s}</span></div>)}
              </div>
            ))}
          </div>
        </section>

        <section className="section">
          <div className="grid g4">
            <div className="card pad-sm"><div className="tiny muted">Emergencies run on this stack</div><div className="bignum" style={{ fontSize: 44, marginTop: 8 }}>{stats?.runs ? stats.runs.toLocaleString("en-IN") : "—"}</div><div className="small dim" style={{ marginTop: 6 }}>Live count: judge mode, drills and tests, each end to end</div></div>
            <div className="card pad-sm"><div className="tiny muted">Scale test, 17 Dec</div><div className="bignum" style={{ fontSize: 44, marginTop: 8 }}>100<span className="unit">/100</span></div><div className="small dim" style={{ marginTop: 6 }}>Emergencies started in 10 s with 1,000 volunteers on duty, all completed</div></div>
            <div className="card pad-sm"><div className="tiny muted">Voice coach first reply</div><div className="bignum" style={{ fontSize: 44, marginTop: 8 }}>1.6<span className="unit">s</span></div><div className="small dim" style={{ marginTop: 6 }}>Nova 2 Sonic, Hindi, measured through CloudFront</div></div>
            {stats?.practices ? (
              <div className="card pad-sm"><div className="tiny muted">Practice sessions</div><div className="bignum" style={{ fontSize: 44, marginTop: 8 }}>{stats.practices}</div><div className="small dim" style={{ marginTop: 6 }}>{stats.practiceInBandPct != null ? `${stats.practiceInBandPct}% kept 100–120/min` : "Phones counting real pushes"}</div></div>
            ) : (
              <Link to="/practice" className="card pad-sm lift" style={{ display: "block", color: "inherit", textDecoration: "none" }}><div className="tiny muted">Practice</div><div className="bignum" style={{ fontSize: 44, marginTop: 8 }}>30<span className="unit">s</span></div><div className="small dim" style={{ marginTop: 6 }}>Try it: push on the beat and see your rate →</div></Link>
            )}
          </div>
        </section>

        <section className="section">
          <div className="cta">
            <div>
              <div className="eyebrow">For judges · 90 seconds · no login</div>
              <h2 style={{ marginTop: 12 }}>Put your phone on a pillow. <span className="serif">Push.</span></h2>
              <p className="sub" style={{ marginBottom: 24 }}>Judge mode runs a real incident on the live AWS pipeline with six labelled simulated volunteers. Talk to the coach, feel the beat, watch someone walk to you.</p>
              <div className="row wrapflex">
                <Link to="/judge" className="btn primary lg"><Play size={16} /> Start judge mode</Link>
                <Link to="/practice" className="btn lg">Practice compressions</Link>
              </div>
            </div>
            {qr && <img className="qr" src={qr} alt="QR code: open judge mode on your phone" />}
          </div>
        </section>

        <footer className="footer">
          <div className="row between wrapflex" style={{ alignItems: "flex-start" }}>
            <div style={{ maxWidth: 620 }}>
              Chaar Minute does not replace 108. Coaching follows the Indian Resuscitation Council's compression-only life support guideline (2017). Not a medical device. Built for WeMakeDevs × AWS Winter Hacks 2026.
            </div>
            <div className="row wrapflex" style={{ gap: 16 }}>
              <a href="https://github.com/souvikDevloper/chaar-minute" target="_blank" rel="noreferrer">Source on GitHub</a>
              <Link to="/console">Console</Link>
            </div>
          </div>
          <div style={{ marginTop: 10 }}>Fonts: Inter, Instrument Serif, Tiro Devanagari Hindi, Noto Sans Devanagari, JetBrains Mono (SIL OFL 1.1). Maps: Amazon Location Service.</div>
          <div className="mono" style={{ marginTop: 10, opacity: .7 }}>Build {__BUILD__}</div>
        </footer>
      </main>
    </>
  );
}
