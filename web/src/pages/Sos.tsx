// The panic screen: one button. Tap → GPS → incident → dispatch + voice coach.
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { api, session, ApiError, type NewIncident } from "../lib/api";
import { unlockAudio, preloadClips } from "../lib/audio";
import { LocalCoach } from "../components/LocalCoach";
import { t, type Lang } from "../lib/i18n";
import { Toast, useToast, Brand } from "../components/Nav";
import { Phone } from "../components/Icons";
import { rehearsal, rehearsalNote, rehearsalToast } from "../lib/rehearsal";

// The map, live stream and voice code load in the background, so the SOS button paints instantly on a slow phone.
const Emergency = lazy(() => import("../components/Emergency").then((m) => ({ default: m.Emergency })));
const preload = () => import("../components/Emergency");

export default function Sos() {
  const [lang, setLang] = useState<Lang>((localStorage.getItem("cm-lang") as Lang) ?? "hi");
  const [inc, setInc] = useState<NewIncident | undefined>(() => session.load());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [toast, setToast] = useToast();
  const [local, setLocal] = useState<"offline" | "location" | "server">();
  const fix = useRef<GeolocationPosition | undefined>(undefined);
  const [rehearsing] = useState(rehearsal);

  // Seconds matter: if location is already allowed, start the GPS now so the
  // tap does not wait for a cold fix.
  useEffect(() => {
    let w: number | undefined;
    navigator.permissions?.query({ name: "geolocation" as PermissionName }).then((p) => {
      if (p.state === "granted") w = navigator.geolocation.watchPosition((pos) => { fix.current = pos; }, () => undefined, { enableHighAccuracy: true, maximumAge: 10_000 });
    }).catch(() => undefined);
    preloadClips(lang, ["safe", "check", "call108", "hands", "push", "keepgoing"]);
    return () => { if (w !== undefined) navigator.geolocation.clearWatch(w); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { localStorage.setItem("cm-lang", lang); document.documentElement.lang = lang; }, [lang]);
  useEffect(() => { preload(); }, []);

  async function position(): Promise<GeolocationPosition> {
    const f = fix.current;
    if (f && Date.now() - f.timestamp < 60_000 && f.coords.accuracy < 150) return f;
    const get = (high: boolean, timeout: number, maximumAge: number) =>
      new Promise<GeolocationPosition>((res, rej) => navigator.geolocation.getCurrentPosition(res, rej, { enableHighAccuracy: high, timeout, maximumAge }));
    try { return await get(true, 8000, 30_000); } catch (e) {
      if ((e as GeolocationPositionError).code === 1) throw e; // denied: asking again will not help
      return get(false, 6000, 300_000); // indoors: a network fix is better than none
    }
  }

  async function go() {
    unlockAudio(); // inside the tap: lets the coach and the beat make sound on iPhone
    setBusy(true);
    setErr("");
    let p: GeolocationPosition;
    try { p = await position(); } catch { setBusy(false); setLocal("location"); return; }
    try {
      const n = await api<NewIncident>("/incidents", { body: { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy, lang }, auth: false });
      n.location = { lat: p.coords.latitude, lng: p.coords.longitude };
      session.save(n);
      setLocal(undefined);
      setInc(n);
    } catch (e) {
      if (e instanceof ApiError && e.status === 429) setErr(e.message);
      else setLocal(navigator.onLine === false || !(e instanceof ApiError) ? "offline" : "server");
    } finally {
      setBusy(false);
    }
  }

  if (local && !inc) return <><LocalCoach lang={lang} reason={local} setLang={setLang} onRetry={go} onToast={setToast} /><Toast msg={toast} /></>;
  if (inc) return <Suspense fallback={<div className="sos-screen muted">…</div>}><Emergency inc={inc} lang={lang} setLang={setLang} onToast={setToast} /><Toast msg={toast} /></Suspense>;

  return (
    <div className="sos-screen">
      <div className="row between" style={{ width: "100%", maxWidth: 440 }}>
        <Brand />
        <button className="pill" onClick={() => setLang(lang === "hi" ? "en" : "hi")}>{lang === "hi" ? "English" : "हिंदी"}</button>
      </div>
      <div className="col center" style={{ gap: 26, alignItems: "center", width: "100%" }}>
        <div className="col" style={{ gap: 6, alignItems: "center" }}>
          <div className="step-title" style={{ fontSize: 26 }} lang={lang}>{t("sosSub", lang)}</div>
          <div className="muted small" lang={lang}>{lang === "hi" ? "बटन दबाइए। हम पास के प्रशिक्षित पड़ोसी बुलाएँगे और आवाज़ से बताएँगे क्या करना है।" : "Tap once. We alert trained neighbours and talk you through it."}</div>
        </div>
        <button className="sos-btn" onClick={go} disabled={busy} aria-label="SOS">
          <span>
            <span className="big" lang={lang}>{busy ? "…" : t("sos", lang)}</span>
            <span className="sub">{busy ? t("locating", lang) : "SOS"}</span>
          </span>
        </button>
        {err && <div className="card center ring-red" style={{ maxWidth: 400 }}>{err}</div>}
      </div>
      <div className="col" style={{ width: "100%", maxWidth: 440, gap: 10 }}>
        <a className="call108" href={rehearsing ? undefined : "tel:108"} onClick={rehearsing ? () => setToast(rehearsalToast(lang)) : undefined} role="button"><Phone size={22} /> {t("call108", lang)}{rehearsing && <small>· {rehearsalNote(lang)}</small>}</a>
        <div className="small dim center" lang={lang}>
          {lang === "hi" ? "चार मिनट 108 की जगह नहीं लेता। दोनों एक साथ करें।" : "Chaar Minute does not replace 108. Do both."}
        </div>
      </div>
      <Toast msg={toast} />
    </div>
  );
}
