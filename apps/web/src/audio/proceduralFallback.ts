// Tiny synth bank used when R2 audio is absent, 404s or is still loading.
import { AudioCueId as C } from '@frontier/protocol';

/** A continuous loop (ambience or music) already connected to its destination. */
export interface Bed {
  setRate(rate: number): void;
  stop(): void;
}

// cue -> [toneHz (0 = noise), durSec, lowpassHz, gain, brown (1) / pink (0)]
const T: Record<number, readonly number[]> = {
  [C.UiHoverTick]: [2400, 0.04, 6000, 0.2, 0],
  [C.UiPreviewWarnHum]: [110, 0.35, 900, 0.3, 0],
  [C.UiCommitDetent]: [700, 0.09, 3000, 0.35, 0],
  [C.UiUndoWhoosh]: [0, 0.3, 2500, 0.3, 0],
  [C.UiFloorChime]: [1320, 0.6, 5000, 0.25, 0],
  [C.UiCrisisPinPing]: [1760, 0.5, 7000, 0.3, 0],
  [C.BuildPlace]: [0, 0.18, 1200, 0.6, 1],
  [C.BuildSell]: [0, 0.22, 2200, 0.4, 0],
  [C.BreakerThrow]: [0, 0.12, 800, 0.7, 1],
  [C.CanaryEnvelope]: [0, 0.2, 4000, 0.25, 0],
  [C.StaffChatterCalm]: [0, 1.2, 900, 0.2, 1],
  [C.StaffChatterStressed]: [0, 1.0, 1400, 0.25, 1],
  [C.StaffChatterHyped]: [0, 0.9, 1800, 0.25, 0],
  [C.EspressoSteam]: [0, 0.9, 6000, 0.2, 0],
  [C.WhiteboardMarker]: [0, 0.35, 3500, 0.15, 0],
  [C.RackOverheatAlert]: [880, 0.8, 4000, 0.35, 0],
  [C.PowerOutageAlarm]: [440, 1.0, 3000, 0.4, 0],
  [C.SafetyBreachAlert]: [660, 0.9, 3500, 0.4, 0],
  [C.BoardCoupSwell]: [98, 2.0, 1200, 0.45, 0],
  [C.BreakthroughChime]: [1046, 1.2, 8000, 0.35, 0],
  [C.ShipReleaseFanfare]: [523, 1.5, 6000, 0.4, 0],
};
const DEFAULT_TONE = [0, 0.15, 2000, 0.3, 0] as const;

const noiseCache = new WeakMap<BaseAudioContext, AudioBuffer[]>();

/** 4 s looping pink [0] / brown [1] noise at the context's own sample rate (never a hardcoded 44100). */
export function noiseBuffer(ctx: BaseAudioContext, brown: number): AudioBuffer {
  let pair = noiseCache.get(ctx);
  if (!pair) {
    const n = Math.floor(ctx.sampleRate * 4);
    const pink = ctx.createBuffer(1, n, ctx.sampleRate);
    const br = ctx.createBuffer(1, n, ctx.sampleRate);
    const p = pink.getChannelData(0);
    const b = br.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, last = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + w * 0.099046;
      b1 = 0.963 * b1 + w * 0.2965164;
      b2 = 0.57 * b2 + w * 1.0526913;
      p[i] = (b0 + b1 + b2 + w * 0.1848) * 0.2;
      last = (last + 0.02 * w) / 1.02;
      b[i] = last * 3.5;
    }
    pair = [pink, br];
    noiseCache.set(ctx, pair);
  }
  return pair[brown ? 1 : 0]!;
}

export interface FallbackVoice {
  src: AudioScheduledSourceNode;
  out: AudioNode;
  nodes: AudioNode[];
}

/** Builds (and starts) one enveloped one-shot with ±6.5% pitch jitter. Caller connects `out`. */
export function buildFallbackCue(ctx: BaseAudioContext, cueId: number, level: number, rate: number): FallbackVoice {
  const [hz, dur, cut, g, brown] = T[cueId] ?? DEFAULT_TONE;
  const jitter = 1 + (Math.random() * 2 - 1) * 0.065;
  const t0 = ctx.currentTime;
  let src: AudioScheduledSourceNode;
  if (hz! > 0) {
    const o = ctx.createOscillator();
    o.type = hz! < 200 ? 'sawtooth' : 'triangle';
    o.frequency.value = hz! * jitter * rate;
    src = o;
  } else {
    const b = ctx.createBufferSource();
    b.buffer = noiseBuffer(ctx, brown!);
    b.loop = true;
    b.playbackRate.value = jitter * rate;
    src = b;
  }
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = cut! * rate;
  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, t0);
  env.gain.exponentialRampToValueAtTime(Math.max(0.0002, g! * level), t0 + 0.008);
  env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur!);
  src.connect(lp);
  lp.connect(env);
  if (hz! > 0) src.start(t0);
  else (src as AudioBufferSourceNode).start(t0, Math.random() * 3);
  src.stop(t0 + dur! + 0.02);
  return { src, out: env, nodes: [lp, env] };
}

/** Looping filtered noise bed, optionally with a soft drone (music fallback). Connects to `dest`. */
export function createFallbackBed(
  ctx: BaseAudioContext,
  dest: AudioNode,
  brown: number,
  cutoffHz: number,
  level: number,
  droneHz = 0,
): Bed {
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer(ctx, brown);
  src.loop = true;
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = cutoffHz;
  const g = ctx.createGain();
  g.gain.value = level;
  src.connect(lp);
  lp.connect(g);
  g.connect(dest);
  src.start(ctx.currentTime, Math.random() * 3);
  let osc: OscillatorNode | null = null;
  if (droneHz > 0) {
    osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = droneHz;
    osc.connect(g);
    osc.start();
  }
  return {
    setRate(r) {
      src.playbackRate.value = r;
      if (osc) osc.frequency.value = droneHz * r;
    },
    stop() {
      try {
        src.stop();
        osc?.stop();
      } catch {
        /* already stopped */
      }
      src.disconnect();
      osc?.disconnect();
      lp.disconnect();
      g.disconnect();
    },
  };
}
