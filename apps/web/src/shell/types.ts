// ============================================================================
// FRONTIER AI LAB 3.0 — SHELL <-> SCENE <-> HUD <-> SYNC PUBLIC CONTRACT
// (apps/web/src/shell/types.ts)
// Strictly decoupled from 3D engine internals: ZERO 3D library imports allowed.
// ============================================================================

import type {
  AnchoredActionCard,
  CausalDriver,
  CloudSettings,
  Command,
  FloorId as SceneFloorId,
  KpiId,
  LocalDeviceSettings,
  QualityTierConfig,
  QualityTierId,
  SaveEnvelope,
  SimSnapshot,
  SyncStatus,
} from '@frontier/protocol';
import type { CrisisKind, SerializedSimState, SimSpeed } from '@frontier/core';
import type { SpatialEmitterSource } from '../audio/types.js';

export type { SceneFloorId };

/**
 * HUD floor switcher identifiers (maps 1:1 with B1 / F1 / F2).
 */
export type FloorId = 'b1_vault' | 'floor1_office' | 'floor2_boardroom';

/**
 * 3-View Camera System modes:
 * - V1: Sunlit Isometric (Yaw 45 deg, Pitch 34 deg, D=26m)
 * - V2: High-Contrast Warm (preserves camera, 180ms cubic ease-out theme blend)
 * - V3: 3-Floor Cutaway HQ (Yaw 32 deg, Pitch 20 deg, D=34m, all 3 floors visible)
 */
export type CameraViewMode = 'V1' | 'V2' | 'V3';

/**
 * Active floor camera target or full 3-floor cutaway overview.
 */
export type FloorFocusMode = SceneFloorId | 'ALL';

/**
 * Pointer navigation mode: desktop 3-button mouse vs laptop two-finger trackpad.
 */
export type InputDeviceMode = 'mouse' | 'trackpad';

/**
 * Viewport edge indicator when an anchored UI target is clamped off-screen.
 */
export type OffscreenEdge = 'none' | 'top' | 'right' | 'bottom' | 'left' | null;

/**
 * Plain-English live hover/selection readout from O(N) spatial picking.
 */
export interface PickProbeInfo {
  hoveredEntityId: string | null;
  hoveredNumericId: number;
  selectedEntityId: string | null;
  selectedNumericId: number;
  displayName: string;
  floor: SceneFloorId | null;
  summary: string;
}

export type PickProbeListener = (info: Readonly<PickProbeInfo>) => void;

/**
 * Pre-allocated projected 2D screen anchor for SOCKET_UI_TOP (8-slot zero-GC pool).
 */
export interface ProjectedAnchor {
  entityId: string;
  numericId?: number;
  floorId?: SceneFloorId;
  x: number;
  y: number;
  visible: boolean;
  distance?: number;
  offscreenEdge?: OffscreenEdge;
}

export interface ConflictPayload {
  local: { rev: number; simDay: number; cashLeft: number; updatedAt: number };
  cloud: { rev: number; simDay: number; cashLeft: number; updatedAt: number };
}

export interface AuthState {
  mode: 'GUEST' | 'AUTHENTICATED';
  displayName?: string;
  email?: string;
}

export interface SyncController {
  getStatus(): SyncStatus;
  getAuthState(): AuthState;
  getConflict(): ConflictPayload | null;
  subscribe(cb: () => void): () => void;
  markDirty(envelope: SaveEnvelope): void;
  triggerMilestoneSync(envelope: SaveEnvelope): Promise<void>;
  signInWithGoogle(): void;
  signOut(): Promise<void>;
  resolveConflict(choice: 'KEEP_LOCAL' | 'LOAD_CLOUD'): Promise<SaveEnvelope>;
}

export interface ActiveCrisisInfo {
  readonly id: string;
  readonly kind: CrisisKind;
  readonly severity: 'warning' | 'critical';
  readonly floorId: SceneFloorId;
  readonly entityId: string;
  readonly headline: string;
  readonly whyItMatters: string;
}

export interface HudMountProps {
  getSnapshot(): SimSnapshot;
  subscribeSnapshot(cb: (snap: SimSnapshot) => void): () => void;
  dispatch(cmd: Command): void;
  selectedEntityId: () => string | null;
  subscribeSelection(cb: (entityId: string | null) => void): () => void;
  getAnchorMap(): ReadonlyMap<string, ProjectedAnchor>;
  subscribeFrame(cb: () => void): () => void;
  activeFloor: () => FloorId;
  setActiveFloor(floor: FloorId): void;
  sync: SyncController;
  getLocalSettings(): LocalDeviceSettings;
  updateLocalSettings(patch: Partial<LocalDeviceSettings>): void;
  // Optional cold-path intuition & settings bridges wired by web-shell-coder:
  getActionCard?(entityId: string): AnchoredActionCard | null;
  getKpiDrivers?(kpi: KpiId): readonly CausalDriver[];
  getActiveCrises?(): readonly ActiveCrisisInfo[];
  describeEntity?(entityIdOrNumericId: string | number): {
    entityId: string;
    displayName: string;
    floor: SceneFloorId;
    summary: string;
  } | null;
  getCloudSettings?(): CloudSettings;
  updateCloudSettings?(patch: Partial<CloudSettings>): void;
  getCameraViewMode?(): CameraViewMode;
  setCameraViewMode?(mode: CameraViewMode): void;
  glideToEntity?(entityId: string): void;
}

