// Synthesized retro sounds via WebAudio — no audio files needed.
// Everything is generated: startup chord, OICQ "di-di", key clicks,
// modem screech, error ding, send whoosh.

let ctx: AudioContext | null = null;
let muted = false;

export function setMuted(value: boolean) {
  muted = value;
  applyFan(0.05);
  applyVoice();
}

function audio(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!ctx) {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}

/** Call from a user gesture so the browser unlocks audio. */
export function unlockAudio() {
  audio();
}

function tone(freq: number, start: number, dur: number, type: OscillatorType, gainPeak: number, freqEnd?: number) {
  const ac = audio();
  if (!ac || muted) return;
  const t0 = ac.currentTime + start;
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (freqEnd) osc.frequency.exponentialRampToValueAtTime(freqEnd, t0 + dur);
  gain.gain.setValueAtTime(0, t0);
  gain.gain.linearRampToValueAtTime(gainPeak, t0 + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(gain).connect(ac.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.05);
}

function noise(start: number, dur: number, gainPeak: number, filterFreq: number, type: BiquadFilterType = "bandpass") {
  const ac = audio();
  if (!ac || muted) return;
  const t0 = ac.currentTime + start;
  const len = Math.max(1, Math.floor(ac.sampleRate * dur));
  const buffer = ac.createBuffer(1, len, ac.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  const src = ac.createBufferSource();
  src.buffer = buffer;
  const filter = ac.createBiquadFilter();
  filter.type = type;
  filter.frequency.value = filterFreq;
  const gain = ac.createGain();
  gain.gain.setValueAtTime(gainPeak, t0);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(filter).connect(gain).connect(ac.destination);
  src.start(t0);
}

export type FanLevel = "off" | "low" | "high";
const FAN_GAIN: Record<FanLevel, number> = { off: 0, low: 0.05, high: 0.17 };
let fanLevel: FanLevel = "off";
let fanPaused = false;
let fan: { gain: GainNode; duck: GainNode; tone: BiquadFilterNode; hum: OscillatorNode } | null = null;

/** Looping PC-fan bed: filtered noise for the air, a low hum for the motor. */
function buildFan(ac: AudioContext) {
  const len = ac.sampleRate * 4;
  const buffer = ac.createBuffer(1, len, ac.sampleRate);
  const data = buffer.getChannelData(0);
  let prev = 0;
  for (let i = 0; i < len; i++) {
    prev = prev * 0.9 + (Math.random() * 2 - 1) * 0.25;
    data[i] = prev;
  }
  // Blend the tail into the head so the loop has no click.
  const fade = Math.floor(ac.sampleRate * 0.1);
  for (let i = 0; i < fade; i++) {
    const k = i / fade;
    const at = len - fade + i;
    data[at] = (data[at] ?? 0) * (1 - k) + (data[i] ?? 0) * k;
  }
  const air = ac.createBufferSource();
  air.buffer = buffer;
  air.loop = true;
  air.loopStart = 0.1;
  const tone = ac.createBiquadFilter();
  tone.type = "lowpass";
  tone.frequency.value = 700;
  const hum = ac.createOscillator();
  hum.type = "triangle";
  hum.frequency.value = 96;
  const humGain = ac.createGain();
  humGain.gain.value = 0.22;
  const gain = ac.createGain();
  gain.gain.value = 0;
  air.connect(tone).connect(gain);
  hum.connect(humGain).connect(gain);
  const duck = ac.createGain();
  gain.connect(duck).connect(ac.destination);
  air.start();
  hum.start();
  return { gain, duck, tone, hum };
}

function applyFan(glide: number) {
  const target = muted || fanPaused ? 0 : FAN_GAIN[fanLevel];
  if (!fan && target === 0) return;
  const ac = audio();
  if (!ac) return;
  fan ??= buildFan(ac);
  const high = fanLevel === "high";
  fan.gain.gain.setTargetAtTime(target, ac.currentTime, glide);
  fan.tone.frequency.setTargetAtTime(high ? 1500 : 700, ac.currentTime, glide);
  fan.hum.frequency.setTargetAtTime(high ? 138 : 96, ac.currentTime, glide);
}

/** Fan bed level; it spins up and down rather than switching. */
export function setFan(level: FanLevel) {
  fanLevel = level;
  applyFan(level === "off" ? 0.12 : 0.45);
}

function setFanPaused(value: boolean) {
  fanPaused = value;
  applyFan(0.05);
}

const VOICE_GAIN = 1;
const voiceClips = new Map<string, AudioBuffer>();
let voice: { source: AudioBufferSourceNode; gain: GainNode } | null = null;
let voiceRate = 1;
let voicePaused = false;

/** Downloads and decodes recorded narration up front; a clip that fails is left silent. */
export async function loadVoices(urls: string[]): Promise<void> {
  const ac = audio();
  if (!ac) return;
  await Promise.all(urls.filter((url) => !voiceClips.has(url)).map(async (url) => {
    try {
      const res = await fetch(url);
      if (res.ok) voiceClips.set(url, await ac.decodeAudioData(await res.arrayBuffer()));
    } catch { /* the caption still shows */ }
  }));
}

function applyVoice() {
  if (!voice) return;
  voice.gain.gain.value = muted ? 0 : VOICE_GAIN;
  // A rate of 0 holds the clip where it is.
  voice.source.playbackRate.value = voicePaused ? 0 : voiceRate;
}

/** Speaks one recorded line, cutting off the previous one. Returns its length in seconds, 0 if there is none. */
export function playVoice(url: string): number {
  stopVoice();
  const ac = audio();
  const buffer = voiceClips.get(url);
  if (!ac || !buffer) return 0;
  const source = ac.createBufferSource();
  source.buffer = buffer;
  const gain = ac.createGain();
  source.connect(gain).connect(ac.destination);
  voice = { source, gain };
  applyVoice();
  source.start(ac.currentTime);
  // The fan drops back while someone is speaking.
  fan?.duck.gain.setTargetAtTime(0.3, ac.currentTime, 0.08);
  fan?.duck.gain.setTargetAtTime(1, ac.currentTime + buffer.duration, 0.3);
  return buffer.duration;
}

export function stopVoice() {
  if (!voice) return;
  const ac = audio();
  if (!ac) return;
  voice.source.stop(ac.currentTime);
  voice = null;
  fan?.duck.gain.cancelScheduledValues(ac.currentTime);
  fan?.duck.gain.setTargetAtTime(1, ac.currentTime, 0.1);
}

export function setVoiceRate(rate: number) {
  voiceRate = rate;
  applyVoice();
}

/** Holds everything that sounds on its own: the fan bed and the current line. */
export function setSoundPaused(value: boolean) {
  setFanPaused(value);
  voicePaused = value;
  applyVoice();
}

export const sfx = {
  /** Windows-98-ish startup chord arpeggio. */
  startup() {
    const notes = [523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5];
    notes.forEach((f, i) => tone(f, i * 0.16, 1.1, "triangle", 0.11));
    tone(261.63, 0, 1.8, "sine", 0.07);
    tone(392, 0.32, 1.6, "sine", 0.05);
  },
  shutdown() {
    const notes = [783.99, 659.25, 523.25, 392];
    notes.forEach((f, i) => tone(f, i * 0.18, 0.9, "triangle", 0.09));
  },
  /** OICQ message "di-di". */
  didi() {
    tone(1567.98, 0, 0.14, "sine", 0.16);
    tone(2093, 0.16, 0.22, "sine", 0.16);
  },
  send() {
    tone(880, 0, 0.12, "sine", 0.08, 1320);
  },
  error() {
    tone(659.25, 0, 0.35, "square", 0.045);
    tone(659.25, 0.02, 0.35, "sine", 0.1);
  },
  click() {
    noise(0, 0.03, 0.05, 2400, "highpass");
  },
  key() {
    noise(0, 0.025, 0.035, 1800 + Math.random() * 900);
  },
  /** 56K modem handshake screech, compressed. */
  modem() {
    tone(1400, 0, 0.25, "sine", 0.07);
    tone(2100, 0.3, 0.2, "sine", 0.07);
    for (let i = 0; i < 10; i++) {
      tone(900 + Math.random() * 1600, 0.55 + i * 0.11, 0.1, "square", 0.028);
    }
    noise(0.55, 1.15, 0.05, 2600);
    noise(1.75, 0.5, 0.035, 1200);
    tone(1200, 2.3, 0.3, "sine", 0.05, 800);
  },
  bsod() {
    tone(220, 0, 0.5, "square", 0.05, 110);
    noise(0, 0.18, 0.06, 500, "lowpass");
  },
};

export function playNamed(name: string) {
  switch (name) {
    case "嘀嘀": sfx.didi(); break;
    case "开机": sfx.startup(); break;
    case "关机": sfx.shutdown(); break;
    case "拨号": sfx.modem(); break;
    case "错误": sfx.error(); break;
    case "发送": sfx.send(); break;
    default: sfx.click();
  }
}
