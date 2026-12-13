import { describe, expect, it, vi } from 'vitest';
import { AudioCueId as C, MusicMood } from '@frontier/protocol';
import type { AudioCueRingView, AudioTelemetryFrame } from '@frontier/protocol';
import { AudioEngine, UNLOCK_TIMEOUT_MS } from './AudioEngine.js';
import type { AudioBusVolumes, AudioEngineConfig, AudioSimSpeed, SpatialEmitterSource } from './types.js';

// ---------- minimal DOM-free Web Audio fake ----------
class P {
  constructor(public value = 1) {}
  setTargetAtTime(v: number) { this.value = v; return this; }
  setValueAtTime(v: number) { this.value = v; return this; }
  exponentialRampToValueAtTime(v: number) { this.value = v; return this; }
  linearRampToValueAtTime(v: number) { this.value = v; return this; }
  cancelScheduledValues() { return this; }
}
class N {
  connected = new Set<unknown>();
  connect<T>(n: T): T { this.connected.add(n); return n; }
  disconnect() { this.connected.clear(); }
}
class Src extends N {
  onended: (() => void) | null = null;
  buffer: unknown = null;
  loop = false;
  type = '';
  playbackRate = new P(1);
  frequency = new P(440);
  stopped = false;
  start() {}
  stop() { this.stopped = true; }
  end() { this.onended?.(); }
}
class FakeCtx {
  state = 'suspended';
  currentTime = 0;
  sampleRate = 8000;
  destination = new N();
  sources: Src[] = [];
  gains: (N & { gain: P })[] = [];
  panners: (N & { pan: P })[] = [];
  compressor: N | null = null;
  constructor(private hangResume = false) {}
  createGain() { const g = Object.assign(new N(), { gain: new P(1) }); this.gains.push(g); return g; }
  createBiquadFilter() { return Object.assign(new N(), { type: '', frequency: new P(350) }); }
  createStereoPanner() { const p = Object.assign(new N(), { pan: new P(0) }); this.panners.push(p); return p; }
  createDynamicsCompressor() {
    return (this.compressor = Object.assign(new N(), {
      threshold: new P(), knee: new P(), ratio: new P(), attack: new P(), release: new P(),
    }));
  }
  createBufferSource() { const s = new Src(); this.sources.push(s); return s; }
  createOscillator() { return this.createBufferSource(); }
  createBuffer(_c: number, n: number, sr: number) { const d = new Float32Array(n); return { duration: n / sr, getChannelData: () => d }; }
  decodeAudioData() { return Promise.resolve(this.createBuffer(1, this.sampleRate * 30, this.sampleRate)); }
  resume() {
    if (this.hangResume) return new Promise<void>(() => {}); // soundcard-less VM
    this.state = 'running';
    return Promise.resolve();
  }
  suspend() { this.state = 'suspended'; return Promise.resolve(); }
  close() { this.state = 'closed'; return Promise.resolve(); }
  master() { return this.gains.find((g) => g.connected.has(this.compressor))!; }
}

const VOL: AudioBusVolumes = { master: 0.8, music: 0.6, ambience: 0.7, sfx: 0.9, ui: 0.5, chatter: 0.4, muted: false };

function setup(over: Partial<AudioEngineConfig> & { hang?: boolean } = {}) {
  const ctx = new FakeCtx(over.hang);
  let clock = 1000;
  const fetchArrayBuffer = vi.fn(async () => new ArrayBuffer(8));
  const createContext = vi.fn(() => ctx as unknown as AudioContext);
  const engine = new AudioEngine({
    mediaBaseUrl: '',
    maxVoices: 12,
    initialVolumes: VOL,
    createContext,
    fetchArrayBuffer,
    forceCodec: 'webm',
    now: () => clock,
    ...over,
  });
  return { ctx, engine, createContext, fetchArrayBuffer, tick: (ms: number) => (clock += ms) };
}

function ring(cues: [number, number?, number?][]): AudioCueRingView {
  const r = { count: cues.length, cueIds: new Uint16Array(32), floors: new Uint8Array(32), intensities: new Uint8Array(32) };
  cues.forEach(([id, floor = 255, inten = 200], i) => {
    r.cueIds[i] = id;
    r.floors[i] = floor;
    r.intensities[i] = inten;
  });
  return r;
}

const telemetry = (simSpeed: AudioSimSpeed, mood = MusicMood.CalmBuild): AudioTelemetryFrame => ({
  simSpeed, mood, tensionLevel: 0, rackHeatAvg01: 0.5, activeResearchers: 4, activeFloor: 'F1', isCutawayView: false,
});
const frame = (e: AudioEngine, s: AudioSimSpeed, dt = 0.016, mood = MusicMood.CalmBuild) =>
  e.updateFrame(telemetry(s, mood), { activeFloor: 'F1', floorBlendWeights: [0, 1, 0], zoomNormalized01: 0, isCutawayView: false } as never, s, dt);

