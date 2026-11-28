// ============================================================================
// FRONTIER AI LAB 3.0 — PURE DETERMINISTIC SIMULATION (packages/frontier-core)
// Zero DOM, zero Three.js, zero network, zero hot-loop heap allocations.
// ============================================================================

import {
  AudioCueId,
  BadgeKind,
  GLOSSARY,
  MusicMood,
  OnboardingMilestone,
  PERF_CAPS,
  PICK_STRIDE,
  type AnchoredActionButton,
  type AnchoredActionCard,
  type Command,
  type FloorId,
  type OnboardingMilestonesMask,
  type SimSnapshot,
  type TimelineEvent,
} from '@frontier/protocol';
import { createPrng, nextFloat01, type PrngState } from './prng.js';

export type SimSpeed = 0 | 0.25 | 1 | 2 | 4;
export type DeskTaskKind = 'IDLE' | 'TRAINING' | 'SAFETY';
export type CrisisKind =
  | 'RACK_OVERHEATING'
  | 'POWER_OUTAGE'
  | 'AI_GONE_ROGUE'
  | 'TEAM_BURNOUT'
  | 'BOARD_PANIC'
  | 'RIVAL_BREAKTHROUGH';

export interface RackUnit {
  id: string;
  numericId: number;
  x: number;
  y: number;
  z: number;
  radius: number;
  tier: number;
  heat: number; // 0..100
  powerDraw: number; // kW
  pushingHard: boolean;
  isOff: boolean;
  isBroken: boolean;
  overheatTicks: number;
}

export interface CoolerUnit {
  id: string;
  numericId: number;
  x: number;
  y: number;
  z: number;
  radius: number;
  tier: number;
  coolingCapacity: number;
}

export interface PowerCellUnit {
  id: string;
  numericId: number;
  x: number;
  y: number;
  z: number;
  radius: number;
  tier: number;
  powerCapacity: number;
}

export interface DeskUnit {
  id: string;
  numericId: number;
  x: number;
  y: number;
  z: number;
  radius: number;
  tier: number;
  assignedStaffId: string;
  activeTask: DeskTaskKind;
  taskProgress: number; // 0..100
}

export interface StaffUnit {
  id: string;
  numericId: number;
  name: string;
  energy: number; // 0..100
  assignedEntityId: string;
  restingTicks: number;
  burnedOut: boolean;
}

export interface CrisisSlot {
  active: boolean;
  id: string;
  kind: CrisisKind;
  severity: 'warning' | 'critical';
  floorId: FloorId;
  entityId: string;
  ticksActive: number;
}

interface MutableTimelineSlot {
  id: string;
  day: number;
  severity: 'nominal' | 'elevated' | 'warning' | 'critical';
  headline: string;
  causeSummary: string;
  targetFloorId: FloorId;
  targetEntityId: string;
}

interface MutablePickingBounds {
  count: number;
  data: Float32Array;
}

interface MutableAudioCueRing {
  count: number;
  cueIds: Uint16Array;
  floors: Uint8Array;
  intensities: Uint8Array;
}

interface MutableBadgePool {
  count: number;
  entityIds: Uint32Array;
  worldXYZ: Float32Array;
  kinds: Uint8Array;
  severities: Uint8Array;
  valueInts: Int32Array;
}

interface MutableAudioTelemetry {
  simSpeed: SimSpeed;
  mood: MusicMood;
  tensionLevel: number;
  rackHeatAvg01: number;
  activeResearchers: number;
  activeFloor: FloorId;
  isCutawayView: boolean;
}

interface MutableSnapshot {
  tick: number;
  day: number;
  simSpeed: SimSpeed;
  runwayMonths: number;
  cashLeft: number;
  labValue: number;
  aiSmarts: number;
  safetyRisk: number;
  computeUsedPct: number;
  powerCoolingPct: number;
  teamEnergyPct: number;
  onboardingMask: OnboardingMilestonesMask;
  audioTelemetry: MutableAudioTelemetry;
  audioCues: MutableAudioCueRing;
  badges: MutableBadgePool;
  pickingBounds: MutablePickingBounds;
  recentTimeline: TimelineEvent[];
}

export interface SimBuffers {
  pendingCueIds: Uint16Array;
  pendingCueFloors: Uint8Array;
  pendingCueIntensities: Uint8Array;
  pendingCueCount: number;
  audioCuesFlushed: boolean;
  snapshot: MutableSnapshot;
}

export interface SimState {
  prng: PrngState;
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
  onboardingMask: OnboardingMilestonesMask;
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
  timelinePool: MutableTimelineSlot[];
  timelineHead: number;
  timelineCount: number;
  buffers: SimBuffers;
}

export const TICKS_PER_DAY = 24;
export const BOARD_ENTITY_ID = 'board-f2-01';
export const BOARD_NUMERIC_ID = 4001;
const MAX_CRISES = 8;

const EVENT_IDS: readonly string[] = [
  'evt-00', 'evt-01', 'evt-02', 'evt-03', 'evt-04',
  'evt-05', 'evt-06', 'evt-07', 'evt-08', 'evt-09',
  'evt-10', 'evt-11', 'evt-12', 'evt-13', 'evt-14',
  'evt-15', 'evt-16', 'evt-17', 'evt-18', 'evt-19',
];

const CRISIS_IDS: readonly string[] = [
  'crisis-0', 'crisis-1', 'crisis-2', 'crisis-3',
  'crisis-4', 'crisis-5', 'crisis-6', 'crisis-7',
];

export const UNIT_COSTS = {
  SERVER_RACK: 2_000_000,
  COOLER: 800_000,
  DESK: 500_000,
  POWER_CELL: 1_200_000,
  UPGRADE_BASE: 1_000_000,
  FIX_RACK: 250_000,
  TRAINING_RUN: 1_500_000,
} as const;

export function createSimBuffers(): SimBuffers {
  const pickingBounds: MutablePickingBounds = {
    count: 0,
    data: new Float32Array(PERF_CAPS.MAX_PICK_ENTITIES * PICK_STRIDE),
  };
  const audioCues: MutableAudioCueRing = {
    count: 0,
    cueIds: new Uint16Array(PERF_CAPS.MAX_AUDIO_CUES_FRAME),
    floors: new Uint8Array(PERF_CAPS.MAX_AUDIO_CUES_FRAME),
    intensities: new Uint8Array(PERF_CAPS.MAX_AUDIO_CUES_FRAME),
  };
  const badges: MutableBadgePool = {
    count: 0,
    entityIds: new Uint32Array(PERF_CAPS.MAX_DIEGETIC_BADGES),
    worldXYZ: new Float32Array(PERF_CAPS.MAX_DIEGETIC_BADGES * 3),
    kinds: new Uint8Array(PERF_CAPS.MAX_DIEGETIC_BADGES),
    severities: new Uint8Array(PERF_CAPS.MAX_DIEGETIC_BADGES),
    valueInts: new Int32Array(PERF_CAPS.MAX_DIEGETIC_BADGES),
  };
  const audioTelemetry: MutableAudioTelemetry = {
    simSpeed: 1,
    mood: MusicMood.CalmBuild,
    tensionLevel: 0,
    rackHeatAvg01: 0,
    activeResearchers: 0,
    activeFloor: 'F1',
    isCutawayView: false,
  };
  const snapshot: MutableSnapshot = {
    tick: 0,
    day: 1,
    simSpeed: 1,
    runwayMonths: 12,
    cashLeft: 24_000_000,
    labValue: 120_000_000,
    aiSmarts: 42,
    safetyRisk: 18,
    computeUsedPct: 45,
    powerCoolingPct: 55,
    teamEnergyPct: 85,
    onboardingMask: OnboardingMilestone.None,
    audioTelemetry,
    audioCues,
    badges,
    pickingBounds,
    recentTimeline: [],
  };

  return {
    pendingCueIds: new Uint16Array(PERF_CAPS.MAX_AUDIO_CUES_FRAME),
    pendingCueFloors: new Uint8Array(PERF_CAPS.MAX_AUDIO_CUES_FRAME),
    pendingCueIntensities: new Uint8Array(PERF_CAPS.MAX_AUDIO_CUES_FRAME),
    pendingCueCount: 0,
    audioCuesFlushed: false,
    snapshot,
  };
}

