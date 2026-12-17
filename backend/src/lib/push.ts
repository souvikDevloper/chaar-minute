import * as webpush from "web-push";
import { secrets } from "./secrets.js";
import { logger } from "./http.js";

let ready = false;

export async function sendPush(subscription: unknown, payload: Record<string, unknown>): Promise<boolean> {
  if (!subscription) return false;
  if (!ready) {
    const s = await secrets();
    webpush.setVapidDetails("mailto:chaar-minute@example.com", s.vapidPublic, s.vapidPrivate);
    ready = true;
  }
  try {
    await webpush.sendNotification(subscription as never, JSON.stringify(payload), {
      TTL: 60,
      urgency: "high",
    });
    return true;
  } catch (err) {
    logger.warn("Push failed", { err: String(err) });
    return false;
  }
}
