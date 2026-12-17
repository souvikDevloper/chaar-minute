// The panic screen: one button. Tap → GPS → incident → dispatch + voice coach.
import { lazy, Suspense, useEffect, useState } from "react";
import { api, session, type NewIncident } from "../lib/api";
import { t, type Lang } from "../lib/i18n";
import { Toast, useToast, Brand } from "../components/Nav";
import { Phone } from "../components/Icons";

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
        <a className="call108" href="tel:108"><Phone size={22} /> {t("call108", lang)}</a>
        <div className="small dim center" lang={lang}>
          {lang === "hi" ? "चार मिनट 108 की जगह नहीं लेता। दोनों एक साथ करें।" : "Chaar Minute does not replace 108. Do both."}
        </div>
      </div>
      <Toast msg={toast} />
    </div>
  );
}
