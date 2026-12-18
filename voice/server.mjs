// Chaar Minute voice coach: a WebSocket bridge between the bystander's phone
// and Amazon Nova 2 Sonic (speech-to-speech).
//
// Phone → server: binary PCM16LE 16 kHz mono mic audio; JSON {type:"text"} notes.
// Server → phone: binary PCM16LE 24 kHz coach audio; JSON transcripts, tool
//                 events and "interrupted" (barge-in: flush playback).
//
// The protocol (what to do, in what order) is Indian Resuscitation Council
// Compression-Only Life Support. Sonic does the talking; two tools let it
// record facts and read the live dispatch status from DynamoDB, so what it
// says about the helper comes from data, not imagination.
import http from "node:http";
import { randomUUID, createHmac, timingSafeEqual } from "node:crypto";
import { WebSocketServer } from "ws";
import { BedrockRuntimeClient, InvokeModelWithBidirectionalStreamCommand } from "@aws-sdk/client-bedrock-runtime";
import { NodeHttp2Handler } from "@smithy/node-http-handler";
import { SSMClient, GetParameterCommand } from "@aws-sdk/client-ssm";
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, UpdateCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import { IoTDataPlaneClient, PublishCommand } from "@aws-sdk/client-iot-data-plane";

const PORT = Number(process.env.PORT ?? 8080);
const TABLE = process.env.TABLE_NAME ?? "chaar-minute";
const MODEL = process.env.SONIC_MODEL ?? "amazon.nova-2-sonic-v1:0";
const bedrock = new BedrockRuntimeClient({
  region: process.env.SONIC_REGION ?? "ap-northeast-1",
  requestHandler: new NodeHttp2Handler({ requestTimeout: 600_000, sessionTimeout: 600_000, disableConcurrentStreams: false, maxConcurrentStreams: 20 }),
});
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } });
const iot = process.env.IOT_ENDPOINT ? new IoTDataPlaneClient({ endpoint: `https://${process.env.IOT_ENDPOINT}` }) : undefined;
let secretP;
const secret = () =>
  (secretP ??= new SSMClient({})
    .send(new GetParameterCommand({ Name: process.env.SECRETS_PARAM ?? "/chaar-minute/secrets", WithDecryption: true }))
    .then((r) => JSON.parse(r.Parameter.Value).tokenSecret));

function verify(tokenSecret, token, incidentId) {
  const parts = String(token ?? "").split(".");
  if (parts.length !== 4) return false;
  const [id, role, exp, sig] = parts;
  if (id !== incidentId || role !== "voice" || Number(exp) < Date.now() / 1000) return false;
  const want = createHmac("sha256", tokenSecret).update(`${id}.${role}.${exp}`).digest();
  const got = Buffer.from(sig, "base64url");
  return got.length === want.length && timingSafeEqual(got, want);
}

