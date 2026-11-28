// ============================================================================
// FRONTIER AI LAB 3.0 — FROZEN PROTOCOL CONTRACTS (packages/frontier-protocol)
// Leaf package: ZERO DOM, Three.js, WebAudio, Node, or Cloudflare imports.
// ============================================================================

export const SAVE_SCHEMA_VERSION = 1 as const;
export const MAX_SAVE_PAYLOAD_BYTES = 65_536 as const; // 64 KB hard cap

export const PERF_CAPS = {
  MAX_RACKS: 128,
  MAX_STAFF: 64,
  MAX_PICK_ENTITIES: 256,
  MAX_AUDIO_CUES_FRAME: 32,
  MAX_DIEGETIC_BADGES: 12,
  MAX_TIMELINE_EVENTS: 20,
  MAX_TICKS_PER_FRAME: 8,
} as const;

export const PICK_STRIDE = 6 as const; // [x, y, z, radius, floorIdx, entityId]

// ============================================================================
// 1. PLAIN-ENGLISH DOMAIN IDENTIFIERS
// ============================================================================

export type FloorId = 'B1' | 'F1' | 'F2';

export type KpiId =
  | 'runway'
  | 'labValue'
  | 'aiSmarts'
  | 'safetyRisk'
  | 'compute'
  | 'powerCooling'
  | 'teamEnergy';

export type AlertSeverity = 'nominal' | 'elevated' | 'warning' | 'critical';
export type ThemeMode = 'SunlitMediumPoly' | 'HighContrastWarm';
export type ColorblindPreset = 'None' | 'Deuteranopia' | 'Protanopia' | 'Tritanopia';

export type SyncStatus =
  | 'GUEST_LOCAL'
  | 'SYNCED'
  | 'DIRTY_LOCAL'
  | 'SYNCING'
  | 'CONFLICT_409'
  | 'OFFLINE';

export const OnboardingMilestone = {
  None: 0,
  InspectedRack: 1 << 0,
  MovedResearcher: 1 << 1,
  BalancedPowerOrCooling: 1 << 2,
  HandledBoardDecision: 1 << 3,
} as const;
export type OnboardingMilestonesMask = number;

// ============================================================================
// 2. ZERO-GC TYPEDARRAY VIEWS (60/120 FPS RENDER & AUDIO BRIDGE)
// ============================================================================

export interface PickingBoundsView {
  readonly count: number;
  readonly data: Float32Array; // len = MAX_PICK_ENTITIES * PICK_STRIDE
}

export const enum BadgeKind {
  None = 0,
  RackOverheating = 1,
  PowerOutage = 2,
  TrainingDone = 3,
  TeamBurnout = 4,
  BoardPanic = 5,
  UpgradeReady = 6,
}

export interface DiegeticBadgePoolView {
  readonly count: number;          // 0..12
  readonly entityIds: Uint32Array; // len 12
  readonly worldXYZ: Float32Array; // len 36
  readonly kinds: Uint8Array;      // len 12
  readonly severities: Uint8Array; // len 12 (0..3)
  readonly valueInts: Int32Array;  // len 12
}

export const enum AudioCueId {
  None = 0,
  // 6 Tactile UI Cues
  UiHoverTick = 1,
  UiPreviewWarnHum = 2,
  UiCommitDetent = 3,
  UiUndoWhoosh = 4,
  UiFloorChime = 5,
  UiCrisisPinPing = 6,
  // Building & Hardware Foley
  BuildPlace = 10,
  BuildSell = 11,
  BreakerThrow = 12,
  CanaryEnvelope = 13,
  // Living Lab & Chatter
  StaffChatterCalm = 20,
  StaffChatterStressed = 21,
  StaffChatterHyped = 22,
  EspressoSteam = 23,
  WhiteboardMarker = 24,
  // Crises & Executive Stingers
  RackOverheatAlert = 30,
  PowerOutageAlarm = 31,
  SafetyBreachAlert = 32,
  BoardCoupSwell = 33,
  BreakthroughChime = 34,
  ShipReleaseFanfare = 35,
}

export const enum MusicMood {
  CalmBuild = 0,
  TrainingFlow = 1,
  CrunchPulse = 2,
  CrisisTension = 3,
  BreakthroughTriumph = 4,
}

export interface AudioCueRingView {
  readonly count: number;       // 0..32
  readonly cueIds: Uint16Array; // len 32 (AudioCueId)
  readonly floors: Uint8Array;  // len 32 (0=B1, 1=F1, 2=F2, 255=Global)
  readonly intensities: Uint8Array; // len 32 (0..255)
}

