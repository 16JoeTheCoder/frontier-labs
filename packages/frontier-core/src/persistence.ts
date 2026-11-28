// ============================================================================
// FRONTIER AI LAB 3.0 — SAVE PERSISTENCE & MIGRATION (packages/frontier-core)
// Enforces <= 65,536 bytes UTF-8 cap, schema v1 migration, and bit-exact restore.
// ============================================================================

import {
  MAX_SAVE_PAYLOAD_BYTES,
  OnboardingMilestone,
  PERF_CAPS,
  SAVE_SCHEMA_VERSION,
  type CloudSettings,
  type FloorId,
  type SaveEnvelope,
  type TimelineEvent,
} from '@frontier/protocol';
import { getRecentTimeline } from './intuition.js';
import {
  createSimBuffers,
  type CoolerUnit,
  type CrisisSlot,
  type DeskUnit,
  type PowerCellUnit,
  type RackUnit,
  type SimSpeed,
  type SimState,
  type StaffUnit,
} from './simulation.js';

export interface SerializedTimelineEntry {
  id: string;
  day: number;
  severity: 'nominal' | 'elevated' | 'warning' | 'critical';
  headline: string;
  causeSummary: string;
  targetFloorId: FloorId;
  targetEntityId: string;
}

export interface SerializedSimState {
  prngSeed: number;
  prngState: number;
  tick: number;
  day: number;
  simSpeed: SimSpeed;
  activeFloor: FloorId;
  isCutawayView: boolean;
  cashLeft: number;
  monthlyBurn: number;
  runwayMonths: number;
  labValue: number;
  aiSmarts: number;
  safetyRisk: number;
  computeUsedPct: number;
  powerCoolingPct: number;
  teamEnergyPct: number;
  boardConfidence: number;
  onboardingMask: number;
  breakerTripped: boolean;
  powerOutageTicks: number;
  releaseCooldownTicks: number;
  pitchCooldownTicks: number;
  breakthroughBannerTicks: number;
  nextEntityNumericId: number;
  nextEventCounter: number;
  racks: RackUnit[];
  coolers: CoolerUnit[];
  powerCells: PowerCellUnit[];
  desks: DeskUnit[];
  staff: StaffUnit[];
  crises: CrisisSlot[];
  timelinePool: SerializedTimelineEntry[];
  timelineHead: number;
  timelineCount: number;
}

export interface SerializeSaveOptions {
  slotId?: string;
  rev?: number;
  updatedAt?: number;
  cloudSettings?: CloudSettings;
}

/**
 * Default account-synced CloudSettings (human preferences only — zero hardware fields).
 */
export function createDefaultCloudSettings(
  onboardingMask: number = OnboardingMilestone.None,
): CloudSettings {
  return {
    schemaVersion: 2,
    updatedAtUtc: '2026-01-01T00:00:00.000Z',
    hasCompletedFirstLaunchSetup: false,
    onboardingMilestonesMask: onboardingMask,
    theme: {
      visualTheme: 'SunlitMediumPoly',
      themeTransitionMs: 250,
    },
    controls: {
      inputSchemaVersion: 1,
      keybinds: {
        timeSlowToggle: 'Space',
        timeFast: 'ShiftLeft',
        floorB1: 'Digit1',
        floorF1: 'Digit2',
        floorF2: 'Digit3',
        themeQuickSwap: 'KeyV',
      },
      fastForwardMode: 'Hold',
      protectedKeys: ['Escape'],
    },
    accessibility: {
      colorblindPreset: 'None',
      alwaysPairStatusIcons: true,
      reducedScreenShake: false,
      reducedCrisisStrobe: false,
      autoSlowMoOnTier1Crisis: true,
    },
    saves: {
      ironmanRollingSlots: 3,
      autoSaveIntervalMinutes: 5,
      flightRecorderTickWindow: 600,
    },
  };
}

/**
 * Computes UTF-8 byte length without Node Buffer or DOM globals.
 */