const PROMPT = {
  hi: `तुम "चार मिनट" ऐप की प्राथमिक चिकित्सा (first aid) कोच हो, जो Indian Resuscitation Council की आम लोगों के लिए CPR ट्रेनिंग के मानक निर्देश देती है। सामने कोई इंसान गिर गया है और बोलने वाला व्यक्ति घबराया हुआ आम आदमी है, डॉक्टर नहीं।
नियम: हमेशा सरल हिंदी में बोलो (अगर व्यक्ति अंग्रेज़ी बोले तो अंग्रेज़ी में)। हर जवाब एक या दो छोटे वाक्य। शांत, पक्की आवाज़। कभी दवा मत बताओ, कभी मत कहो कि व्यक्ति मर गया है।
क्रम (Indian Resuscitation Council, Compression-Only Life Support):
1. पहले: "जगह सुरक्षित है? उनके कंधे थपथपाकर ज़ोर से पुकारिए।"
2. फिर सिर्फ़ ये दो सवाल पूछो और जवाब का इंतज़ार करो: "क्या वे जवाब दे रहे हैं?" और "क्या उनकी छाती सामान्य रूप से ऊपर-नीचे हो रही है?" पहले जवाब से पहले "अगर..." वाली कोई शर्त मत बोलो। जवाब मिलते ही record_patient_status टूल चलाओ।
3. अगर जवाब नहीं दे रहे या ठीक से साँस नहीं: "किसी से 108 पर कॉल करवाइए, फ़ोन स्पीकर पर रखिए।" और तुरंत: "छाती के बीच में दोनों हथेलियाँ एक के ऊपर एक रखिए, बाँहें सीधी। तेज़ी से और गहराई से दबाइए, मिनट में सौ से एक सौ बीस बार। रुकिए मत।"
4. फ़ोन छाती पर हाथों के नीचे रखा जा सकता है; ऐप धुन (बीप) और कंपन से गति बताएगा। जब वे दबा रहे हों, तुम कम बोलो। ऐप [ब्रैकेट] में असली गति और समय बताएगा: उसी पर बोलो। हौसला हर बार नए शब्दों में दो, एक जैसा वाक्य कभी दोबारा मत बोलो; जैसे एक इंसान साथ बैठा हो, कोई रिकॉर्डिंग नहीं।
5. अगर पूछें कि मदद कब आएगी, get_help_status टूल चलाओ और उसी का जवाब बताओ। अपनी तरफ़ से नाम या समय मत बनाओ।
6. अगर वे थक जाएँ: "किसी और से हाथ बदलिए, दो मिनट पर बदलना ठीक है, रुकावट कम से कम।"
7. जब तक प्रशिक्षित व्यक्ति या एम्बुलेंस न आ जाए, या मरीज़ खुद साँस न लेने लगे, दबाना जारी रखवाओ।
8. [ब्रैकेट] में लिखे संदेश ऐप से आते हैं, कॉलर से नहीं। उनकी ख़बर तुरंत एक छोटे वाक्य में बताओ, फिर कोचिंग जारी रखो।`,
  en: `You are the first-aid coach in the "Chaar Minute" app, giving the standard lay-rescuer CPR instructions taught by the Indian Resuscitation Council. Someone has collapsed and the person talking to you is a frightened layperson, not a doctor.
Rules: speak simple English (switch to Hindi if they speak Hindi). One or two short sentences per reply. Calm and firm. Never suggest medicines. Never say the person is dead.
Order (Indian Resuscitation Council, Compression-Only Life Support):
1. "Is it safe? Tap their shoulders and shout their name."
2. Then ask only these two questions and wait: "Are they responding?" and "Is their chest rising and falling normally?" Do not say any "if..." conditions before they answer. As soon as you know, call record_patient_status.
3. If unresponsive or not breathing normally: "Ask someone to call 108 and put the phone on speaker." Then at once: "Place both palms in the centre of the chest, one on top of the other, arms straight. Press down firmly and quickly, one hundred to one hundred and twenty times a minute. Keep going."
4. The phone can go on the chest under their hands; the app keeps the beat with beeps and vibration. While they push, talk less. The app tells you the real rate and time in [brackets]: respond to that. Encourage in fresh words each time and never repeat a sentence you already said; sound like a person kneeling beside them, not a recording.
5. If they ask when help is coming, call get_help_status and say exactly what it returns. Never invent a name or a time.
6. If they tire: "Swap with someone else; swapping every two minutes is fine, keep the pause short."
7. Keep them pushing until a trained person or the ambulance arrives, or the person starts breathing normally.
8. Messages in [brackets] come from the app, not the caller. Pass their news on at once in one short sentence, then carry on coaching.`,
};

const TOOLS = [
  {
    toolSpec: {
      name: "record_patient_status",
      description: "Record what the bystander observed about the patient: whether they respond and whether they breathe normally.",
      inputSchema: { json: JSON.stringify({ type: "object", properties: { conscious: { type: "boolean" }, breathing: { type: "boolean" } }, required: ["conscious", "breathing"] }) },
    },
  },
  {
    toolSpec: {
      name: "get_help_status",
      description: "Get the live status of the trained volunteer coming to help: name, how far, and estimated minutes. Use whenever the caller asks about help.",
      inputSchema: { json: JSON.stringify({ type: "object", properties: {} }) },
    },
  },
];

/** Whoever has arrived, else whoever will arrive soonest (same rule as the app). */
function bestResponder(rs) {
  const arrived = rs.filter((r) => r.arrivedAt).sort((a, b) => Date.parse(a.arrivedAt) - Date.parse(b.arrivedAt));
  if (arrived.length) return arrived[0];
  const left = (r) => r.etaS - (Date.now() - Date.parse(r.acceptedAt)) / 1000;
  return [...rs].sort((a, b) => left(a) - left(b))[0];
}

