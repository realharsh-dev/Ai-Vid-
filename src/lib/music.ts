import type { MusicMood } from '../types';
import { mulberry32 } from './utils';

const A4 = 440;
const mtof = (midi: number) => A4 * Math.pow(2, (midi - 69) / 12);

interface SynthContext {
  ctx: OfflineAudioContext;
  bus: GainNode;
  reverb: GainNode;
  delay: GainNode | null;
  seed: () => number;
  noise: AudioBuffer;
}

function makeNoiseBuffer(ctx: BaseAudioContext, seconds = 2, seed = 7): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  const rnd = mulberry32(seed);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < length; i++) data[i] = rnd() * 2 - 1;
  }
  return buffer;
}

function makeImpulse(ctx: OfflineAudioContext, seconds: number, decay: number, seed: number): AudioBuffer {
  const length = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
  const rnd = mulberry32(seed);
  for (let ch = 0; ch < 2; ch++) {
    const data = impulse.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      const t = i / length;
      data[i] = (rnd() * 2 - 1) * Math.pow(1 - t, decay);
    }
  }
  return impulse;
}

function setupGraph(
  ctx: OfflineAudioContext,
  mood: MusicMood,
  duration: number,
  seed: number,
): SynthContext {
  const bus = ctx.createGain();
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -16;
  comp.knee.value = 22;
  comp.ratio.value = 4;
  comp.attack.value = 0.008;
  comp.release.value = 0.22;

  const master = ctx.createGain();
  master.gain.setValueAtTime(0, 0);
  master.gain.linearRampToValueAtTime(0.9, Math.min(0.9, duration * 0.15));
  master.gain.setValueAtTime(0.9, Math.max(0.9, duration - 1.5));
  master.gain.linearRampToValueAtTime(0, duration);

  bus.connect(comp);
  comp.connect(master);
  master.connect(ctx.destination);

  const convolver = ctx.createConvolver();
  const reverbSecs = mood === 'ambient' ? 3.8 : mood === 'lofi' ? 1.5 : 2.6;
  convolver.buffer = makeImpulse(ctx, reverbSecs, mood === 'ambient' ? 2.2 : 2.8, seed + 3);
  const reverb = ctx.createGain();
  reverb.gain.value = mood === 'ambient' ? 0.62 : mood === 'lofi' ? 0.24 : 0.36;
  convolver.connect(reverb);
  reverb.connect(bus);

  let delay: GainNode | null = null;
  if (mood === 'synthwave') {
    const delayNode = ctx.createDelay(1.2);
    delayNode.delayTime.value = 0.28;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.28;
    const wet = ctx.createGain();
    wet.gain.value = 0.26;
    delayNode.connect(feedback);
    feedback.connect(delayNode);
    delayNode.connect(wet);
    wet.connect(bus);
    delay = ctx.createGain();
    delay.connect(delayNode);
  }

  return {
    ctx,
    bus,
    reverb,
    delay,
    seed: mulberry32(seed + 11),
    noise: makeNoiseBuffer(ctx, 2.2, seed + 5),
  };
}

function pad(
  s: SynthContext,
  notes: number[],
  start: number,
  duration: number,
  opts: {
    gain?: number;
    cutoff?: number;
    attack?: number;
    release?: number;
    type?: OscillatorType;
    detune?: number;
    wet?: number;
  } = {},
) {
  const { ctx } = s;
  const gain = opts.gain ?? 0.06;
  const cutoff = opts.cutoff ?? 950;
  const attack = opts.attack ?? 0.7;
  const release = opts.release ?? 1.4;
  const type = opts.type ?? 'sawtooth';
  const detune = opts.detune ?? 7;
  const wet = opts.wet ?? 0.55;

  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(cutoff * 0.65, start);
  filter.frequency.linearRampToValueAtTime(cutoff, start + duration * 0.55);
  filter.Q.value = 0.6;

  const env = ctx.createGain();
  env.gain.setValueAtTime(0, start);
  env.gain.linearRampToValueAtTime(1, start + attack);
  env.gain.setValueAtTime(1, Math.max(start + attack, start + duration - release * 0.4));
  env.gain.linearRampToValueAtTime(0, start + duration + release);

  // Gentle filter movement so the pad breathes.
  const lfo = ctx.createOscillator();
  lfo.frequency.value = 0.08 + s.seed() * 0.08;
  const lfoGain = ctx.createGain();
  lfoGain.gain.value = cutoff * 0.22;
  lfo.connect(lfoGain);
  lfoGain.connect(filter.frequency);
  lfo.start(start);
  lfo.stop(start + duration + release + 0.1);

  const perNote = (gain * 0.55) / Math.max(1, Math.sqrt(notes.length));
  for (const note of notes) {
    for (const d of [-detune, detune]) {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = mtof(note);
      osc.detune.value = d + (s.seed() - 0.5) * 5;
      const voiceGain = ctx.createGain();
      voiceGain.gain.value = perNote;
      osc.connect(voiceGain);
      voiceGain.connect(filter);
      osc.start(start);
      osc.stop(start + duration + release + 0.15);
    }
    // Soft sine body for warmth
    const sine = ctx.createOscillator();
    sine.type = 'sine';
    sine.frequency.value = mtof(note);
    const sg = ctx.createGain();
    sg.gain.value = perNote * 0.9;
    sine.connect(sg);
    sg.connect(filter);
    sine.start(start);
    sine.stop(start + duration + release + 0.15);
  }

  filter.connect(env);
  env.connect(s.bus);
  const wetGain = ctx.createGain();
  wetGain.gain.value = wet;
  env.connect(wetGain);
  wetGain.connect(s.reverb);
}