function createEmptyTimelinePool(): MutableTimelineSlot[] {
  const pool: MutableTimelineSlot[] = [];
  for (let i = 0; i < PERF_CAPS.MAX_TIMELINE_EVENTS; i++) {
    pool.push({
      id: EVENT_IDS[i] ?? 'evt-00',
      day: 1,
      severity: 'nominal',
      headline: '',
      causeSummary: '',
      targetFloorId: 'F1',
      targetEntityId: '',
    });
  }
  return pool;
}

function createEmptyCrisisPool(): CrisisSlot[] {
  const pool: CrisisSlot[] = [];
  for (let i = 0; i < MAX_CRISES; i++) {
    pool.push({
      active: false,
      id: CRISIS_IDS[i] ?? 'crisis-0',
      kind: 'RACK_OVERHEATING',
      severity: 'warning',
      floorId: 'B1',
      entityId: '',
      ticksActive: 0,
    });
  }
  return pool;
}

export function createSimulation(seed = 1337): SimState {
  const prng = createPrng(seed);

  const racks: RackUnit[] = [
    { id: 'rack-b1-01', numericId: 1001, x: -4.5, y: 0, z: -2.0, radius: 1.1, tier: 1, heat: 38, powerDraw: 18, pushingHard: false, isOff: false, isBroken: false, overheatTicks: 0 },
    { id: 'rack-b1-02', numericId: 1002, x: -1.5, y: 0, z: -2.0, radius: 1.1, tier: 1, heat: 40, powerDraw: 18, pushingHard: false, isOff: false, isBroken: false, overheatTicks: 0 },
    { id: 'rack-b1-03', numericId: 1003, x: 1.5, y: 0, z: -2.0, radius: 1.1, tier: 1, heat: 36, powerDraw: 18, pushingHard: false, isOff: false, isBroken: false, overheatTicks: 0 },
    { id: 'rack-b1-04', numericId: 1004, x: 4.5, y: 0, z: -2.0, radius: 1.1, tier: 1, heat: 35, powerDraw: 18, pushingHard: false, isOff: false, isBroken: false, overheatTicks: 0 },
  ];

  const coolers: CoolerUnit[] = [
    { id: 'cooler-b1-01', numericId: 1501, x: -4.5, y: 0, z: 3.0, radius: 1.2, tier: 1, coolingCapacity: 60 },
    { id: 'cooler-b1-02', numericId: 1502, x: 4.5, y: 0, z: 3.0, radius: 1.2, tier: 1, coolingCapacity: 60 },
  ];

  const powerCells: PowerCellUnit[] = [
    { id: 'power-b1-01', numericId: 1701, x: -1.5, y: 0, z: 3.0, radius: 1.2, tier: 1, powerCapacity: 65 },
    { id: 'power-b1-02', numericId: 1702, x: 1.5, y: 0, z: 3.0, radius: 1.2, tier: 1, powerCapacity: 65 },
  ];

  const desks: DeskUnit[] = [
    { id: 'desk-f1-01', numericId: 2001, x: -4.0, y: 4, z: -1.5, radius: 1.1, tier: 1, assignedStaffId: 'staff-01', activeTask: 'IDLE', taskProgress: 0 },
    { id: 'desk-f1-02', numericId: 2002, x: -1.3, y: 4, z: -1.5, radius: 1.1, tier: 1, assignedStaffId: 'staff-02', activeTask: 'IDLE', taskProgress: 0 },
    { id: 'desk-f1-03', numericId: 2003, x: 1.3, y: 4, z: -1.5, radius: 1.1, tier: 1, assignedStaffId: 'staff-03', activeTask: 'IDLE', taskProgress: 0 },
    { id: 'desk-f1-04', numericId: 2004, x: 4.0, y: 4, z: -1.5, radius: 1.1, tier: 1, assignedStaffId: 'staff-04', activeTask: 'IDLE', taskProgress: 0 },
  ];

  const staff: StaffUnit[] = [
    { id: 'staff-01', numericId: 3001, name: 'Maya', energy: 88, assignedEntityId: 'desk-f1-01', restingTicks: 0, burnedOut: false },
    { id: 'staff-02', numericId: 3002, name: 'Liam', energy: 84, assignedEntityId: 'desk-f1-02', restingTicks: 0, burnedOut: false },
    { id: 'staff-03', numericId: 3003, name: 'Nadia', energy: 86, assignedEntityId: 'desk-f1-03', restingTicks: 0, burnedOut: false },
    { id: 'staff-04', numericId: 3004, name: 'Owen', energy: 82, assignedEntityId: 'desk-f1-04', restingTicks: 0, burnedOut: false },
  ];

  const state: SimState = {
    prng,
    tick: 0,
    day: 1,
    simSpeed: 1,
    activeFloor: 'F1',
    isCutawayView: false,
    cashLeft: 24_000_000,
    monthlyBurn: 2_000_000,
    runwayMonths: 12.0,
    labValue: 120_000_000,
    aiSmarts: 42,
    safetyRisk: 18,
    computeUsedPct: 45,
    powerCoolingPct: 55,
    teamEnergyPct: 85,
    boardConfidence: 74,
    onboardingMask: OnboardingMilestone.None,
    breakerTripped: false,
    powerOutageTicks: 0,
    releaseCooldownTicks: 0,
    pitchCooldownTicks: 0,
    breakthroughBannerTicks: 0,
    nextEntityNumericId: 5000,
    nextEventCounter: 1,
    racks,
    coolers,
    powerCells,
    desks,
    staff,
    crises: createEmptyCrisisPool(),
    timelinePool: createEmptyTimelinePool(),
    timelineHead: 0,
    timelineCount: 0,
    buffers: createSimBuffers(),
  };

  pushTimelineEvent(
    state,
    'nominal',
    'Lab doors open on Day 1',
    'Server Basement and Research Floor online.',
    'F1',
    'desk-f1-01',
  );
  recomputeDerivedKpis(state);
  return state;
}

function clamp(v: number, lo: number, hi: number): number {
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}

function floorToCode(floor: FloorId): number {
  if (floor === 'B1') return 0;
  if (floor === 'F1') return 1;
  return 2;
}

export function pushAudioCue(
  state: SimState,
  cueId: AudioCueId,
  floorCode: number,
  intensity: number,
): void {
  const buf = state.buffers;
  if (buf.pendingCueCount >= PERF_CAPS.MAX_AUDIO_CUES_FRAME) {
    return;
  }
  const idx = buf.pendingCueCount;
  buf.pendingCueIds[idx] = cueId;
  buf.pendingCueFloors[idx] = floorCode & 0xff;
  buf.pendingCueIntensities[idx] = clamp(intensity | 0, 0, 255);
  buf.pendingCueCount = idx + 1;
}

