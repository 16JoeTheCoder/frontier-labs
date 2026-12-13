// One-shot voice pool + sim-speed gates. Continuous beds (ambience, music) never enter this pool.
import { VoicePriority } from './types.js';
import type { AudioSimSpeed, VoiceHandle } from './types.js';

let voiceSeq = 0;

/** Wraps a started source: on end every node disconnects and onEnded fires exactly once. */
export function createVoice(
  src: AudioScheduledSourceNode,
  nodes: readonly AudioNode[],
  priority: number,
  startedAt: number,
): VoiceHandle {
  const cbs: (() => void)[] = [];
  let ended = false;
  const finish = (): void => {
    if (ended) return;
    ended = true;
    src.onended = null;
    src.disconnect();
    for (const n of nodes) n.disconnect();
    for (const cb of cbs) cb();
    cbs.length = 0;
  };
  src.onended = finish;
  return {
    id: `v${++voiceSeq}`,
    priority,
    startedAt,
    stop() {
      try {
        src.stop();
      } catch {
        /* already stopped */
      }
      finish(); // release now even if the context is suspended and onended is late
    },
    onEnded(cb) {
      if (ended) cb();
      else cbs.push(cb);
    },
  };
}

export class VoicePool {
  readonly active: VoiceHandle[] = [];
  constructor(public maxVoices: number) {}

  /** Frees a slot for `priority` by stealing the lowest-priority, oldest voice. False if all outrank it. */
  reserve(priority: number): boolean {
    const a = this.active;
    if (a.length < this.maxVoices) return true;
    let victim = -1;
    for (let i = 0; i < a.length; i++) {
      const v = a[i]!;
      if (v.priority < priority) continue;
      const w = victim < 0 ? null : a[victim]!;
      if (!w || v.priority > w.priority || (v.priority === w.priority && v.startedAt < w.startedAt)) victim = i;
    }
    if (victim < 0) return false;
    a[victim]!.stop(); // onEnded splices it out
    return true;
  }

  add(v: VoiceHandle): void {
    this.active.push(v);
    v.onEnded(() => {
      const i = this.active.indexOf(v);
      if (i >= 0) this.active.splice(i, 1);
    });
  }

  stopAll(): void {
    for (const v of this.active.slice()) v.stop();
  }
}

export const FOLEY_COOLDOWN_MS = 180;
export const FAST_CHATTER_COOLDOWN_MS = 1200;
export const SLOWMO_TAPE_RATE = 0.84;

/** 4x anti-fatigue cooldowns and 0x chatter hush. Zero allocations per call. */
export class SpeedGate {
  private readonly last = new Float64Array(64).fill(-1e9);
  private lastChatter = -1e9;

  allow(cueId: number, priority: number, simSpeed: AudioSimSpeed, nowMs: number): boolean {
    if (priority === VoicePriority.Critical) return true;
    const chatter = priority === VoicePriority.Chatter;
    if (chatter && simSpeed === 0) return false;
    const slot = cueId & 63;
    if (simSpeed >= 4) {
      if (nowMs - this.last[slot]! < FOLEY_COOLDOWN_MS) return false;
      if (chatter) {
        if (nowMs - this.lastChatter < FAST_CHATTER_COOLDOWN_MS) return false;
        this.lastChatter = nowMs;
      }
    }
    this.last[slot] = nowMs;
    return true;
  }
}

/** Target tape rate: slow-mo (0.25x) drops pitch/filter, everything else plays at 1. */
export function targetTapeRate(simSpeed: AudioSimSpeed): number {
  return simSpeed > 0 && simSpeed <= 0.25 ? SLOWMO_TAPE_RATE : 1;
}