function pluck(
  s: SynthContext,
  note: number,
  start: number,
  opts: { gain?: number; decay?: number; type?: OscillatorType; wet?: number; delay?: boolean } = {},
) {
  const { ctx } = s;
  const gain = opts.gain ?? 0.11;
  const decay = opts.decay ?? 1.7;
  const type = opts.type ?? 'sine';
  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, start);
  env.gain.linearRampToValueAtTime(gain, start + 0.012);
  env.gain.exponentialRampToValueAtTime(0.0001, start + decay);

  const osc = ctx.createOscillator();
  osc.type = type;
  osc.frequency.value = mtof(note);
  const osc2 = ctx.createOscillator();
  osc2.type = 'triangle';
  osc2.frequency.value = mtof(note) * 2.001;
  const g2 = ctx.createGain();
  g2.gain.setValueAtTime(gain * 0.24, start);
  g2.gain.exponentialRampToValueAtTime(0.0001, start + decay * 0.55);
  osc.connect(env);
  osc2.connect(g2);
  g2.connect(env);

  env.connect(s.bus);
  const wet = ctx.createGain();
  wet.gain.value = opts.wet ?? 0.45;
  env.connect(wet);
  wet.connect(s.reverb);
  if (opts.delay && s.delay) {
    const send = ctx.createGain();
    send.gain.value = 0.4;
    env.connect(send);
    send.connect(s.delay);
  }
  osc.start(start);
  osc2.start(start);
  osc.stop(start + decay + 0.05);
  osc2.stop(start + decay + 0.05);
}

function subBass(
  s: SynthContext,
  note: number,
  start: number,
  duration: number,
  gain = 0.2,
  type: OscillatorType = 'sine',
) {
  const { ctx } = s;
  const osc = ctx.createOscillator();
  osc.type = type;
  osc.frequency.value = mtof(note);
  const env = ctx.createGain();
  env.gain.setValueAtTime(0, start);
  env.gain.linearRampToValueAtTime(gain, start + 0.04);
  env.gain.setValueAtTime(gain, Math.max(start + 0.04, start + duration - 0.12));
  env.gain.linearRampToValueAtTime(0, start + duration + 0.08);
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 260;
  osc.connect(lp);
  lp.connect(env);
  env.connect(s.bus);
  osc.start(start);
  osc.stop(start + duration + 0.12);
}

function pulsedBass(
  s: SynthContext,
  note: number,
  start: number,
  duration: number,
  gain = 0.15,
) {
  const { ctx } = s;
  const osc = ctx.createOscillator();
  osc.type = 'sawtooth';
  osc.frequency.value = mtof(note);
  const osc2 = ctx.createOscillator();
  osc2.type = 'square';
  osc2.frequency.value = mtof(note) * 0.5;
  const g2 = ctx.createGain();
  g2.gain.value = 0.4;
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.setValueAtTime(520, start);
  lp.frequency.exponentialRampToValueAtTime(170, start + duration);
  lp.Q.value = 2.2;
  const env = ctx.createGain();
  env.gain.setValueAtTime(0, start);
  env.gain.linearRampToValueAtTime(gain, start + 0.012);
  env.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  osc.connect(lp);
  osc2.connect(g2);
  g2.connect(lp);
  lp.connect(env);
  env.connect(s.bus);
  osc.start(start);
  osc2.start(start);
  osc.stop(start + duration + 0.04);
  osc2.stop(start + duration + 0.04);
}

