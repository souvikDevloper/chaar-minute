import { audioCtx, ensureRunning } from "./audio";

// Voice coach client: streams the mic to the server (which bridges to Amazon
// Nova 2 Sonic) and plays the coach's 24 kHz speech back, with barge-in.
export interface VoiceHandlers {
  state?: (s: "connecting" | "live" | "ended" | "error") => void;
  transcript?: (role: "USER" | "ASSISTANT", text: string) => void;
  tool?: (name: string, input: Record<string, unknown>, result: Record<string, unknown>) => void;
  speaking?: (on: boolean) => void;
  level?: (v: number) => void;
  latency?: (ms: number) => void;
  blocked?: () => void;
  announce?: (text: string) => void;
}

export class VoiceCoach {
  private ws?: WebSocket;
  private ctx?: AudioContext;
  private stream?: MediaStream;
  private node?: AudioWorkletNode;
  private src?: MediaStreamAudioSourceNode;
  private out?: GainNode;
  private playAt = 0;
  private sources = new Set<AudioBufferSourceNode>();
  private muted = false;
  private speakingTimer?: number;

  private h: VoiceHandlers;
  constructor(h: VoiceHandlers) { this.h = h; }

  async start(incidentId: string, token: string, lang: "hi" | "en", resume = false) {
    this.h.state?.("connecting");
    this.ctx = audioCtx(); // shared, unlocked by the tap that started the emergency
    await ensureRunning();
    this.out = this.ctx.createGain();
    this.out.connect(this.ctx.destination);
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    await this.ctx.audioWorklet.addModule("/worklets/mic.js"); // a no-op after the first time
    this.src = this.ctx.createMediaStreamSource(this.stream);
    this.node = new AudioWorkletNode(this.ctx, "mic-16k");
    this.src.connect(this.node);
    const proto = location.protocol === "https:" ? "wss" : "ws";
    this.ws = new WebSocket(`${proto}://${location.host}/voice?incident=${incidentId}&token=${encodeURIComponent(token)}&lang=${lang}${resume ? "&resume=1" : ""}`);
    this.ws.binaryType = "arraybuffer";
    this.node.port.onmessage = (e) => {
      this.h.level?.(e.data.level);
      if (this.ws?.readyState === WebSocket.OPEN && !this.muted) this.ws.send(e.data.pcm);
    };
    this.ws.onmessage = (e) => {
      if (typeof e.data !== "string") return this.play(e.data as ArrayBuffer);
      const m = JSON.parse(e.data);
      if (m.type === "ready") this.h.state?.("live");
      else if (m.type === "transcript" && m.stage !== "SPECULATIVE" && m.text?.trim()) this.h.transcript?.(m.role, m.text.trim());
      else if (m.type === "interrupted") this.flush();
      else if (m.type === "tool") this.h.tool?.(m.name, m.input, m.result);
      else if (m.type === "latency") this.h.latency?.(m.firstAudioMs);
      else if (m.type === "blocked") this.h.blocked?.();
      else if (m.type === "announce") this.h.announce?.(m.text);
      else if (m.type === "error") this.h.state?.("error");
    };
    this.ws.onclose = () => this.h.state?.("ended");
    this.ws.onerror = () => this.h.state?.("error");
  }

  private play(buf: ArrayBuffer) {
    if (!this.ctx) return;
    const pcm = new Int16Array(buf);
    const ab = this.ctx.createBuffer(1, pcm.length, 24000);
    const ch = ab.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 0x8000;
    const s = this.ctx.createBufferSource();
    s.buffer = ab;
    s.connect(this.out ?? this.ctx.destination);
    const t = Math.max(this.ctx.currentTime + 0.03, this.playAt);
    s.start(t);
    this.playAt = t + ab.duration;
    this.sources.add(s);
    s.onended = () => this.sources.delete(s);
    this.h.speaking?.(true);
    clearTimeout(this.speakingTimer);
    this.speakingTimer = window.setTimeout(() => this.h.speaking?.(false), (this.playAt - this.ctx.currentTime) * 1000 + 150);
  }

  /** Barge-in: the caller spoke over the coach, so drop what is queued. */
  flush() {
    this.sources.forEach((s) => { try { s.stop(); } catch { /* already stopped */ } });
    this.sources.clear();
    this.playAt = 0;
    this.h.speaking?.(false);
  }

  setMuted(m: boolean) { this.muted = m; }

  /** The measured compression rate, so the coach can react to what is really happening. */
  cpr(rate: number, n: number) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ type: "cpr", rate, n }));
  }

  stop() {
    try { this.ws?.send(JSON.stringify({ type: "bye" })); } catch { /* closed */ }
    this.ws?.close();
    this.flush();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.src?.disconnect();
    this.node?.disconnect();
    this.out?.disconnect(); // the shared context stays open for the beat and clips
    this.ws = undefined;
  }
}
