import * as webpush from "web-push";
import { secrets } from "./secrets.js";
import { logger } from "./http.js";
import { ddb, TABLE } from "./db.js";
import { UpdateCommand } from "@aws-sdk/lib-dynamodb";

let ready = false;

/** Send a Web Push. When the browser says the subscription is gone (404/410),
 *  forget it so we stop counting that volunteer as reachable. */
export async function sendPush(subscription: unknown, payload: Record<string, unknown>, volunteerId?: string): Promise<boolean> {
  if (!subscription) return false;
  if (!ready) {
    const s = await secrets();
    webpush.setVapidDetails("mailto:chaar-minute@example.com", s.vapidPublic, s.vapidPrivate);
    ready = true;
  }
  try {
    await webpush.sendNotification(subscription as never, JSON.stringify(payload), { TTL: 60, urgency: "high" });
    return true;
  } catch (err) {
    const code = (err as { statusCode?: number }).statusCode;
    logger.warn("Push failed", { err: String(err), code });
    if ((code === 404 || code === 410) && volunteerId) {
      await ddb.send(new UpdateCommand({ TableName: TABLE, Key: { PK: `VOL#${volunteerId}`, SK: "PROFILE" }, UpdateExpression: "REMOVE push" })).catch(() => undefined);
    }
    return false;
  }
}