export interface AudioTelemetryFrame {
  readonly simSpeed: 0 | 0.25 | 1 | 2 | 4;
  readonly mood: MusicMood;
  readonly tensionLevel: number;     // 0..1
  readonly rackHeatAvg01: number;    // 0..1 drives B1 fan pitch
  readonly activeResearchers: number; // drives F1 keyboard cluster density
  readonly activeFloor: FloorId;
  readonly isCutawayView: boolean;
}

// ============================================================================
// 3. COMMANDS, INTUITION APIS & SNAPSHOTS
// ============================================================================

export type Command =
  | { type: 'BUILD_UNIT'; slotId: string; unitKind: 'SERVER_RACK' | 'COOLER' | 'DESK' | 'POWER_CELL' }
  | { type: 'UPGRADE_UNIT'; entityId: string }
  | { type: 'PUSH_HARD'; entityId: string; enabled: boolean }
  | { type: 'COOL_DOWN'; entityId: string }
  | { type: 'FIX_RACK'; entityId: string }
  | { type: 'SHUT_OFF_RACK'; entityId: string }
  | { type: 'START_TRAINING_RUN'; entityId: string }
  | { type: 'RUN_SAFETY_CHECK'; entityId: string }
  | { type: 'TAKE_BREAK'; staffId: string }
  | { type: 'MOVE_TEAM'; staffId: string; targetEntityId: string }
  | { type: 'BOARDROOM_ACTION'; action: 'PITCH_INVESTORS' | 'SHIP_RELEASE' | 'CALM_BOARD' }
  | { type: 'RESOLVE_CRISIS'; crisisId: string; choiceIndex: 0 | 1 | 2 }
  | { type: 'COMPLETE_ONBOARDING_BIT'; bit: number }
  | { type: 'SET_SIM_SPEED'; multiplier: 0 | 0.25 | 1 | 2 | 4 };

export interface MetricDelta {
  readonly kpi: KpiId;
  readonly label: string;          // Plain English from PLAIN_ENGLISH_GLOSSARY.md
  readonly formattedDelta: string; // e.g. "-12%", "+4%/wk", "-1.4 mo"
  readonly numericDelta: number;
  readonly sentiment: 'positive' | 'neutral' | 'caution' | 'danger';
}

export interface RiskFlag {
  readonly code: string;
  readonly severity: 'warning' | 'critical';
  readonly plainEnglishWarning: string;
}

export interface ActionPreviewDelta {
  readonly commandId: string;
  readonly canExecute: boolean;
  readonly blockedReason?: string;
  readonly oneLineWhy: string;
  readonly deltas: readonly MetricDelta[]; // Max 3–4
  readonly riskFlags: readonly RiskFlag[];
}

export interface AnchoredActionButton {
  readonly id: string;
  readonly label: string; // Plain English: "Push Hard", "Cool Down", "Safety Check"
  readonly command: Command;
  readonly preview: ActionPreviewDelta;
}

export interface AnchoredActionCard {
  readonly entityId: string;
  readonly title: string;
  readonly floorId: FloorId;
  readonly buttons: readonly AnchoredActionButton[]; // Strictly 3–4 buttons max
}

export interface CausalDriver {
  readonly id: string;
  readonly label: string;      // e.g. "Rack B1-03 Pushing Hard"
  readonly impactText: string; // e.g. "-18% Power"
  readonly sentiment: 'positive' | 'caution' | 'danger';
  readonly targetFloorId: FloorId;
  readonly targetEntityId?: string;
}

export interface TimelineEvent {
  readonly id: string;
  readonly day: number;
  readonly severity: AlertSeverity;
  readonly headline: string;
  readonly causeSummary: string;
  readonly targetFloorId: FloorId;
  readonly targetEntityId?: string;
}

export interface SimSnapshot {
  readonly tick: number;
  readonly day: number;
  readonly simSpeed: 0 | 0.25 | 1 | 2 | 4;
  readonly runwayMonths: number;
  readonly cashLeft: number;
  readonly labValue: number;
  readonly aiSmarts: number;
  readonly safetyRisk: number;     // 0..100
  readonly computeUsedPct: number; // 0..100
  readonly powerCoolingPct: number;// 0..120
  readonly teamEnergyPct: number;  // 0..100
  readonly onboardingMask: OnboardingMilestonesMask;
  readonly audioTelemetry: AudioTelemetryFrame;
  readonly audioCues: AudioCueRingView;
  readonly badges: DiegeticBadgePoolView;
  readonly pickingBounds: PickingBoundsView;
  readonly recentTimeline: readonly TimelineEvent[];
}

export interface IFrontierCoreIntuition<TState> {
  previewCommand(state: Readonly<TState>, command: Readonly<Command>): ActionPreviewDelta;
  getKpiDrivers(state: Readonly<TState>, kpi: KpiId): readonly CausalDriver[];
  getRecentTimeline(state: Readonly<TState>, limit?: number): readonly TimelineEvent[];
}

