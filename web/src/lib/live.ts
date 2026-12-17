// Live incident stream over AWS IoT Core (MQTT over WebSocket, presigned URL
// scoped by the server to this incident's topics only).
import mqtt from "mqtt";
import { api } from "./api";

export interface LiveHandlers {
  event?: (e: { type: string; at: string; [k: string]: unknown }) => void;
  pos?: (p: { name: string; lat: number; lng: number; etaS?: number; simulated?: boolean }) => void;
  cpr?: (c: { by: string; rate: number; depthCm?: number; simulated?: boolean }) => void;
  status?: (connected: boolean) => void;
}

export interface Live { publishCpr(msg: unknown): void; publishPos(msg: unknown): void; close(): void }

export function connectLive(incidentId: string, token: string | undefined, h: LiveHandlers): Live {
  let client: mqtt.MqttClient | undefined;
  let closed = false;
  let topics: { events: string; pos: string; cpr: string } | undefined;

  async function open() {
    try {
      const r = await api<{ url: string; clientId: string; topics: { events: string; pos: string; cpr: string } }>(`/incidents/${incidentId}/live`, { token });
      if (closed) return;
      topics = r.topics;
      client = mqtt.connect(r.url, { clientId: r.clientId, protocolVersion: 4, reconnectPeriod: 0, connectTimeout: 10_000, clean: true });
      client.on("connect", () => {
        h.status?.(true);
        client!.subscribe([r.topics.events, r.topics.pos, r.topics.cpr], { qos: 0 });
      });
      client.on("message", (topic, buf) => {
        let m: Record<string, unknown>;
        try { m = JSON.parse(buf.toString()); } catch { return; }
        if (topic === r.topics.events) h.event?.(m as never);
        else if (topic === r.topics.pos) h.pos?.(m as never);
        else if (topic === r.topics.cpr) h.cpr?.(m as never);
      });
      const retry = () => {
        h.status?.(false);
        client?.end(true);
        if (!closed) setTimeout(open, 3000); // presigned URLs expire, so fetch a fresh one each time
      };
      client.on("close", retry);
      client.on("error", () => undefined);
    } catch {
      if (!closed) setTimeout(open, 5000);
    }
  }
  open();
  return {
    publishCpr(msg) { if (client?.connected && topics) client.publish(topics.cpr, JSON.stringify(msg)); },
    publishPos(msg) { if (client?.connected && topics) client.publish(topics.pos, JSON.stringify(msg)); },
    close() { closed = true; client?.removeAllListeners("close"); client?.end(true); },
  };
}
