import { Link } from "react-router-dom";
import { useEffect, useState } from "react";

export function Nav({ right }: { right?: React.ReactNode }) {
  return (
    <nav className="nav">
      <Link to="/" className="brand"><span className="dot" /> <span>Chaar Minute</span> <span className="hi muted" style={{ fontWeight: 600 }}>चार मिनट</span></Link>
      <span className="grow" />
      {right ?? (
        <>
          <Link className="link" to="/judge">Judge mode</Link>
          <Link className="link" to="/practice">Practice</Link>
          <Link className="link" to="/v">Volunteer</Link>
          <Link className="btn primary" style={{ padding: "10px 16px", fontSize: 14 }} to="/sos">SOS</Link>
        </>
      )}
    </nav>
  );
}

export function useToast(): [string, (s: string) => void] {
  const [msg, setMsg] = useState("");
  useEffect(() => {
    if (!msg) return;
    const t = window.setTimeout(() => setMsg(""), 3200);
    return () => clearTimeout(t);
  }, [msg]);
  return [msg, setMsg];
}

export function Toast({ msg }: { msg: string }) {
  return msg ? <div className="toast">{msg}</div> : null;
}
