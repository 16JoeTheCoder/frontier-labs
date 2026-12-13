// 5-mood music controller: equal-power crossfades (1.5 s urgent, 2.5 s calm), driven per frame.
import { MusicMood } from '@frontier/protocol';
import type { Bed } from './proceduralFallback.js';
import type { AudioManifestKey } from './types.js';
import type { OpenBed } from './spatialFloorMixer.js';

export const MOOD_KEYS: readonly AudioManifestKey[] = [
  'music_calm_build',
  'music_training_flow',
  'music_crunch_pulse',
  'music_crisis_tension',
  'music_breakthrough_stinger',
];

/** -10 dB as linear gain. */
export const DUCK_GAIN = 0.316;

export class AdaptiveMusic {
  mood: MusicMood = MusicMood.CalmBuild;
  private readonly gains: GainNode[];
  private readonly beds: (Bed | null)[] = [null, null, null, null, null];
  private readonly from = new Float32Array(5);
  private progress = 1;
  private fadeSec = 2.5;
  private rate = 1;

  constructor(
    private readonly ctx: BaseAudioContext,
    dest: AudioNode,
    private readonly open: OpenBed,
  ) {
    this.gains = MOOD_KEYS.map(() => {
      const g = ctx.createGain();
      g.gain.value = 0;
      g.connect(dest);
      return g;
    });
  }

  setMood(mood: MusicMood, force = false): void {
    if (mood === this.mood && !force) return;
    if (!this.beds[mood]) {
      this.beds[mood] = this.open(MOOD_KEYS[mood]!, this.gains[mood]!, 10 + mood);
      this.beds[mood]!.setRate(this.rate);
    }
    for (let i = 0; i < 5; i++) this.from[i] = this.gains[i]!.gain.value;
    this.mood = mood;
    this.progress = 0;
    this.fadeSec = mood >= MusicMood.CrisisTension ? 1.5 : 2.5;
  }

  /** Per frame while a crossfade runs; zero allocations. */
  update(dtSec: number, tapeRate: number): void {
    if (tapeRate !== this.rate) {
      this.rate = tapeRate;
      for (const b of this.beds) b?.setRate(tapeRate);
    }
    if (this.progress >= 1) return;
    this.progress = Math.min(1, this.progress + dtSec / this.fadeSec);
    const x = this.progress * Math.PI * 0.5;
    const up = Math.sin(x);
    const down = Math.cos(x);
    const t = this.ctx.currentTime;
    for (let i = 0; i < 5; i++) {
      const f = this.from[i]!;
      const v = i === this.mood ? f + (1 - f) * up : f * down;
      this.gains[i]!.gain.setTargetAtTime(v, t, 0.015);
    }
  }

  dispose(): void {
    for (let i = 0; i < 5; i++) {
      this.beds[i]?.stop();
      this.beds[i] = null;
      this.gains[i]!.disconnect();
    }
  }
}