export type FloorTransitionCallback = (floor: SceneFloorId, isCutawayView: boolean) => void;

/**
 * Zero-GC camera telemetry port consumed by spatial audio in Handoff 4.
 */
export interface CameraAudioState {
  activeFloor: SceneFloorId;
  /** Pre-allocated [b1, f1, f2] blend weights (tuple or Float32Array(3)) */
  floorBlendWeights: readonly [number, number, number] | [number, number, number] | Float32Array;
  zoomNormalized01: number;
  isCutawayView: boolean;
  onFloorTransition?: (cb: FloorTransitionCallback) => () => void;
}

/**
 * Construction options passed from apps/web/src/main.ts into createSceneController().
 */
export interface SceneControllerOptions {
  canvas: HTMLCanvasElement;
  qualityTier: QualityTierId;
  initialViewMode?: CameraViewMode;
  initialFloorFocus?: FloorFocusMode;
  initialInputMode?: InputDeviceMode;
  enablePerfOverlay?: boolean;
  getLatestSnapshot?: () => Readonly<SimSnapshot>;
  onPickProbeChange?: PickProbeListener;
  onEntitySelect?: (entityId: string | null, numericId: number) => void;
}

/**
 * Clean engine-agnostic scene controller contract implemented by apps/web/src/scene/index.ts.
 */
export interface ISceneController {
  /** Step 1: Load <= 1.50 MB boot pack (boot_core.glb + floor1_office.glb + 256x256 palettes). */
  loadBootPack(): Promise<void>;
  /** Step 2: Pre-compile all shader variants via compileAsync() before Frame 1. */
  warmupCompile(): Promise<void>;
  /** Sync GPU instanced buffers, diegetic status nodes, and picking bounds from latest SimSnapshot. */
  syncFromSnapshot(snapshot: Readonly<SimSnapshot>): void;
  /** Render one frame using elapsed delta time in seconds. */
  renderFrame(dtSec: number): void;
  /** Step 3: Lazy-stream b1_vault.glb and floor2_boardroom.glb during idle callback. */
  streamLazyFloors(): Promise<void>;

  setViewMode(mode: CameraViewMode): void;
  getViewMode(): CameraViewMode;

  setFloorFocus(focus: FloorFocusMode): void;
  getFloorFocus(): FloorFocusMode;

  setQualityTier(tier: QualityTierId): void;
  getQualityTier(): QualityTierId;

  setInputDeviceMode(mode: InputDeviceMode): void;
  getInputDeviceMode(): InputDeviceMode;

  glideToEntity?(entityId: string): void;
  getProjectedAnchors?(): readonly Readonly<ProjectedAnchor>[];
  getCameraAudioState?(): Readonly<CameraAudioState>;
  /** Handoff 4: three-free view of scene's SpatialEmitterRegistry for spatial SFX. */
  getSpatialEmitterRegistry?(): SpatialEmitterSource;

  getPickProbe(): Readonly<PickProbeInfo>;
  subscribePickProbe(listener: PickProbeListener): () => void;

  dispose(): void;
}

export type SceneControllerFactory = (options: SceneControllerOptions) => ISceneController;

/**
 * Snapshot listener callback invoked when SimBridge publishes a new tick snapshot.
 */
export type SnapshotListener = (snapshot: Readonly<SimSnapshot>) => void;

/**
 * Public interface for SimBridge (main-thread deterministic sim accumulator & command port).
 */
export interface ISimBridge {
  start(): void;
  stop(): void;
  isRunning(): boolean;
  step(dtSec: number): Readonly<SimSnapshot>;
  dispatch(command: Command): boolean;
  setSimSpeed(speed: SimSpeed): void;
  getSimSpeed(): SimSpeed;
  getLatestSnapshot(): Readonly<SimSnapshot>;
  subscribeSnapshot(listener: SnapshotListener): () => void;
  getActionCard(entityId: string): AnchoredActionCard | null;
  getKpiDrivers?(kpi: KpiId): readonly CausalDriver[];
  getActiveCrises?(): readonly ActiveCrisisInfo[];
  describeEntity(entityIdOrNumericId: string | number): {
    entityId: string;
    displayName: string;
    floor: SceneFloorId;
    summary: string;
  } | null;
  exportSave(slotId?: string, rev?: number, cloudSettings?: CloudSettings): SaveEnvelope<SerializedSimState>;
  loadSave(envelope: string | SaveEnvelope<SerializedSimState>): Readonly<SimSnapshot>;
  dispose(): void;
}

export interface DetectedQualityResult {
  readonly tier: QualityTierId;
  readonly config: QualityTierConfig;
  readonly source: 'override' | 'webgl-renderer' | 'fallback-low';
  readonly rendererString: string;
}
