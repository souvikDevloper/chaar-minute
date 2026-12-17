import { StrictMode, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import "./index.css";
import Home from "./pages/Home";
import Sos from "./pages/Sos";

const Judge = lazy(() => import("./pages/Judge"));
const RoomPage = lazy(() => import("./pages/RoomPage"));
const Volunteer = lazy(() => import("./pages/Volunteer"));
const Practice = lazy(() => import("./pages/Practice"));
const Console = lazy(() => import("./pages/Console"));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <Suspense fallback={<div className="page muted">Loading…</div>}>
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

if ("serviceWorker" in navigator && import.meta.env.PROD) navigator.serviceWorker.register("/sw.js").catch(() => undefined);
