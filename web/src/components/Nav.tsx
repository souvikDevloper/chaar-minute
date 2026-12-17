import { Link, NavLink } from "react-router-dom";
import { useEffect, useState } from "react";

export function Brand() {
  return (
    <Link to="/" className="brand" aria-label="Chaar Minute home">
      <span className="heart"><i /></span>
      <span>Chaar Minute</span>
      <span className="hi hide-sm">चार मिनट</span>
    </Link>
  );
}

export function Nav({ right }: { right?: React.ReactNode }) {
  return (
    <nav className="nav">
      <div className="nav-in">
        <Brand />
        <span className="grow" />
        {right ?? (
          <>
            <div className="nav-links hide-sm">
              <NavLink to="/judge">Live demo</NavLink>
              <NavLink to="/practice">Practice</NavLink>
              <NavLink to="/v">Volunteer</NavLink>
            </div>
            <Link className="btn sm show-sm" to="/judge">Demo</Link>
            <Link className="btn primary sm" to="/sos">SOS</Link>
          </>
        )}
      </div>
    </nav>
  );
}

export function useToast(): [string, (s: string) => void] {
  const [msg, setMsg] = useState("");
  useEffect(() => {
    if (!msg) return;
    const t = window.setTimeout(() => setMsg(""), 3400);
    return () => clearTimeout(t);
  }, [msg]);
  return [msg, setMsg];
}

export function Toast({ msg }: { msg: string }) {
  return msg ? <div className="toast" role="status">{msg}</div> : null;
}