function pushTimelineEvent(
  state: SimState,
  severity: 'nominal' | 'elevated' | 'warning' | 'critical',
  headline: string,
  causeSummary: string,
  targetFloorId: FloorId,
  targetEntityId: string,
): void {
  const slotIdx = state.timelineHead;
  const slot = state.timelinePool[slotIdx];
  if (slot) {
    slot.id = EVENT_IDS[slotIdx] ?? 'evt-00';
    slot.day = state.day;
    slot.severity = severity;
    slot.headline = headline;
    slot.causeSummary = causeSummary;
    slot.targetFloorId = targetFloorId;
    slot.targetEntityId = targetEntityId;
  }
  state.timelineHead = (slotIdx + 1) % PERF_CAPS.MAX_TIMELINE_EVENTS;
  if (state.timelineCount < PERF_CAPS.MAX_TIMELINE_EVENTS) {
    state.timelineCount += 1;
  }
  state.nextEventCounter += 1;
}

function findCrisisByKindAndEntity(
  state: SimState,
  kind: CrisisKind,
  entityId: string,
): CrisisSlot | null {
  for (let i = 0; i < state.crises.length; i++) {
    const c = state.crises[i];
    if (c && c.active && c.kind === kind && c.entityId === entityId) {
      return c;
    }
  }
  return null;
}

function hasActiveCrisisOfKind(state: SimState, kind: CrisisKind): boolean {
  for (let i = 0; i < state.crises.length; i++) {
    const c = state.crises[i];
    if (c && c.active && c.kind === kind) {
      return true;
    }
  }
  return false;
}

function activateCrisis(
  state: SimState,
  kind: CrisisKind,
  severity: 'warning' | 'critical',
  floorId: FloorId,
  entityId: string,
): boolean {
  if (findCrisisByKindAndEntity(state, kind, entityId) !== null) {
    return false;
  }
  for (let i = 0; i < state.crises.length; i++) {
    const slot = state.crises[i];
    if (slot && !slot.active) {
      slot.active = true;
      slot.kind = kind;
      slot.severity = severity;
      slot.floorId = floorId;
      slot.entityId = entityId;
      slot.ticksActive = 0;
      return true;
    }
  }
  return false;
}

function clearCrisesByKindAndEntity(
  state: SimState,
  kind: CrisisKind,
  entityId: string,
): void {
  for (let i = 0; i < state.crises.length; i++) {
    const c = state.crises[i];
    if (c && c.active && c.kind === kind && (entityId === '' || c.entityId === entityId)) {
      c.active = false;
      c.ticksActive = 0;
    }
  }
}

export function findRack(state: Readonly<SimState>, entityId: string): RackUnit | null {
  for (let i = 0; i < state.racks.length; i++) {
    const r = state.racks[i];
    if (r && r.id === entityId) return r;
  }
  return null;
}

export function findDesk(state: Readonly<SimState>, entityId: string): DeskUnit | null {
  for (let i = 0; i < state.desks.length; i++) {
    const d = state.desks[i];
    if (d && d.id === entityId) return d;
  }
  return null;
}

export function findStaff(state: Readonly<SimState>, staffId: string): StaffUnit | null {
  for (let i = 0; i < state.staff.length; i++) {
    const s = state.staff[i];
    if (s && s.id === staffId) return s;
  }
  return null;
}

function recomputeDerivedKpis(state: SimState): void {
  let totalPowerDraw = 0;
  let activeRackCount = 0;
  let pushingCount = 0;
  let rackTierSum = 0;

  for (let i = 0; i < state.racks.length; i++) {
    const r = state.racks[i];
    if (!r) continue;
    if (!r.isOff && !r.isBroken && !state.breakerTripped) {
      activeRackCount += 1;
      rackTierSum += r.tier;
      const mult = r.pushingHard ? 1.55 : 1.0;
      totalPowerDraw += r.powerDraw * r.tier * mult;
      if (r.pushingHard) pushingCount += 1;
    }
  }

  let totalPowerCap = 0;
  for (let i = 0; i < state.powerCells.length; i++) {
    const p = state.powerCells[i];
    if (p) totalPowerCap += p.powerCapacity * p.tier;
  }

  let totalCoolingCap = 0;
  for (let i = 0; i < state.coolers.length; i++) {
    const c = state.coolers[i];
    if (c) totalCoolingCap += c.coolingCapacity * c.tier;
  }

  const effectiveCap = Math.max(1, Math.min(totalPowerCap, totalCoolingCap));
  state.powerCoolingPct = clamp((totalPowerDraw / effectiveCap) * 100, 0, 120);

  let activeTrainingDesks = 0;
  for (let i = 0; i < state.desks.length; i++) {
    const d = state.desks[i];
    if (d && d.activeTask !== 'IDLE') activeTrainingDesks += 1;
  }

  if (activeRackCount === 0 || state.breakerTripped) {
    state.computeUsedPct = 0;
  } else {
    const demand = 25 + activeTrainingDesks * 18 + pushingCount * 12;
    const supply = Math.max(1, rackTierSum * 24);
    state.computeUsedPct = clamp((demand / supply) * 100, 0, 100);
  }

  let energySum = 0;
  for (let i = 0; i < state.staff.length; i++) {
    const s = state.staff[i];
    if (s) energySum += s.energy;
  }
  state.teamEnergyPct = state.staff.length > 0 ? clamp(energySum / state.staff.length, 0, 100) : 0;

  const rackBurn = state.racks.length * 160_000 + pushingCount * 75_000;
  const coolerBurn = state.coolers.length * 55_000 + state.powerCells.length * 60_000;
  const staffBurn = state.staff.length * 220_000;
  state.monthlyBurn = Math.max(250_000, rackBurn + coolerBurn + staffBurn);
  state.runwayMonths = Math.max(0, state.cashLeft / state.monthlyBurn);
}

/**
 * Advances the simulation by exactly one deterministic fixed tick.
 * ZERO heap allocations, ZERO template strings, ZERO JSON.stringify.
 */
