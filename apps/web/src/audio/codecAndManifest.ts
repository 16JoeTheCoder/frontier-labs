// Codec probe, manifest URL resolution, lazy loaders (never before unlock) and failed-URL memory.
import { audio } from '@frontier/protocol/asset-manifest.json';
import { AudioCueId as C } from '@frontier/protocol';
import type { Bed } from './proceduralFallback.js';
import type { AudioCodec, AudioManifestKey, AudioSpriteManifest } from './types.js';

export const AUDIO_KEYS = Object.keys(audio) as AudioManifestKey[];

/**
 * Sprite layout the R2 baker must match: sfx_core_pack = 1 s slots in SFX order,
 * chatter_sprite = 3 s slots in CHATTER order. Region key = String(AudioCueId).
 */
export const SFX_SPRITE_ORDER: readonly number[] = [
  C.UiHoverTick, C.UiPreviewWarnHum, C.UiCommitDetent, C.UiUndoWhoosh, C.UiFloorChime, C.UiCrisisPinPing,
  C.BuildPlace, C.BuildSell, C.BreakerThrow, C.CanaryEnvelope, C.EspressoSteam, C.WhiteboardMarker,
  C.RackOverheatAlert, C.PowerOutageAlarm, C.SafetyBreachAlert, C.BoardCoupSwell, C.BreakthroughChime,
  C.ShipReleaseFanfare,
];
export const CHATTER_SPRITE_ORDER: readonly number[] = [
  C.StaffChatterCalm, C.StaffChatterStressed, C.StaffChatterHyped,
];

function layout(order: readonly number[], slotSec: number): AudioSpriteManifest {
  const m: AudioSpriteManifest = {};
  order.forEach((id, i) => (m[String(id)] = { startSec: i * slotSec, durationSec: slotSec - 0.05, pitchJitter: 0.06 }));
  return m;
}
export const SFX_SPRITE = layout(SFX_SPRITE_ORDER, 1);
export const CHATTER_SPRITE = layout(CHATTER_SPRITE_ORDER, 3);

export function detectCodec(force?: AudioCodec): AudioCodec {
  if (force) return force;
  try {
    if (typeof Audio !== 'undefined') {
      const a = new Audio();
      if (a.canPlayType('audio/webm; codecs="opus"')) return 'webm';
      if (a.canPlayType('audio/mp4; codecs="mp4a.40.2"')) return 'm4a';
    }
  } catch {
    /* no media element */
  }
  return 'webm';
}

export function resolveAudioUrl(base: string, key: AudioManifestKey, codec: AudioCodec): string {
  return base ? `${base.replace(/\/+$/, '')}/${audio[key][codec]}` : '';
}

export class AudioAssets {
  readonly failedUrls = new Set<string>();
  readonly loaded = new Set<AudioManifestKey>();
  fallbackUsed = false;
  private readonly buffers = new Map<AudioManifestKey, AudioBuffer>();
  private readonly pending = new Map<AudioManifestKey, Promise<AudioBuffer | null>>();

  constructor(
    private readonly base: string,
    readonly codec: AudioCodec,
    private readonly fetchAB: (url: string) => Promise<ArrayBuffer>,
  ) {
    if (!base) this.fallbackUsed = true;
  }

  url(key: AudioManifestKey): string {
    return resolveAudioUrl(this.base, key, this.codec);
  }

  getBuffer(key: AudioManifestKey): AudioBuffer | null {
    return this.buffers.get(key) ?? null;
  }

  /** One attempt per URL; a failure is remembered and never retried. */
  loadBuffer(ctx: BaseAudioContext, key: AudioManifestKey): Promise<AudioBuffer | null> {
    const url = this.url(key);
    if (!url || this.failedUrls.has(url)) return Promise.resolve(null);
    let p = this.pending.get(key);
    if (!p) {
      p = this.fetchAB(url)
        .then((ab) => ctx.decodeAudioData(ab))
        .then((buf) => {
          this.buffers.set(key, buf);
          this.loaded.add(key);
          return buf;
        })
        .catch(() => {
          this.failedUrls.add(url);
          this.fallbackUsed = true;
          return null;
        });
      this.pending.set(key, p);
    }
    return p;
  }

  /**
   * Streams a looping bed through a media element when possible; otherwise (no base URL, Node,
   * load error, play() refused) swaps silently to `fallback(dest)`.
   */
  openBed(ctx: AudioContext, key: AudioManifestKey, dest: AudioNode, fallback: (dest: AudioNode) => Bed): Bed {
    let inner: Bed | null = null;
    let rate = 1;
    let fellBack = false;
    const useFallback = (): void => {
      if (fellBack) return;
      fellBack = true;
      inner?.stop();
      this.fallbackUsed = true;
      inner = fallback(dest);
      inner.setRate(rate);
    };
    const url = this.url(key);
    if (!url || this.failedUrls.has(url) || typeof Audio === 'undefined' || !ctx.createMediaElementSource) {
      useFallback();
    } else {
      try {
        const el = new Audio();
        el.crossOrigin = 'anonymous';
        el.loop = true;
        el.preload = 'auto';
        (el as HTMLAudioElement & { preservesPitch: boolean }).preservesPitch = false; // tape-style slow-mo
        el.addEventListener(
          'error',
          () => {
            this.failedUrls.add(url);
            useFallback();
          },
          { once: true },
        );
        el.src = url;
        const node = ctx.createMediaElementSource(el);
        node.connect(dest);
        inner = {
          setRate: (r) => (el.playbackRate = r),
          stop: () => {
            el.pause();
            el.removeAttribute('src');
            node.disconnect();
          },
        };
        el.play().then(() => this.loaded.add(key), useFallback);
      } catch {
        useFallback();
      }
    }
    return {
      setRate(r) {
        rate = r;
        inner?.setRate(r);
      },
      stop() {
        fellBack = true;
        inner?.stop();
        inner = null;
      },
    };
  }
}
