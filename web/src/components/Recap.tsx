// The end of an emergency: what just happened, second by second, and which
// AWS service did each part. In judge mode this is the payoff screen, so it
// reads off the real event log of this incident, never a canned script.
import { Link } from "react-router-dom";
import type { IncidentView } from "../lib/api";
import { describe, svc } from "../lib/timeline";
import type { Lang } from "../lib/i18n";

/** The AWS services each step really used. */
const AWS: Record<string, string[]> = {
  sos: ["API Gateway", "Lambda", "DynamoDB", "Step Functions"],
  ranked: ["Amazon Location"],
  offered: ["Step Functions task tokens"],
  accepted: ["Verified Permissions"],
  cpr_started: ["CloudWatch"],
  arrived: ["IoT Core"],
  handover_ready: ["Bedrock Nova 2 Lite", "Guardrails"],
};

const KEY = ["sos", "ranked", "offered", "accepted", "cpr_started", "arrived", "handover_ready"];

const clock = (s: number) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.max(0, Math.round(s)) % 60).padStart(2, "0")}`;

export function Recap({ view, lang, demo, onAgain }: { view?: IncidentView; lang: Lang; demo?: boolean; onAgain?: () => void }) {
  if (!view) return null;
  const t0 = Date.parse(view.createdAt);
  const since = (iso: string) => (Date.parse(iso) - t0) / 1000;
  // The first event of each key type, in order.
  const seen = new Set<string>();
  const steps = view.events.filter((e) => KEY.includes(e.type) && !seen.has(e.type) && seen.add(e.type));
  const last = steps[steps.length - 1];
  const services = [...new Set(steps.flatMap((e) => AWS[e.type] ?? []))];
  const hi = lang === "hi";

  return (
    <div className="card recap">
      <div className="row between" style={{ alignItems: "baseline" }}>
        <div className="tiny" style={{ color: "var(--red2)" }}>{hi ? "अभी क्या हुआ" : "What just happened"}</div>
        {last && <div className="mono small dim">0:00 → {clock(since(last.at))}</div>}
      </div>
      <div className="timeline" style={{ marginTop: 8 }}>
        {steps.map((e) => {
          const d = describe(e);
          return (
            <div key={e.type} className={`tl ${d.tone}`}>
              <span className="t">+{clock(since(e.at))}</span>
              <span className="d" />
              <div>
                <div>{d.text}</div>
                {svc[e.type] && <div className="svc">{svc[e.type]}</div>}
              </div>
            </div>
          );
        })}
        {!seen.has("handover_ready") && view.status !== "no_volunteers" && (
          <div className="tl blue"><span className="t">…</span><span className="d" /><div className="dim">{hi ? "हैंडओवर नोट बन रहा है" : "Writing the handover note"}</div></div>
        )}
      </div>
      {services.length > 0 && (
        <div className="chips" style={{ marginTop: 12 }}>
          {services.map((x) => <span key={x} className="chip">{x}</span>)}
        </div>
      )}
      {view.demo && <div className="tiny dim" style={{ marginTop: 8 }}>{hi ? "वॉलंटियर नकली, बाकी सब असली AWS पर" : "Volunteers simulated · everything else ran on AWS"}</div>}
      <div className="row wrapflex" style={{ marginTop: 14, gap: 8 }}>
        {demo && onAgain && <button className="btn primary sm" onClick={onAgain}>{hi ? "फिर से चलाएँ" : "Run it again"}</button>}
        {demo && <Link className="btn sm" to="/practice">{hi ? "CPR अभ्यास" : "Practise CPR"}</Link>}
        <Link className="btn sm" to="/v">{hi ? "वॉलंटियर बनें" : "Become a volunteer"}</Link>
      </div>
    </div>
  );
}
