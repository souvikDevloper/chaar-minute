// Hero visual: the whole idea in 15 looping seconds. SOS → rank by walking
// time → offer waves → one neighbour accepts and walks the street route.
// Timings mirror a real judge-mode run (see the live demo for the real thing).
import { useEffect, useRef, useState } from "react";

type V = { id: string; name: string; x: number; y: number };
const C = { x: 200, y: 200 };
const VOLS: V[] = [
  { id: "riya", name: "Riya", x: 262, y: 118 },
  { id: "imran", name: "Imran", x: 300, y: 252 },
  { id: "ananya", name: "Ananya", x: 112, y: 302 },
  { id: "kabir", name: "Kabir", x: 132, y: 92 },
  { id: "meera", name: "Meera", x: 338, y: 70 },
  { id: "dev", name: "Dev", x: 352, y: 178 },
];
// Ananya's walk follows the streets, not a straight line.
const ROUTE = [{ x: 112, y: 302 }, { x: 112, y: 246 }, { x: 160, y: 246 }, { x: 160, y: 200 }, { x: 200, y: 200 }];

const PHASES = [
  { at: 0, cap: "SOS pressed · Maidan, Kolkata", svc: "API Gateway → Lambda → Step Functions" },
  { at: 1.2, cap: "Ranking 6 neighbours by walking time", svc: "Amazon Location · route matrix · 207 ms" },
  { at: 2.8, cap: "Wave 1 · Riya and Imran alerted", svc: "Web Push · waitForTaskToken (20 s)" },
  { at: 4.6, cap: "Imran can't come · Riya doesn't answer", svc: "Wave fails fast, next two" },
  { at: 6.0, cap: "Wave 2 · Ananya and Kabir alerted", svc: "Step Functions" },
  { at: 7.4, cap: "Ananya is going · walking the street route", svc: "Cedar policy unlocks the patient's location" },
  { at: 12.4, cap: "Ananya is on scene · 1:14 after SOS", svc: "IoT Core live location" },
];
const LOOP = 15.5;

function along(pts: { x: number; y: number }[], t: number) {
  const segs = pts.slice(1).map((p, i) => Math.hypot(p.x - pts[i].x, p.y - pts[i].y));
  let d = segs.reduce((a, b) => a + b, 0) * Math.min(1, Math.max(0, t));
  for (let i = 0; i < segs.length; i++) {
    if (d <= segs[i]) {
      const k = segs[i] ? d / segs[i] : 0;
      return { x: pts[i].x + (pts[i + 1].x - pts[i].x) * k, y: pts[i].y + (pts[i + 1].y - pts[i].y) * k };
    }
    d -= segs[i];
  }
  return pts[pts.length - 1];
}