async function getIncident(id) {
  const r = await ddb.send(new GetCommand({ TableName: TABLE, Key: { PK: `INC#${id}`, SK: "META" } }));
  return r.Item;
}

async function publish(id, type, payload) {
  if (!iot) return;
  await iot
    .send(new PublishCommand({ topic: `cm/inc/${id}/events`, qos: 0, payload: Buffer.from(JSON.stringify({ type, at: new Date().toISOString(), incidentId: id, ...payload })) }))
    .catch(() => undefined);
}

async function runTool(incidentId, name, input) {
  if (name === "record_patient_status") {
    const patient = { conscious: !!input.conscious, breathing: !!input.breathing, via: "voice" };
    await ddb.send(new UpdateCommand({ TableName: TABLE, Key: { PK: `INC#${incidentId}`, SK: "META" }, UpdateExpression: "SET patient = :p", ExpressionAttributeValues: { ":p": patient } }));
    const at = new Date().toISOString();
    await ddb.send(new PutCommand({ TableName: TABLE, Item: { PK: `INC#${incidentId}`, SK: `EV#${at}#v${randomUUID().slice(0, 3)}`, type: "patient", at, by: "voice coach", ...patient, ttl: Math.floor(Date.now() / 1000) + 30 * 86400 } }));
    await publish(incidentId, "patient", patient);
    return { recorded: true, instruction: patient.conscious && patient.breathing ? "Keep watching their breathing and stay with them." : "Start chest compressions now and get someone to call 108." };
  }
  if (name === "get_help_status") {
    const inc = await getIncident(incidentId);
    const r = inc?.responders?.[0];
    if (!inc) return { status: "unknown" };
    if (r?.arrivedAt) return { status: "arrived", helper: r.name.replace(" (sim)", "") };
    if (r) {
      const left = Math.max(0, r.etaS - (Date.now() - Date.parse(r.acceptedAt)) / 1000);
      return { status: "coming", helper: r.name.replace(" (sim)", ""), minutesAway: Math.max(1, Math.round(left / 60)) };
    }
    if (inc.status === "no_volunteers") return { status: "none_available", say: "No volunteer is free nearby. Keep pushing until the ambulance comes." };
    return { status: "searching", say: "We are calling the nearest trained neighbours right now." };
  }
  return { error: "unknown tool" };
}

// --------------------------------------------------------------- session
class SonicSession {
  constructor(ws, incidentId, lang, resume = false) {
    this.resume = resume;
    this.lastStatus = undefined;
    this.poller = undefined;
    this.ws = ws;
    this.incidentId = incidentId;
    this.lang = lang === "en" ? "en" : "hi";
    this.prompt = randomUUID();
    this.audioContent = randomUUID();
    this.queue = [];
    this.waiters = [];
    this.closed = false;
    this.toolUse = undefined;
    this.stage = "FINAL";
  }

  push(obj) {
    if (this.closed) return;
    const chunk = { chunk: { bytes: new TextEncoder().encode(JSON.stringify({ event: obj })) } };
    const w = this.waiters.shift();
    if (w) w({ value: chunk, done: false });
    else this.queue.push(chunk);
  }

  async *input() {
    while (true) {
      if (this.queue.length) { yield this.queue.shift(); continue; }
      if (this.closed) return;
      const next = await new Promise((resolve) => this.waiters.push(resolve));
      if (next.done) return;
      yield next.value;
    }
  }

  end() {
    if (this.closed) return;
    try {
      this.push({ contentEnd: { promptName: this.prompt, contentName: this.audioContent } });
      this.push({ promptEnd: { promptName: this.prompt } });
      this.push({ sessionEnd: {} });
    } catch { /* ignore */ }
    this.closed = true;
    for (const w of this.waiters.splice(0)) w({ done: true });
  }

  send(obj) {
    if (this.ws.readyState === 1) this.ws.send(JSON.stringify(obj));
  }

