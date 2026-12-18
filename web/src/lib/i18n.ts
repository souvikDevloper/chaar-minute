export type Lang = "hi" | "en";

export const T = {
  sos: { hi: "मदद चाहिए", en: "Get help" },
  sosSub: { hi: "कोई गिर गया है, साँस नहीं ले रहा", en: "Someone collapsed and isn't breathing" },
  locating: { hi: "आपकी जगह ढूँढ रहे हैं…", en: "Finding your location…" },
  searching: { hi: "पास के प्रशिक्षित पड़ोसी बुलाए जा रहे हैं", en: "Alerting trained neighbours nearby" },
  coming: { hi: "आ रहे हैं", en: "is coming" },
  arrivedBanner: { hi: "पहुँच गए", en: "has arrived" },
  noVol: { hi: "पास में कोई स्वयंसेवक नहीं। दबाते रहिए, कोच आपके साथ है।", en: "No volunteer free nearby. Keep pushing; the coach is with you." },
  call108: { hi: "108 पर कॉल करें", en: "Call 108" },
  speaker: { hi: "स्पीकर पर रखिए", en: "Put it on speaker" },
  step0: { hi: "जगह सुरक्षित है? कंधे थपथपाकर ज़ोर से पुकारिए", en: "Is it safe? Tap their shoulders and shout" },
  step1q1: { hi: "क्या वे जवाब दे रहे हैं?", en: "Are they responding?" },
  step1q2: { hi: "क्या छाती सामान्य रूप से ऊपर-नीचे हो रही है?", en: "Is the chest rising normally?" },
  yes: { hi: "हाँ", en: "Yes" },
  no: { hi: "नहीं", en: "No" },
  startCpr: { hi: "छाती दबाना शुरू करें", en: "Start compressions" },
  hands: { hi: "छाती के बीच में, दोनों हथेलियाँ एक के ऊपर एक, बाँहें सीधी", en: "Centre of the chest, one palm on the other, arms straight" },
  push: { hi: "बीप के साथ ज़ोर से दबाइए", en: "Push hard with every beep" },
  faster: { hi: "थोड़ा तेज़", en: "A bit faster" },
  slower: { hi: "थोड़ा धीरे", en: "A bit slower" },
  good: { hi: "बहुत बढ़िया, ऐसे ही", en: "Perfect, keep going" },
  start: { hi: "बीप के साथ दबाना शुरू कीजिए", en: "Start pushing with the beep" },
  perMin: { hi: "प्रति मिनट", en: "per minute" },
  swap: { hi: "हाथ बदलें", en: "Swap rescuer" },
  phoneTip: { hi: "फ़ोन को छाती पर हाथों के नीचे रख सकते हैं — गिनती अपने आप होगी", en: "Phone can go under your hands on the chest; it counts for you" },
  end: { hi: "एम्बुलेंस आ गई / रोकें", en: "Ambulance here / stop" },
  handover: { hi: "एम्बुलेंस टीम को यह दिखाइए", en: "Show this to the ambulance crew" },
  coachLive: { hi: "वॉयस कोच सुन रहा है", en: "Voice coach is listening" },
  coachOff: { hi: "वॉयस कोच शुरू करें", en: "Start voice coach" },
  minutes: { hi: "मिनट", en: "min" },
} satisfies Record<string, Record<Lang, string>>;

export function t(key: keyof typeof T, lang: Lang) { return T[key][lang]; }

/** Several ways to say the same thing, so the screen doesn't read like a loop. */
const VARIANTS: Record<"good" | "faster" | "slower", Record<Lang, string[]>> = {
  good: {
    hi: ["बहुत बढ़िया, ऐसे ही", "सही गति है, रुकिए मत", "आप सही कर रहे हैं", "हर दबाव खून पहुँचा रहा है", "बिल्कुल ठीक, लगातार रखिए", "शाबाश, यही रफ़्तार"],
    en: ["Perfect, keep going", "Right on the beat", "You're doing this right", "Every push moves blood", "Steady, just like that", "Good rhythm, don't stop"],
  },
  faster: { hi: ["थोड़ा तेज़", "बीप के साथ, थोड़ा तेज़", "रफ़्तार बढ़ाइए"], en: ["A bit faster", "Faster, with the beep", "Pick up the pace"] },
  slower: { hi: ["थोड़ा धीरे", "बीप के साथ, थोड़ा धीरे", "छाती पूरी ऊपर आने दें"], en: ["A bit slower", "Slow to the beep", "Let the chest come all the way up"] },
};

/** A line that changes every few seconds and never repeats back to back. */
export function variant(key: keyof typeof VARIANTS, lang: Lang, slot: number) {
  const list = VARIANTS[key][lang];
  return list[((slot % list.length) + list.length) % list.length];
}

export function fmtEta(s: number, lang: Lang) {
  const m = Math.max(1, Math.round(s / 60));
  return `${m} ${T.minutes[lang]}`;
}

export function fmtClock(s: number) {
  const m = Math.floor(s / 60);
  return `${m}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
}
