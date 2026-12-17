// Small single-purpose functions: Cognito pre-sign-up, the certificate reader
// (Textract) and the winter-morning nudge (EventBridge Scheduler target).
import { TextractClient, AnalyzeDocumentCommand } from "@aws-sdk/client-textract";
import type { PreSignUpTriggerEvent, S3Event } from "aws-lambda";
import { getVolunteer, putVolunteer } from "../lib/db.js";
import { sendPush } from "../lib/push.js";
import { logger } from "../lib/http.js";

/** Skip email verification during the hackathon so testers get in instantly. */
export async function preSignUp(e: PreSignUpTriggerEvent) {
  e.response.autoConfirmUser = true;
  if (e.request.userAttributes.email) e.response.autoVerifyEmail = true;
  return e;
}

const textract = new TextractClient({});

/** Read a CPR / first-aid certificate. Auto-verify only when the name matches
 *  the profile and the certificate is still valid; otherwise an admin decides. */
export async function certificate(e: S3Event) {
  for (const rec of e.Records) {
    const key = decodeURIComponent(rec.s3.object.key.replace(/\+/g, " "));
    const volunteerId = key.split("/")[1];
    const v = await getVolunteer(volunteerId);
    if (!v) continue;
    try {
      const r = await textract.send(
        new AnalyzeDocumentCommand({
          Document: { S3Object: { Bucket: rec.s3.bucket.name, Name: key } },
          FeatureTypes: ["QUERIES"],
          QueriesConfig: {
            Queries: [
              { Text: "What is the name of the person?", Alias: "NAME" },
              { Text: "What course or training was completed?", Alias: "COURSE" },
              { Text: "What is the valid until or expiry date?", Alias: "VALID" },
              { Text: "What is the date of issue or training?", Alias: "ISSUED" },
            ],
          },
        }),
      );
      const ans: Record<string, { text: string; conf: number }> = {};
      const byId = new Map((r.Blocks ?? []).map((b) => [b.Id, b]));
      for (const b of r.Blocks ?? []) {
        if (b.BlockType !== "QUERY") continue;
        const rid = b.Relationships?.find((x) => x.Type === "ANSWER")?.Ids?.[0];
        const a = rid ? byId.get(rid) : undefined;
        if (a?.Text) ans[b.Query!.Alias!] = { text: a.Text, conf: a.Confidence ?? 0 };
      }
      const valid = parseDate(ans.VALID?.text);
      const nameOk = !!ans.NAME && similar(ans.NAME.text, v.name);
      const cprish = /cpr|bls|basic life|first aid|resuscitation|cols/i.test(ans.COURSE?.text ?? "");
      const auto = nameOk && cprish && (!valid || valid > new Date()) && (ans.NAME?.conf ?? 0) > 80;
      await putVolunteer({
        ...v,
        certified: auto || v.certified,
        certificate: {
          status: auto ? "verified" : "pending",
          name: ans.NAME?.text,
          validUntil: ans.VALID?.text,
          s3Key: key,
          confidence: Math.round(ans.NAME?.conf ?? 0),
          ...({ course: ans.COURSE?.text, issued: ans.ISSUED?.text, auto } as object),
        },
      });
    } catch (err) {
      logger.error("Textract failed", err as Error);
      await putVolunteer({ ...v, certificate: { status: "pending", s3Key: key } });
    }
  }
}

function parseDate(s?: string): Date | undefined {
  if (!s) return undefined;
  const m = s.match(/(\d{1,2})[\/\-. ](\d{1,2})[\/\-. ](\d{2,4})/);
  if (m) {
    const y = Number(m[3].length === 2 ? `20${m[3]}` : m[3]);
    return new Date(y, Number(m[2]) - 1, Number(m[1]));
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

export function similar(a: string, b: string) {
  const norm = (x: string) => x.toLowerCase().replace(/[^a-zऀ-ॿ ]/g, "").split(/\s+/).filter(Boolean);
  const A = norm(a), B = new Set(norm(b));
  return A.length > 0 && A.filter((w) => B.has(w)).length >= Math.min(2, B.size);
}

export async function morning(e: { volunteerId: string }) {
  const v = await getVolunteer(e.volunteerId);
  if (!v?.push || v.onDuty) return;
  await sendPush(v.push, {
    type: "morning",
    title: "सुबह की सैर? Going for a walk?",
    body: "Winter mornings are when hearts stop most. Tap to go on duty while you're out.",
  });
}

// ---------------------------------------------------------------- optional auth
// HTTP API Lambda authorizer for routes shared by anonymous bystanders and
// signed-in volunteers: no token → allowed as anonymous; a valid Cognito
// token → allowed with its claims; a bad token → refused.
import { CognitoJwtVerifier } from "aws-jwt-verify";

let verifier: ReturnType<typeof CognitoJwtVerifier.create> | undefined;

export async function optionalAuth(e: { headers?: Record<string, string> }) {
  const h = e.headers?.authorization ?? e.headers?.Authorization;
  if (!h) return { isAuthorized: true, context: {} };
  verifier ??= CognitoJwtVerifier.create({
    userPoolId: process.env.USER_POOL_ID!,
    clientId: process.env.USER_POOL_CLIENT_ID!,
    tokenUse: "id",
  }) as never;
  try {
    const claims = (await verifier!.verify(h.replace(/^Bearer /i, "") as never)) as unknown as Record<string, unknown>;
    return {
      isAuthorized: true,
      context: {
        sub: String(claims.sub),
        name: String(claims.name ?? claims.email ?? "Volunteer"),
        groups: ((claims["cognito:groups"] as string[]) ?? []).join(","),
      },
    };
  } catch {
    return { isAuthorized: false, context: {} };
  }
}
