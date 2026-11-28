// ============================================================================
// FRONTIER AI LAB 3.0 — SHELL <-> SCENE PUBLIC CONTRACT (apps/web/src/shell/types.ts)
// Strictly decoupled from 3D engine internals: ZERO 3D library imports allowed.
// ============================================================================

import type {
  AnchoredActionCard,
  Command,
  FloorId,
  QualityTierConfig,
  QualityTierId,
  SaveEnvelope,
  SimSnapshot,
} from '@frontier/protocol';
import type { SerializedSimState, SimSpeed } from '@frontier/core';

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
export type FloorFocusMode = FloorId | 'ALL';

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
  floor: FloorId | null;
  summary: string;
}

export type PickProbeListener = (info: Readonly<PickProbeInfo>) => void;

/**
 * Pre-allocated projected 2D screen anchor for SOCKET_UI_TOP (8-slot zero-GC pool).
 */
export interface ProjectedAnchor {
  entityId: string;
  numericId?: number;
  floorId: FloorId;
  x: number;
  y: number;
  visible: boolean;
  offscreenEdge: OffscreenEdge;
}

export type FloorTransitionCallback = (floor: FloorId, isCutawayView: boolean) => void;

/**
 * Zero-GC camera telemetry port consumed by spatial audio in Handoff 4.
 */
export interface CameraAudioState {
  activeFloor: FloorId;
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
  /** Step 1: Load <= 1.35 MB boot pack (boot_core.glb + floor1_office.glb + 256x256 palettes). */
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
  describeEntity(entityIdOrNumericId: string | number): {
    entityId: string;
    displayName: string;
    floor: FloorId;
    summary: string;
  } | null;
  exportSave(slotId?: string, rev?: number): SaveEnvelope<SerializedSimState>;
  loadSave(envelope: string | SaveEnvelope<SerializedSimState>): Readonly<SimSnapshot>;
  dispose(): void;
}

export interface DetectedQualityResult {
  readonly tier: QualityTierId;
  readonly config: QualityTierConfig;
  readonly source: 'override' | 'webgl-renderer' | 'fallback-low';
  readonly rendererString: string;
}
