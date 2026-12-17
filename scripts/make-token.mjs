import { SSMClient, GetParameterCommand } from "../backend/node_modules/@aws-sdk/client-ssm/dist-cjs/index.js";
import { createHmac } from "node:crypto";
const [id, role = "voice"] = process.argv.slice(2);
const r = await new SSMClient({ region: "ap-south-1" }).send(new GetParameterCommand({ Name: "/chaar-minute/secrets", WithDecryption: true }));
const s = JSON.parse(r.Parameter.Value).tokenSecret;
const exp = Math.floor(Date.now() / 1000) + 3600;
const p = `${id}.${role}.${exp}`;
console.log(`${p}.${createHmac("sha256", s).update(p).digest("base64url")}`);
