// Who may see whose location, decided by Cedar policies in Amazon Verified
// Permissions (policies live in infra/template.yaml). Every decision is logged
// so the incident room can show it.
import { VerifiedPermissionsClient, IsAuthorizedCommand } from "@aws-sdk/client-verifiedpermissions";
import { ddb, TABLE, ttlDays, newId } from "./db.js";
import { PutCommand } from "@aws-sdk/lib-dynamodb";
import { logger } from "./http.js";

const avp = new VerifiedPermissionsClient({});
const NS = "ChaarMinute";

export type Action = "ViewPatientLocation" | "ShareLiveLocation" | "ViewIncidentRoom";

export async function authorize(
  principalId: string,
  action: Action,
  incidentId: string,
  context: Record<string, boolean>,
): Promise<boolean> {
  let decision = "DENY";
  try {
    const r = await avp.send(
      new IsAuthorizedCommand({
        policyStoreId: process.env.POLICY_STORE_ID!,
        principal: { entityType: `${NS}::User`, entityId: principalId },
        action: { actionType: `${NS}::Action`, actionId: action },
        resource: { entityType: `${NS}::Incident`, entityId: incidentId },
        context: { contextMap: Object.fromEntries(Object.entries(context).map(([k, v]) => [k, { boolean: v }])) },
      }),
    );
    decision = r.decision ?? "DENY";
  } catch (err) {
    // Fail closed: no decision means no location.
    logger.error("Cedar check failed", err as Error);
  }
  const at = new Date().toISOString();
  await ddb
    .send(
      new PutCommand({
        TableName: TABLE,
        Item: { PK: "POLICY", SK: `${at}#${newId().slice(0, 4)}`, at, principalId, action, incidentId, context, decision, ttl: ttlDays(7) },
      }),
    )
    .catch(() => undefined);
  return decision === "ALLOW";
}
