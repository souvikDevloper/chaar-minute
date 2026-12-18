// Service worker: emergency push alerts for volunteers, and offline copies of
// the SOS screen and recorded coaching lines (so the coach works without data).
const CACHE = "cm-v4";
const CORE = ["/sos", "/manifest.webmanifest", "/icons/icon-192.png",
  ...["hi", "en"].flatMap((l) => ["safe", "check", "call108", "hands", "push", "faster", "slower", "keepgoing", "keep2", "keep3", "keep4", "keep5", "swap"].map((c) => `/audio/${l}/${c}.mp3`))];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all(CORE.map((u) => c.add(u).catch(() => undefined)))));
  self.skipWaiting();
});
// Drop caches from older versions, then take over open pages at once.
self.addEventListener("activate", (e) => e.waitUntil(
  caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
));

self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin || u.pathname.startsWith("/api") || u.pathname.startsWith("/voice")) return;
  if (u.pathname.startsWith("/audio/") || u.pathname.startsWith("/assets/")) {
    e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; })));
    return;
  }
  if (e.request.mode === "navigate") {
    e.respondWith(fetch(e.request).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put("/sos", copy)); return r; }).catch(() => caches.match("/sos")));
  }
});

self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data.json(); } catch { d = { title: "Chaar Minute", body: e.data && e.data.text() }; }
  // "taken" replaces the alarm (same tag) quietly; offers are loud and sticky.
  const quiet = ["taken", "standdown", "morning", "reminder"].includes(d.type);
  e.waitUntil(self.registration.showNotification(d.title || "Cardiac arrest nearby", {
    body: d.body || "Someone needs CPR near you.",
    tag: d.incidentId || "cm",
    renotify: !quiet,
    silent: quiet,
    requireInteraction: !quiet,
    vibrate: quiet ? undefined : [300, 120, 300, 120, 600],
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    data: { url: d.url || "/v" },
  }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || "/v";
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((cs) => {
    const c = cs.find((x) => new URL(x.url).pathname === "/v");
    return c ? c.focus() : self.clients.openWindow(url);
  }));
});