export function stepFixed(state: SimState): void {
  const buf = state.buffers;
  if (buf.audioCuesFlushed) {
    buf.pendingCueCount = 0;
    buf.audioCuesFlushed = false;
  }

  state.tick += 1;
  state.day = 1 + ((state.tick / TICKS_PER_DAY) | 0);

  if (state.releaseCooldownTicks > 0) state.releaseCooldownTicks -= 1;
  if (state.pitchCooldownTicks > 0) state.pitchCooldownTicks -= 1;
  if (state.breakthroughBannerTicks > 0) state.breakthroughBannerTicks -= 1;

  // 1. B1 Server Basement: cooling, heat, breaker
  let totalCoolingCap = 0;
  for (let i = 0; i < state.coolers.length; i++) {
    const c = state.coolers[i];
    if (c) totalCoolingCap += c.coolingCapacity * c.tier;
  }

  let totalPowerCap = 0;
  for (let i = 0; i < state.powerCells.length; i++) {
    const p = state.powerCells[i];
    if (p) totalPowerCap += p.powerCapacity * p.tier;
  }

  let activeRacks = 0;
  let totalPowerDraw = 0;
  for (let i = 0; i < state.racks.length; i++) {
    const r = state.racks[i];
    if (!r) continue;
    if (!r.isOff && !r.isBroken && !state.breakerTripped) {
      activeRacks += 1;
      totalPowerDraw += r.powerDraw * r.tier * (r.pushingHard ? 1.55 : 1.0);
    }
  }

  if (!state.breakerTripped && totalPowerDraw > totalPowerCap * 1.08) {
    state.breakerTripped = true;
    state.powerOutageTicks = 1;
    if (activateCrisis(state, 'POWER_OUTAGE', 'critical', 'B1', 'power-b1-01')) {
      pushTimelineEvent(
        state,
        'critical',
        'Power Outage in Server Basement',
        'Power load topped building limit.',
        'B1',
        'power-b1-01',
      );
      pushAudioCue(state, AudioCueId.PowerOutageAlarm, 0, 240);
    }
  } else if (state.breakerTripped) {
    state.powerOutageTicks += 1;
  }

  const coolingPerRack = activeRacks > 0 ? totalCoolingCap / activeRacks : totalCoolingCap;

  for (let i = 0; i < state.racks.length; i++) {
    const r = state.racks[i];
    if (!r) continue;

    if (r.isOff || r.isBroken || state.breakerTripped) {
      r.heat = clamp(r.heat - 3.2, 22, 100);
      r.overheatTicks = 0;
      continue;
    }

    const heatGain = (r.pushingHard ? 5.6 : 2.2) * (1 + (r.tier - 1) * 0.15);
    const coolDrop = coolingPerRack * 0.095;
    r.heat = clamp(r.heat + heatGain - coolDrop, 22, 100);

    if (r.heat >= 85) {
      r.overheatTicks += 1;
      if (activateCrisis(state, 'RACK_OVERHEATING', 'critical', 'B1', r.id)) {
        pushTimelineEvent(
          state,
          'critical',
          'Rack Overheating in Server Basement',
          'Cool it down before hardware fails.',
          'B1',
          r.id,
        );
        pushAudioCue(state, AudioCueId.RackOverheatAlert, 0, 220);
      }
      if (r.heat >= 99 && r.overheatTicks >= 12) {
        r.isBroken = true;
        r.pushingHard = false;
        r.overheatTicks = 0;
        pushAudioCue(state, AudioCueId.BreakerThrow, 0, 200);
      }
    } else if (r.heat < 70) {
      r.overheatTicks = 0;
      clearCrisesByKindAndEntity(state, 'RACK_OVERHEATING', r.id);
    }
  }

  // 2. F1 Research Floor: staff energy & desk tasks
  const computeFactor = state.breakerTripped ? 0 : Math.max(0.2, activeRacks * 0.28);
  let pushingBonus = 0;
  for (let i = 0; i < state.racks.length; i++) {
    const r = state.racks[i];
    if (r && r.pushingHard && !r.isOff && !r.isBroken && !state.breakerTripped) {
      pushingBonus += 0.25;
    }
  }

  for (let i = 0; i < state.staff.length; i++) {
    const s = state.staff[i];
    if (!s) continue;

    if (s.restingTicks > 0) {
      s.restingTicks -= 1;
      s.energy = clamp(s.energy + 2.4, 0, 100);
      if (s.energy >= 55) {
        s.burnedOut = false;
        clearCrisesByKindAndEntity(state, 'TEAM_BURNOUT', s.id);
      }
      continue;
    }

    const assignedDesk = findDesk(state, s.assignedEntityId);
    const workingHard = assignedDesk !== null && assignedDesk.activeTask !== 'IDLE';
    const drain = workingHard ? 0.55 : 0.12;
    s.energy = clamp(s.energy - drain, 0, 100);

    if (s.energy <= 20 && !s.burnedOut) {
      s.burnedOut = true;
      if (activateCrisis(state, 'TEAM_BURNOUT', 'warning', 'F1', s.id)) {
        pushTimelineEvent(
          state,
          'warning',
          'Team Burnout on Research Floor',
          'A researcher needs a break soon.',
          'F1',
          s.id,
        );
        pushAudioCue(state, AudioCueId.StaffChatterStressed, 1, 170);
      }
    }
  }

  for (let i = 0; i < state.desks.length; i++) {
    const d = state.desks[i];
    if (!d || d.activeTask === 'IDLE') continue;

    const worker = findStaff(state, d.assignedStaffId);
    if (!worker || worker.restingTicks > 0 || worker.burnedOut) {
      continue;
    }

    const energyMult = 0.4 + (worker.energy / 100) * 0.8;
    if (d.activeTask === 'TRAINING') {
      const progressStep = (2.1 + computeFactor + pushingBonus) * energyMult * d.tier;
      d.taskProgress = clamp(d.taskProgress + progressStep, 0, 100);
      state.safetyRisk = clamp(state.safetyRisk + 0.14 + pushingBonus * 0.08, 0, 100);

      if (d.taskProgress >= 100) {
        d.activeTask = 'IDLE';
        d.taskProgress = 0;
        const smartsGain = 4.5 + d.tier * 1.2 + pushingBonus * 1.5;
        state.aiSmarts = clamp(state.aiSmarts + smartsGain, 0, 200);
        state.labValue += Math.round(smartsGain * 3_500_000);
        state.breakthroughBannerTicks = 24;
        pushTimelineEvent(
          state,
          'nominal',
          'Big Training Run finished strong',
          'AI Smarts and Lab Value jumped up.',
          'F1',
          d.id,
        );
        pushAudioCue(state, AudioCueId.BreakthroughChime, 1, 210);
      }
    } else if (d.activeTask === 'SAFETY') {
      const progressStep = 3.2 * energyMult * d.tier;
      d.taskProgress = clamp(d.taskProgress + progressStep, 0, 100);
      state.safetyRisk = clamp(state.safetyRisk - 0.55, 0, 100);

      if (d.taskProgress >= 100) {
        d.activeTask = 'IDLE';
        d.taskProgress = 0;
        state.safetyRisk = clamp(state.safetyRisk - 8, 0, 100);
        state.boardConfidence = clamp(state.boardConfidence + 4, 0, 100);
        clearCrisesByKindAndEntity(state, 'AI_GONE_ROGUE', '');
        pushTimelineEvent(
          state,
          'nominal',
          'Safety Check cleared risk',
          'Research Floor lowered Safety Risk.',
          'F1',
          d.id,
        );
        pushAudioCue(state, AudioCueId.CanaryEnvelope, 1, 180);
      }
    }
  }

  // 3. F2 Boardroom: cash spend, crises, rival events
  recomputeDerivedKpis(state);
  const tickSpend = state.monthlyBurn / (30 * TICKS_PER_DAY);
  state.cashLeft = Math.max(0, state.cashLeft - tickSpend);

  if (state.safetyRisk >= 78 && !hasActiveCrisisOfKind(state, 'AI_GONE_ROGUE')) {
    if (activateCrisis(state, 'AI_GONE_ROGUE', 'critical', 'F2', BOARD_ENTITY_ID)) {
      state.boardConfidence = clamp(state.boardConfidence - 14, 0, 100);
      pushTimelineEvent(
        state,
        'critical',
        'AI Gone Rogue alert in Boardroom',
        'High Safety Risk triggered an incident.',
        'F2',
        BOARD_ENTITY_ID,
      );
      pushAudioCue(state, AudioCueId.SafetyBreachAlert, 2, 245);
    }
  }

  if (
    (state.boardConfidence <= 35 || state.runwayMonths < 3.0) &&
    !hasActiveCrisisOfKind(state, 'BOARD_PANIC')
  ) {
    if (activateCrisis(state, 'BOARD_PANIC', 'warning', 'F2', BOARD_ENTITY_ID)) {
      pushTimelineEvent(
        state,
        'warning',
        'Board Panic on Executive Floor',
        'Investors want a win or calm meeting.',
        'F2',
        BOARD_ENTITY_ID,
      );
      pushAudioCue(state, AudioCueId.BoardCoupSwell, 2, 200);
    }
  }

  // Deterministic PRNG roll for occasional living-lab ambience & rival headlines
  const roll = nextFloat01(state.prng);
  if (state.tick % 48 === 0 && roll < 0.14 && !hasActiveCrisisOfKind(state, 'RIVAL_BREAKTHROUGH')) {
    if (activateCrisis(state, 'RIVAL_BREAKTHROUGH', 'warning', 'F2', BOARD_ENTITY_ID)) {
      state.labValue = Math.max(10_000_000, Math.round(state.labValue * 0.94));
      pushTimelineEvent(
        state,
        'warning',
        'Rival Breakthrough hit the news',
        'Respond fast or lose Lab Value.',
        'F2',
        BOARD_ENTITY_ID,
      );
      pushAudioCue(state, AudioCueId.UiCrisisPinPing, 255, 190);
    }
  } else if (state.tick % 60 === 0 && roll > 0.72) {
    pushAudioCue(
      state,
      state.teamEnergyPct < 45 ? AudioCueId.StaffChatterStressed : AudioCueId.StaffChatterCalm,
      1,
      90,
    );
  }

  // Age active crises
  for (let i = 0; i < state.crises.length; i++) {
    const c = state.crises[i];
    if (c && c.active) {
      c.ticksActive += 1;
      if (c.kind === 'AI_GONE_ROGUE' && c.ticksActive % 12 === 0) {
        state.boardConfidence = clamp(state.boardConfidence - 2, 0, 100);
      }
    }
  }

  recomputeDerivedKpis(state);
}

