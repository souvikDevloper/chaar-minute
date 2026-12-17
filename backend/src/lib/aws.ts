// Shared AWS clients and small helpers used by several handlers.
import { SFNClient, SendTaskSuccessCommand, SendTaskFailureCommand, StartExecutionCommand } from "@aws-sdk/client-sfn";
import { GeoRoutesClient, CalculateRouteMatrixCommand, CalculateRoutesCommand } from "@aws-sdk/client-geo-routes";
import { GeoPlacesClient, ReverseGeocodeCommand } from "@aws-sdk/client-geo-places";
import { LambdaClient, InvokeCommand } from "@aws-sdk/client-lambda";
import { Metrics, MetricUnit } from "@aws-lambda-powertools/metrics";
import type { Point } from "./geo.js";

export const sfn = new SFNClient({});
export const routes = new GeoRoutesClient({});
export const places = new GeoPlacesClient({});
export const lambda = new LambdaClient({});
export const metrics = new Metrics({ namespace: "ChaarMinute", serviceName: "chaar-minute" });

/** Demo incidents give up waiting for the bystander to close after 15 min,
 *  real ones after an hour. */
export async function startDispatch(incidentId: string, demo: boolean) {
  const r = await sfn.send(
    new StartExecutionCommand({
      stateMachineArn: process.env.STATE_MACHINE_ARN!,
      name: `inc-${incidentId}`,
      input: JSON.stringify({ incidentId, limits: { closeS: demo ? 900 : 3600 } }),
    }),
  );
  return r.executionArn!;
}

export async function taskSuccess(token: string, output: unknown): Promise<boolean> {
  try {
    await sfn.send(new SendTaskSuccessCommand({ taskToken: token, output: JSON.stringify(output) }));
    return true;
  } catch {
    return false; // already completed, timed out or superseded
  }
}

export async function taskFailure(token: string, error: string, cause = ""): Promise<boolean> {
  try {
    await sfn.send(new SendTaskFailureCommand({ taskToken: token, error, cause }));
    return true;
  } catch {
    return false;
  }
}

/** Walking time from many volunteers to one incident, in one call. */
export async function walkMatrix(origins: Point[], dest: Point): Promise<({ m: number; s: number } | undefined)[]> {
  if (!origins.length) return [];
  const out: ({ m: number; s: number } | undefined)[] = [];
  for (let i = 0; i < origins.length; i += 15) {
    const batch = origins.slice(i, i + 15);
    try {
      const r = await routes.send(
        new CalculateRouteMatrixCommand({
          Origins: batch.map((p) => ({ Position: [p.lng, p.lat] })),
          Destinations: [{ Position: [dest.lng, dest.lat] }],
          TravelMode: "Pedestrian",
          RoutingBoundary: { Unbounded: true },
        }),
      );
      for (const row of r.RouteMatrix ?? []) {
        const cell = row[0];
        out.push(cell && cell.Error === undefined && cell.Distance !== undefined ? { m: cell.Distance, s: cell.Duration! } : undefined);
      }
    } catch {
      batch.forEach(() => out.push(undefined)); // ranking falls back to straight line
    }
  }
  return out;
}

/** Walking path geometry (for the simulated volunteer's walk). */
export async function walkPath(from: Point, to: Point): Promise<{ coords: [number, number][]; m: number; s: number }> {
  const r = await routes.send(
    new CalculateRoutesCommand({
      Origin: [from.lng, from.lat],
      Destination: [to.lng, to.lat],
      TravelMode: "Pedestrian",
      LegGeometryFormat: "Simple",
      LegAdditionalFeatures: ["Summary"],
    }),
  );
  const leg = r.Routes?.[0]?.Legs?.[0];
  const coords = (leg?.Geometry?.LineString ?? []) as [number, number][];
  const sum = leg?.PedestrianLegDetails?.Summary?.Overview;
  return { coords, m: sum?.Distance ?? 0, s: sum?.Duration ?? 0 };
}

export async function placeLabel(p: Point): Promise<string | undefined> {
  try {
    const r = await places.send(new ReverseGeocodeCommand({ QueryPosition: [p.lng, p.lat], MaxResults: 1, Language: "en" }));
    const it = r.ResultItems?.[0];
    if (!it) return undefined;
    const a = it.Address;
    return [it.Title?.split(",")[0], a?.District ?? a?.SubDistrict, a?.Locality].filter(Boolean).slice(0, 3).join(", ");
  } catch {
    return undefined;
  }
}

export async function invokeAsync(fnName: string, payload: unknown) {
  await lambda.send(new InvokeCommand({ FunctionName: fnName, InvocationType: "Event", Payload: Buffer.from(JSON.stringify(payload)) }));
}

export function metric(name: string, value: number, unit: (typeof MetricUnit)[keyof typeof MetricUnit] = MetricUnit.Seconds) {
  metrics.addMetric(name, unit, value);
  metrics.publishStoredMetrics();
}

export { MetricUnit };