export function utf8ByteLength(str: string): number {
  let bytes = 0;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i += 1;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

function cloneRacks(racks: readonly RackUnit[]): RackUnit[] {
  const out: RackUnit[] = [];
  for (let i = 0; i < racks.length; i++) {
    const r = racks[i];
    if (r) {
      out.push({
        id: r.id,
        numericId: r.numericId,
        x: r.x,
        y: r.y,
        z: r.z,
        radius: r.radius,
        tier: r.tier,
        heat: r.heat,
        powerDraw: r.powerDraw,
        pushingHard: r.pushingHard,
        isOff: r.isOff,
        isBroken: r.isBroken,
        overheatTicks: r.overheatTicks,
      });
    }
  }
  return out;
}

function cloneCoolers(coolers: readonly CoolerUnit[]): CoolerUnit[] {
  const out: CoolerUnit[] = [];
  for (let i = 0; i < coolers.length; i++) {
    const c = coolers[i];
    if (c) {
      out.push({
        id: c.id,
        numericId: c.numericId,
        x: c.x,
        y: c.y,
        z: c.z,
        radius: c.radius,
        tier: c.tier,
        coolingCapacity: c.coolingCapacity,
      });
    }
  }
  return out;
}

function clonePowerCells(cells: readonly PowerCellUnit[]): PowerCellUnit[] {
  const out: PowerCellUnit[] = [];
  for (let i = 0; i < cells.length; i++) {
    const p = cells[i];
    if (p) {
      out.push({
        id: p.id,
        numericId: p.numericId,
        x: p.x,
        y: p.y,
        z: p.z,
        radius: p.radius,
        tier: p.tier,
        powerCapacity: p.powerCapacity,
      });
    }
  }
  return out;
}

function cloneDesks(desks: readonly DeskUnit[]): DeskUnit[] {
  const out: DeskUnit[] = [];
  for (let i = 0; i < desks.length; i++) {
    const d = desks[i];
    if (d) {
      out.push({
        id: d.id,
        numericId: d.numericId,
        x: d.x,
        y: d.y,
        z: d.z,
        radius: d.radius,
        tier: d.tier,
        assignedStaffId: d.assignedStaffId,
        activeTask: d.activeTask,
        taskProgress: d.taskProgress,
      });
    }
  }
  return out;
}

function cloneStaff(staff: readonly StaffUnit[]): StaffUnit[] {
  const out: StaffUnit[] = [];
  for (let i = 0; i < staff.length; i++) {
    const s = staff[i];
    if (s) {
      out.push({
        id: s.id,
        numericId: s.numericId,
        name: s.name,
        energy: s.energy,
        assignedEntityId: s.assignedEntityId,
        restingTicks: s.restingTicks,
        burnedOut: s.burnedOut,
      });
    }
  }
  return out;
}

function cloneCrises(crises: readonly CrisisSlot[]): CrisisSlot[] {
  const out: CrisisSlot[] = [];
  for (let i = 0; i < crises.length; i++) {
    const c = crises[i];
    if (c) {
      out.push({
        active: c.active,
        id: c.id,
        kind: c.kind,
        severity: c.severity,
        floorId: c.floorId,
        entityId: c.entityId,
        ticksActive: c.ticksActive,
      });
    }
  }
  return out;
}

function cloneTimelinePool(
  pool: readonly SerializedTimelineEntry[],
): SerializedTimelineEntry[] {
  const out: SerializedTimelineEntry[] = [];
  for (let i = 0; i < PERF_CAPS.MAX_TIMELINE_EVENTS; i++) {
    const slot = pool[i];
    if (slot) {
      out.push({
        id: slot.id,
        day: slot.day,
        severity: slot.severity,
        headline: slot.headline,
        causeSummary: slot.causeSummary,
        targetFloorId: slot.targetFloorId,
        targetEntityId: slot.targetEntityId,
      });
    } else {
      out.push({
        id: 'evt-00',
        day: 1,
        severity: 'nominal',
        headline: '',
        causeSummary: '',
        targetFloorId: 'F1',
        targetEntityId: '',
      });
    }
  }
  return out;
}

export function serializeSave(
  state: Readonly<SimState>,
  options: SerializeSaveOptions = {},
): SaveEnvelope<SerializedSimState> {
  const recentHeadlines: readonly TimelineEvent[] = getRecentTimeline(state, 3);
  const cloudSettings = options.cloudSettings ?? createDefaultCloudSettings(state.onboardingMask);

  const compactState: SerializedSimState = {
    prngSeed: state.prng.seed,
    prngState: state.prng.state,
    tick: state.tick,
    day: state.day,
    simSpeed: state.simSpeed,
    activeFloor: state.activeFloor,
    isCutawayView: state.isCutawayView,
    cashLeft: state.cashLeft,
    monthlyBurn: state.monthlyBurn,
    runwayMonths: state.runwayMonths,
    labValue: state.labValue,
    aiSmarts: state.aiSmarts,
    safetyRisk: state.safetyRisk,
    computeUsedPct: state.computeUsedPct,
    powerCoolingPct: state.powerCoolingPct,
    teamEnergyPct: state.teamEnergyPct,
    boardConfidence: state.boardConfidence,
    onboardingMask: state.onboardingMask,
    breakerTripped: state.breakerTripped,
    powerOutageTicks: state.powerOutageTicks,
    releaseCooldownTicks: state.releaseCooldownTicks,
    pitchCooldownTicks: state.pitchCooldownTicks,
    breakthroughBannerTicks: state.breakthroughBannerTicks,
    nextEntityNumericId: state.nextEntityNumericId,
    nextEventCounter: state.nextEventCounter,
    racks: cloneRacks(state.racks),
    coolers: cloneCoolers(state.coolers),
    powerCells: clonePowerCells(state.powerCells),
    desks: cloneDesks(state.desks),
    staff: cloneStaff(state.staff),
    crises: cloneCrises(state.crises),
    timelinePool: cloneTimelinePool(state.timelinePool),
    timelineHead: state.timelineHead,
    timelineCount: state.timelineCount,
  };

  const envelope: SaveEnvelope<SerializedSimState> = {
    schemaVersion: SAVE_SCHEMA_VERSION,
    slotId: options.slotId ?? 'slot-1',
    rev: options.rev ?? 1,
    simSeed: state.prng.seed,
    simDay: state.day,
    cashLeft: Math.round(state.cashLeft),
    onboardingMask: state.onboardingMask,
    recentHeadlines,
    cloudSettings,
    updatedAt: options.updatedAt ?? state.tick * 1000,
    state: compactState,
  };

  const json = JSON.stringify(envelope);
  if (utf8ByteLength(json) > MAX_SAVE_PAYLOAD_BYTES) {
    throw new Error('Save payload exceeds 65,536 byte cap.');
  }
  return envelope;
}

export function serializeSaveToJson(
  state: Readonly<SimState>,
  options: SerializeSaveOptions = {},
): string {
  const envelope = serializeSave(state, options);
  const json = JSON.stringify(envelope);
  if (utf8ByteLength(json) > MAX_SAVE_PAYLOAD_BYTES) {
    throw new Error('Save payload exceeds 65,536 byte cap.');
  }
  return json;
}

export function migrateSave(
  rawEnvelope: unknown,
): SaveEnvelope<SerializedSimState> {
  if (typeof rawEnvelope !== 'object' || rawEnvelope === null) {
    throw new Error('Invalid save envelope: expected object.');
  }
  const env = rawEnvelope as Record<string, unknown>;
  const version = typeof env['schemaVersion'] === 'number' ? env['schemaVersion'] : 0;
  if (version > SAVE_SCHEMA_VERSION) {
    throw new Error('Unsupported newer save schema version.');
  }

  const rawState = env['state'];
  if (typeof rawState !== 'object' || rawState === null) {
    throw new Error('Invalid save envelope: missing state.');
  }
  const st = rawState as SerializedSimState;

  const rawHeadlines = Array.isArray(env['recentHeadlines'])
    ? (env['recentHeadlines'] as TimelineEvent[])
    : [];
  const trimmedHeadlines: TimelineEvent[] = [];
  for (let i = 0; i < rawHeadlines.length && i < 3; i++) {
    const h = rawHeadlines[i];
    if (h) trimmedHeadlines.push(h);
  }

  const onboardingMask =
    typeof env['onboardingMask'] === 'number'
      ? (env['onboardingMask'] & 0x0f) >>> 0
      : (st.onboardingMask & 0x0f) >>> 0;

  const cloudSettings =
    typeof env['cloudSettings'] === 'object' && env['cloudSettings'] !== null
      ? (env['cloudSettings'] as CloudSettings)
      : createDefaultCloudSettings(onboardingMask);

  return {
    schemaVersion: SAVE_SCHEMA_VERSION,
    slotId: typeof env['slotId'] === 'string' ? env['slotId'] : 'slot-1',
    rev: typeof env['rev'] === 'number' && env['rev'] >= 0 ? env['rev'] : 1,
    simSeed: typeof env['simSeed'] === 'number' ? env['simSeed'] >>> 0 : st.prngSeed >>> 0,
    simDay: typeof env['simDay'] === 'number' ? env['simDay'] : st.day,
    cashLeft: typeof env['cashLeft'] === 'number' ? env['cashLeft'] : Math.round(st.cashLeft),
    onboardingMask,
    recentHeadlines: trimmedHeadlines,
    cloudSettings,
    updatedAt: typeof env['updatedAt'] === 'number' ? env['updatedAt'] : 0,
    state: st,
  };
}

export function deserializeSave(
  input: string | SaveEnvelope<SerializedSimState>,
): SimState {
  let parsed: unknown;
  if (typeof input === 'string') {
    if (utf8ByteLength(input) > MAX_SAVE_PAYLOAD_BYTES) {
      throw new Error('Save JSON exceeds 65,536 byte cap.');
    }
    parsed = JSON.parse(input) as unknown;
  } else {
    parsed = input;
  }

  const migrated = migrateSave(parsed);
  const st = migrated.state;

  return {
    prng: {
      seed: st.prngSeed >>> 0,
      state: st.prngState | 0,
    },
    tick: st.tick,
    day: st.day,
    simSpeed: st.simSpeed,
    activeFloor: st.activeFloor,
    isCutawayView: st.isCutawayView,
    cashLeft: st.cashLeft,
    monthlyBurn: st.monthlyBurn,
    runwayMonths: st.runwayMonths,
    labValue: st.labValue,
    aiSmarts: st.aiSmarts,
    safetyRisk: st.safetyRisk,
    computeUsedPct: st.computeUsedPct,
    powerCoolingPct: st.powerCoolingPct,
    teamEnergyPct: st.teamEnergyPct,
    boardConfidence: st.boardConfidence,
    onboardingMask: migrated.onboardingMask,
    breakerTripped: st.breakerTripped,
    powerOutageTicks: st.powerOutageTicks,
    releaseCooldownTicks: st.releaseCooldownTicks,
    pitchCooldownTicks: st.pitchCooldownTicks,
    breakthroughBannerTicks: st.breakthroughBannerTicks,
    nextEntityNumericId: st.nextEntityNumericId,
    nextEventCounter: st.nextEventCounter,
    racks: cloneRacks(st.racks),
    coolers: cloneCoolers(st.coolers),
    powerCells: clonePowerCells(st.powerCells),
    desks: cloneDesks(st.desks),
    staff: cloneStaff(st.staff),
    crises: cloneCrises(st.crises),
    timelinePool: cloneTimelinePool(st.timelinePool),
    timelineHead: st.timelineHead,
    timelineCount: st.timelineCount,
    buffers: createSimBuffers(),
  };
}
