import { SSMClient, GetParameterCommand } from "@aws-sdk/client-ssm";
import { createHmac, timingSafeEqual } from "node:crypto";

// One SecureString parameter holds the token secret and the VAPID key pair.
// Written once by scripts/setup-secrets.mjs; read once per cold start.
const ssm = new SSMClient({});
let cache: Promise<Secrets> | undefined;

export interface Secrets {
  tokenSecret: string;
  vapidPublic: string;
  vapidPrivate: string;
}

export function secrets(): Promise<Secrets> {
  cache ??= ssm
    .send(new GetParameterCommand({ Name: process.env.SECRETS_PARAM ?? "/chaar-minute/secrets", WithDecryption: true }))
    .then((r) => JSON.parse(r.Parameter!.Value!) as Secrets);
  return cache;
}

/** Capability token for an anonymous bystander (or the voice server): proves
 *  the holder created this incident. Format: <incidentId>.<role>.<exp>.<sig> */
export function signToken(secret: string, incidentId: string, role: "bystander" | "voice", ttlS = 6 * 3600): string {
  const exp = Math.floor(Date.now() / 1000) + ttlS;
  const payload = `${incidentId}.${role}.${exp}`;
  const sig = createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export function verifyToken(secret: string, token: string | undefined, incidentId: string): { role: string } | undefined {
  if (!token) return undefined;
  const parts = token.split(".");
  if (parts.length !== 4) return undefined;
  const [id, role, exp, sig] = parts;
  if (id !== incidentId || Number(exp) < Date.now() / 1000) return undefined;
  const want = createHmac("sha256", secret).update(`${id}.${role}.${exp}`).digest();
  const got = Buffer.from(sig, "base64url");
  if (got.length !== want.length || !timingSafeEqual(got, want)) return undefined;
  return { role };
}