export function dispatchCommand(state: SimState, command: Command): boolean {
  switch (command.type) {
    case 'BUILD_UNIT': {
      const cost = UNIT_COSTS[command.unitKind];
      if (state.cashLeft < cost) return false;

      if (command.unitKind === 'SERVER_RACK') {
        if (state.racks.length >= PERF_CAPS.MAX_RACKS) return false;
        const idx = state.racks.length;
        state.cashLeft -= cost;
        state.racks.push({
          id: command.slotId,
          numericId: state.nextEntityNumericId++,
          x: -4.5 + (idx % 6) * 2.2,
          y: 0,
          z: -2.0 + ((idx / 6) | 0) * 2.4,
          radius: 1.1,
          tier: 1,
          heat: 30,
          powerDraw: 18,
          pushingHard: false,
          isOff: false,
          isBroken: false,
          overheatTicks: 0,
        });
        pushAudioCue(state, AudioCueId.BuildPlace, 0, 180);
        recomputeDerivedKpis(state);
        return true;
      }

      if (command.unitKind === 'COOLER') {
        const idx = state.coolers.length;
        state.cashLeft -= cost;
        state.coolers.push({
          id: command.slotId,
          numericId: state.nextEntityNumericId++,
          x: -4.5 + idx * 2.5,
          y: 0,
          z: 3.0,
          radius: 1.2,
          tier: 1,
          coolingCapacity: 60,
        });
        pushAudioCue(state, AudioCueId.BuildPlace, 0, 180);
        recomputeDerivedKpis(state);
        return true;
      }

      if (command.unitKind === 'POWER_CELL') {
        const idx = state.powerCells.length;
        state.cashLeft -= cost;
        state.powerCells.push({
          id: command.slotId,
          numericId: state.nextEntityNumericId++,
          x: -1.5 + idx * 2.5,
          y: 0,
          z: 3.0,
          radius: 1.2,
          tier: 1,
          powerCapacity: 65,
        });
        pushAudioCue(state, AudioCueId.BuildPlace, 0, 180);
        recomputeDerivedKpis(state);
        return true;
      }

      if (command.unitKind === 'DESK') {
        const idx = state.desks.length;
        state.cashLeft -= cost;
        state.desks.push({
          id: command.slotId,
          numericId: state.nextEntityNumericId++,
          x: -4.0 + (idx % 6) * 2.2,
          y: 4,
          z: -1.5 + ((idx / 6) | 0) * 2.4,
          radius: 1.1,
          tier: 1,
          assignedStaffId: '',
          activeTask: 'IDLE',
          taskProgress: 0,
        });
        pushAudioCue(state, AudioCueId.BuildPlace, 1, 180);
        recomputeDerivedKpis(state);
        return true;
      }
      return false;
    }

    case 'UPGRADE_UNIT': {
      const rack = findRack(state, command.entityId);
      if (rack) {
        const cost = UNIT_COSTS.UPGRADE_BASE * rack.tier;
        if (rack.tier >= 3 || state.cashLeft < cost) return false;
        state.cashLeft -= cost;
        rack.tier += 1;
        pushAudioCue(state, AudioCueId.BuildPlace, 0, 190);
        recomputeDerivedKpis(state);
        return true;
      }
      const desk = findDesk(state, command.entityId);
      if (desk) {
        const cost = UNIT_COSTS.UPGRADE_BASE * desk.tier;
        if (desk.tier >= 3 || state.cashLeft < cost) return false;
        state.cashLeft -= cost;
        desk.tier += 1;
        pushAudioCue(state, AudioCueId.BuildPlace, 1, 190);
        recomputeDerivedKpis(state);
        return true;
      }
      return false;
    }

    case 'PUSH_HARD': {
      const rack = findRack(state, command.entityId);
      if (!rack || rack.isBroken) return false;
      rack.pushingHard = command.enabled;
      if (command.enabled) {
        rack.isOff = false;
      }
      state.onboardingMask = (state.onboardingMask | OnboardingMilestone.InspectedRack) >>> 0;
      pushAudioCue(state, AudioCueId.UiCommitDetent, 0, 175);
      recomputeDerivedKpis(state);
      return true;
    }

    case 'COOL_DOWN': {
      const rack = findRack(state, command.entityId);
      if (!rack) return false;
      rack.pushingHard = false;
      rack.heat = clamp(rack.heat - 25, 22, 100);
      rack.overheatTicks = 0;
      clearCrisesByKindAndEntity(state, 'RACK_OVERHEATING', rack.id);
      state.onboardingMask =
        (state.onboardingMask | OnboardingMilestone.BalancedPowerOrCooling) >>> 0;
      pushAudioCue(state, AudioCueId.BreakerThrow, 0, 185);
      recomputeDerivedKpis(state);
      return true;
    }

    case 'FIX_RACK': {
      const rack = findRack(state, command.entityId);
      if (!rack) return false;
      if (state.cashLeft < UNIT_COSTS.FIX_RACK) return false;
      state.cashLeft -= UNIT_COSTS.FIX_RACK;
      rack.isBroken = false;
      rack.isOff = false;
      rack.pushingHard = false;
      rack.heat = 35;
      rack.overheatTicks = 0;
      state.breakerTripped = false;
      state.powerOutageTicks = 0;
      clearCrisesByKindAndEntity(state, 'RACK_OVERHEATING', rack.id);
      clearCrisesByKindAndEntity(state, 'POWER_OUTAGE', '');
      pushAudioCue(state, AudioCueId.BuildPlace, 0, 200);
      recomputeDerivedKpis(state);
      return true;
    }

    case 'SHUT_OFF_RACK': {
      const rack = findRack(state, command.entityId);
      if (!rack) return false;
      rack.isOff = true;
      rack.pushingHard = false;
      clearCrisesByKindAndEntity(state, 'RACK_OVERHEATING', rack.id);
      state.onboardingMask =
        (state.onboardingMask | OnboardingMilestone.BalancedPowerOrCooling) >>> 0;
      pushAudioCue(state, AudioCueId.BreakerThrow, 0, 170);
      recomputeDerivedKpis(state);
      return true;
    }

    case 'START_TRAINING_RUN': {
      const desk = findDesk(state, command.entityId);
      if (!desk || state.cashLeft < UNIT_COSTS.TRAINING_RUN) return false;
      state.cashLeft -= UNIT_COSTS.TRAINING_RUN;
      desk.activeTask = 'TRAINING';
      desk.taskProgress = 0;
      pushTimelineEvent(
        state,
        'nominal',
        'Started Big Training Run',
        'Research Floor is leveling up AI Smarts.',
        'F1',
        desk.id,
      );
      pushAudioCue(state, AudioCueId.UiCommitDetent, 1, 190);
      recomputeDerivedKpis(state);
      return true;
    }

    case 'RUN_SAFETY_CHECK': {
      const desk = findDesk(state, command.entityId);
      if (!desk) return false;
      desk.activeTask = 'SAFETY';
      desk.taskProgress = 0;
      pushTimelineEvent(
        state,
        'nominal',
        'Started Safety Check on F1',
        'Pausing raw speed to lower Safety Risk.',
        'F1',
        desk.id,
      );
      pushAudioCue(state, AudioCueId.CanaryEnvelope, 1, 185);
      recomputeDerivedKpis(state);
      return true;
    }

    case 'TAKE_BREAK': {
      const member = findStaff(state, command.staffId);
      if (!member) return false;
      member.restingTicks = 36;
      member.energy = clamp(member.energy + 18, 0, 100);
      member.burnedOut = false;
      clearCrisesByKindAndEntity(state, 'TEAM_BURNOUT', member.id);
      pushAudioCue(state, AudioCueId.EspressoSteam, 1, 165);
      recomputeDerivedKpis(state);
      return true;
    }

    case 'MOVE_TEAM': {
      const member = findStaff(state, command.staffId);
      if (!member) return false;
      const targetDesk = findDesk(state, command.targetEntityId);
      const targetRack = findRack(state, command.targetEntityId);
      if (!targetDesk && !targetRack) return false;

      // Clear previous desk link if any
      const prevDesk = findDesk(state, member.assignedEntityId);
      if (prevDesk && prevDesk.assignedStaffId === member.id) {
        prevDesk.assignedStaffId = '';
      }
      member.assignedEntityId = command.targetEntityId;
      if (targetDesk) {
        targetDesk.assignedStaffId = member.id;
      }
      state.onboardingMask = (state.onboardingMask | OnboardingMilestone.MovedResearcher) >>> 0;
      pushAudioCue(state, AudioCueId.UiCommitDetent, 1, 160);
      recomputeDerivedKpis(state);
      return true;
    }

    case 'BOARDROOM_ACTION': {
      state.onboardingMask = (state.onboardingMask | OnboardingMilestone.HandledBoardDecision) >>> 0;
      if (command.action === 'PITCH_INVESTORS') {
        if (state.pitchCooldownTicks > 0) return false;
        const raised = Math.round(state.labValue * (0.08 + (state.boardConfidence / 100) * 0.08));
        state.cashLeft += raised;
        state.pitchCooldownTicks = 60;
        pushTimelineEvent(
          state,
          'nominal',
          'Investor pitch added fresh cash',
          'Runway extended from Boardroom round.',
          'F2',
          BOARD_ENTITY_ID,
        );
        pushAudioCue(state, AudioCueId.UiCommitDetent, 2, 200);
        recomputeDerivedKpis(state);
        return true;
      }

      if (command.action === 'SHIP_RELEASE') {
        if (state.releaseCooldownTicks > 0) return false;
        const boost = Math.round(state.aiSmarts * 1_800_000);
        state.labValue += boost;
        state.safetyRisk = clamp(state.safetyRisk + 8, 0, 100);
        state.boardConfidence = clamp(state.boardConfidence + 10, 0, 100);
        state.releaseCooldownTicks = 72;
        state.breakthroughBannerTicks = 30;
        clearCrisesByKindAndEntity(state, 'RIVAL_BREAKTHROUGH', '');
        pushTimelineEvent(
          state,
          'nominal',
          'Shipped new AI release to public',
          'Lab Value jumped while scrutiny rose.',
          'F2',
          BOARD_ENTITY_ID,
        );
        pushAudioCue(state, AudioCueId.ShipReleaseFanfare, 2, 230);
        recomputeDerivedKpis(state);
        return true;
      }

      if (command.action === 'CALM_BOARD') {
        state.boardConfidence = clamp(state.boardConfidence + 18, 0, 100);
        clearCrisesByKindAndEntity(state, 'BOARD_PANIC', '');
        pushTimelineEvent(
          state,
          'nominal',
          'Boardroom meeting calmed investors',
          'Board trust recovered on F2.',
          'F2',
          BOARD_ENTITY_ID,
        );
        pushAudioCue(state, AudioCueId.UiCommitDetent, 2, 180);
        recomputeDerivedKpis(state);
        return true;
      }
      return false;
    }

    case 'RESOLVE_CRISIS': {
      for (let i = 0; i < state.crises.length; i++) {
        const c = state.crises[i];
        if (c && c.active && c.id === command.crisisId) {
          c.active = false;
          c.ticksActive = 0;
          if (command.choiceIndex === 0) {
            state.cashLeft = Math.max(0, state.cashLeft - 500_000);
            state.safetyRisk = clamp(state.safetyRisk - 10, 0, 100);
          } else if (command.choiceIndex === 1) {
            state.boardConfidence = clamp(state.boardConfidence + 8, 0, 100);
          } else {
            state.safetyRisk = clamp(state.safetyRisk + 4, 0, 100);
          }
          if (c.kind === 'POWER_OUTAGE') {
            state.breakerTripped = false;
            state.powerOutageTicks = 0;
          }
          pushAudioCue(state, AudioCueId.UiCommitDetent, floorToCode(c.floorId), 195);
          recomputeDerivedKpis(state);
          return true;
        }
      }
      return false;
    }

    case 'COMPLETE_ONBOARDING_BIT': {
      state.onboardingMask = (state.onboardingMask | (command.bit & 0x0f)) >>> 0;
      return true;
    }

    case 'SET_SIM_SPEED': {
      state.simSpeed = command.multiplier;
      return true;
    }
  }
}

