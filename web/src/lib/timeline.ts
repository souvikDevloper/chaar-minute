// What each incident event means, and which AWS service did the work.
// Shared by the dispatch room (live) and the recap shown when it ends.
import type { IncidentEvent } from "./api";

export const svc: Record<string, string> = {
  sos: "API Gateway → Lambda → DynamoDB → Step Functions",
  ranked: "Amazon Location · route matrix (walking)",
  widened: "Amazon Location · 4 km ring",
  offered: "Step Functions waitForTaskToken · Web Push",
  declined: "Task token · wave fails fast",
  wave_timeout: "Step Functions 20 s timeout → next wave",
  accepted: "Task token success · Verified Permissions grants location",
  backup_accepted: "Second pair of hands",
  cpr_started: "Phone accelerometer → CloudWatch metric",
  arrived: "IoT Core live location",
  on_scene: "Step Functions",
  cpr_switch: "Rescuer swap logged",
  close_requested: "Bystander closed the incident",
  handover_ready: "Bedrock Nova 2 Lite + Guardrails, numbers checked",
  no_volunteers: "Coach stays with the bystander",
  arrival_overdue: "15 min passed → re-dispatch",
  closed: "Record kept; location access revoked",
};

export function describe(e: IncidentEvent): { text: string; tone: string } {
  const n = (k: string) => String(e[k] ?? "").replace(" (sim)", "");
  const mins = (s: unknown) => `${Math.max(1, Math.round(Number(s) / 60))} min walk`;
  switch (e.type) {
    case "sos": return { text: `SOS · ${n("place")}`, tone: "red" };
    case "ranked": return { text: `Ranked ${e.candidates} on-duty volunteers by walking time (${e.ms} ms)`, tone: "blue" };
    case "widened": return { text: `Nobody close, widened to 4 km: ${e.candidates} found`, tone: "amber" };
    case "offered": return { text: `Wave ${e.wave}: alerted ${((e.to as { name: string; etaS: number }[]) ?? []).map((x) => `${x.name.replace(" (sim)", "")} (${mins(x.etaS)})`).join(", ")}`, tone: "amber" };
    case "declined": return { text: `${n("name")} can't come`, tone: "" };
    case "wave_timeout": return { text: `No answer in 20 s, moving to next wave`, tone: "" };
    case "accepted": return { text: `${n("name")} is going · ${mins(e.etaS)} · ${e.secondsFromSos}s after SOS`, tone: "green" };
    case "backup_accepted": return { text: `${n("name")} joins as backup`, tone: "green" };
    case "patient": {
      const c = e.conscious === true ? "responding" : e.conscious === false ? "not responding" : "";
      const b = e.breathing === true ? "breathing" : e.breathing === false ? "not breathing normally" : "";
      return { text: `Patient: ${[c, b].filter(Boolean).join(", ") || "checked"}`, tone: "red" };
    }
    case "cpr_started": return { text: `First compression ${e.secondsFromSos}s after SOS`, tone: "red" };
    case "arrived": return { text: `${n("name")} arrived · ${Math.floor(Number(e.secondsFromSos) / 60)}m ${Number(e.secondsFromSos) % 60}s after SOS`, tone: "green" };
    case "on_scene": return { text: "Trained hands on scene", tone: "green" };
    case "cpr_switch": return { text: `Rescuers swapped`, tone: "" };
    case "note": return { text: `${n("by")}: ${n("text")}`, tone: "" };
    case "close_requested": return { text: `Handed over (${n("outcome").replace(/_/g, " ")})`, tone: "blue" };
    case "handover_ready": return { text: "Handover note ready for the ambulance crew", tone: "blue" };
    case "no_volunteers": return { text: "No volunteer available", tone: "amber" };
    case "arrival_overdue": return { text: "Responder overdue, re-dispatching", tone: "amber" };
    case "closed": return { text: "Incident closed", tone: "" };
    default: return { text: e.type, tone: "" };
  }
}
