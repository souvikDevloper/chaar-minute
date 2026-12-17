import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import QRCode from "qrcode";
import { api } from "../lib/api";
import { Nav } from "../components/Nav";

interface Stats { volunteers: number; onDuty: number; practices: number; incidents: number; medianPracticeRate: number | null; practiceInBandPct: number | null }

export default function Home() {
  const [stats, setStats] = useState<Stats>();
  const [qr, setQr] = useState("");
  useEffect(() => {
    api<Stats>("/stats", { auth: false }).then(setStats).catch(() => undefined);
    QRCode.toDataURL(`${location.origin}/judge`, { margin: 1, width: 360, color: { dark: "#07080b", light: "#ffffff" } }).then(setQr);
  }, []);

  return (
    <>
      <Nav />
      <div className="page">
        <section className="hero">
          <div className="glow" />
          <div className="pill red" style={{ marginBottom: 22 }}><span className="livedot" /> Winter is cardiac-arrest season</div>
          <h1>
            Four minutes.<br />
            <span className="hi">चार मिनट।</span>
          </h1>
          <p className="lead">
            After the heart stops, the brain starts dying in about four minutes. An ambulance in an Indian city takes far longer. <b style={{ color: "white" }}>Chaar Minute</b> finds the CPR-trained neighbour who can <i>walk</i> there first, and coaches the bystander in Hindi, by voice, until they arrive.
          </p>
          <div className="row wrap" style={{ gap: 12 }}>
            <Link to="/judge" className="btn primary big">▶ See it work in 90 s</Link>
            <Link to="/v" className="btn big">Become a volunteer</Link>
          </div>
          <svg className="ecg" viewBox="0 0 1200 60" preserveAspectRatio="none" style={{ marginTop: 36 }}>
            <path d="M0 30 H360 L380 30 L392 8 L404 52 L416 18 L426 30 H700 L720 30 L732 6 L744 54 L756 16 L766 30 H1200" />
          </svg>
        </section>

        <div className="grid3">
          <div className="card stat"><b className="mono">{stats?.onDuty ?? "—"}</b><span>volunteers on duty right now</span></div>
          <div className="card stat"><b className="mono">{stats?.practices ?? "—"}</b><span>practice sessions measured</span></div>
          <div className="card stat"><b className="mono">{stats?.practiceInBandPct != null ? `${stats.practiceInBandPct}%` : "—"}</b><span>of practices in the 100–120/min band</span></div>
        </div>

        <div className="section-title">The gap</div>
        <div className="grid2">
          <div className="card">
            <h2 style={{ fontSize: 28 }}>Only 1 in 5 callers did CPR</h2>
            <p className="muted" style={{ lineHeight: 1.55 }}>Even when a 108 dispatcher told them how, over the phone: 117 of 599 in Telangana's dispatcher-assisted CPR study. People freeze. They need someone beside them, and a voice that doesn't stop.</p>
            <div className="small dim">Indian Journal of Community Medicine, 2020 (PMC7467192)</div>
          </div>
          <div className="card">
            <h2 style={{ fontSize: 28 }}>Winter makes it worse</h2>
            <p className="muted" style={{ lineHeight: 1.55 }}>Across 23 studies in Asia, Europe and North America, cold days raise the short-term risk of cardiac arrest outside hospital by about 19%. Deaths <i>before</i> reaching hospital peak in winter. Add wedding-season dance floors and pilgrimages like Sabarimala, where 44 of 45 deaths in the 2025–26 season were cardiac.</p>
            <div className="small dim">BMC Cardiovasc Disord 2026 meta-analysis (PMC13251177); Heart 1999 (PMC1729204); Kerala High Court, Sabarimala 2025–26</div>
          </div>
        </div>

        <div className="section-title">How it works</div>
        <div className="grid3">
          {[
            ["🆘", "One tap", "SOS sends GPS. Step Functions ranks on-duty volunteers by real walking time from Amazon Location, not straight-line distance."],
            ["📣", "Waves of two", "The nearest two get a push. 20 seconds, no answer or both decline? The next two. First “I'm going” wins; a second joins as backup."],
            ["🗣️", "A voice that stays", "Nova 2 Sonic coaches in Hindi, listens back, and knows from live data when help will arrive. The phone keeps the beat at 110/min and counts pushes."],
          ].map(([i, h, p]) => (
            <div key={h} className="card"><div style={{ fontSize: 30 }}>{i}</div><h3>{h}</h3><div className="muted small" style={{ lineHeight: 1.55 }}>{p}</div></div>
          ))}
        </div>

        <div className="section-title">Built on AWS</div>
        <div className="card">
          <div className="row wrap" style={{ gap: 8 }}>
            {["Step Functions (task tokens)", "Amazon Location (routes, places, maps)", "Bedrock · Nova 2 Sonic", "Bedrock · Nova 2 Lite + Guardrails", "IoT Core (live map)", "Verified Permissions (Cedar)", "Cognito", "Lambda (Node 22, arm64)", "DynamoDB", "API Gateway HTTP API", "ECS Fargate + ALB", "CloudFront", "Textract", "EventBridge Scheduler", "CloudWatch + X-Ray"].map((s) => <span key={s} className="pill">{s}</span>)}
          </div>
          <p className="muted small" style={{ marginTop: 14, lineHeight: 1.55 }}>A volunteer's location is shown to nobody until they accept, and only while the incident is open. That rule is a Cedar policy, checked on every read and logged.</p>
        </div>

        <div className="section-title">Try it on your phone</div>
        <div className="card row wrap" style={{ gap: 24 }}>
          {qr && <img src={qr} alt="QR code to judge mode" width={180} height={180} style={{ borderRadius: 14 }} />}
          <div className="col grow" style={{ minWidth: 240 }}>
            <h2 style={{ fontSize: 28, margin: 0 }}>Scan for judge mode</h2>
            <div className="muted">Or open <span className="mono">{typeof location !== "undefined" ? location.host : ""}/judge</span>. Put the phone on a pillow and push on the beat: it counts.</div>
            <div className="row wrap"><Link to="/practice" className="btn">Practice compressions</Link><Link to="/sos" className="btn ghost">See the SOS screen</Link></div>
          </div>
        </div>

        <footer className="small dim" style={{ marginTop: 56, lineHeight: 1.6 }}>
          Chaar Minute does not replace 108. Coaching follows the Indian Resuscitation Council's compression-only life support guideline (2017). Built for WeMakeDevs × AWS Winter Hacks 2026.
          Fonts: Inter, Noto Sans Devanagari, JetBrains Mono (SIL OFL). Maps: Amazon Location Service (attribution on each map).
        </footer>
      </div>
    </>
  );
}