function computeMusicMood(state: Readonly<SimState>): MusicMood {
  let hasTier1Crisis = false;
  for (let i = 0; i < state.crises.length; i++) {
    const c = state.crises[i];
    if (
      c &&
      c.active &&
      (c.kind === 'RACK_OVERHEATING' || c.kind === 'POWER_OUTAGE' || c.kind === 'AI_GONE_ROGUE')
    ) {
      hasTier1Crisis = true;
      break;
    }
  }
  if (hasTier1Crisis || state.safetyRisk >= 75 || state.powerCoolingPct >= 100) {
    return MusicMood.CrisisTension;
  }
  if (state.breakthroughBannerTicks > 0) {
    return MusicMood.BreakthroughTriumph;
  }
  let anyPushing = false;
  for (let i = 0; i < state.racks.length; i++) {
    const r = state.racks[i];
    if (r && r.pushingHard && !r.isOff && !r.isBroken) {
      anyPushing = true;
      break;
    }
  }
  if (anyPushing || state.teamEnergyPct < 45 || state.runwayMonths < 4) {
    return MusicMood.CrunchPulse;
  }
  for (let i = 0; i < state.desks.length; i++) {
    const d = state.desks[i];
    if (d && d.activeTask !== 'IDLE') {
      return MusicMood.TrainingFlow;
    }
  }
  return MusicMood.CalmBuild;
}

/**
 * Publishes the current state into pre-allocated zero-GC TypedArray views.
 * ZERO heap allocations, ZERO template strings, ZERO JSON.stringify.
 */
