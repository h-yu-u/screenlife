// Synthesized retro sounds via WebAudio — no audio files needed.
// Everything is generated: startup chord, OICQ "di-di", key clicks,
// modem screech, error ding, send whoosh.

let ctx: AudioContext | null = null;
let muted = false;

export function setMuted(value: boolean) {
  muted = value;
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
