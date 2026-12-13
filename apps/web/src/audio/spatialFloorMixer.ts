// 3-floor ambience crossfade, occlusion low-pass, B1 thermal scaling and SFX anchor panning.
import { AudioCueId as C } from '@frontier/protocol';
import type { Bed } from './proceduralFallback.js';
import {
  SPATIAL_DISTANCE_GAIN_MAX,
  SPATIAL_DISTANCE_GAIN_MIN,
  SPATIAL_PAN_CLAMP,
  SPATIAL_PAN_HALF_WIDTH_M,
} from './types.js';
import type { AudioManifestKey, SfxAnchorId, SpatialEmitterSource } from './types.js';

const ANCHORS: readonly SfxAnchorId[] = [
  'SFX_RackHum', 'SFX_CoolantPump', 'SFX_KeyClack', 'SFX_EspressoSteam',
  'SFX_HuddleMurmur', 'SFX_MarkerWrite', 'SFX_CityAmbient', 'SFX_FootstepRoot',
];
const CUE_ANCHOR = new Int8Array(64).fill(-1);
CUE_ANCHOR[C.RackOverheatAlert] = 0;
CUE_ANCHOR[C.PowerOutageAlarm] = 0;
CUE_ANCHOR[C.BreakerThrow] = 1;
CUE_ANCHOR[C.CanaryEnvelope] = 2;
CUE_ANCHOR[C.EspressoSteam] = 3;
CUE_ANCHOR[C.StaffChatterCalm] = 4;
CUE_ANCHOR[C.StaffChatterStressed] = 4;
CUE_ANCHOR[C.StaffChatterHyped] = 4;
CUE_ANCHOR[C.WhiteboardMarker] = 5;
CUE_ANCHOR[C.BuildPlace] = 7;
CUE_ANCHOR[C.BuildSell] = 7;

/** Shared out-params of spatialize() (zero allocations). */
export const spatialOut = { pan: 0, gain: 1 };

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

export type OpenBed = (key: AudioManifestKey, dest: AudioNode, slot: number) => Bed;

export class SpatialFloorMixer {
  readonly weights = new Float32Array([0, 1, 0]);
  cutawayOccluded = false;
  private readonly floorGains: GainNode[];
  private readonly b1Filter: BiquadFilterNode;
  private readonly occlusion: BiquadFilterNode;
  private readonly soften: GainNode;
  private beds: Bed[] = [];
  // last applied: w0 w1 w2 occlusionHz b1Hz soften b1Rate otherRate
  private readonly last = new Float32Array(8).fill(-1);
  private readonly xyz = new Float32Array(3);
  private rr = 0;

  constructor(private readonly ctx: BaseAudioContext, dest: AudioNode) {
    this.soften = ctx.createGain();
    this.occlusion = ctx.createBiquadFilter();
    this.occlusion.type = 'lowpass';
    this.occlusion.frequency.value = 16000;
    this.occlusion.connect(this.soften);
    this.soften.connect(dest);
    this.floorGains = [0, 1, 2].map(() => {
      const g = ctx.createGain();
      g.gain.value = 0;
      g.connect(this.occlusion);
      return g;
    });
    this.b1Filter = ctx.createBiquadFilter();
    this.b1Filter.type = 'lowpass';
    this.b1Filter.connect(this.floorGains[0]!);
  }

  start(open: OpenBed): void {
    if (this.beds.length) return;
    this.beds = [
      open('ambience_b1_vault', this.b1Filter, 0),
      open('ambience_f1_office', this.floorGains[1]!, 1),
      open('ambience_f2_boardroom', this.floorGains[2]!, 2),
    ];
  }

  private ramp(p: AudioParam, v: number, slot: number, tc: number): void {
    if (Math.abs(this.last[slot]! - v) < 0.002 * (slot === 3 || slot === 4 ? 1000 : 1)) return;
    this.last[slot] = v;
    p.setTargetAtTime(v, this.ctx.currentTime, tc);
  }

  /** Per frame, zero allocations. `softFactor` < 1 hushes ambience (0x pause). */
  update(
    weights: ArrayLike<number>,
    zoom01: number,
    cutaway: boolean,
    rackHeat01: number,
    tapeRate: number,
    softFactor: number,
  ): void {
    for (let i = 0; i < 3; i++) {
      const w = clamp(weights[i] ?? 0, 0, 1);
      this.weights[i] = w;
      this.ramp(this.floorGains[i]!.gain, w, i, 0.25);
    }
    let cut = 16000 * (1 - 0.8 * zoom01 * zoom01);
    if (cutaway) cut = Math.min(cut, 1200);
    cut *= tapeRate * tapeRate * tapeRate;
    this.cutawayOccluded = cutaway || zoom01 > 0.6;
    this.ramp(this.occlusion.frequency, cut, 3, 0.12);
    this.ramp(this.b1Filter.frequency, (700 + 4300 * clamp(rackHeat01, 0, 1)) * tapeRate, 4, 0.3);
    this.ramp(this.soften.gain, softFactor, 5, 0.4);
    const b1Rate = tapeRate * (0.92 + 0.2 * clamp(rackHeat01, 0, 1));
    if (this.beds.length && Math.abs(this.last[6]! - b1Rate) > 0.004) {
      this.last[6] = b1Rate;
      this.beds[0]!.setRate(b1Rate);
    }
    if (this.beds.length && this.last[7] !== tapeRate) {
      this.last[7] = tapeRate;
      this.beds[1]!.setRate(tapeRate);
      this.beds[2]!.setRate(tapeRate);
    }
  }

  /** Writes pan (-0.45..0.45) and distance gain (0.3..1) for a cue into `spatialOut`. */
  spatialize(cueId: number, floorByte: number, emitters: SpatialEmitterSource | null | undefined, zoom01: number): void {
    let pan = 0;
    const a = CUE_ANCHOR[cueId & 63]!;
    if (emitters && a >= 0) {
      const anchor = ANCHORS[a]!;
      const list = emitters.getEmittersForAnchor(anchor);
      if (list.length) {
        const e = list[this.rr++ % list.length]!;
        if (emitters.sampleWorldPosition(anchor, e.entityId, this.xyz, 0)) {
          pan = clamp(this.xyz[0]! / SPATIAL_PAN_HALF_WIDTH_M, -SPATIAL_PAN_CLAMP, SPATIAL_PAN_CLAMP);
        }
      }
    }
    const w = floorByte === 255 ? 1 : (this.weights[floorByte] ?? 1);
    spatialOut.pan = pan;
    spatialOut.gain = clamp((0.3 + 0.7 * w) * (1 - 0.4 * zoom01), SPATIAL_DISTANCE_GAIN_MIN, SPATIAL_DISTANCE_GAIN_MAX);
  }

  dispose(): void {
    for (const b of this.beds) b.stop();
    this.beds = [];
    for (const g of this.floorGains) g.disconnect();
    this.b1Filter.disconnect();
    this.occlusion.disconnect();
    this.soften.disconnect();
  }
}