export function publishSnapshot(state: SimState): Readonly<SimSnapshot> {
  const buf = state.buffers;
  const snap = buf.snapshot;

  snap.tick = state.tick;
  snap.day = state.day;
  snap.simSpeed = state.simSpeed;
  snap.runwayMonths = state.runwayMonths;
  snap.cashLeft = state.cashLeft;
  snap.labValue = state.labValue;
  snap.aiSmarts = state.aiSmarts;
  snap.safetyRisk = state.safetyRisk;
  snap.computeUsedPct = state.computeUsedPct;
  snap.powerCoolingPct = state.powerCoolingPct;
  snap.teamEnergyPct = state.teamEnergyPct;
  snap.onboardingMask = state.onboardingMask;

  // 1. Copy audio cues (strictly <= MAX_AUDIO_CUES_FRAME)
  const cueCount =
    buf.pendingCueCount <= PERF_CAPS.MAX_AUDIO_CUES_FRAME
      ? buf.pendingCueCount
      : PERF_CAPS.MAX_AUDIO_CUES_FRAME;
  snap.audioCues.count = cueCount;
  for (let i = 0; i < cueCount; i++) {
    snap.audioCues.cueIds[i] = buf.pendingCueIds[i] ?? 0;
    snap.audioCues.floors[i] = buf.pendingCueFloors[i] ?? 255;
    snap.audioCues.intensities[i] = buf.pendingCueIntensities[i] ?? 0;
  }
  buf.audioCuesFlushed = true;

  // 2. Populate PickingBoundsView (stride 6: [x, y, z, radius, floorIdx, entityId])
  const pb = snap.pickingBounds;
  const pData = pb.data;
  let pCount = 0;

  for (let i = 0; i < state.racks.length && pCount < PERF_CAPS.MAX_PICK_ENTITIES; i++) {
    const r = state.racks[i];
    if (!r) continue;
    const base = pCount * PICK_STRIDE;
    pData[base] = r.x;
    pData[base + 1] = r.y;
    pData[base + 2] = r.z;
    pData[base + 3] = r.radius;
    pData[base + 4] = 0; // B1
    pData[base + 5] = r.numericId;
    pCount += 1;
  }
  for (let i = 0; i < state.desks.length && pCount < PERF_CAPS.MAX_PICK_ENTITIES; i++) {
    const d = state.desks[i];
    if (!d) continue;
    const base = pCount * PICK_STRIDE;
    pData[base] = d.x;
    pData[base + 1] = d.y;
    pData[base + 2] = d.z;
    pData[base + 3] = d.radius;
    pData[base + 4] = 1; // F1
    pData[base + 5] = d.numericId;
    pCount += 1;
  }
  if (pCount < PERF_CAPS.MAX_PICK_ENTITIES) {
    const base = pCount * PICK_STRIDE;
    pData[base] = 0;
    pData[base + 1] = 8;
    pData[base + 2] = 0;
    pData[base + 3] = 2.0;
    pData[base + 4] = 2; // F2
    pData[base + 5] = BOARD_NUMERIC_ID;
    pCount += 1;
  }
  pb.count = pCount;

  // 3. Populate DiegeticBadgePoolView (strictly <= MAX_DIEGETIC_BADGES = 12)
  const badges = snap.badges;
  let bCount = 0;

  if (state.breakerTripped && bCount < PERF_CAPS.MAX_DIEGETIC_BADGES) {
    badges.entityIds[bCount] = 1701;
    badges.worldXYZ[bCount * 3] = -1.5;
    badges.worldXYZ[bCount * 3 + 1] = 1.6;
    badges.worldXYZ[bCount * 3 + 2] = 3.0;
    badges.kinds[bCount] = BadgeKind.PowerOutage;
    badges.severities[bCount] = 3;
    badges.valueInts[bCount] = state.powerOutageTicks;
    bCount += 1;
  }

  for (let i = 0; i < state.racks.length && bCount < PERF_CAPS.MAX_DIEGETIC_BADGES; i++) {
    const r = state.racks[i];
    if (!r) continue;
    if (r.heat >= 75 || r.isBroken) {
      badges.entityIds[bCount] = r.numericId;
      badges.worldXYZ[bCount * 3] = r.x;
      badges.worldXYZ[bCount * 3 + 1] = r.y + 1.8;
      badges.worldXYZ[bCount * 3 + 2] = r.z;
      badges.kinds[bCount] = BadgeKind.RackOverheating;
      badges.severities[bCount] = r.heat >= 88 || r.isBroken ? 3 : 2;
      badges.valueInts[bCount] = Math.round(r.heat);
      bCount += 1;
    }
  }

  for (let i = 0; i < state.staff.length && bCount < PERF_CAPS.MAX_DIEGETIC_BADGES; i++) {
    const s = state.staff[i];
    if (!s || !s.burnedOut) continue;
    const desk = findDesk(state, s.assignedEntityId);
    badges.entityIds[bCount] = s.numericId;
    badges.worldXYZ[bCount * 3] = desk ? desk.x : 0;
    badges.worldXYZ[bCount * 3 + 1] = 5.6;
    badges.worldXYZ[bCount * 3 + 2] = desk ? desk.z : 0;
    badges.kinds[bCount] = BadgeKind.TeamBurnout;
    badges.severities[bCount] = 2;
    badges.valueInts[bCount] = Math.round(s.energy);
    bCount += 1;
  }

  if (hasActiveCrisisOfKind(state, 'BOARD_PANIC') && bCount < PERF_CAPS.MAX_DIEGETIC_BADGES) {
    badges.entityIds[bCount] = BOARD_NUMERIC_ID;
    badges.worldXYZ[bCount * 3] = 0;
    badges.worldXYZ[bCount * 3 + 1] = 9.6;
    badges.worldXYZ[bCount * 3 + 2] = 0;
    badges.kinds[bCount] = BadgeKind.BoardPanic;
    badges.severities[bCount] = 2;
    badges.valueInts[bCount] = Math.round(state.boardConfidence);
    bCount += 1;
  }

  badges.count = bCount;

  // 4. Populate AudioTelemetryFrame in-place
  let heatSum = 0;
  for (let i = 0; i < state.racks.length; i++) {
    const r = state.racks[i];
    if (r) heatSum += r.heat;
  }
  const rackHeatAvg01 = state.racks.length > 0 ? clamp(heatSum / (state.racks.length * 100), 0, 1) : 0;

  let activeResearchers = 0;
  for (let i = 0; i < state.staff.length; i++) {
    const s = state.staff[i];
    if (s && s.restingTicks === 0 && !s.burnedOut) activeResearchers += 1;
  }

  const riskTerm = state.safetyRisk / 100;
  const powerTerm = clamp((state.powerCoolingPct - 60) / 60, 0, 1);
  const runwayTerm = state.runwayMonths < 4 ? (4 - state.runwayMonths) / 4 : 0;
  const tensionLevel = clamp(Math.max(riskTerm, powerTerm, runwayTerm), 0, 1);

  const tel = snap.audioTelemetry;
  tel.simSpeed = state.simSpeed;
  tel.mood = computeMusicMood(state);
  tel.tensionLevel = tensionLevel;
  tel.rackHeatAvg01 = rackHeatAvg01;
  tel.activeResearchers = activeResearchers;
  tel.activeFloor = state.activeFloor;
  tel.isCutawayView = state.isCutawayView;

  // 5. Populate recentTimeline in-place (newest-first, zero allocation)
  const tl = snap.recentTimeline;
  tl.length = state.timelineCount;
  for (let i = 0; i < state.timelineCount; i++) {
    const idx =
      (state.timelineHead - 1 - i + PERF_CAPS.MAX_TIMELINE_EVENTS) %
      PERF_CAPS.MAX_TIMELINE_EVENTS;
    const slot = state.timelinePool[idx];
    if (slot) {
      tl[i] = slot;
    }
  }

  return snap;
}

/**
 * Deterministic 32-bit FNV-1a hash over all canonical simulation state fields.
 * Used for determinism and save-roundtrip bit-identical verification.
 */
