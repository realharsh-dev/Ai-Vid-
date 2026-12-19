import { dataUrlToArrayBuffer } from './utils';

export function createLiveAudioContext(): AudioContext {
  const Ctor: typeof AudioContext =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  try {
    return new Ctor({ sampleRate: 48_000, latencyHint: 'interactive' });
  } catch {
    return new Ctor();
  }
}

export async function decodeDataUrl(
  ctx: BaseAudioContext,
  dataUrl: string,
): Promise<AudioBuffer> {
  const raw = dataUrlToArrayBuffer(dataUrl);
  // decodeAudioData detaches the buffer, so pass a copy.
  const copy = raw.slice(0);
  return await ctx.decodeAudioData(copy);
}

export interface MixChain {
  /** Connect per-source gains here. */
  voiceInput: GainNode;
  musicInput: GainNode;
  master: GainNode;
  compressor: DynamicsCompressorNode;
}

/**
 * Shared narration + music mix bus. Keeps peaks under control and allows
 * live volume adjustments while previewing.
 */
export function createMixChain(
  ctx: BaseAudioContext,
  output: AudioNode,
  settings: { voiceVolume: number; musicVolume: number },
): MixChain {
  const voiceInput = ctx.createGain();
  voiceInput.gain.value = 0.96 * settings.voiceVolume;

  const musicInput = ctx.createGain();
  musicInput.gain.value = 1.15 * settings.musicVolume;

  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -14;
  compressor.knee.value = 18;
  compressor.ratio.value = 3;
  compressor.attack.value = 0.006;
  compressor.release.value = 0.24;

  const master = ctx.createGain();
  master.gain.value = 1;

  voiceInput.connect(compressor);
  musicInput.connect(compressor);
  compressor.connect(master);
  master.connect(output);
  return { voiceInput, musicInput, master, compressor };
}