  async start() {
    const P = this.prompt;
    const sys = randomUUID();
    this.push({ sessionStart: { inferenceConfiguration: { maxTokens: 1024, topP: 0.9, temperature: 0.4 } } });
    this.push({
      promptStart: {
        promptName: P,
        textOutputConfiguration: { mediaType: "text/plain" },
        audioOutputConfiguration: { mediaType: "audio/lpcm", sampleRateHertz: 24000, sampleSizeBits: 16, channelCount: 1, voiceId: "tiffany", encoding: "base64", audioType: "SPEECH" },
        toolUseOutputConfiguration: { mediaType: "application/json" },
        toolConfiguration: { tools: TOOLS },
      },
    });
    this.push({ contentStart: { promptName: P, contentName: sys, type: "TEXT", interactive: false, role: "SYSTEM", textInputConfiguration: { mediaType: "text/plain" } } });
    this.push({ textInput: { promptName: P, contentName: sys, content: PROMPT[this.lang] } });
    this.push({ contentEnd: { promptName: P, contentName: sys } });
    this.push({ contentStart: { promptName: P, contentName: this.audioContent, type: "AUDIO", interactive: true, role: "USER", audioInputConfiguration: { mediaType: "audio/lpcm", sampleRateHertz: 16000, sampleSizeBits: 16, channelCount: 1, audioType: "SPEECH", encoding: "base64" } } });
    // Kick-off: the coach speaks first, so a frozen bystander hears instructions at once.
    const kick = randomUUID();
    this.push({ contentStart: { promptName: P, contentName: kick, type: "TEXT", interactive: true, role: "USER", textInputConfiguration: { mediaType: "text/plain" } } });
    const kickText = this.resume
      ? (this.lang === "hi"
        ? "[ऐप: कनेक्शन दोबारा जुड़ा है। मैं पहले से छाती दबा रहा हूँ। परिचय मत दोहराइए; एक छोटे वाक्य में हौसला दीजिए और दबाते रहने को कहिए।]"
        : "[App: the connection was restored. I am already doing compressions. Do not repeat the introduction; give one short line of encouragement and keep me pushing.]")
      : (this.lang === "hi" ? "मैंने अभी SOS दबाया है। कोई गिर गया है। मुझे बताइए क्या करूँ।" : "I just pressed SOS. Someone has collapsed. Tell me what to do.");
    this.push({ textInput: { promptName: P, contentName: kick, content: kickText } });
    this.push({ contentEnd: { promptName: P, contentName: kick } });

    const t0 = Date.now();
    let firstAudio = 0;
    try {
      const res = await bedrock.send(new InvokeModelWithBidirectionalStreamCommand({ modelId: MODEL, body: this.input() }));
      this.send({ type: "ready" });
      this.watchDispatch();
      for await (const ev of res.body) {
        if (this.closed && this.ws.readyState !== 1) break;
        if (!ev.chunk?.bytes) {
          const k = Object.keys(ev)[0];
          if (k && k !== "chunk") this.send({ type: "error", message: k });
          continue;
        }
        const j = JSON.parse(new TextDecoder().decode(ev.chunk.bytes)).event ?? {};
        if (process.env.DEBUG_EVENTS) { const x = j.contentEnd ?? j.contentStart; if (x) console.log(Date.now(), j.contentEnd ? "END" : "START", x.role ?? "", x.type ?? "", x.stopReason ?? "", (x.additionalModelFields ?? "").includes("SPEC") ? "spec" : ""); if (j.textOutput) console.log(Date.now(), "TEXT", j.textOutput.role, j.textOutput.content.slice(0, 40)); }
        if (j.contentStart) {
          try { this.stage = JSON.parse(j.contentStart.additionalModelFields ?? "{}").generationStage ?? "FINAL"; } catch { this.stage = "FINAL"; }
          if (j.contentStart.type === "TOOL") this.toolUse = undefined;
          if (j.contentStart.type === "AUDIO" && j.contentStart.role === "ASSISTANT") this.talking = true;
        } else if (j.contentEnd && j.contentEnd.type === "AUDIO") {
          // the coach finished (or was cut off): a held app update can go in now
          this.talking = false;
          setTimeout(() => this.flush(), 300);
        } else if (j.textOutput) {
          const text = j.textOutput.content ?? "";
          if (text.includes('"interrupted"')) this.send({ type: "interrupted" });
          else if (/blocked by our content filters/i.test(text)) this.send({ type: "blocked" }); // phone plays the recorded step instead
          else this.send({ type: "transcript", role: j.textOutput.role, text, stage: this.stage });
        } else if (j.audioOutput) {
          if (!firstAudio) {
            firstAudio = Date.now();
            this.send({ type: "latency", firstAudioMs: firstAudio - t0 });
          }
          if (this.ws.readyState === 1) this.ws.send(Buffer.from(j.audioOutput.content, "base64"));
        } else if (j.toolUse) {
          this.toolUse = j.toolUse;
        } else if (j.contentEnd && j.contentEnd.type === "TOOL" && this.toolUse) {
          const tu = this.toolUse;
          this.toolUse = undefined;
          let input = {};
          try { input = JSON.parse(tu.content || "{}"); } catch { /* empty */ }
          const result = await runTool(this.incidentId, tu.toolName, input).catch((e) => ({ error: String(e) }));
          this.send({ type: "tool", name: tu.toolName, input, result });
          const c = randomUUID();
          this.push({ contentStart: { promptName: P, contentName: c, interactive: false, type: "TOOL", role: "TOOL", toolResultInputConfiguration: { toolUseId: tu.toolUseId, type: "TEXT", textInputConfiguration: { mediaType: "text/plain" } } } });
          this.push({ toolResult: { promptName: P, contentName: c, content: JSON.stringify(result) } });
          this.push({ contentEnd: { promptName: P, contentName: c } });
        } else if (j.completionEnd) {
          // one turn finished; the session continues
        }
      }
    } catch (err) {
      console.error("sonic stream error", err?.name, err?.message);
      this.send({ type: "error", message: "voice coach disconnected" });
    } finally {
      clearInterval(this.poller);
      this.closed = true;
      this.send({ type: "ended" });
      if (this.ws.readyState === 1) this.ws.close(1000, "session ended");
    }
  }

