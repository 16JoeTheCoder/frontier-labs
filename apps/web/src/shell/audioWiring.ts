// ============================================================================
// FRONTIER AI LAB 3.0 — SHELL AUDIO WIRING (apps/web/src/shell/audioWiring.ts)
// Bridges SimBridge + SceneController + LocalDeviceSettings into the Handoff 4
// AudioEngine. Nothing is created or fetched until the first user gesture.
// ============================================================================

import { AudioCueId, QUALITY_TIERS } from '@frontier/protocol';
import type { LocalDeviceSettings, QualityTierId } from '@frontier/protocol';
import { createAudioEngine } from '../audio/index.js';
import type { AudioBusVolumes, AudioEngineController } from '../audio/types.js';
import type { ISceneController, ISimBridge } from './types.js';

export function busVolumesFromSettings(
  audio: LocalDeviceSettings['audio'],
  muted: boolean,
): AudioBusVolumes {
  return {
    master: audio.master,
    music: audio.music,
    ambience: audio.ambience,
    sfx: audio.uiHardwareSfx,
    ui: audio.uiHardwareSfx,
    chatter: audio.ambience,
    muted,
  };
}

export interface AudioWiringOptions {
  hudRoot: HTMLElement;
  scene: ISceneController;
  simBridge: ISimBridge;
  qualityTier: QualityTierId;
  getLocalSettings(): LocalDeviceSettings;
}

export interface AudioWiring {
  readonly engine: AudioEngineController;
  /** Hot path: call once per rendered frame after simBridge.step(). Zero allocations. */
  frame(dtSec: number): void;
  applySettings(settings: LocalDeviceSettings): void;
  dispose(): void;
}

const HUD_CLICKABLE = 'button:not(:disabled), [role="button"]';

export function wireAudio(opts: AudioWiringOptions): AudioWiring {
  const { hudRoot, scene, simBridge } = opts;
  const env = import.meta.env as Record<string, string | undefined>;
  const engine = createAudioEngine({
    mediaBaseUrl: env.VITE_MEDIA_PUBLIC_BASE_URL ?? '',
    maxVoices: QUALITY_TIERS[opts.qualityTier].maxAudioVoices,
    initialVolumes: busVolumesFromSettings(opts.getLocalSettings().audio, false),
  });
  const emitters = scene.getSpatialEmitterRegistry?.() ?? null;

  // Safari-safe unlock: keep listening until the context actually reports 'running'.
  const onGesture = (): void => {
    void engine.unlock().then(() => {
      if (engine.getDebugSnapshot().ctxState === 'running') removeGestureListeners();
    });
  };
  const removeGestureListeners = (): void => {
    window.removeEventListener('pointerdown', onGesture, true);
    window.removeEventListener('keydown', onGesture, true);
  };
  window.addEventListener('pointerdown', onGesture, true);
  window.addEventListener('keydown', onGesture, true);

  // Delegated HUD click feedback: zero edits to HUD components.
  const onHudPointer = (ev: PointerEvent): void => {
    const target = ev.target;
    if (target instanceof Element && target.closest(HUD_CLICKABLE)) {
      engine.triggerUiCue(AudioCueId.UiCommitDetent);
    }
  };
  hudRoot.addEventListener('pointerdown', onHudPointer);

  const onVisibility = (): void => {
    engine.setVisibilityPaused(document.hidden && opts.getLocalSettings().audio.muteOnUnfocus);
  };
  document.addEventListener('visibilitychange', onVisibility);

  return {
    engine,
    frame(dtSec: number): void {
      const snap = simBridge.getLatestSnapshot();
      engine.updateFrame(
        snap.audioTelemetry,
        scene.getCameraAudioState?.() ?? null,
        snap.simSpeed,
        dtSec,
      );
      engine.drainCueRing(snap.audioCues, emitters);
    },
    applySettings(settings: LocalDeviceSettings): void {
      engine.setVolumes(busVolumesFromSettings(settings.audio, engine.getDebugSnapshot().muted));
    },
    dispose(): void {
      removeGestureListeners();
      hudRoot.removeEventListener('pointerdown', onHudPointer);
      document.removeEventListener('visibilitychange', onVisibility);
      engine.dispose();
    },
  };
}