function noiseBurst(
  s: SynthContext,
  start: number,
  opts: {
    duration: number;
    gain: number;
    filter: BiquadFilterType;
    freq: number;
    q?: number;
    dest?: AudioNode;
  },
) {
  const { ctx } = s;
  const src = ctx.createBufferSource();
  src.buffer = s.noise;
  src.loop = true;
  const filter = ctx.createBiquadFilter();
  filter.type = opts.filter;
  filter.frequency.value = opts.freq;
  filter.Q.value = opts.q ?? 0.8;
  const env = ctx.createGain();
  env.gain.setValueAtTime(opts.gain, start);
  env.gain.exponentialRampToValueAtTime(0.0001, start + opts.duration);
  src.connect(filter);
  filter.connect(env);
  env.connect(opts.dest ?? s.bus);
  src.start(start, s.seed() * 1.5);
  src.stop(start + opts.duration + 0.05);
}

function kick(s: SynthContext, start: number, gain = 0.34, low = 46) {
  const { ctx } = s;
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(low * 2.4, start);
  osc.frequency.exponentialRampToValueAtTime(low, start + 0.11);
  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, start);
  env.gain.linearRampToValueAtTime(gain, start + 0.005);
  env.gain.exponentialRampToValueAtTime(0.0001, start + 0.3);
  osc.connect(env);
  env.connect(s.bus);
  osc.start(start);
  osc.stop(start + 0.34);
}

function vinylCrackle(s: SynthContext, duration: number, gain = 0.022) {
  const { ctx } = s;
  const src = ctx.createBufferSource();
  src.buffer = s.noise;
  src.loop = true;
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 1800;
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 6500;
  const g = ctx.createGain();
  g.gain.value = gain;
  src.connect(hp);
  hp.connect(lp);
  lp.connect(g);
  g.connect(s.bus);
  src.start(0);
  src.stop(duration);
}

/* ------------------------------- moods ------------------------------- */

function buildCinematic(s: SynthContext, duration: number) {
  const chords = [
    { pad: [50, 57, 62, 65], bass: 38, notes: [62, 65, 69, 72, 74] }, // Dm
    { pad: [46, 53, 58, 62], bass: 34, notes: [58, 62, 65, 70, 74] }, // Bb
    { pad: [53, 57, 60, 65], bass: 41, notes: [60, 65, 69, 72, 77] }, // F
    { pad: [48, 55, 60, 64], bass: 36, notes: [60, 64, 67, 72, 76] }, // C
  ];
  const bar = 4;
  const count = Math.ceil(duration / bar) + 1;
  for (let i = 0; i < count; i++) {
    const start = i * bar;
    if (start >= duration - 1) break;
    const chord = chords[i % chords.length];
    pad(s, chord.pad, start, bar + 0.6, {
      gain: 0.075,
      cutoff: 880 + (i % 2) * 160,
      attack: 1.1,
      release: 1.8,
      wet: 0.6,
    });
    pad(s, [chord.pad[0] + 12, chord.pad[2] + 12], start + 0.15, bar, {
      gain: 0.03,
      cutoff: 1600,
      attack: 1.8,
      release: 2.2,
      type: 'triangle',
      detune: 4,
      wet: 0.7,
    });
    subBass(s, chord.bass, start, bar, 0.2);
    // Soft heartbeat
    kick(s, start, 0.22, 42);
    if (start + 2.0 < duration - 1) kick(s, start + 2.0, 0.12, 40);
    // Piano-like motif
    const motif: Array<[number, number]> = [
      [0.45, 3],
      [1.7, 1],
      [2.45, 4],
      [3.15, 2],
    ];
    motif.forEach(([offset, noteIdx], k) => {
      const t = start + offset + (s.seed() - 0.5) * 0.04;
      if (t > duration - 0.8) return;
      pluck(s, chord.notes[noteIdx % chord.notes.length], t, {
        gain: 0.095 - k * 0.012,
        decay: 2.1,
        type: 'sine',
        wet: 0.62,
      });
      if (k === 0 || k === 2) {
        pluck(s, chord.notes[(noteIdx + 2) % chord.notes.length] + 12, t + 0.12, {
          gain: 0.032,
          decay: 1.5,
          type: 'triangle',
          wet: 0.7,
        });
      }
    });
  }
}