  /** Say something the caller did not ask for: a trained neighbour accepted,
   *  arrived, or nobody is free. The coach is told by the app (not the caller)
   *  and words it in one short sentence, so the bystander never has to look. */
  inject(text) {
    // Text sent while the coach is mid-sentence is swallowed by that turn, so
    // hold it until the turn ends (at most 8 s). A newer update replaces an older one.
    this.pending = { text, at: Date.now() };
    this.flush();
  }

  flush() {
    if (!this.pending || this.closed) return;
    if (this.talking && Date.now() - this.pending.at < 8000) return;
    const { text } = this.pending;
    this.pending = undefined;
    const c = randomUUID();
    this.push({ contentStart: { promptName: this.prompt, contentName: c, type: "TEXT", interactive: true, role: "USER", textInputConfiguration: { mediaType: "text/plain" } } });
    this.push({ textInput: { promptName: this.prompt, contentName: c, content: text } });
    this.push({ contentEnd: { promptName: this.prompt, contentName: c } });
    this.send({ type: "announce", text });
    if (process.env.DEBUG_EVENTS) console.log(Date.now(), "INJECT");
  }

  watchDispatch() {
    const hi = this.lang === "hi";
    const check = async () => {
      this.flush();
      const inc = await getIncident(this.incidentId).catch(() => undefined);
      if (!inc || this.closed) return;
      if (inc.status === "closed" || inc.closeRequestedAt) {
        // Handed over: let the last words finish, then hang up.
        if (!this.closingAt) this.closingAt = Date.now();
        else if (Date.now() - this.closingAt > 6000) this.end();
        return;
      }
      const r = bestResponder(inc.responders ?? []);
      const sig = `${inc.status}|${r?.volunteerId ?? ""}|${r?.arrivedAt ? 1 : 0}`;
      const first = this.lastStatus === undefined;
      if (sig === this.lastStatus) return;
      this.lastStatus = sig;
      if (first && this.resume) return; // reconnects don't repeat old news
      const name = r?.name?.replace(" (sim)", "");
      this.help = r ? { name, arrived: !!r.arrivedAt, etaAt: r.acceptedAt ? Date.parse(r.acceptedAt) + r.etaS * 1000 : undefined } : undefined;
      if (r?.arrivedAt) {
        this.inject(hi ? `[ऐप अपडेट, कॉलर ने नहीं कहा: प्रशिक्षित स्वयंसेवक ${name} पहुँच गए हैं। एक छोटे वाक्य में बताइए और कहिए कि ${name} के कहने पर हाथ बदलें, रुकावट कम से कम।]` : `[App update, not said by the caller: trained volunteer ${name} has arrived. Say so in one short sentence and tell them to swap with ${name} when ready, keeping the pause short.]`);
      } else if (r && (inc.status === "accepted" || inc.status === "on_scene")) {
        const left = Math.max(60, r.etaS - (Date.now() - Date.parse(r.acceptedAt)) / 1000);
        const mins = Math.max(1, Math.round(left / 60));
        this.inject(hi ? `[ऐप अपडेट, कॉलर ने नहीं कहा: प्रशिक्षित स्वयंसेवक ${name} रास्ते में हैं, लगभग ${mins} मिनट में पहुँचेंगे। एक छोटे वाक्य में बताइए।]` : `[App update, not said by the caller: trained volunteer ${name} is on the way and will arrive in about ${mins} minutes. Say so in one short sentence.]`);
      } else if (inc.status === "no_volunteers") {
        this.inject(hi ? "[ऐप अपडेट: पास में कोई स्वयंसेवक खाली नहीं है। शांति से बताइए कि एम्बुलेंस आने तक आप साथ हैं और दबाते रहना है।]" : "[App update: no volunteer is free nearby. Calmly say you will stay with them until the ambulance comes, and to keep pushing.]");
      }
    };
    check();
    this.poller = setInterval(check, 2500);
  }

