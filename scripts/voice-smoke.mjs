// Smoke test for the voice coach: streams a recorded Hindi caller into the
// WebSocket and prints what the coach says, its tool calls and latency.
// Usage: node scripts/voice-smoke.mjs <wsBase> <incidentId> <voiceToken> <pcm16k-file> [listenSeconds]
import fs from "node:fs";
import WebSocket from "../voice/node_modules/ws/wrapper.mjs";

const [base, incident, token, file, listen = "9"] = process.argv.slice(2);
const ws = new WebSocket(`${base}/voice?incident=${incident}&token=${encodeURIComponent(token)}&lang=hi`);
const out = [];
let t0 = 0;
ws.on("open", async () => {
  console.log("connected");
  const opened = Date.now();
  while (Date.now() - opened < 9000) { // a real phone streams the mic (silence) continuously
    ws.send(Buffer.alloc(3200));
    await new Promise((r) => setTimeout(r, 100));
  }
  const pcm = fs.readFileSync(file);
  const buf = Buffer.concat([pcm, Buffer.alloc(16000 * 2 * 4)]);
  for (let i = 0; i < buf.length; i += 3200) {
    ws.send(buf.subarray(i, i + 3200));
    if (i >= pcm.length && !t0) t0 = Date.now();
    await new Promise((r) => setTimeout(r, 100));
  }
  // keep streaming silence like a real open mic while we listen for announcements
  const until = Date.now() + Number(listen) * 1000;
  while (Date.now() < until && ws.readyState === 1) {
    ws.send(Buffer.alloc(3200));
    await new Promise((r) => setTimeout(r, 100));
  }
  ws.send(JSON.stringify({ type: "bye" }));
  ws.close();
});
ws.on("message", (d, bin) => {
  if (bin) { out.push(Buffer.from(d)); return; }
  const m = JSON.parse(String(d));
  if (m.type === "transcript") console.log(`${m.role}: ${m.text}`);
  else console.log(JSON.stringify(m));
});
ws.on("close", (c, r) => {
  const pcm = Buffer.concat(out);
  console.log(`closed ${c} ${r}; coach audio ${(pcm.length / 48000).toFixed(1)} s`);
  fs.writeFileSync("voice-smoke-out.pcm", pcm);
});
ws.on("error", (e) => console.log("ws error", e.message));
