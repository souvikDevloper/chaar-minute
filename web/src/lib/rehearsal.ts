// Rehearsal switch for filming a drill with the real SOS: /sos?rehearsal=1.
// Everything stays real (incident, dispatch, real volunteers, coach) except
// the 108 buttons, which stop dialling so an actor cannot call 108 by
// accident. It expires on its own after 8 hours, so a phone left in
// rehearsal cannot block a real 108 call later. /sos?rehearsal=0 ends it now.
const KEY = "cm-rehearsal-until";
const TTL = 8 * 3600_000;

export function rehearsal(): boolean {
  try {
    const q = new URLSearchParams(location.search).get("rehearsal");
    if (q === "1") localStorage.setItem(KEY, String(Date.now() + TTL));
    if (q === "0") localStorage.removeItem(KEY);
    const until = Number(localStorage.getItem(KEY) ?? 0);
    if (until && until < Date.now()) localStorage.removeItem(KEY);
    return until > Date.now();
  } catch {
    return false;
  }
}

export const rehearsalNote = (lang: "hi" | "en") => (lang === "hi" ? "रिहर्सल: डायल नहीं होगा" : "Rehearsal: won't dial");
export const rehearsalToast = (lang: "hi" | "en") => (lang === "hi" ? "रिहर्सल: 108 डायल नहीं हुआ" : "Rehearsal: 108 was not dialled");