export function hashSimState(state: Readonly<SimState>): number {
  let h = 0x811c9dc5;

  const mixInt = (v: number): void => {
    const n = v | 0;
    h ^= n & 0xff;
    h = Math.imul(h, 0x01000193);
    h ^= (n >>> 8) & 0xff;
    h = Math.imul(h, 0x01000193);
    h ^= (n >>> 16) & 0xff;
    h = Math.imul(h, 0x01000193);
    h ^= (n >>> 24) & 0xff;
    h = Math.imul(h, 0x01000193);
  };

  const mixNum = (v: number): void => {
    mixInt(Math.round(v * 1000));
  };

  const mixStr = (s: string): void => {
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i) & 0xff;
      h = Math.imul(h, 0x01000193);
    }
  };

  mixInt(state.prng.seed);
  mixInt(state.prng.state);
  mixInt(state.tick);
  mixInt(state.day);
  mixNum(state.simSpeed);
  mixNum(state.cashLeft);
  mixNum(state.monthlyBurn);
  mixNum(state.runwayMonths);
  mixNum(state.labValue);
  mixNum(state.aiSmarts);
  mixNum(state.safetyRisk);
  mixNum(state.computeUsedPct);
  mixNum(state.powerCoolingPct);
  mixNum(state.teamEnergyPct);
  mixNum(state.boardConfidence);
  mixInt(state.onboardingMask);
  mixInt(state.breakerTripped ? 1 : 0);
  mixInt(state.powerOutageTicks);
  mixInt(state.releaseCooldownTicks);
  mixInt(state.pitchCooldownTicks);
  mixInt(state.breakthroughBannerTicks);
  mixInt(state.nextEntityNumericId);

  mixInt(state.racks.length);
  for (let i = 0; i < state.racks.length; i++) {
    const r = state.racks[i];
    if (!r) continue;
    mixStr(r.id);
    mixInt(r.tier);
    mixNum(r.heat);
    mixInt(r.pushingHard ? 1 : 0);
    mixInt(r.isOff ? 1 : 0);
    mixInt(r.isBroken ? 1 : 0);
    mixInt(r.overheatTicks);
  }

  mixInt(state.desks.length);
  for (let i = 0; i < state.desks.length; i++) {
    const d = state.desks[i];
    if (!d) continue;
    mixStr(d.id);
    mixInt(d.tier);
    mixStr(d.assignedStaffId);
    mixStr(d.activeTask);
    mixNum(d.taskProgress);
  }

  mixInt(state.staff.length);
  for (let i = 0; i < state.staff.length; i++) {
    const s = state.staff[i];
    if (!s) continue;
    mixStr(s.id);
    mixNum(s.energy);
    mixStr(s.assignedEntityId);
    mixInt(s.restingTicks);
    mixInt(s.burnedOut ? 1 : 0);
  }

  for (let i = 0; i < state.crises.length; i++) {
    const c = state.crises[i];
    if (!c) continue;
    mixInt(c.active ? 1 : 0);
    if (c.active) {
      mixStr(c.kind);
      mixStr(c.entityId);
      mixInt(c.ticksActive);
    }
  }

  mixInt(state.timelineCount);
  mixInt(state.timelineHead);

  return h >>> 0;
}

export type PreviewCommandFn = (
  state: Readonly<SimState>,
  command: Readonly<Command>,
) => AnchoredActionButton['preview'];

/**
 * Builds a compact 3–4 button anchored action card for B1 Rack, F1 Desk, or F2 Boardroom Table.
 * Cold path (called on UI selection, never in stepFixed).
 */
export function getAnchoredActionCard(
  state: Readonly<SimState>,
  entityId: string,
  previewFn: PreviewCommandFn,
): AnchoredActionCard | null {
  const rack = findRack(state, entityId);
  if (rack) {
    const pushCmd: Command = { type: 'PUSH_HARD', entityId: rack.id, enabled: !rack.pushingHard };
    const coolCmd: Command = { type: 'COOL_DOWN', entityId: rack.id };
    const fixCmd: Command = { type: 'FIX_RACK', entityId: rack.id };
    const offCmd: Command = { type: 'SHUT_OFF_RACK', entityId: rack.id };
    return {
      entityId: rack.id,
      title: GLOSSARY.actionCards.rackB1.title,
      floorId: GLOSSARY.actionCards.rackB1.floorId,
      buttons: [
        { id: 'push-hard', label: GLOSSARY.actions.pushHard.label, command: pushCmd, preview: previewFn(state, pushCmd) },
        { id: 'cool-down', label: GLOSSARY.actions.coolDown.label, command: coolCmd, preview: previewFn(state, coolCmd) },
        { id: 'fix-rack', label: GLOSSARY.actions.fixRack.label, command: fixCmd, preview: previewFn(state, fixCmd) },
        { id: 'shut-off', label: GLOSSARY.actions.shutOff.label, command: offCmd, preview: previewFn(state, offCmd) },
      ],
    };
  }

  const desk = findDesk(state, entityId);
  if (desk) {
    const staffId = desk.assignedStaffId || (state.staff[0] ? state.staff[0].id : 'staff-01');
    const nextDeskId =
      state.desks.length > 1 && state.desks[0] && state.desks[1]
        ? desk.id === state.desks[0].id
          ? state.desks[1].id
          : state.desks[0].id
        : desk.id;
    const trainCmd: Command = { type: 'START_TRAINING_RUN', entityId: desk.id };
    const safetyCmd: Command = { type: 'RUN_SAFETY_CHECK', entityId: desk.id };
    const breakCmd: Command = { type: 'TAKE_BREAK', staffId };
    const moveCmd: Command = { type: 'MOVE_TEAM', staffId, targetEntityId: nextDeskId };
    return {
      entityId: desk.id,
      title: GLOSSARY.actionCards.deskF1.title,
      floorId: GLOSSARY.actionCards.deskF1.floorId,
      buttons: [
        { id: 'train-ai', label: GLOSSARY.actions.startTraining.label, command: trainCmd, preview: previewFn(state, trainCmd) },
        { id: 'safety-check', label: GLOSSARY.actions.safetyCheck.label, command: safetyCmd, preview: previewFn(state, safetyCmd) },
        { id: 'take-break', label: GLOSSARY.actions.takeBreak.label, command: breakCmd, preview: previewFn(state, breakCmd) },
        { id: 'move-team', label: GLOSSARY.actions.moveTeam.label, command: moveCmd, preview: previewFn(state, moveCmd) },
      ],
    };
  }

  if (entityId === BOARD_ENTITY_ID) {
    const pitchCmd: Command = { type: 'BOARDROOM_ACTION', action: 'PITCH_INVESTORS' };
    const shipCmd: Command = { type: 'BOARDROOM_ACTION', action: 'SHIP_RELEASE' };
    const calmCmd: Command = { type: 'BOARDROOM_ACTION', action: 'CALM_BOARD' };
    return {
      entityId: BOARD_ENTITY_ID,
      title: GLOSSARY.actionCards.boardTableF2.title,
      floorId: GLOSSARY.actionCards.boardTableF2.floorId,
      buttons: [
        { id: 'pitch-investors', label: GLOSSARY.actions.pitchInvestors.label, command: pitchCmd, preview: previewFn(state, pitchCmd) },
        { id: 'ship-release', label: GLOSSARY.actions.shipRelease.label, command: shipCmd, preview: previewFn(state, shipCmd) },
        { id: 'calm-board', label: GLOSSARY.actions.calmBoard.label, command: calmCmd, preview: previewFn(state, calmCmd) },
      ],
    };
  }

  return null;
}
