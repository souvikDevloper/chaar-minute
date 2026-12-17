// Operator console (Cognito "admins" group): recent incidents, the Cedar
// decision log, and any incident's live room.
import { useEffect, useState } from "react";
import { api, config } from "../lib/api";
import { signIn, signedInEmail, onAuth, claims } from "../lib/auth";
import { Nav, Toast, useToast } from "../components/Nav";
import { Room } from "../components/Room";

interface Row { incidentId: string; place?: string; demo?: boolean; createdAt: string }
interface Decision { SK: string; principalId: string; action: string; incidentId: string; decision: string; context?: Record<string, boolean> }

export default function Console() {
  const [email, setEmail] = useState(signedInEmail());
  useEffect(() => onAuth(() => setEmail(signedInEmail())), []);
  const [toast, setToast] = useToast();
  const [rows, setRows] = useState<Row[]>([]);
  const [log, setLog] = useState<Decision[]>([]);
  const [sel, setSel] = useState<string>();
  const isAdmin = String(claims()?.["cognito:groups"] ?? "").includes("admins");

  useEffect(() => {
    if (!isAdmin) return;
    const load = () => {
      api<{ incidents: Row[] }>("/admin/incidents").then((r) => setRows(r.incidents)).catch((e) => setToast(e.message));
      api<{ decisions: Decision[] }>("/admin/policy-log").then((r) => setLog(r.decisions)).catch(() => undefined);
    };
    load();
    const iv = window.setInterval(load, 10_000);
    return () => clearInterval(iv);
  }, [isAdmin, email]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!email || !isAdmin) return <><Nav /><div className="page" style={{ maxWidth: 460 }}><AdminSignIn toast={setToast} signedIn={!!email} /></div><Toast msg={toast} /></>;
  if (sel) return <><Nav right={<button className="btn" onClick={() => setSel(undefined)}>← All incidents</button>} /><Room incidentId={sel} /></>;

  return (
    <>
      <Nav />
      <div className="page grid2">
        <div className="card">
          <div className="tiny muted" style={{ marginBottom: 10 }}>Recent incidents</div>
          {rows.map((r) => (
            <button key={r.incidentId} className="row" style={{ width: "100%", padding: "10px 0", borderBottom: "1px solid var(--line)", textAlign: "left" }} onClick={() => setSel(r.incidentId)}>
              <span className="mono dim small">{r.createdAt.slice(5, 16).replace("T", " ")}</span>
              <span className="grow">{r.place ?? r.incidentId}</span>
              {r.demo && <span className="pill amber">demo</span>}
            </button>
          ))}
        </div>
        <div className="card">
          <div className="tiny muted" style={{ marginBottom: 10 }}>Verified Permissions decisions (Cedar)</div>
          {log.map((d) => (
            <div key={d.SK} className="small" style={{ padding: "6px 0", borderBottom: "1px solid var(--line)" }}>
              <span className={`pill ${d.decision === "ALLOW" ? "green" : "red"}`} style={{ padding: "2px 8px" }}>{d.decision}</span>{" "}
              <span className="mono">{d.action}</span> <span className="dim">by {d.principalId.slice(0, 10)} on {d.incidentId}</span>
            </div>
          ))}
        </div>
      </div>
      <Toast msg={toast} />
    </>
  );
}

function AdminSignIn({ toast, signedIn }: { toast: (s: string) => void; signedIn: boolean }) {
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  if (signedIn) return <div className="card">This account is not in the operators group.</div>;
  return (
    <form className="card col" style={{ gap: 12 }} onSubmit={async (e) => { e.preventDefault(); try { await signIn((await config()).userPoolClientId, email, pw); } catch (err) { toast((err as Error).message); } }}>
      <h3>Operator console</h3>
      <div className="field"><label>Email</label><input value={email} onChange={(e) => setEmail(e.target.value)} type="email" required /></div>
      <div className="field"><label>Password</label><input value={pw} onChange={(e) => setPw(e.target.value)} type="password" required /></div>
      <button className="btn primary">Sign in</button>
    </form>
  );
}