function buildLofi(s: SynthContext, duration: number) {
  const chords = [
    { pad: [53, 57, 60, 64], bass: 41 }, // Fmaj7
    { pad: [52, 55, 59, 62], bass: 40 }, // Em7
    { pad: [50, 53, 57, 60], bass: 38 }, // Dm7
    { pad: [48, 52, 55, 59], bass: 36 }, // Cmaj7
  ];
  const bpm = 76;
  const beat = 60 / bpm;
  const bar = beat * 4;
  const count = Math.ceil(duration / bar) + 1;
  vinylCrackle(s, duration);
  for (let i = 0; i < count; i++) {
    const start = i * bar;
    if (start >= duration - 0.8) break;
    const chord = chords[i % chords.length];
    // Warm electric-piano style chord stabs
    const stabs: Array<[number, number]> = [
      [0.0, 0.9],
      [1.5 * beat, 0.55],
      [3 * beat + 0.08, 0.45],
    ];
    stabs.forEach(([offset, vel]) => {
      chord.pad.forEach((note, idx) => {
        pluck(s, note + 12, start + offset + idx * 0.018, {
          gain: 0.075 * vel,
          decay: 1.3,
          type: 'sine',
          wet: 0.35,
        });
      });
      // gentle upper sparkle
      pluck(s, chord.pad[3] + 12 + (i % 2 === 0 ? 0 : 2), start + offset + 0.08, {
        gain: 0.03 * vel,
        decay: 0.9,
        type: 'triangle',
        wet: 0.45,
      });
    });
    pad(s, chord.pad, start, bar + 0.1, {
      gain: 0.034,
      cutoff: 700,
      attack: 0.5,
      release: 0.9,
      wet: 0.4,
    });
    // Bass line: root + fifth pickup
    subBass(s, chord.bass, start, beat * 1.6, 0.2);
    if (start + beat * 2.5 < duration - 0.8) {
      subBass(s, chord.bass + 7, start + beat * 2.5, beat * 1.1, 0.14);
    }
    // Soft boom-bap drums
    kick(s, start, 0.42, 48);
    if (start + beat * 2.5 < duration - 0.7) kick(s, start + beat * 2.5, 0.32, 46);
    if (start + beat < duration - 0.6) {
      noiseBurst(s, start + beat, {
        duration: 0.16,
        gain: 0.12,
        filter: 'bandpass',
        freq: 1700,
        q: 1.4,
      });
    }
    if (start + beat * 3 < duration - 0.6) {
      noiseBurst(s, start + beat * 3, {
        duration: 0.14,
        gain: 0.1,
        filter: 'bandpass',
        freq: 1500,
        q: 1.4,
      });
    }
    for (let e = 0; e < 8; e++) {
      const t = start + e * beat * 0.5;
      if (t > duration - 0.5) break;
      noiseBurst(s, t, {
        duration: 0.045,
        gain: e % 2 === 0 ? 0.045 : 0.028,
        filter: 'highpass',
        freq: 6200,
      });
    }
  }
}

