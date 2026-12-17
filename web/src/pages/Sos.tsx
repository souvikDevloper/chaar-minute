// The panic screen: one button. Tap → GPS → incident → dispatch + voice coach.
import { lazy, Suspense, useEffect, useState } from "react";
import { api, session, type NewIncident } from "../lib/api";
import { t, type Lang } from "../lib/i18n";
import { Toast, useToast } from "../components/Nav";

// The map, live stream and voice code load in the background, so the SOS button paints instantly on a slow phone.
const Emergency = lazy(() => import("../components/Emergency").then((m) => ({ default: m.Emergency })));
const preload = () => import("../components/Emergency");

export default function Sos() {
  const [lang, setLang] = useState<Lang>((localStorage.getItem("cm-lang") as Lang) ?? "hi");
  const [inc, setInc] = useState<NewIncident | undefined>(() => session.load());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [toast, setToast] = useToast();

  useEffect(() => { localStorage.setItem("cm-lang", lang); document.documentElement.lang = lang; }, [lang]);
  useEffect(() => { preload(); }, []);

  async function go() {
    setBusy(true);
    setErr("");
    try {
      const p = await new Promise<GeolocationPosition>((res, rej) => navigator.geolocation.getCurrentPosition(res, rej, { enableHighAccuracy: true, timeout: 10_000, maximumAge: 30_000 }));
      const n = await api<NewIncident>("/incidents", { body: { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy, lang }, auth: false });
      n.location = { lat: p.coords.latitude, lng: p.coords.longitude };
      session.save(n);
      setInc(n);
    } catch (e) {
      const m = e instanceof GeolocationPositionError ? (lang === "hi" ? "लोकेशन नहीं मिली। लोकेशन चालू करें और 108 पर कॉल करें।" : "Couldn't get your location. Turn location on, and call 108.") : String((e as Error).message);
      setErr(m);
    } finally {
      setBusy(false);
    }
  }

  if (inc) return <Suspense fallback={<div className="sos-wrap muted">…</div>}><Emergency inc={inc} lang={lang} setLang={setLang} onToast={setToast} /><Toast msg={toast} /></Suspense>;

  return (
    <div className="sos-wrap">
      <div className="glow" style={{ inset: "auto", top: "10%", left: "50%", transform: "translateX(-50%)" }} />
      <div className="row" style={{ position: "absolute", top: 16, right: 16 }}>
        <button className="pill" onClick={() => setLang(lang === "hi" ? "en" : "hi")}>{lang === "hi" ? "English" : "हिंदी"}</button>
      </div>
      <div className="center col" style={{ gap: 6 }}>
        <div className="tiny" style={{ color: "var(--red2)" }}>Chaar Minute · चार मिनट</div>
        <div className="muted" lang={lang}>{t("sosSub", lang)}</div>
      </div>
      <button className="sos" onClick={go} disabled={busy} aria-label="SOS">
        <span className="big" lang={lang}>{busy ? "…" : t("sos", lang)}</span>
        <span className="sub">{busy ? t("locating", lang) : "SOS"}</span>
      </button>
      {err && <div className="card center" style={{ maxWidth: 380, borderColor: "rgba(255,59,59,.5)" }}>{err}</div>}
      <a className="call108" style={{ width: "min(90vw, 380px)" }} href="tel:108">📞 {t("call108", lang)}</a>
      <div className="small dim center" style={{ maxWidth: 340 }} lang={lang}>
        {lang === "hi" ? "यह बटन पास के CPR-प्रशिक्षित स्वयंसेवकों को बुलाता है और आवाज़ से CPR सिखाता है। 108 की जगह नहीं लेता।" : "This alerts CPR-trained volunteers nearby and coaches you by voice. It does not replace 108."}
      </div>
      <Toast msg={toast} />
    </div>
  );
}
