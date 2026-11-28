// ============================================================================
// FRONTIER AI LAB 3.0 — @frontier/protocol BARREL EXPORTS
// Leaf package: ZERO DOM, Three.js, WebAudio, Node, or Cloudflare imports.
// ============================================================================

export * from './types.js';
export * from './glossary.js';

import rawAssetManifest from './asset-manifest.json' with { type: 'json' };

export type AssetTier = 'boot' | 'tier1_audio' | 'tier2_stream';
export type AudioBus = 'ambient' | 'foley' | 'chatter' | 'music';
export type AudioPlaybackMode = 'buffer_sprite' | 'media_element_stream';

export interface AssetBudgets {
  readonly coreJsMaxBrotliKB: number;
  readonly bootTotalMaxBrotliKB: number;
  readonly bootBlockingAudioKB: number;
  readonly all3FloorsMaxBrotliKB: number;
  readonly tier1AudioMaxKB: number;
  readonly maxAudioVoices: number;
}

export interface AssetBundleEntry {
  readonly path: string;
  readonly tier: 'boot' | 'tier2_stream';
  readonly maxBrotliKB: number;
}

export interface AssetModelFallback {
  readonly shape: 'box' | 'cylinder' | 'capsule';
  readonly dims: readonly [number, number, number];
  readonly color: string;
}

export interface AssetModelAnchors {
  readonly hit: readonly string[];
  readonly status: readonly string[];
  readonly anim: readonly string[];
  readonly sockets: readonly string[];
  readonly sfx: readonly string[];
}

export interface AssetModelEntry {
  readonly displayName: string;
  readonly bundle: string;
  readonly floor: 'B1' | 'F1' | 'F2' | 'SHARED';
  readonly maxTris: number;
  readonly fallback: AssetModelFallback;
  readonly anchors: AssetModelAnchors;
  readonly motionId: number;
}

export interface AssetAudioEntry {
  readonly tier: 'tier1_audio' | 'tier2_stream';
  readonly bus: AudioBus;
  readonly priority: 0 | 1 | 2 | 3;
  readonly webm: string;
  readonly m4a: string;
  readonly playback: AudioPlaybackMode;
}

export interface AssetManifest {
  readonly version: string;
  readonly gridUnitMeters: number;
  readonly floorHeightMeters: number;
  readonly budgets: AssetBudgets;
  readonly bundles: Readonly<Record<string, AssetBundleEntry>>;
  readonly models: Readonly<Record<string, AssetModelEntry>>;
  readonly audio: Readonly<Record<string, AssetAudioEntry>>;
}

export const assetManifest: AssetManifest = rawAssetManifest as unknown as AssetManifest;