function buildSynthwave(s: SynthContext, duration: number) {
  const chords = [
    { pad: [57, 60, 64], bass: 33, arp: [69, 72, 76, 81, 76, 72] }, // Am
    { pad: [53, 57, 60], bass: 29, arp: [65, 69, 72, 77, 72, 69] }, // F
    { pad: [60, 64, 67], bass: 36, arp: [72, 76, 79, 84, 79, 76] }, // C
    { pad: [55, 59, 62], bass: 31, arp: [67, 71, 74, 79, 74, 71] }, // G
  ];
  const bpm = 104;
  const beat = 60 / bpm;
  const bar = beat * 4;
  const count = Math.ceil(duration / bar) + 1;
  for (let i = 0; i < count; i++) {
    const start = i * bar;
    if (start >= duration - 0.7) break;
    const chord = chords[i % chords.length];
    pad(s, chord.pad, start, bar + 0.05, {
      gain: 0.062,
      cutoff: 1250,
      attack: 0.25,
      release: 0.6,
      wet: 0.45,
    });
    pad(s, [chord.pad[0] + 12, chord.pad[2] + 12], start, bar, {
      gain: 0.028,
      cutoff: 2200,
      attack: 0.2,
      release: 0.5,
      type: 'sawtooth',
      detune: 9,
      wet: 0.55,
    });
    // 8th-note bass pulse
    for (let e = 0; e < 8; e++) {
      const t = start + e * beat * 0.5;
      if (t > duration - 0.5) break;
      pulsedBass(s, chord.bass, t, beat * 0.44, 0.15);
    }
    // 16th-note arpeggio
    for (let sx = 0; sx < 16; sx++) {
      const t = start + sx * beat * 0.25;
      if (t > duration - 0.6) break;
      const note = chord.arp[sx % chord.arp.length] + (sx % 8 === 7 ? 12 : 0);
      pluck(s, note, t, {
        gain: sx % 4 === 0 ? 0.075 : 0.052,
        decay: 0.34,
        type: 'sawtooth',
        wet: 0.32,
        delay: true,
      });
    }
    // Drums
    for (let b = 0; b < 4; b++) {
      const t = start + b * beat;
      if (t > duration - 0.5) break;
      kick(s, t, b % 2 === 0 ? 0.38 : 0.3, 47);
      if (b === 1 || b === 3) {
        noiseBurst(s, t, { duration: 0.22, gain: 0.16, filter: 'bandpass', freq: 1900, q: 0.9 });
        kick(s, t, 0.12, 72);
      }
    }
    for (let e = 0; e < 8; e++) {
      const t = start + e * beat * 0.5;
      if (t > duration - 0.5) break;
      noiseBurst(s, t, {
        duration: 0.04,
        gain: e % 2 === 0 ? 0.04 : 0.055,
        filter: 'highpass',
        freq: 7000,
      });
    }
  }
}

function buildAmbient(s: SynthContext, duration: number) {
  const chords = [
    [50, 57, 62, 65],
    [46, 53, 58, 62],
    [41, 48, 53, 57],
    [48, 55, 60, 64],
  ];
  const span = 6;
  const count = Math.ceil(duration / span) + 1;
  for (let i = 0; i < count; i++) {
    const start = i * span;
    if (start >= duration - 1) break;
    const chord = chords[i % chords.length];
    pad(s, chord, start, span + 1.2, {
      gain: 0.07,
      cutoff: 780,
      attack: 2.4,
      release: 3,
      type: 'triangle',
      detune: 5,
      wet: 0.8,
    });
    pad(s, [chord[0] + 12, chord[1] + 12, chord[3] + 12], start + 0.8, span + 0.5, {
      gain: 0.03,
      cutoff: 1500,
      attack: 3,
      release: 3.4,
      type: 'sine',
      detune: 3,
      wet: 0.9,
    });
    subBass(s, chord[0] - 12, start + 0.4, span + 1.2, 0.14);
    // Glassy bells drifting in and out
    const bells = 3 + Math.floor(s.seed() * 2);
    for (let b = 0; b < bells; b++) {
      const t = start + 0.8 + s.seed() * (span - 1.2);
      const note = chord[Math.floor(s.seed() * chord.length)] + 24;
      if (t < duration - 0.8) {
        pluck(s, note, t, {
          gain: 0.036 + s.seed() * 0.02,
          decay: 2.8,
          type: 'sine',
          wet: 0.92,
        });
      }
    }
  }
}

const musicCache = new Map<string, AudioBuffer>();

/** Renders an original, royalty-free background track entirely on-device. */
export async function renderMusic(
  mood: MusicMood,
  duration: number,
  sampleRate = 48_000,
  seed = 1337,
): Promise<AudioBuffer | null> {
  const safeDuration = Math.max(2, duration);
  const key = `${mood}|${safeDuration.toFixed(2)}|${sampleRate}|${seed}`;
  const cached = musicCache.get(key);
  if (cached) return cached;
  const length = Math.ceil(safeDuration * sampleRate);
  const OfflineCtx: typeof OfflineAudioContext | undefined =
    window.OfflineAudioContext ??
    (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;
  if (!OfflineCtx) return null;
  const ctx = new OfflineCtx(2, length, sampleRate);
  const synth = setupGraph(ctx, mood, safeDuration, seed);
  if (mood === 'cinematic') buildCinematic(synth, safeDuration);
  else if (mood === 'lofi') buildLofi(synth, safeDuration);
  else if (mood === 'synthwave') buildSynthwave(synth, safeDuration);
  else buildAmbient(synth, safeDuration);
  const buffer = await ctx.startRendering();
  if (musicCache.size >= 6) {
    const oldest = musicCache.keys().next().value;
    if (oldest) musicCache.delete(oldest);
  }
  musicCache.set(key, buffer);
  return buffer;
}
