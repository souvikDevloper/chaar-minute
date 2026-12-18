// MapLibre map on Amazon Location Service tiles (style descriptor + API key
// from /api/config). Markers are diffed by id so they glide instead of blink.
import { useEffect, useRef } from "react";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import { config, type Point } from "../lib/api";

maplibregl.setWorkerUrl(workerUrl); // v6 ships the worker as a separate module; Vite must serve it

export interface Mk { id: string; at: Point; kind: "patient" | "vol"; state?: string; certified?: boolean; label?: string }

type Lines = Point[] | Point[][];

/** `route` is the planned walking route (Amazon Location), drawn under the
 *  live `trail`. Either can be one line or one per responder. */
export function MapView({ center, markers, trail, route, fit, zoom = 15.5, interactive = true }: { center: Point; markers: Mk[]; trail?: Lines; route?: Lines; fit?: boolean; zoom?: number; interactive?: boolean }) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const live = useRef(new Map<string, { m: maplibregl.Marker; node: HTMLDivElement }>());
  const ready = useRef(false);
  const fitted = useRef(false);

  useEffect(() => {
    let gone = false;
    config().then((c) => {
      if (gone || !el.current) return;
      const m = new maplibregl.Map({ container: el.current, style: c.mapStyle, center: [center.lng, center.lat], zoom, interactive, attributionControl: { compact: true } });
      map.current = m;
      m.on("load", () => {
        ready.current = true;
        m.addSource("route", { type: "geojson", data: line() });
        m.addLayer({ id: "route", type: "line", source: "route", layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": "#ffffff", "line-width": 4, "line-opacity": 0.35 } });
        m.addSource("trail", { type: "geojson", data: line() });
        m.addLayer({ id: "trail-glow", type: "line", source: "trail", paint: { "line-color": "#2ee59d", "line-width": 10, "line-opacity": 0.18, "line-blur": 6 } });
        m.addLayer({ id: "trail", type: "line", source: "trail", paint: { "line-color": "#2ee59d", "line-width": 3.5, "line-dasharray": [1.2, 1] } });
        sync();
      });
    });
    return () => { gone = true; map.current?.remove(); map.current = null; ready.current = false; live.current.clear(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function sync() {
    const m = map.current;
    if (!m) return;
    const seen = new Set<string>();
    for (const k of markers) {
      seen.add(k.id);
      let entry = live.current.get(k.id);
      if (!entry) {
        const node = document.createElement("div");
        node.className = "mk-wrap";
        entry = { node, m: new maplibregl.Marker({ element: node, anchor: "top" }).setLngLat([k.at.lng, k.at.lat]).addTo(m) };
        live.current.set(k.id, entry);
      }
      entry.m.setLngLat([k.at.lng, k.at.lat]);
      const cls = `mk ${k.kind}${k.certified ? " cert" : ""}${k.state ? ` ${k.state}` : ""}`;
      entry.node.innerHTML = `<div class="${cls}"></div>${k.label ? `<div class="mk-label">${escapeHtml(k.label)}</div>` : ""}`;
      entry.node.style.marginTop = k.kind === "patient" ? "-13px" : "-11px";
    }
    for (const [id, e] of live.current) if (!seen.has(id)) { e.m.remove(); live.current.delete(id); }
    if (ready.current) {
      (m.getSource("trail") as maplibregl.GeoJSONSource | undefined)?.setData(line(trail));
      (m.getSource("route") as maplibregl.GeoJSONSource | undefined)?.setData(line(route));
    }
    if (fit && !fitted.current && markers.length > 1) {
      const b = new maplibregl.LngLatBounds();
      markers.forEach((k) => b.extend([k.at.lng, k.at.lat]));
      lines(route).flat().forEach((p) => b.extend([p.lng, p.lat]));
      m.fitBounds(b, { padding: 70, maxZoom: 16.5, duration: 900 });
      fitted.current = true;
    }
  }

  useEffect(sync);

  return <div ref={el} style={{ width: "100%", height: "100%" }} />;
}

function lines(l?: Lines): Point[][] {
  if (!l?.length) return [];
  return Array.isArray(l[0]) ? (l as Point[][]) : [l as Point[]];
}

function line(l?: Lines) {
  return { type: "Feature" as const, properties: {}, geometry: { type: "MultiLineString" as const, coordinates: lines(l).map((pts) => pts.map((p) => [p.lng, p.lat])) } };
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
