// ============================================================================
// FRONTIER AI LAB 3.0 — ?perf=1 AUDIO DEBUG HOOKS (apps/web/src/debug/audioDebugHooks.ts)
// window.__FRONTIER_DEBUG__.{unlockAudio, triggerAudioCue, toggleMute, getAudioState}
// ============================================================================

import { AudioCueId } from '@frontier/protocol';
import type { AudioDebugSnapshot, AudioEngineController } from '../audio/types.js';

export interface FrontierAudioDebugApi {
  unlockAudio(): Promise<AudioDebugSnapshot>;
  /** Accepts a numeric AudioCueId or its name, e.g. 'BuildPlace'. */
  triggerAudioCue(cue: number | keyof typeof AudioCueId): AudioDebugSnapshot;
  toggleMute(): boolean;
  getAudioState(): AudioDebugSnapshot;
}

declare global {
  interface Window {
    __FRONTIER_DEBUG__?: Partial<FrontierAudioDebugApi> & Record<string, unknown>;
  }
}

export function attachAudioDebugHooks(engine: AudioEngineController): () => void {
  const api: FrontierAudioDebugApi = {
    unlockAudio: () => engine.unlock().then(() => engine.getDebugSnapshot()),
    triggerAudioCue: (cue) => {
      const id = typeof cue === 'number' ? cue : AudioCueId[cue];
      if (typeof id === 'number') engine.triggerUiCue(id as AudioCueId);
      return engine.getDebugSnapshot();
    },
    toggleMute: () => engine.toggleMute(),
    getAudioState: () => engine.getDebugSnapshot(),
  };
  window.__FRONTIER_DEBUG__ = { ...window.__FRONTIER_DEBUG__, ...api };
  return () => {
    const dbg = window.__FRONTIER_DEBUG__;
    if (!dbg) return;
    delete dbg.unlockAudio;
    delete dbg.triggerAudioCue;
    delete dbg.toggleMute;
    delete dbg.getAudioState;
  };
}
