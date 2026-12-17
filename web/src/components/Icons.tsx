// Hand-drawn 24px stroke icons (no icon library, no licence question).
type P = { size?: number; className?: string };
const S = ({ size = 20, className, children }: P & { children: React.ReactNode }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>{children}</svg>
);
export const Phone = (p: P) => <S {...p}><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2" /></S>;
export const Mic = (p: P) => <S {...p}><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></S>;
export const MicOff = (p: P) => <S {...p}><path d="M3 3l18 18M9 9v2a3 3 0 0 0 5 2.2M15 9.3V6a3 3 0 0 0-5.7-1.3M19 11a7 7 0 0 1-1.2 3.9M5 11a7 7 0 0 0 10.4 6.1M12 18v3" /></S>;
export const Walk = (p: P) => <S {...p}><circle cx="13" cy="4" r="2" /><path d="M10 21l2-6 3 3v3M8 12l2-4 4 1 2 3 3 1M10 8l-1 5" /></S>;
export const Arrow = (p: P) => <S {...p}><path d="M5 12h14M13 6l6 6-6 6" /></S>;
export const Check = (p: P) => <S {...p}><path d="M5 12.5l4.5 4.5L19 7.5" /></S>;
export const Heart = (p: P) => <S {...p}><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" /></S>;
export const Pin = (p: P) => <S {...p}><path d="M12 21s-6-5.6-6-11a6 6 0 0 1 12 0c0 5.4-6 11-6 11z" /><circle cx="12" cy="10" r="2.2" /></S>;
export const Bell = (p: P) => <S {...p}><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20a2 2 0 0 0 4 0" /></S>;
export const Sun = (p: P) => <S {...p}><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></S>;
export const Badge = (p: P) => <S {...p}><path d="M12 3l2.5 2 3.2-.2.6 3.1 2.6 1.9-1.4 2.9 1.4 2.9-2.6 1.9-.6 3.1-3.2-.2L12 21l-2.5-2-3.2.2-.6-3.1L3.1 14.2 4.5 11.3 3.1 8.4l2.6-1.9.6-3.1 3.2.2z" /><path d="M9 12l2 2 4-4" /></S>;
export const Play = (p: P) => <S {...p}><path d="M7 5l12 7-12 7z" fill="currentColor" /></S>;
export const Lang = (p: P) => <S {...p}><path d="M4 5h9M8.5 3v2M6 5c0 4 3 7 6 8M11 5c0 4-3 7-7 9M13 21l4-9 4 9M14.5 18h5" /></S>;
