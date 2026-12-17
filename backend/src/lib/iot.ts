// Live updates over AWS IoT Core (MQTT over WebSocket).
// Server side publishes with the IoT data plane; browsers get a short-lived
// presigned WSS URL whose credentials are scoped to one incident's topics.
import { IoTDataPlaneClient, PublishCommand } from "@aws-sdk/client-iot-data-plane";
import { STSClient, AssumeRoleCommand } from "@aws-sdk/client-sts";
import { SignatureV4 } from "@smithy/signature-v4";
import { Sha256 } from "@aws-crypto/sha256-js";

const endpoint = process.env.IOT_ENDPOINT ?? "";
const region = process.env.AWS_REGION ?? "ap-south-1";
let data: IoTDataPlaneClient | undefined;

export const topics = {
  events: (id: string) => `cm/inc/${id}/events`,
  cpr: (id: string) => `cm/inc/${id}/cpr`,
  pos: (id: string) => `cm/inc/${id}/pos`,
  allEvents: "cm/inc/+/events",
};

export async function publish(topic: string, message: unknown) {
  if (!endpoint) return;
  data ??= new IoTDataPlaneClient({ endpoint: `https://${endpoint}` });
  await data.send(new PublishCommand({ topic, qos: 0, payload: Buffer.from(JSON.stringify(message)) }));
}

export async function publishEvent(incidentId: string, type: string, payload: Record<string, unknown> = {}) {
  await publish(topics.events(incidentId), { type, at: new Date().toISOString(), incidentId, ...payload });
}

export interface Grant {
  subscribe: string[]; // topic filters
  publish: string[]; // topics
}

const sts = new STSClient({});

/** Returns a wss:// URL valid for 15 minutes, limited to the given topics. */
export async function presignedUrl(clientId: string, grant: Grant): Promise<string> {
  const acct = process.env.AWS_ACCOUNT_ID!;
  const arn = (kind: string, t: string) => `arn:aws:iot:${region}:${acct}:${kind}/${t}`;
  const statements: unknown[] = [
    { Effect: "Allow", Action: "iot:Connect", Resource: arn("client", clientId) },
  ];
  if (grant.subscribe.length) {
    statements.push({ Effect: "Allow", Action: "iot:Subscribe", Resource: grant.subscribe.map((t) => arn("topicfilter", t)) });
    statements.push({ Effect: "Allow", Action: "iot:Receive", Resource: grant.subscribe.map((t) => arn("topic", t.replace("+", "*"))) });
  }
  if (grant.publish.length) {
    statements.push({ Effect: "Allow", Action: "iot:Publish", Resource: grant.publish.map((t) => arn("topic", t)) });
  }
  const r = await sts.send(
    new AssumeRoleCommand({
      RoleArn: process.env.IOT_CLIENT_ROLE_ARN!,
      RoleSessionName: clientId.slice(0, 60),
      DurationSeconds: 900,
      Policy: JSON.stringify({ Version: "2012-10-17", Statement: statements }),
    }),
  );
  const c = r.Credentials!;
  const signer = new SignatureV4({
    service: "iotdevicegateway",
    region,
    sha256: Sha256,
    credentials: { accessKeyId: c.AccessKeyId!, secretAccessKey: c.SecretAccessKey! },
  });
  const req = await signer.presign(
    { method: "GET", protocol: "wss:", hostname: endpoint, path: "/mqtt", headers: { host: endpoint }, query: {} },
    { expiresIn: 900 },
  );
  const qs = Object.entries(req.query ?? {})
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join("&");
  // IoT wants the session token appended after signing, not signed.
  return `wss://${endpoint}/mqtt?${qs}&X-Amz-Security-Token=${encodeURIComponent(c.SessionToken!)}`;
}