export function Radar() {
  const [t, setT] = useState(0);
  const start = useRef(performance.now());
  useEffect(() => {
    let raf = 0;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const tick = (now: number) => {
      setT(reduce ? 13 : ((now - start.current) / 1000) % LOOP);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const phase = PHASES.reduce((p, x, i) => (t >= x.at ? i : p), 0);
  const state = (id: string) => {
    if (id === "imran") return phase >= 3 ? "declined" : phase >= 2 ? "offered" : "idle";
    if (id === "riya") return phase >= 3 ? "missed" : phase >= 2 ? "offered" : "idle";
    if (id === "ananya") return phase >= 5 ? "going" : phase >= 4 ? "offered" : "idle";
    if (id === "kabir") return phase >= 5 ? "backup" : phase >= 4 ? "offered" : "idle";
    return "idle";
  };
  const walkT = Math.min(1, Math.max(0, (t - 7.6) / 4.6));
  const me = phase >= 5 ? along(ROUTE, walkT) : ROUTE[0];
  // The clock runs at 6x so the loop matches a real judge-mode run (on scene at 1:14).
  const sim = Math.min(74, t * (74 / 12.4));
  const eta = Math.max(0, Math.round(74 - sim));
  const onScene = phase >= 6;
  const sweep = phase === 1 ? ((t - 1.2) / 1.6) * 360 : -1;
  const routeLen = 290;

  const color = (s: string) => (s === "going" ? "#3ee69a" : s === "offered" ? "#ffb547" : s === "declined" || s === "missed" ? "#4a4a52" : s === "backup" ? "#6cb2ff" : "#6a6a76");

  return (
    <div className="radar" aria-label="Animation: an SOS finds the nearest neighbour by walking time">
      <svg viewBox="0 0 400 400">
        <defs>
          <radialGradient id="rg" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor={onScene ? "#3ee69a" : "#ff3d2e"} stopOpacity=".35" />
            <stop offset="100%" stopColor="#ff3d2e" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="sw" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#ff7a45" stopOpacity="0" />
            <stop offset="100%" stopColor="#ff7a45" stopOpacity=".55" />
          </linearGradient>
        </defs>
        {/* streets */}
        <g stroke="#2a2a33" strokeWidth="7" strokeLinecap="round" fill="none">
          <path d="M20 200H380M112 30V380M20 246H300M160 140V300M240 40V360M20 120L380 96M280 200L380 330" />
        </g>
        <g stroke="#1c1c23" strokeWidth="3" fill="none"><path d="M20 300H380M20 60H380M60 20V380M330 20V380M180 380L380 250" /></g>
        {/* walking-time rings */}
        {[{ r: 82, l: "2 min walk" }, { r: 164, l: "4 min walk" }].map((g) => (
          <g key={g.r}>
            <circle cx={C.x} cy={C.y} r={g.r} fill="none" stroke="rgba(255,255,255,.12)" strokeDasharray="3 6" />
            <text x={C.x + 6} y={C.y - g.r - 6} fill="#6a6a76" fontSize="10" fontWeight="700" letterSpacing=".08em">{g.l.toUpperCase()}</text>
          </g>
        ))}
        {sweep >= 0 && (
          <g transform={`rotate(${sweep} ${C.x} ${C.y})`}>
            <path d={`M${C.x} ${C.y} L${C.x + 170} ${C.y - 30} A172 172 0 0 1 ${C.x + 172} ${C.y} Z`} fill="url(#sw)" />
          </g>
        )}
        {/* offer pings */}
        {VOLS.map((v) => state(v.id) === "offered" && (
          <line key={`l${v.id}`} x1={C.x} y1={C.y} x2={v.x} y2={v.y} stroke="#ffb547" strokeOpacity=".5" strokeDasharray="4 5" strokeWidth="1.5" />
        ))}
        {/* route */}
        {phase >= 5 && (
          <>
            <polyline points={ROUTE.map((p) => `${p.x},${p.y}`).join(" ")} fill="none" stroke="#3ee69a" strokeOpacity=".2" strokeWidth="12" strokeLinejoin="round" />
            <polyline points={ROUTE.map((p) => `${p.x},${p.y}`).join(" ")} fill="none" stroke="#3ee69a" strokeWidth="3" strokeLinejoin="round" strokeDasharray={routeLen} strokeDashoffset={routeLen * (1 - Math.min(1, (t - 7.4) / 0.8))} />
          </>
        )}
        {/* patient */}
        <circle cx={C.x} cy={C.y} r="70" fill="url(#rg)" />
        <circle cx={C.x} cy={C.y} r={14 + 6 * Math.max(0, Math.sin(t * Math.PI * 2 * 1.83))} fill="none" stroke={onScene ? "#3ee69a" : "#ff3d2e"} strokeOpacity=".5" strokeWidth="2" />
        <circle cx={C.x} cy={C.y} r="9" fill={onScene ? "#3ee69a" : "#ff3d2e"} stroke="#fff" strokeWidth="3" />
        {/* volunteers */}
        {VOLS.map((v) => {
          const s = state(v.id);
          const p = v.id === "ananya" ? me : v;
          return (
            <g key={v.id} style={{ transition: "opacity .4s" }} opacity={s === "declined" || s === "missed" ? 0.45 : 1}>
              {s === "offered" && <circle cx={p.x} cy={p.y} r={10 + 8 * ((t * 1.5) % 1)} fill="none" stroke="#ffb547" strokeOpacity={1 - ((t * 1.5) % 1)} />}
              {s === "going" && <circle cx={p.x} cy={p.y} r="14" fill="#3ee69a" fillOpacity=".2" />}
              <circle cx={p.x} cy={p.y} r="7" fill={color(s)} stroke="#fff" strokeWidth="2.5" />
              <text x={p.x} y={p.y + 22} textAnchor="middle" fill={s === "going" ? "#3ee69a" : "#9a9aa6"} fontSize="11" fontWeight="700">
                {v.name}{s === "declined" ? " ✕" : s === "backup" ? " · backup" : ""}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="hud top">
        <span className="pill red"><span className="livedot" /> SOS <span className="mono">{fmt(sim)}</span><span className="dim">· 6×</span></span>
        {phase >= 5 && !onScene && <span className="pill green"><span className="mono">{fmt(eta)}</span> away</span>}
        {onScene && <span className="pill green">On scene</span>}
      </div>
      <div className="hud bottom">
        <div className="caption" key={phase}>
          {PHASES[phase].cap}
          <small>{PHASES[phase].svc}</small>
        </div>
      </div>
    </div>
  );
}

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