describe('AudioEngine', () => {
  it('stays locked with zero fetches until unlock, and unlock never hangs past 250 ms', async () => {
    const { engine, createContext, fetchArrayBuffer } = setup({ mediaBaseUrl: 'https://r2.test/', hang: true });
    expect(engine.getDebugSnapshot().state).toBe('locked');
    expect(engine.getDebugSnapshot().ctxState).toBe('uninitialized');
    engine.drainCueRing(ring([[C.BuildPlace]]));
    expect(createContext).not.toHaveBeenCalled();
    expect(fetchArrayBuffer).not.toHaveBeenCalled();

    const t0 = Date.now();
    await engine.unlock();
    const elapsed = Date.now() - t0;
    expect(elapsed).toBeGreaterThanOrEqual(UNLOCK_TIMEOUT_MS - 20);
    expect(elapsed).toBeLessThan(1000);
    expect(createContext).toHaveBeenCalledTimes(1);
    expect(fetchArrayBuffer).toHaveBeenCalledWith('https://r2.test/audio/tier1/sfx_core_pack.v1.webm');
    expect(engine.getDebugSnapshot().state).toBe('suspended');

    const ok = setup();
    await ok.engine.unlock();
    await ok.engine.unlock(); // idempotent
    expect(ok.createContext).toHaveBeenCalledTimes(1);
    expect(ok.engine.getDebugSnapshot().state).toBe('running');
    expect(ok.engine.getDebugSnapshot().fallbackSynthActive).toBe(true);
  });

  it('caps one-shots at maxVoices, steals lowest-priority oldest, releases on end, never evicts beds', async () => {
    const { engine, ctx, tick } = setup({ maxVoices: 3 });
    await engine.unlock();
    frame(engine, 1);
    const beds = ctx.sources.slice();
    expect(beds.length).toBeGreaterThanOrEqual(4); // 3 ambience floors + music

    engine.drainCueRing(ring([[C.BuildPlace]]));
    const first = ctx.sources[ctx.sources.length - 1]!;
    tick(10);
    engine.drainCueRing(ring([[C.BuildSell], [C.EspressoSteam]]));
    expect(engine.getDebugSnapshot().activeVoices).toBe(3);

    engine.drainCueRing(ring([[C.StaffChatterCalm]])); // chatter cannot steal foley
    expect(engine.getDebugSnapshot().activeVoices).toBe(3);
    expect(engine.getDebugSnapshot().totalCuesPlayed).toBe(3);

    engine.drainCueRing(ring([[C.RackOverheatAlert]])); // critical steals the oldest foley
    expect(first.stopped).toBe(true);
    expect(engine.getDebugSnapshot().activeVoices).toBe(3);

    ctx.sources[ctx.sources.length - 1]!.end(); // natural end releases the slot
    expect(engine.getDebugSnapshot().activeVoices).toBe(2);
    expect(beds.every((s) => !s.stopped)).toBe(true);
  });

  it('applies 4x cooldowns, 0x chatter hush and 0.25x tape-pitch drop', async () => {
    const { engine, ctx, tick } = setup();
    await engine.unlock();
    frame(engine, 4);
    engine.drainCueRing(ring([[C.BuildPlace], [C.BuildPlace], [C.StaffChatterCalm], [C.StaffChatterHyped]]));
    expect(engine.getDebugSnapshot().totalCuesPlayed).toBe(2); // one foley, one chatter
    tick(200);
    engine.drainCueRing(ring([[C.BuildPlace]]));
    expect(engine.getDebugSnapshot().totalCuesPlayed).toBe(3);

    frame(engine, 0);
    tick(5000);
    engine.drainCueRing(ring([[C.StaffChatterStressed]]));
    expect(engine.getDebugSnapshot().totalCuesPlayed).toBe(3);

    for (let i = 0; i < 20; i++) frame(engine, 0.25, 0.1);
    engine.drainCueRing(ring([[C.BreakerThrow]]));
    const src = ctx.sources[ctx.sources.length - 1]!;
    expect(src.playbackRate.value).toBeLessThan(0.9);
  });

  it('drains the cue ring once, counts cues and pans spatial cues within ±0.45', async () => {
    const { engine, ctx } = setup();
    await engine.unlock();
    frame(engine, 1);
    const emitters: SpatialEmitterSource = {
      getEmittersForAnchor: () => [{ entityId: 'rack-1' }],
      sampleWorldPosition: (_a, _e, out, o = 0) => ((out[o] = 30), true),
    };
    const r = ring([[C.EspressoSteam, 1], [C.None], [C.UiHoverTick], [C.RackOverheatAlert, 0]]);
    engine.drainCueRing(r, emitters);
    expect(engine.getDebugSnapshot().totalCuesPlayed).toBe(3);
    engine.drainCueRing(r, emitters); // same snapshot handed over twice
    expect(engine.getDebugSnapshot().totalCuesPlayed).toBe(3);
    engine.drainCueRing(ring([[C.WhiteboardMarker, 1]]), emitters);
    expect(engine.getDebugSnapshot().totalCuesPlayed).toBe(4);
    expect(ctx.panners.length).toBeGreaterThan(0);
    expect(ctx.panners.every((p) => Math.abs(p.pan.value) <= 0.45)).toBe(true);
    engine.triggerUiCue(C.UiCommitDetent, 0.9);
    expect(engine.getDebugSnapshot().totalCuesPlayed).toBe(5);
  });

  it('ramps volumes, mute and visibility pause cleanly', async () => {
    const { engine, ctx } = setup();
    await engine.unlock();
    expect(ctx.master().gain.value).toBeCloseTo(0.8);
    engine.setVolumes({ ...VOL, master: 0.5 });
    expect(ctx.master().gain.value).toBeCloseTo(0.5);
    expect(engine.toggleMute()).toBe(true);
    expect(ctx.master().gain.value).toBe(0);
    expect(engine.getDebugSnapshot().muted).toBe(true);
    expect(engine.toggleMute()).toBe(false);
    expect(ctx.master().gain.value).toBeCloseTo(0.5);

    engine.setVisibilityPaused(true);
    expect(ctx.master().gain.value).toBe(0);
    await new Promise((r) => setTimeout(r, 200));
    expect(engine.getDebugSnapshot().state).toBe('suspended');
    engine.setVisibilityPaused(false);
    await Promise.resolve();
    expect(engine.getDebugSnapshot().state).toBe('running');
    expect(ctx.master().gain.value).toBeCloseTo(0.5);

    engine.dispose();
    expect(ctx.state).toBe('closed');
    expect(engine.getDebugSnapshot().state).toBe('locked');
  });
});
