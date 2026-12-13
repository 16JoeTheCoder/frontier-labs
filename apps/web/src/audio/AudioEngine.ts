// Raw Web Audio engine: Master -> {Music, Ambience, SFX, UI, Chatter} + soft limiter.
// Nothing is created or fetched before unlock() (Boot Audio === 0 B).
import { AudioCueId as C, MusicMood } from '@frontier/protocol';
import type { AudioCueRingView, AudioTelemetryFrame, FloorId } from '@frontier/protocol';
import type { CameraAudioState } from '../shell/types.js';
import { AdaptiveMusic, DUCK_GAIN } from './adaptiveMusic.js';
import { AudioAssets, CHATTER_SPRITE, SFX_SPRITE, detectCodec } from './codecAndManifest.js';
import { buildFallbackCue, createFallbackBed } from './proceduralFallback.js';
import type { Bed } from './proceduralFallback.js';
import { SpatialFloorMixer, spatialOut } from './spatialFloorMixer.js';
import { SpeedGate, VoicePool, createVoice, targetTapeRate } from './voicePool.js';
import { VoicePriority } from './types.js';
import type {
  AudioBusVolumes,
  AudioContextStateExt,
  AudioDebugSnapshot,
  AudioEngineConfig,
  AudioEngineController,
  AudioManifestKey,
  AudioSimSpeed,
  AudioSpriteRegion,
  SpatialEmitterSource,
} from './types.js';

export const UNLOCK_TIMEOUT_MS = 250;
const RAMP_TC = 0.03;
const FLOOR_INDEX: Record<string, number> = { B1: 0, F1: 1, F2: 2 };
// ambience fallback [brown, lowpassHz, level] per floor; music drone root per mood
const AMB_FALLBACK = [[1, 500, 0.5], [0, 2500, 0.18], [1, 1200, 0.2]] as const;
const MOOD_DRONE_HZ = [110, 123.5, 98, 55, 130.8] as const;

type BusName = 'music' | 'ambience' | 'sfx' | 'ui' | 'chatter';
const BUSES: readonly BusName[] = ['music', 'ambience', 'sfx', 'ui', 'chatter'];

function cuePriority(id: number): number {
  if (id >= 30) return VoicePriority.Critical;
  if (id >= C.StaffChatterCalm && id <= C.StaffChatterHyped) return VoicePriority.Chatter;
  return VoicePriority.Foley;
}
function cueBus(id: number): BusName {
  if (id >= 1 && id <= 6) return 'ui';
  return id >= C.StaffChatterCalm && id <= C.StaffChatterHyped ? 'chatter' : 'sfx';
}

function raceTimeout(p: Promise<unknown>, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const id = setTimeout(resolve, ms);
    p.then(
      () => (clearTimeout(id), resolve()),
      () => (clearTimeout(id), resolve()),
    );
  });
}

export class AudioEngine implements AudioEngineController {
  private ctx: AudioContext | null = null;
  private readonly assets: AudioAssets;
  private readonly pool: VoicePool;
  private readonly gate = new SpeedGate();
  private readonly now: () => number;
  private volumes: AudioBusVolumes;
  private master: GainNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private readonly bus = {} as Record<BusName, GainNode>;
  private ambDuck: GainNode | null = null;
  private chatDuck: GainNode | null = null;
  private mixer: SpatialFloorMixer | null = null;
  private music: AdaptiveMusic | null = null;
  private unlocking: Promise<void> | null = null;
  private started = false;
  private disposed = false;
  private visibilityPaused = false;
  private suspendTimer: ReturnType<typeof setTimeout> | null = null;
  private simSpeed: AudioSimSpeed = 1;
  private tapeRate = 1;
  private zoom = 0;
  private activeFloor: FloorId = 'F1';
  private duckUntil = 0;
  private lastDuck = -1;
  private lastChat = -1;
  private lastResumeTry = 0;
  private totalCuesPlayed = 0;
  private readonly floorWeights = new Float32Array(3);
  private lastRing: AudioCueRingView | null = null;
  private lastRingCount = -1;
  private lastRingHash = -1;

