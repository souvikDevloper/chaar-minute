// One-time: create the token secret and VAPID key pair as an SSM SecureString.
// Safe to re-run: keeps existing values.
import { SSMClient, GetParameterCommand, PutParameterCommand } from "@aws-sdk/client-ssm";
import { generateVAPIDKeys } from "web-push";
import { randomBytes } from "node:crypto";

const Name = process.argv[2] ?? "/chaar-minute/secrets";
const ssm = new SSMClient({ region: process.env.AWS_REGION ?? "ap-south-1" });
try {
  await ssm.send(new GetParameterCommand({ Name, WithDecryption: true }));
  console.log(`${Name} already exists, leaving it alone`);
} catch {
  const v = generateVAPIDKeys();
  const value = JSON.stringify({ tokenSecret: randomBytes(32).toString("base64url"), vapidPublic: v.publicKey, vapidPrivate: v.privateKey });
  await ssm.send(new PutParameterCommand({ Name, Type: "SecureString", Value: value, Description: "Chaar Minute token secret and VAPID keys" }));
  console.log(`created ${Name}`);
}
