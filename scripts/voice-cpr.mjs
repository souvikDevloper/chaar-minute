// Live test of the voice coach during compressions: does it react to the real
// rate, and does it speak like a person (no line said twice)?
// Starts a judge-mode incident, plays a recorded Hindi caller, then sends the
// rate the phone would send: 14 s too slow, on target, a short pause, on target.
// Usage: node scripts/voice-cpr.mjs <caller-pcm16k> [base]
import fs from "node:fs";
import WebSocket from "../voice/node_modules/ws/wrapper.mjs";

const [file, base = "https://d25i0i5c2snk7t.cloudfront.net"] = process.argv.slice(2);
const inc = await (await fetch(`${base}/api/demo/incidents`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).json();
if (!inc.voiceToken) throw new Error(`no incident: ${JSON.stringify(inc)}`);
console.log("incident", inc.incidentId);
const ws = new WebSocket(`${base.replace("https", "wss")}/voice?incident=${inc.incidentId}&token=${encodeURIComponent(inc.voiceToken)}&lang=hi`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let cprStart = 0;
const said = []; // coach lines after CPR started
let line = "";
const T = () => (cprStart ? `+${String(Math.round((Date.now() - cprStart) / 1000)).padStart(3)}s` : "  pre");

ws.on("open", async () => {
  const silence = Buffer.alloc(3200);
  const until = (t) => Date.now() < t && ws.readyState === 1;
  let t = Date.now() + 8000;
  while (until(t)) { ws.send(silence); await sleep(100); }
  const pcm = Buffer.concat([fs.readFileSync(file), Buffer.alloc(16000 * 2 * 3)]);
  for (let i = 0; i < pcm.length; i += 3200) { ws.send(pcm.subarray(i, i + 3200)); await sleep(100); }
  t = Date.now() + 8000; while (until(t)) { ws.send(silence); await sleep(100); }

  // Compressions start. The phone sends {rate, n} every 2 s.
  cprStart = Date.now();
  let n = 0;
  const plan = [[14, 90], [70, 110], [6, 0], [60, 112]]; // [seconds, rate]
  for (const [secs, rate] of plan) {
    const end = Date.now() + secs * 1000;
    let tick = 0;
    while (until(end)) {
      ws.send(silence);
      if (++tick % 20 === 0) { n += Math.round((rate / 60) * 2); ws.send(JSON.stringify({ type: "cpr", rate, n })); }
      await sleep(100);
    }
  }
  ws.send(JSON.stringify({ type: "bye" }));
  await sleep(1500);
  ws.close();
});

ws.on("message", (d, bin) => {
  if (bin) return;
  const m = JSON.parse(String(d));
  if (m.type === "announce") console.log(`${T()}  APP  ${m.text}`);
  if (m.type === "transcript" && m.role === "ASSISTANT" && m.stage !== "SPECULATIVE" && m.text?.trim()) {
    line = m.text.trim();
    console.log(`${T()}  COACH ${line}`);
    if (cprStart) said.push(line);
  }
});

ws.on("close", () => {
  const norm = (s) => s.replace(/[।.,!?\s]+/g, " ").trim().toLowerCase();
  const dupes = said.filter((s, i) => said.findIndex((x) => norm(x) === norm(s)) !== i);
  console.log(`\n${said.length} coach lines during compressions, ${new Set(said.map(norm)).size} distinct.`);
  console.log(dupes.length ? `REPEATED: ${dupes.join(" | ")}` : "No line repeated.");
  process.exit(0);
});
ws.on("error", (e) => { console.log("ws error", e.message); process.exit(1); });