  constructor(private readonly config: AudioEngineConfig) {
    this.now = config.now ?? (() => performance.now());
    this.volumes = { ...config.initialVolumes };
    this.pool = new VoicePool(config.maxVoices);
    const fetchAB =
      config.fetchArrayBuffer ??
      ((url: string) =>
        fetch(url).then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.arrayBuffer();
        }));
    this.assets = new AudioAssets(config.mediaBaseUrl, detectCodec(config.forceCodec), fetchAB);
  }

  unlock(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    if (!this.unlocking) {
      this.unlocking = this.doUnlock().finally(() => (this.unlocking = null));
    }
    return this.unlocking;
  }

  private async doUnlock(): Promise<void> {
    if (!this.ctx) this.build();
    const ctx = this.ctx!;
    if (ctx.state !== 'running') await raceTimeout(ctx.resume(), UNLOCK_TIMEOUT_MS);
    if (!this.started && !this.disposed) {
      this.started = true;
      void this.assets.loadBuffer(ctx, 'sfx_core_pack');
      void this.assets.loadBuffer(ctx, 'chatter_sprite');
      this.mixer!.start(this.openBed);
      this.music!.setMood(this.music!.mood, true);
    }
  }

  private build(): void {
    const ctx = (this.ctx = this.config.createContext
      ? this.config.createContext()
      : new AudioContext({ latencyHint: 'interactive' }));
    const limiter = (this.limiter = ctx.createDynamicsCompressor());
    limiter.threshold.value = -6;
    limiter.knee.value = 6;
    limiter.ratio.value = 4;
    limiter.attack.value = 0.005;
    limiter.release.value = 0.2;
    limiter.connect(ctx.destination);
    this.master = ctx.createGain();
    this.master.connect(limiter);
    for (const b of BUSES) {
      const g = ctx.createGain();
      g.connect(this.master);
      this.bus[b] = g;
    }
    this.ambDuck = ctx.createGain();
    this.ambDuck.connect(this.bus.ambience);
    this.chatDuck = ctx.createGain();
    this.chatDuck.connect(this.bus.chatter);
    this.mixer = new SpatialFloorMixer(ctx, this.ambDuck);
    this.music = new AdaptiveMusic(ctx, this.bus.music, this.openBed);
    this.applyVolumes(true);
  }

  private readonly openBed = (key: AudioManifestKey, dest: AudioNode, slot: number): Bed => {
    const ctx = this.ctx!;
    return this.assets.openBed(ctx, key, dest, (d) => {
      if (slot < 3) {
        const [brown, hz, lvl] = AMB_FALLBACK[slot]!;
        return createFallbackBed(ctx, d, brown, hz, lvl);
      }
      const mood = slot - 10;
      return createFallbackBed(ctx, d, 1, 400, 0.06, MOOD_DRONE_HZ[mood] ?? 110);
    });
  };

  updateFrame(
    telemetry: Readonly<AudioTelemetryFrame>,
    camera: Readonly<CameraAudioState> | null,
    simSpeed: AudioSimSpeed,
    dtSec: number,
  ): void {
    const ctx = this.ctx;
    if (!ctx || !this.started || this.disposed) return;
    const now = this.now();
    this.recover(ctx, now);
    this.simSpeed = simSpeed;
    const target = targetTapeRate(simSpeed);
    const k = Math.min(1, Math.max(0, dtSec) * 4);
    this.tapeRate += (target - this.tapeRate) * k;
    if (Math.abs(target - this.tapeRate) < 0.002) this.tapeRate = target;

    this.activeFloor = telemetry.activeFloor;
    let weights: ArrayLike<number>;
    if (camera) {
      weights = camera.floorBlendWeights;
      this.zoom = camera.zoomNormalized01;
    } else {
      const fi = FLOOR_INDEX[telemetry.activeFloor] ?? 1;
      for (let i = 0; i < 3; i++) this.floorWeights[i] = i === fi ? 1 : 0;
      weights = this.floorWeights;
    }
    const cutaway = camera ? camera.isCutawayView : telemetry.isCutawayView;
    this.mixer!.update(weights, this.zoom, cutaway, telemetry.rackHeatAvg01, this.tapeRate, simSpeed === 0 ? 0.55 : 1);
    this.music!.setMood(telemetry.mood);
    this.music!.update(dtSec, this.tapeRate);

    const mood = this.music!.mood;
    const duck =
      mood === MusicMood.CrisisTension || mood === MusicMood.BreakthroughTriumph || now < this.duckUntil
        ? DUCK_GAIN
        : 1;
    const t = ctx.currentTime;
    if (duck !== this.lastDuck) {
      this.lastDuck = duck;
      this.ambDuck!.gain.setTargetAtTime(duck, t, 0.25);
    }
    const chat = simSpeed === 0 ? 0 : duck;
    if (chat !== this.lastChat) {
      this.lastChat = chat;
      this.chatDuck!.gain.setTargetAtTime(chat, t, 0.25);
    }
  }

  /** Safari 'interrupted' (sleep, tab switch) or an unexpected suspend: retry resume at most 1/s. */
  private recover(ctx: AudioContext, now: number): void {
    const s = ctx.state as string;
    if (this.visibilityPaused || s === 'running' || s === 'closed') return;
    if (now - this.lastResumeTry < 1000) return;
    this.lastResumeTry = now;
    ctx.resume().catch(() => {});
  }

  drainCueRing(ring: Readonly<AudioCueRingView>, emitters?: SpatialEmitterSource | null): void {
    if (!this.ctx || !this.started || this.disposed) return;
    const n = Math.min(ring.count, ring.cueIds.length);
    let hash = n;
    for (let i = 0; i < n; i++) hash = (hash * 31 + ring.cueIds[i]! * 7 + ring.floors[i]! + ring.intensities[i]!) | 0;
    // Same ring object, same content: already played (caller may hand us the same snapshot twice).
    if (ring === this.lastRing && n === this.lastRingCount && hash === this.lastRingHash) return;
    this.lastRing = ring;
    this.lastRingCount = n;
    this.lastRingHash = hash;
    for (let i = 0; i < n; i++) {
      this.playCue(ring.cueIds[i]!, ring.floors[i]!, ring.intensities[i]! / 255, emitters);
    }
  }

  triggerUiCue(cueId: C, riskLevel01 = 0): void {
    if (!this.ctx || !this.started || this.disposed) return;
    const id = cueId === C.UiCommitDetent && riskLevel01 > 0.5 ? C.UiPreviewWarnHum : cueId;
    this.playCue(id, 255, 1, null);
  }

  private playCue(id: number, floorByte: number, intensity01: number, emitters?: SpatialEmitterSource | null): void {
    if (id === C.None) return;
    const ctx = this.ctx!;
    const priority = cuePriority(id);
    const now = this.now();
    if (!this.gate.allow(id, priority, this.simSpeed, now)) return;
    if (!this.pool.reserve(priority)) return;
    const busName = cueBus(id);
    const level = 0.35 + 0.65 * Math.max(0, Math.min(1, intensity01));
    const rate = this.tapeRate;

    const chatter = busName === 'chatter';
    const buf = this.assets.getBuffer(chatter ? 'chatter_sprite' : 'sfx_core_pack');
    const region: AudioSpriteRegion | undefined = (chatter ? CHATTER_SPRITE : SFX_SPRITE)[String(id)];
    let src: AudioScheduledSourceNode;
    let out: AudioNode;
    const nodes: AudioNode[] = [];
    if (buf && region && region.startSec + region.durationSec <= buf.duration + 0.01) {
      const b = ctx.createBufferSource();
      b.buffer = buf;
      const j = region.pitchJitter ?? 0;
      b.playbackRate.value = rate * (1 + (Math.random() * 2 - 1) * j);
      const g = ctx.createGain();
      g.gain.value = level * (region.gain ?? 1);
      b.connect(g);
      b.start(ctx.currentTime, region.startSec, region.durationSec);
      src = b;
      out = g;
      nodes.push(g);
    } else {
      this.assets.fallbackUsed = true;
      const v = buildFallbackCue(ctx, id, level, rate);
      src = v.src;
      out = v.out;
      nodes.push(...v.nodes);
    }

    this.mixer!.spatialize(id, floorByte, emitters, this.zoom);
    const dist = ctx.createGain();
    dist.gain.value = busName === 'ui' ? 1 : spatialOut.gain;
    out.connect(dist);
    nodes.push(dist);
    let tail: AudioNode = dist;
    if (spatialOut.pan !== 0 && busName !== 'ui' && ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = spatialOut.pan;
      dist.connect(p);
      nodes.push(p);
      tail = p;
    }
    tail.connect(chatter ? this.chatDuck! : this.bus[busName]);
    this.pool.add(createVoice(src, nodes, priority, now));
    this.totalCuesPlayed++;
    if (priority === VoicePriority.Critical) this.duckUntil = now + 3000;
  }

  setVolumes(volumes: Readonly<AudioBusVolumes>): void {
    this.volumes = { ...volumes };
    this.applyVolumes(false);
  }

  toggleMute(): boolean {
    this.volumes.muted = !this.volumes.muted;
    this.applyVolumes(false);
    return this.volumes.muted;
  }

  private applyVolumes(immediate: boolean): void {
    if (!this.ctx || !this.master) return;
    const t = this.ctx.currentTime;
    const v = this.volumes;
    const set = (p: AudioParam, x: number): void => {
      const val = Math.max(0, Math.min(1, x));
      if (immediate) p.value = val;
      else p.setTargetAtTime(val, t, RAMP_TC);
    };
    set(this.master.gain, v.muted || this.visibilityPaused ? 0 : v.master);
    for (const b of BUSES) set(this.bus[b].gain, v[b]);
  }

  setVisibilityPaused(paused: boolean): void {
    if (paused === this.visibilityPaused) return;
    this.visibilityPaused = paused;
    if (this.suspendTimer) clearTimeout(this.suspendTimer);
    this.suspendTimer = null;
    const ctx = this.ctx;
    if (!ctx || this.disposed) return;
    if (paused) {
      this.applyVolumes(false); // ramp master to 0, then suspend once the ramp has settled
      this.suspendTimer = setTimeout(() => {
        this.suspendTimer = null;
        if (this.visibilityPaused && ctx.state !== 'closed') ctx.suspend().catch(() => {});
      }, 150);
    } else {
      ctx.resume().catch(() => {});
      this.applyVolumes(false);
    }
  }

  getDebugSnapshot(): AudioDebugSnapshot {
    const ctx = this.ctx;
    const s = ctx ? (ctx.state as AudioContextStateExt) : 'uninitialized';
    return {
      state: !ctx || !this.started ? 'locked' : s === 'running' ? 'running' : 'suspended',
      ctxState: s,
      codec: this.assets.codec,
      muted: this.volumes.muted,
      activeVoices: this.pool.active.length,
      maxVoices: this.pool.maxVoices,
      activeMood: this.music?.mood ?? MusicMood.CalmBuild,
      activeFloor: this.activeFloor,
      cutawayOccluded: this.mixer?.cutawayOccluded ?? false,
      loadedPacks: [...this.assets.loaded],
      failedUrls: [...this.assets.failedUrls],
      fallbackSynthActive: this.assets.fallbackUsed,
      totalCuesPlayed: this.totalCuesPlayed,
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.suspendTimer) clearTimeout(this.suspendTimer);
    this.pool.stopAll();
    this.mixer?.dispose();
    this.music?.dispose();
    const ctx = this.ctx;
    this.ctx = null;
    if (ctx && ctx.state !== 'closed') ctx.close().catch(() => {});
  }
}

export const createAudioEngine = (config: AudioEngineConfig): AudioEngineController => new AudioEngine(config);
