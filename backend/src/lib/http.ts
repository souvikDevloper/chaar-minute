import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from "aws-lambda";
import { Logger } from "@aws-lambda-powertools/logger";

export const logger = new Logger({ serviceName: "chaar-minute" });

export type Event = APIGatewayProxyEventV2 & Partial<Pick<APIGatewayProxyEventV2WithJWTAuthorizer, "requestContext">>;

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export function json(status: number, body: unknown): APIGatewayProxyResultV2 {
  return {
    statusCode: status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
    body: JSON.stringify(body),
  };
}

export function body<T = Record<string, unknown>>(e: Event): T {
  if (!e.body) return {} as T;
  const raw = e.isBase64Encoded ? Buffer.from(e.body, "base64").toString("utf8") : e.body;
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new HttpError(400, "Body must be JSON");
  }
}

export interface Caller {
  sub: string;
  name: string;
  groups: string[];
  isAdmin: boolean;
}

export function caller(e: Event): Caller | undefined {
  const auth = (e.requestContext as any)?.authorizer;
  const lambdaCtx = auth?.lambda as Record<string, string> | undefined;
  if (lambdaCtx?.sub) {
    const groups = (lambdaCtx.groups ?? "").split(",").filter(Boolean);
    return { sub: lambdaCtx.sub, name: lambdaCtx.name ?? "Volunteer", groups, isAdmin: groups.includes("admins") };
  }
  const claims = auth?.jwt?.claims as Record<string, string> | undefined;
  if (!claims?.sub) return undefined;
  const raw = claims["cognito:groups"] ?? "";
  const groups = Array.isArray(raw) ? raw : String(raw).replace(/[\[\]]/g, "").split(/[ ,]+/).filter(Boolean);
  return { sub: claims.sub, name: claims.name ?? claims.email ?? "Volunteer", groups, isAdmin: groups.includes("admins") };
}

export function requireCaller(e: Event): Caller {
  const c = caller(e);
  if (!c) throw new HttpError(401, "Sign in first");
  return c;
}

export function num(v: unknown, name: string, min: number, max: number): number {
  const n = typeof v === "string" ? Number(v) : (v as number);
  if (typeof n !== "number" || !Number.isFinite(n) || n < min || n > max) throw new HttpError(400, `${name} must be a number between ${min} and ${max}`);
  return n;
}

export function handler(fn: (e: Event) => Promise<APIGatewayProxyResultV2>) {
  return async (e: Event): Promise<APIGatewayProxyResultV2> => {
    try {
      return await fn(e);
    } catch (err) {
      if (err instanceof HttpError) return json(err.status, { error: err.message });
      logger.error("Unhandled error", err as Error);
      return json(500, { error: "Something went wrong. If this is a real emergency, call 108 now." });
    }
  };
}