// ============================================================================
// 4. QUALITY TIERS, SPLIT SETTINGS & CLOUDFLARE SAVE ENVELOPE
// ============================================================================

export type QualityTierId = 'LOW' | 'HIGH';

export interface QualityTierConfig {
  readonly id: QualityTierId;
  readonly targetFps: number;
  readonly maxPixelRatio: number;
  readonly dynamicScaleMin: number;
  readonly shadowMapSize: 1024 | 2048;
  readonly maxShadowDistM: number;
  readonly enableBloom: boolean;
  readonly maxDrawCalls: number;
  readonly maxTriangles: number;
  readonly maxAudioVoices: number;
}

export const QUALITY_TIERS: Record<QualityTierId, QualityTierConfig> = {
  LOW: {
    id: 'LOW',
    targetFps: 60,
    maxPixelRatio: 1.0,
    dynamicScaleMin: 0.85,
    shadowMapSize: 1024,
    maxShadowDistM: 32,
    enableBloom: false,
    maxDrawCalls: 65,
    maxTriangles: 180_000,
    maxAudioVoices: 10,
  },
  HIGH: {
    id: 'HIGH',
    targetFps: 120,
    maxPixelRatio: 1.5,
    dynamicScaleMin: 1.0,
    shadowMapSize: 2048,
    maxShadowDistM: 42,
    enableBloom: true,
    maxDrawCalls: 90,
    maxTriangles: 260_000,
    maxAudioVoices: 12,
  },
};

export interface KeybindMap {
  readonly timeSlowToggle: string; // "Space"
  readonly timeFast: string;       // "ShiftLeft"
  readonly floorB1: string;        // "Digit1"
  readonly floorF1: string;        // "Digit2"
  readonly floorF2: string;        // "Digit3"
  readonly themeQuickSwap: string; // "KeyV"
}

/** Synced per account in Cloudflare D1 — Human preferences only */
export interface CloudSettings {
  readonly schemaVersion: 2;
  readonly updatedAtUtc: string;
  readonly hasCompletedFirstLaunchSetup: boolean;
  readonly onboardingMilestonesMask: OnboardingMilestonesMask;
  readonly theme: {
    readonly visualTheme: ThemeMode;
    readonly themeTransitionMs: number;
  };
  readonly controls: {
    readonly inputSchemaVersion: 1;
    readonly keybinds: KeybindMap;
    readonly fastForwardMode: 'Hold' | 'Toggle';
    readonly protectedKeys: readonly ['Escape'];
  };
  readonly accessibility: {
    readonly colorblindPreset: ColorblindPreset;
    readonly alwaysPairStatusIcons: boolean;
    readonly reducedScreenShake: boolean;
    readonly reducedCrisisStrobe: boolean;
    readonly autoSlowMoOnTier1Crisis: boolean;
  };
  readonly saves: {
    readonly ironmanRollingSlots: 3;
    readonly autoSaveIntervalMinutes: number;
    readonly flightRecorderTickWindow: number;
  };
}

/** Stored ONLY in browser localStorage — Hardware/device preferences */
export interface LocalDeviceSettings {
  readonly schemaVersion: 2;
  readonly graphics: {
    readonly preset: 'AUTO' | 'LOW' | 'HIGH';
    readonly renderScale: number;
    readonly maxDpr: 1.0 | 1.5;
    readonly targetFps: 60 | 120;
    readonly shadowsEnabled: boolean;
    readonly bloomEnabled: boolean;
  };
  readonly display: {
    readonly uiScalePercent: number; // 80..140
    readonly ultrawideHudClamp: 'Clamp16By9' | 'EdgeAnchored';
  };
  readonly audio: {
    readonly master: number;
    readonly ambience: number;
    readonly uiHardwareSfx: number;
    readonly crisisAlerts: number;
    readonly music: number;
    readonly muteOnUnfocus: boolean;
  };
  readonly inputDevice: {
    readonly laptopTrackpadMode: boolean;
    readonly trackpadNaturalScroll: boolean;
    readonly edgePanEnabled: boolean;
  };
}

export interface SaveEnvelope<TState = unknown> {
  readonly schemaVersion: typeof SAVE_SCHEMA_VERSION;
  readonly slotId: string;
  readonly rev: number;
  readonly simSeed: number;
  readonly simDay: number;
  readonly cashLeft: number;
  readonly onboardingMask: OnboardingMilestonesMask;
  readonly recentHeadlines: readonly TimelineEvent[]; // Latest 3 mirrored in D1 metadata
  readonly cloudSettings: CloudSettings;
  readonly updatedAt: number; // Unix ms
  readonly state: TState;
}
