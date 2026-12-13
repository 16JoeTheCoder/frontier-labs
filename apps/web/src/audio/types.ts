// ============================================================================
// FRONTIER AI LAB 3.0 — HANDOFF 4 AUDIO CONTRACT (apps/web/src/audio/types.ts)
// Frozen by Lead in Phase 0. Raw Web Audio only: ZERO three / howler / tone
// imports, ZERO fetches before unlock() (Boot Audio === 0 B).
// Append-only: never rename existing exports.
// ============================================================================

import type {
  AudioCueId,
  AudioCueRingView,
  AudioTelemetryFrame,
  FloorId,
  MusicMood,
} from '@frontier/protocol';
import type { CameraAudioState } from '../shell/types.js';

export type AudioCodec = 'webm' | 'm4a';

export type AudioContextStateExt =
  | 'uninitialized'
  | 'suspended'
  | 'running'
  | 'interrupted'
  | 'closed';

/** Linear gains 0..1 per bus; `muted` silences master without losing levels. */
export interface AudioBusVolumes {
  master: number;
  music: number;
  ambience: number;
  sfx: number;
  ui: number;
  chatter: number;
  muted: boolean;
}

export interface AudioSpriteRegion {
  startSec: number;
  durationSec: number;
  gain?: number;
  pitchJitter?: number;
}

export type AudioSpriteManifest = Record<string, AudioSpriteRegion>;

/** One-shot voice. `onEnded` MUST fire exactly once after nodes disconnect (slot release). */
export interface VoiceHandle {
  id: string;
  /** 0 = crisis/stinger (highest), 1 = foley/UI, 2 = chatter (lowest). */
  priority: number;
  startedAt: number;
  stop(): void;
  onEnded(cb: () => void): void;
}

/** Voice priority classes used by the one-shot pool (lower number wins). */
export const VoicePriority = {
  Critical: 0,
  Foley: 1,
  Chatter: 2,
} as const;
export type VoicePriorityLevel = (typeof VoicePriority)[keyof typeof VoicePriority];

/** The 10 `audio` keys in packages/frontier-protocol/src/asset-manifest.json. */
export type AudioManifestKey =
  | 'sfx_core_pack'
  | 'chatter_sprite'
  | 'ambience_b1_vault'
  | 'ambience_f1_office'
  | 'ambience_f2_boardroom'
  | 'music_calm_build'
  | 'music_training_flow'
  | 'music_crunch_pulse'
  | 'music_crisis_tension'
  | 'music_breakthrough_stinger';

/** The 8 SFX_* anchors in scene/generated/sfxSockets.json (mirrors scene SfxSocketId). */
export type SfxAnchorId =
  | 'SFX_RackHum'
  | 'SFX_CoolantPump'
  | 'SFX_KeyClack'
  | 'SFX_EspressoSteam'
  | 'SFX_HuddleMurmur'
  | 'SFX_MarkerWrite'
  | 'SFX_CityAmbient'
  | 'SFX_FootstepRoot';

/**
 * Three-free structural view of scene's SpatialEmitterRegistry
 * (SceneRoot.getSpatialEmitterRegistry()). Audio never imports scene/**.
 */
export interface SpatialEmitterSource {
  getEmittersForAnchor(anchorId: SfxAnchorId): readonly { readonly entityId: string }[];
  /** Writes world XYZ into outXYZ[offsetIndex..+2]; zero allocations. */
  sampleWorldPosition(
    anchorId: SfxAnchorId,
    entityId: string,
    outXYZ: Float32Array,
    offsetIndex?: number,
  ): boolean;
}

/** Camera exposes no listener pose, so pan = clamp(worldX / halfWidth) and distance comes from zoom. */
export const SPATIAL_PAN_HALF_WIDTH_M = 12;
export const SPATIAL_PAN_CLAMP = 0.45;
export const SPATIAL_DISTANCE_GAIN_MIN = 0.3;
export const SPATIAL_DISTANCE_GAIN_MAX = 1.0;

export interface AudioEngineConfig {
  /** Absolute R2 public base (no trailing slash needed). '' = never fetch; procedural fallback only. */
  mediaBaseUrl: string;
  /** One-shot pool cap: QUALITY_TIERS[tier].maxAudioVoices (10 LOW / 12 HIGH). */
  maxVoices: number;
  initialVolumes: AudioBusVolumes;
  /** Injected in Node tests; default `new AudioContext({ latencyHint: 'interactive' })` inside unlock(). */
  createContext?: () => AudioContext;
  /** Injected in Node tests; default uses fetch(). Called only after unlock(). */
  fetchArrayBuffer?: (url: string) => Promise<ArrayBuffer>;
  /** Injected in Node tests (no canPlayType); default probes HTMLAudioElement. */
  forceCodec?: AudioCodec;
  /** Monotonic ms clock for cooldowns; default performance.now(). */
  now?: () => number;
}

export interface AudioDebugSnapshot {
  state: 'locked' | 'running' | 'suspended';
  ctxState: AudioContextStateExt;
  codec: AudioCodec;
  muted: boolean;
  activeVoices: number;
  maxVoices: number;
  activeMood: MusicMood;
  activeFloor: FloorId;
  cutawayOccluded: boolean;
  loadedPacks: string[];
  failedUrls: string[];
  fallbackSynthActive: boolean;
  totalCuesPlayed: number;
}

export type AudioSimSpeed = AudioTelemetryFrame['simSpeed'];

export interface AudioEngineController {
  /** Call from a user gesture. Lazily builds the context; resume() raced against 250 ms. Idempotent. */
  unlock(): Promise<void>;
  /** Per-frame, zero allocations. No-op while locked. */
  updateFrame(
    telemetry: Readonly<AudioTelemetryFrame>,
    camera: Readonly<CameraAudioState> | null,
    simSpeed: AudioSimSpeed,
    dtSec: number,
  ): void;
  /** Plays every cue in ring[0..count). Safe every frame; no-op while locked. */
  drainCueRing(ring: Readonly<AudioCueRingView>, emitters?: SpatialEmitterSource | null): void;
  /** HUD click / hotkey feedback. riskLevel01 > 0.5 may swap commit for warn hum. */
  triggerUiCue(cueId: AudioCueId, riskLevel01?: number): void;
  setVolumes(volumes: Readonly<AudioBusVolumes>): void;
  /** Returns the new muted state. */
  toggleMute(): boolean;
  setVisibilityPaused(paused: boolean): void;
  getDebugSnapshot(): AudioDebugSnapshot;
  dispose(): void;
}

export type CreateAudioEngine = (config: AudioEngineConfig) => AudioEngineController;