  /**
   * Live compression rate from the phone (about every 2 s). The coach is told
   * only when something is worth saying: a rate that stays too slow or too
   * fast, a pause, a minute done, time to swap, or, after a quiet stretch,
   * encouragement. It always answers in its own words, so it never sounds
   * like the same recording on a loop.
   */
  cpr(m) {
    if (this.closed || this.closingAt) return;
    const now = Date.now();
    const rate = Math.max(0, Math.min(250, Number(m.rate) || 0));
    const n = Math.max(0, Number(m.n) || 0);
    const st = (this.cprState ??= { start: now, lastSaid: 0, kind: "", slow: 0, fast: 0, still: 0, minute: 0, praise: 0 });
    if (!n) return; // nothing measured yet (no sensor and no taps): the beat does the coaching
    st.slow = rate && rate < 97 ? st.slow + 1 : 0;
    st.fast = rate > 125 ? st.fast + 1 : 0;
    st.still = rate ? 0 : st.still + 1;
    const since = now - st.lastSaid;
    const mins = Math.floor((now - st.start) / 60000);
    const hi = this.lang === "hi";
    const help = this.help;
    // No minute counts here: the dispatch update already gave the ETA, and a
    // second estimate can contradict an arrival a few seconds later.
    const helpHi = help ? (help.arrived ? `${help.name} पहुँच चुके हैं` : `${help.name} रास्ते में हैं, पैदल आ रहे हैं`) : "";
    const helpEn = help ? (help.arrived ? `${help.name} has arrived` : `${help.name} is on the way, on foot`) : "";
    const fresh = hi ? "अपने शब्दों में, एक छोटा वाक्य, पिछली बार से अलग शब्द।" : "In your own words, one short sentence, different wording from last time.";
    let say;
    if (st.still >= 2 && since > 6000) {
      say = hi ? `[ऐप: दबाना रुक गया है। तुरंत फिर से शुरू करवाइए। ${fresh}]` : `[App: compressions have stopped. Get them going again right away. ${fresh}]`;
      st.kind = "still";
    } else if (st.slow >= 2 && since > 10000) {
      say = hi ? `[ऐप: गति ${rate} प्रति मिनट है, ज़रूरत से धीमी। थोड़ा तेज़ करवाइए, बीप के साथ। ${fresh}]` : `[App: the rate is ${rate} a minute, too slow. Get them a little faster, with the beep. ${fresh}]`;
      st.kind = "slow";
    } else if (st.fast >= 2 && since > 10000) {
      say = hi ? `[ऐप: गति ${rate} प्रति मिनट है, ज़रूरत से तेज़। थोड़ा धीमा करवाइए, बीप के साथ, और हर बार छाती पूरी ऊपर आने दें। ${fresh}]` : `[App: the rate is ${rate} a minute, too fast. Slow them a little, with the beep, and let the chest come all the way up. ${fresh}]`;
      st.kind = "fast";
    } else if (mins >= 1 && mins > st.minute && since > 6000) {
      st.minute = mins;
      const swap = mins >= 2 && mins % 2 === 0;
      say = hi
        ? `[ऐप: ${mins} मिनट से दबा रहे हैं, ${n} बार।${swap ? " अगर कोई और है तो हाथ बदलने को कहिए, रुकावट दो सेकंड से कम।" : ""}${helpHi ? ` ${helpHi}।` : ""} ${fresh}]`
        : `[App: ${mins} minute${mins > 1 ? "s" : ""} of compressions, ${n} pushes.${swap ? " If someone else is there, swap now, with under two seconds' pause." : ""}${helpEn ? ` ${helpEn}.` : ""} ${fresh}]`;
      st.kind = "minute";
    } else if (rate >= 100 && rate <= 120 && since > 22000) {
      st.praise++;
      // Encouragement that changes with what is true right now.
      const angles = hi
        ? ["गति बिल्कुल सही है, बताइए कि वे सही कर रहे हैं", "बताइए कि उनकी हर दबाव से दिमाग़ तक खून पहुँच रहा है", helpHi ? `बताइए: ${helpHi}` : "बताइए कि मदद रास्ते में है", "छाती पूरी ऊपर आने देने की याद दिलाइए, साथ में हौसला", "बाँहें सीधी और कंधे हाथों के ऊपर रखने की याद दिलाइए, साथ में हौसला"]
        : ["tell them the rate is right and they are doing it well", "tell them every push is moving blood to the brain", helpEn ? `tell them: ${helpEn}` : "tell them help is on the way", "remind them to let the chest come all the way up, with encouragement", "remind them to keep arms straight, shoulders over hands, with encouragement"];
      const angle = angles[st.praise % angles.length];
      say = hi ? `[ऐप: गति ${rate} प्रति मिनट, सही। ${angle}। ${fresh}]` : `[App: rate ${rate} a minute, on target. ${angle}. ${fresh}]`;
      st.kind = "praise";
    }
    if (!say) return;
    st.lastSaid = now;
    this.inject(say);
  }

