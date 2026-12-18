// When an SOS cannot reach the server (no signal) or the phone cannot say
// where it is (location off), nobody can be alerted, but the bystander can
// still be coached. Everything here works offline: the recorded steps and
// the beat are cached by the service worker.
import { useEffect, useState } from "react";
import { playClip, preloadClips } from "../lib/audio";
import { holdWakeLock } from "../lib/wakelock";
import { t, type Lang } from "../lib/i18n";
import { Rhythm } from "./Rhythm";
import { Phone } from "./Icons";
import { rehearsal, rehearsalNote, rehearsalToast } from "../lib/rehearsal";

export function LocalCoach({ lang, reason, onRetry, setLang, onToast }: { lang: Lang; reason: "offline" | "location" | "server"; onRetry: () => void; setLang: (l: Lang) => void; onToast?: (s: string) => void }) {
  const [rehearsing] = useState(rehearsal);
  const [cpr, setCpr] = useState(false);
  const [done, setDone] = useState(false);
  useEffect(() => holdWakeLock(), []);
  useEffect(() => {
    preloadClips(lang, ["safe", "check", "call108", "hands", "push", "keepgoing", "keep2", "keep3", "keep4", "keep5"]);
    if (cpr || done) return;
    playClip("call108", lang);
    const a = window.setTimeout(() => playClip("safe", lang), 4500);
    const b = window.setTimeout(() => playClip("check", lang), 9500);
    return () => { clearTimeout(a); clearTimeout(b); };
  }, [lang, cpr, done]);
  useEffect(() => {
    if (!cpr) return;
    playClip("hands", lang);
    const a = window.setTimeout(() => playClip("push", lang), 5000);
    let k = 0;
    const iv = window.setInterval(() => playClip(["keepgoing", "keep2", "keep3", "keep4", "keep5"][k++ % 5], lang), 25000);
    return () => { clearTimeout(a); clearInterval(iv); };
  }, [cpr, lang]);

  const why = {
    offline: { hi: "इंटरनेट नहीं है, इसलिए पड़ोसियों को सूचना नहीं जा सकी।", en: "No internet, so neighbours could not be alerted." },
    location: { hi: "लोकेशन नहीं मिली, इसलिए पड़ोसियों को सूचना नहीं जा सकी।", en: "Location is off, so neighbours could not be alerted." },
    server: { hi: "अभी पड़ोसियों को सूचना नहीं जा सकी।", en: "Neighbours could not be alerted right now." },
  }[reason][lang];

  return (
    <div className="emg">
      <header className="emg-head">
        <div className="row between">
          <span className="pill amber">{lang === "hi" ? "बिना नेटवर्क के कोच" : "Offline coach"}</span>
          <button className="pill" onClick={() => setLang(lang === "hi" ? "en" : "hi")}>{lang === "hi" ? "EN" : "हिं"}</button>
        </div>
      </header>
      <div className="emg-body">
        <div className="card step-card ring-red" role="alert">
          <div className="step-title" style={{ fontSize: 22 }} lang={lang}>{why}</div>
          <div className="soft" style={{ marginTop: 6 }} lang={lang}>{lang === "hi" ? "अभी 108 पर कॉल करें। हम आपको बताते रहेंगे क्या करना है।" : "Call 108 now. We will keep telling you what to do."}</div>
        </div>
        <a className="call108" href={rehearsing ? undefined : "tel:108"} onClick={rehearsing ? () => onToast?.(rehearsalToast(lang)) : undefined} role="button"><Phone size={22} /> {t("call108", lang)} <small>· {rehearsing ? rehearsalNote(lang) : t("speaker", lang)}</small></a>
        {!done && (
          <div className="card step-card">
            <div className="step-title" lang={lang}>{t("step0", lang)}</div>
            <div className="q" lang={lang}>{lang === "hi" ? "जवाब नहीं दे रहे और साँस सामान्य नहीं?" : "Not responding and not breathing normally?"}</div>
            <button className="btn primary xl block" onClick={() => setCpr(true)}>{t("startCpr", lang)}</button>
          </div>
        )}
        {done && <div className="card center soft" lang={lang}>{lang === "hi" ? "धन्यवाद। आपने कोशिश की।" : "Thank you. You tried."}</div>}
        <button className="btn block" onClick={onRetry} lang={lang}>{lang === "hi" ? "पड़ोसियों को फिर से सूचना भेजें" : "Try alerting neighbours again"}</button>
      </div>
      {cpr && <Rhythm lang={lang} onEnd={() => { setCpr(false); setDone(true); }} />}
    </div>
  );
}
