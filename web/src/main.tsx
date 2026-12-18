import { StrictMode, lazy, Suspense, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Routes, Route, useLocation } from "react-router-dom";
import "./index.css";
import Home from "./pages/Home";
import Sos from "./pages/Sos";

const Judge = lazy(() => import("./pages/Judge"));
const RoomPage = lazy(() => import("./pages/RoomPage"));
const Volunteer = lazy(() => import("./pages/Volunteer"));
const Practice = lazy(() => import("./pages/Practice"));
const Console = lazy(() => import("./pages/Console"));

const TITLES: [RegExp, string][] = [
  [/^\/sos/, "SOS · चार मिनट"],
  [/^\/judge/, "Live demo · Chaar Minute"],
  [/^\/room\//, "Dispatch room · Chaar Minute"],
  [/^\/v/, "Volunteer · Chaar Minute"],
  [/^\/practice/, "Practice CPR · Chaar Minute"],
  [/^\/console/, "Console · Chaar Minute"],
];

/** One tab title per screen, and back to the top on every new page. */
function PageChrome() {
  const { pathname } = useLocation();
  useEffect(() => {
    document.title = TITLES.find(([re]) => re.test(pathname))?.[1] ?? "Chaar Minute · चार मिनट";
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <PageChrome />
      <Suspense fallback={<div className="page"><div className="skeleton" style={{ height: 48, maxWidth: 420 }} /><div className="skeleton" style={{ height: 18, maxWidth: 560, marginTop: 18 }} /><div className="skeleton" style={{ height: 18, maxWidth: 480, marginTop: 10 }} /></div>}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/sos" element={<Sos />} />
          <Route path="/judge" element={<Judge />} />
          <Route path="/room/:id" element={<RoomPage />} />
          <Route path="/v" element={<Volunteer />} />
          <Route path="/practice" element={<Practice />} />
          <Route path="/console" element={<Console />} />
          <Route path="*" element={<Home />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  </StrictMode>,
);

// Service worker: always fetch a fresh sw.js, check for a new version on every
// visit, and reload once when a new one takes over, so nobody is left on an
// old build (an installed app or a long-open tab would otherwise keep it).
if ("serviceWorker" in navigator && import.meta.env.PROD) {
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    // Never reload in the middle of an emergency or a practice session.
    if (!hadController || reloaded || /^\/(sos|judge|room|practice)/.test(location.pathname)) return;
    reloaded = true;
    location.reload();
  });
  navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" }).then((r) => r.update()).catch(() => undefined);
}