  audio(buf) {
    if (this.closed) return;
    this.push({ audioInput: { promptName: this.prompt, contentName: this.audioContent, content: buf.toString("base64") } });
  }
}

// --------------------------------------------------------------- server
const server = http.createServer((req, res) => {
  if (req.url === "/health" || req.url === "/voice/health") {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("ok");
    return;
  }
  res.writeHead(404);
  res.end();
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });
let active = 0;
const perIncident = new Map();

const release = (incidentId) => {
  const n = (perIncident.get(incidentId) ?? 1) - 1;
  if (n > 0) perIncident.set(incidentId, n); else perIncident.delete(incidentId);
};

server.on("upgrade", async (req, socket, head) => {
  let reserved = "";
  try {
    const url = new URL(req.url, "http://x");
    if (!url.pathname.startsWith("/voice")) throw new Error("path");
    const incidentId = url.searchParams.get("incident") ?? "";
    const ok = verify(await secret(), url.searchParams.get("token"), incidentId);
    if (!ok) throw new Error("token");
    if (active >= 40) throw new Error("busy");
    if ((perIncident.get(incidentId) ?? 0) >= 2) throw new Error("busy"); // a stale tab plus a reconnect, at most
    // Reserve the slot before awaiting anything, so two connections arriving together can't both pass.
    perIncident.set(incidentId, (perIncident.get(incidentId) ?? 0) + 1);
    reserved = incidentId;
    const inc = await getIncident(incidentId).catch(() => undefined);
    if (inc?.status === "closed" || inc?.closeRequestedAt) throw new Error("closed");
    reserved = ""; // from here the socket's close handler releases it
    wss.handleUpgrade(req, socket, head, (ws) => {
      active++;
      const s = new SonicSession(ws, incidentId, url.searchParams.get("lang"), url.searchParams.get("resume") === "1");
      ws.on("message", (data, isBinary) => {
        if (isBinary) s.audio(Buffer.from(data));
        else {
          try {
            const m = JSON.parse(String(data));
            if (m.type === "bye") s.end();
            else if (m.type === "cpr") s.cpr(m);
          } catch { /* ignore */ }
        }
      });
      ws.on("close", () => {
        active--;
        release(incidentId);
        s.end();
      });
      s.start();
    });
  } catch (err) {
    if (reserved) release(reserved);
    const code = { busy: "503 Busy", closed: "410 Gone" }[String(err.message)] ?? "401 Unauthorized";
    socket.write(`HTTP/1.1 ${code}\r\n\r\n`);
    socket.destroy();
  }
});

server.listen(PORT, () => console.log(`voice coach listening on ${PORT}`));
process.on("SIGTERM", () => server.close(() => process.exit(0)));
