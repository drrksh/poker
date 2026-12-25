// Table sounds, made on the spot with Web Audio so there is nothing to download.

let ctx = null;
let muted = false;
try { muted = localStorage.getItem('muted') === '1'; } catch { /* storage blocked */ }

export const isMuted = () => muted;
export function setMuted(on) { muted = on; try { localStorage.setItem('muted', on ? '1' : '0'); } catch { /* fine */ } }

// Browsers only allow sound after the first tap or key press.
for (const type of ['pointerdown', 'keydown']) {
  addEventListener(type, () => { ctx ??= new AudioContext(); if (ctx.state === 'suspended') ctx.resume(); }, { passive: true });
}

function noise(at, length, freq, volume, q = 1) {
  const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * length), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 3;
  const src = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), gain = ctx.createGain();
  src.buffer = buffer; filter.type = 'bandpass'; filter.frequency.value = freq; filter.Q.value = q; gain.gain.value = volume;
  src.connect(filter).connect(gain).connect(ctx.destination);
  src.start(at);
}
function tone(at, freq, length, volume, type = 'sine') {
  const osc = ctx.createOscillator(), gain = ctx.createGain();
  osc.type = type; osc.frequency.value = freq;
  gain.gain.setValueAtTime(0, at);
  gain.gain.linearRampToValueAtTime(volume, at + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
  osc.connect(gain).connect(ctx.destination);
  osc.start(at); osc.stop(at + length);
}

const SOUNDS = {
  card: (t) => noise(t, 0.07, 2600, 0.5, 0.8),
  chip: (t) => { for (let i = 0; i < 3; i++) { tone(t + i * 0.045, 3100 + i * 420, 0.06, 0.05, 'triangle'); noise(t + i * 0.045, 0.03, 5200, 0.25, 3); } },
  check: (t) => { noise(t, 0.05, 240, 1.4, 1.5); noise(t + 0.13, 0.05, 240, 1.2, 1.5); },
  fold: (t) => noise(t, 0.14, 1100, 0.35, 0.6),
  turn: (t) => { tone(t, 659, 0.22, 0.12); tone(t + 0.13, 880, 0.35, 0.12); },
  tick: (t) => tone(t, 1200, 0.05, 0.05, 'square'),
  win: (t) => { [523, 659, 784, 1047].forEach((f, i) => tone(t + i * 0.09, f, 0.5, 0.1, 'triangle')); for (let i = 0; i < 6; i++) noise(t + 0.2 + i * 0.05, 0.03, 5000, 0.2, 3); },
};

export function play(name, delay = 0) {
  if (muted || !ctx || ctx.state !== 'running' || document.hidden && name !== 'turn') return;
  SOUNDS[name](ctx.currentTime + delay);
}
