// ============================================================================
// FRONTIER AI LAB 3.0 — WEBGL2 SCENE ROOT & CONTEXT-LOSS RECOVERY
// Coordinates 3 architectural floors (B1=0.0m, F1=3.2m, F2=6.4m), single
// texel-snapped DirectionalLight, permanent localClippingEnabled, warmupCompile,
// LOW-tier dynamic scale floor (0.85 if FPS < 54 for 2s), and webglcontextlost.
// ============================================================================

import * as THREE from 'three';
import {
  GLOSSARY,
  PICK_STRIDE,
  QUALITY_TIERS,
  type FloorId,
  type QualityTierId,
  type SimSnapshot,
} from '@frontier/protocol';
import type {
  CameraAudioState,
  CameraViewMode,
  FloorFocusMode,
  InputDeviceMode,
  ISceneController,
  PickProbeInfo,
  PickProbeListener,
  ProjectedAnchor,
  SceneControllerOptions,
} from '../shell/types.js';
import {
  createFrontierSharedUniforms,
  createFrontierStandardMaterial,
  ensureRgbaVertexColors,
  PooledSelectionOutline,
  type FrontierSharedUniforms,
} from './materials/FrontierStandardMaterial.js';
import { mapGeometryUvsToSwatchCell } from './FallbackFactory.js';
import { AssetRegistry } from './AssetRegistry.js';
import { DiegeticAssetBinder } from './DiegeticAssetBinder.js';
import { createBakedContactShadowTexture, RackInstancer } from './RackInstancer.js';
import { FloorBatcher } from './FloorBatcher.js';
import { CameraController, type CameraPointerTapEvent } from './CameraController.js';
import { FLOOR_HEIGHT_M, PickingController } from './PickingController.js';
import { AnchorProjectionBridge, type AnchorTargetInput } from './AnchorProjectionBridge.js';
import { PerfOverlay } from './perfOverlay.js';
import type { ModelId } from './generated/assetCatalog.js';

const FLOOR_BASE_Y: Readonly<Record<FloorId, number>> = {
  B1: 0.0,
  F1: 3.2,
  F2: 6.4,
};

const BATCHED_OR_INSTANCED_MODELS: ReadonlySet<ModelId> = new Set<ModelId>([
  'B1_Rack_GPUNode_42U',
  'B1_Cooling_CDU_ChillerUnit',
  'B1_Overhead_Busway_Junction',
  'F1_Desk_StandingDual',
  'F1_Espresso_Station',
  'F1_WarRoom_HuddlePod',
  'F1_Whiteboard_Rolling',
  'F1_Clutter_Tier1_Scrappy',
  'F1_Clutter_Tier2_SeriesA',
  'F1_Clutter_Tier3_Unicorn',
  'F2_BoardTable_Cantilever',
  'F2_Pendant_SculpturalRing',
  'F2_Window_SFBayPanorama',
]);

// Module-scoped zero-GC math temporaries
const _focusVec = new THREE.Vector3();
const _lightOffset = new THREE.Vector3(16, 26, 18);
const _lightViewMat = new THREE.Matrix4();
const _lightViewInv = new THREE.Matrix4();
const _snapVec = new THREE.Vector3();
const _uiTopVec = new THREE.Vector3();
const _outlineMat4 = new THREE.Matrix4();
const _bgSunlit = new THREE.Color(0xdbe5ef);
const _bgWarm = new THREE.Color(0x191d26);
const _bgBlend = new THREE.Color(0xdbe5ef);
const _sunColorV1 = new THREE.Color(0xfff6e8);
const _sunColorV2 = new THREE.Color(0xffcf96);
const _hemiSkyV1 = new THREE.Color(0xdceeff);
const _hemiSkyV2 = new THREE.Color(0xffe0b5);
const _hemiGroundV1 = new THREE.Color(0x6e655f);
const _hemiGroundV2 = new THREE.Color(0x2c2420);

interface FloorShellMeshes {
  group: THREE.Group;
  slabMesh: THREE.Mesh;
  wallBackMesh: THREE.Mesh;
  wallLeftMesh: THREE.Mesh;
  geometries: THREE.BufferGeometry[];
}

interface StaticEntityMeta {
  entityId: string;
  numericId: number;
  displayName: string;
  floor: FloorId;
  summary: string;
  batchKey?: string;
}

export class SceneRoot implements ISceneController {
  private readonly canvas: HTMLCanvasElement;
  private readonly options: SceneControllerOptions;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly sharedUniforms: FrontierSharedUniforms;
  private readonly cutawayPlane: THREE.Plane;

  private readonly dirLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;

  private matStaticProp: THREE.MeshStandardMaterial;
  private matInstancedRack: THREE.MeshStandardMaterial;
  private matCutawayArch: THREE.MeshStandardMaterial;
  private contactShadowTex: THREE.DataTexture;

  private readonly assetRegistry: AssetRegistry;
  private readonly binder: DiegeticAssetBinder;
  private readonly cameraController: CameraController;
  private readonly pickingController: PickingController;
  private readonly anchorBridge: AnchorProjectionBridge;
  private selectionOutline: PooledSelectionOutline;
  private readonly perfOverlay: PerfOverlay | null;

  private floorShells = new Map<FloorId, FloorShellMeshes>();
  private floorBatchers = new Map<FloorId, FloorBatcher>();
  private rackInstancer: RackInstancer | null = null;
  private staffRootGroup: THREE.Group;

  private qualityTier: QualityTierId;
  private dynamicRenderScale = 1.0;
  private lowFpsDurationSec = 0;
  private highFpsRecoverySec = 0;
  private rollingFpsEma = 60;

  private multiDrawSupported = false;
  private isContextLost = false;
  private disposed = false;
  private simRestoreTimer = 0;

  // Picking & probe state (mutated in-place)
  private lastPointerNdcX = -2;
  private lastPointerNdcY = -2;
  private pointerInsideCanvas = false;
  private latestSnapshot: Readonly<SimSnapshot> | null = null;

  // Auxiliary pick bounds for staff (3001..3004), coolers (1501..1502), power units (1701..1702)
  private readonly auxPickData = new Float32Array(16 * PICK_STRIDE);
  private auxPickCount = 0;
  private readonly entityMetaByNumericId = new Map<number, StaticEntityMeta>();
  private readonly entityMetaById = new Map<string, StaticEntityMeta>();

  private readonly probeInfo: PickProbeInfo = {
    hoveredEntityId: null,
    hoveredNumericId: 0,
    selectedEntityId: null,
    selectedNumericId: 0,
    displayName: '',
    floor: null,
    summary: '',
  };
  private readonly probeListeners: PickProbeListener[] = [];
  private readonly anchorInputs: AnchorTargetInput[] = [];

  constructor(options: SceneControllerOptions) {
    this.options = options;
    this.canvas = options.canvas;
    this.qualityTier = options.qualityTier;

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: this.qualityTier === 'HIGH',
      powerPreference: 'high-performance',
      stencil: false,
      alpha: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // Permanent boot setting: NEVER toggle localClippingEnabled at runtime!
    this.renderer.localClippingEnabled = true;

    const gl = this.renderer.getContext();
    this.multiDrawSupported = Boolean(gl.getExtension('WEBGL_multi_draw'));

    this.scene = new THREE.Scene();
    this.scene.background = _bgBlend;

    // Cutaway plane parked at y = +1000 when inactive
    this.cutawayPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 1000);
    this.sharedUniforms = createFrontierSharedUniforms();

    // Create temporary seed material first for AssetRegistry initialization
    const placeholderTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    placeholderTex.needsUpdate = true;
    this.matStaticProp = createFrontierStandardMaterial({
      variant: 'static_prop',
      paletteMap: placeholderTex,
      surfaceMap: placeholderTex,
      sharedUniforms: this.sharedUniforms,
    });

    this.assetRegistry = new AssetRegistry(this.matStaticProp);
    placeholderTex.dispose();

    // Rebuild exact 3 FrontierStandardMaterial programs bound to AssetRegistry textures
    this.matStaticProp.dispose();
    this.matStaticProp = createFrontierStandardMaterial({
      variant: 'static_prop',
      paletteMap: this.assetRegistry.paletteTexture,
      surfaceMap: this.assetRegistry.surfaceTexture,
      sharedUniforms: this.sharedUniforms,
    });
    this.assetRegistry.setSharedStaticMaterial(this.matStaticProp);

    this.matInstancedRack = createFrontierStandardMaterial({
      variant: 'instanced_rack',
      paletteMap: this.assetRegistry.paletteTexture,
      surfaceMap: this.assetRegistry.surfaceTexture,
      sharedUniforms: this.sharedUniforms,
    });

    this.matCutawayArch = createFrontierStandardMaterial({
      variant: 'cutaway_arch',
      paletteMap: this.assetRegistry.paletteTexture,
      surfaceMap: this.assetRegistry.surfaceTexture,
      sharedUniforms: this.sharedUniforms,
      cutawayPlane: this.cutawayPlane,
    });

    this.contactShadowTex = createBakedContactShadowTexture();
    this.binder = new DiegeticAssetBinder();
    this.pickingController = new PickingController();
    this.anchorBridge = new AnchorProjectionBridge();
    this.selectionOutline = new PooledSelectionOutline();
    this.scene.add(this.selectionOutline.mesh);

    this.staffRootGroup = new THREE.Group();
    this.staffRootGroup.name = 'StaffCharactersRoot';
    this.scene.add(this.staffRootGroup);

    for (let i = 0; i < 8; i++) {
      this.anchorInputs.push({
        entityId: '',
        numericId: 0,
        floorId: 'F1',
        worldX: 0,
        worldY: 0,
        worldZ: 0,
      });
    }

    // Lighting: Single DirectionalLight + HemisphereLight
    this.hemiLight = new THREE.HemisphereLight(0xdceeff, 0x6e655f, 0.95);
    this.scene.add(this.hemiLight);

    this.dirLight = new THREE.DirectionalLight(0xfff6e8, 2.35);
    this.dirLight.position.copy(_lightOffset);
    this.dirLight.castShadow = true;
    const tierCfg = QUALITY_TIERS[this.qualityTier];
    this.dirLight.shadow.mapSize.set(tierCfg.shadowMapSize, tierCfg.shadowMapSize);
    this.dirLight.shadow.camera.near = 2;
    this.dirLight.shadow.camera.far = 90;
    this.dirLight.shadow.bias = -0.00045;
    this.dirLight.shadow.normalBias = 0.022;
    this.scene.add(this.dirLight);
    this.scene.add(this.dirLight.target);

    // CameraController
    const initialView = options.initialViewMode ?? 'V1';
    const initialFocus = options.initialFloorFocus ?? 'F1';
    const initialInput = options.initialInputMode ?? 'mouse';

    this.cameraController = new CameraController(
      this.canvas,
      initialView,
      initialFocus,
      initialInput,
      {
        onPointerHover: (ndcX, ndcY) => {
          this.lastPointerNdcX = ndcX;
          this.lastPointerNdcY = ndcY;
          this.pointerInsideCanvas = true;
          this.evaluatePointerHover();
        },
        onPointerLeave: () => {
          this.pointerInsideCanvas = false;
          if (this.probeInfo.hoveredNumericId !== 0 || this.probeInfo.hoveredEntityId !== null) {
            this.probeInfo.hoveredNumericId = 0;
            this.probeInfo.hoveredEntityId = null;
            this.sharedUniforms.uHoveredId.value = -1;
            this.refreshProbeSummaryAndEmit();
          }
        },
        onTapSelect: (tap: CameraPointerTapEvent) => {
          this.handleTapSelect(tap);
        },
      },
    );

    // Build initial 3 floors, batchers, rack instancer, and room layout
    this.buildSceneGraph();
    this.applyFloorVisibilityAndCutaway();
    this.updateRendererViewport();

    // Hot-swap listener when boot or lazy GLB bundles finish parsing
    this.assetRegistry.onBundleLoaded((_bundleId, updatedModels) => {
      if (this.disposed || this.isContextLost) return;
      this.rebindTexturesToMaterials();
      if (updatedModels.includes('B1_Rack_GPUNode_42U') && this.rackInstancer) {
        this.rackInstancer.replaceGeometry(
          this.assetRegistry.getPrimaryGeometry('B1_Rack_GPUNode_42U'),
        );
      }
      this.floorBatchers.forEach((batcher) => {
        batcher.refreshModels(updatedModels, this.assetRegistry);
      });
      this.binder.hotSwapModels(updatedModels, this.assetRegistry, BATCHED_OR_INSTANCED_MODELS);
      this.updateSelectionOutline();
    });

    // ?perf=1 live overlay
    const perfEnabled =
      Boolean(options.enablePerfOverlay) ||
      (typeof window !== 'undefined' &&
        new URLSearchParams(window.location.search).get('perf') === '1');
    if (perfEnabled && typeof document !== 'undefined') {
      const mount = this.canvas.parentElement ?? document.body;
      this.perfOverlay = new PerfOverlay(mount, () => {
        this.simulateContextLoss();
      });
      this.perfOverlay.setVisible(true);
    } else {
      this.perfOverlay = null;
    }

    if (options.onPickProbeChange) {
      this.probeListeners.push(options.onPickProbeChange);
    }

    window.addEventListener('resize', this.onWindowResize);
    this.canvas.addEventListener('webglcontextlost', this.onWebGLContextLost, false);
    this.canvas.addEventListener('webglcontextrestored', this.onWebGLContextRestored, false);
  }

  public async loadBootPack(): Promise<void> {
    await this.assetRegistry.loadBootPack();
    this.rebindTexturesToMaterials();
  }

  public async warmupCompile(): Promise<void> {
    if (this.disposed || this.isContextLost) return;

    // Ensure 1 dummy rack, batched prop, cutaway slab, and outline mesh are active in scene
    this.rackInstancer?.prepareWarmupDummy();
    const prevOutlineVis = this.selectionOutline.mesh.visible;
    this.selectionOutline.mesh.visible = true;

    const prevB1Vis = this.floorShells.get('B1')?.group.visible ?? true;
    const prevF1Vis = this.floorShells.get('F1')?.group.visible ?? true;
    const prevF2Vis = this.floorShells.get('F2')?.group.visible ?? true;
    this.floorShells.forEach((shell) => {
      shell.group.visible = true;
    });

    await this.renderer.compileAsync(this.scene, this.cameraController.camera);

    this.selectionOutline.mesh.visible = prevOutlineVis;
    const b1 = this.floorShells.get('B1');
    const f1 = this.floorShells.get('F1');
    const f2 = this.floorShells.get('F2');
    if (b1) b1.group.visible = prevB1Vis;
    if (f1) f1.group.visible = prevF1Vis;
    if (f2) f2.group.visible = prevF2Vis;

    this.perfOverlay?.lockMemoryBaseline(
      this.renderer.info.memory.geometries,
      this.renderer.info.memory.textures,
    );
  }

  public syncFromSnapshot(snapshot: Readonly<SimSnapshot>): void {
    this.latestSnapshot = snapshot;
    if (this.disposed || this.isContextLost) return;

    // 1. Update B1 Instanced Racks (cap 128)
    this.rackInstancer?.syncFromSnapshot(snapshot);

    // 2. Sync dynamic F1 desks (if player built extra desks beyond the initial 4)
    const f1Batcher = this.floorBatchers.get('F1');
    const pb = snapshot.pickingBounds;
    const pData = pb.data;
    const f1Group = this.floorShells.get('F1')?.group;
    const b1Group = this.floorShells.get('B1')?.group;

    for (let i = 0; i < pb.count; i++) {
      const base = i * PICK_STRIDE;
      const x = pData[base]!;
      const z = pData[base + 2]!;
      const floorIdx = pData[base + 4]! | 0;
      const numericId = pData[base + 5]! | 0;

      if (floorIdx === 0 && !this.entityMetaByNumericId.has(numericId)) {
        const eid = `rack-b1-${numericId}`;
        this.registerEntityMeta({
          entityId: eid,
          numericId,
          displayName: GLOSSARY.actionCards.rackB1.title,
          floor: 'B1',
          summary: 'Running steady',
        });
        if (b1Group) {
          const rec = this.binder.bindEntity(
            eid,
            numericId,
            'B1_Rack_GPUNode_42U',
            'B1',
            b1Group,
            this.assetRegistry,
            false,
          );
          rec.root.position.set(x, 0, z);
        }
      } else if (floorIdx === 1) {
        const meta = this.entityMetaByNumericId.get(numericId);
        const key = meta?.batchKey ?? `desk-dyn-${numericId}`;
        if (!meta) {
          this.registerEntityMeta({
            entityId: key,
            numericId,
            displayName: GLOSSARY.actionCards.deskF1.title,
            floor: 'F1',
            summary: 'Ready for project',
            batchKey: key,
          });
          if (f1Group) {
            const rec = this.binder.bindEntity(
              key,
              numericId,
              'F1_Desk_StandingDual',
              'F1',
              f1Group,
              this.assetRegistry,
              false,
            );
            rec.root.position.set(x, FLOOR_BASE_Y.F1, z);
          }
        }
        f1Batcher?.upsertProp(
          key,
          'F1_Desk_StandingDual',
          this.assetRegistry,
          x,
          0,
          z,
          0,
          1.75,
          1.0,
        );
      }
    }

    // 3. Re-evaluate hover & selection outline in case selected unit moved
    if (this.pointerInsideCanvas) {
      this.evaluatePointerHover();
    }
    this.updateSelectionOutline();
    this.updateProjectedAnchors();
  }

  public renderFrame(dtSec: number): void {
    if (this.disposed || this.isContextLost) return;

    this.sharedUniforms.uTime.value += dtSec;

    // 1. Update camera springs, inertia, and 180ms theme blend
    this.cameraController.update(dtSec);
    const themeBlend = this.cameraController.getThemeBlend();
    this.sharedUniforms.uThemeBlend.value = themeBlend;

    // 2. Blend SunlitMediumPoly (V1) <-> HighContrastWarm (V2) lighting & sky background
    _bgBlend.copy(_bgSunlit).lerp(_bgWarm, themeBlend);
    this.dirLight.color.copy(_sunColorV1).lerp(_sunColorV2, themeBlend);
    this.dirLight.intensity = 2.35 + 0.5 * themeBlend;
    this.hemiLight.color.copy(_hemiSkyV1).lerp(_hemiSkyV2, themeBlend);
    this.hemiLight.groundColor.copy(_hemiGroundV1).lerp(_hemiGroundV2, themeBlend);
    this.hemiLight.intensity = 0.95 - 0.25 * themeBlend;

    // 3. Update zoom-clamped shadow frustum snapped to shadow texel increments
    this.updateTexelSnappedShadowFrustum();

    // 4. Dynamic render scale floor (0.85 on LOW if rolling FPS < 54 for 2s)
    this.updateDynamicRenderScale(dtSec);

    // 5. Update 8-slot projected anchors
    this.updateProjectedAnchors();

    // 6. Render WebGL2 scene
    this.renderer.render(this.scene, this.cameraController.camera);

    // 7. Update ?perf=1 telemetry overlay if mounted
    this.perfOverlay?.update({
      dtSec,
      drawCalls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
      programs: this.renderer.info.programs?.length ?? 0,
      geometries: this.renderer.info.memory.geometries,
      textures: this.renderer.info.memory.textures,
      multiDrawSupported: this.multiDrawSupported,
      qualityTier: this.qualityTier,
      renderScale: this.dynamicRenderScale,
      contextLost: this.isContextLost,
    });
  }

  public async streamLazyFloors(): Promise<void> {
    await this.assetRegistry.streamLazyFloors();
  }

  public setViewMode(mode: CameraViewMode): void {
    this.cameraController.setViewMode(mode);
    this.applyFloorVisibilityAndCutaway();
    if (this.pointerInsideCanvas) {
      this.evaluatePointerHover();
    }
  }

  public getViewMode(): CameraViewMode {
    return this.cameraController.getViewMode();
  }

  public setFloorFocus(focus: FloorFocusMode): void {
    this.cameraController.setFloorFocus(focus);
    this.applyFloorVisibilityAndCutaway();
    if (this.pointerInsideCanvas) {
      this.evaluatePointerHover();
    }
  }

  public getFloorFocus(): FloorFocusMode {
    return this.cameraController.getFloorFocus();
  }

  public setQualityTier(tier: QualityTierId): void {
    if (this.qualityTier === tier) return;
    this.qualityTier = tier;
    this.dynamicRenderScale = 1.0;
    this.lowFpsDurationSec = 0;
    this.highFpsRecoverySec = 0;

    const cfg = QUALITY_TIERS[tier];
    this.dirLight.shadow.mapSize.set(cfg.shadowMapSize, cfg.shadowMapSize);
    if (this.dirLight.shadow.map) {
      this.dirLight.shadow.map.dispose();
      this.dirLight.shadow.map = null;
    }
    this.updateRendererViewport();
  }

  public getQualityTier(): QualityTierId {
    return this.qualityTier;
  }

  public setInputDeviceMode(mode: InputDeviceMode): void {
    this.cameraController.setInputDeviceMode(mode);
  }

  public getInputDeviceMode(): InputDeviceMode {
    return this.cameraController.getInputDeviceMode();
  }

  public glideToEntity(entityId: string): void {
    const rec = this.binder.getEntity(entityId);
    if (rec) {
      rec.root.getWorldPosition(_focusVec);
      this.cameraController.glideToWorldPoint(_focusVec.x, rec.floor, _focusVec.z);
      this.applyFloorVisibilityAndCutaway();
      return;
    }
    const meta = this.entityMetaById.get(entityId);
    if (meta) {
      this.cameraController.setFloorFocus(meta.floor);
      this.applyFloorVisibilityAndCutaway();
    }
  }

  public getProjectedAnchors(): readonly Readonly<ProjectedAnchor>[] {
    return this.anchorBridge.getPool();
  }

  public getCameraAudioState(): Readonly<CameraAudioState> {
    return this.cameraController.audioState;
  }

  public getSpatialEmitterRegistry() {
    return this.binder.spatialEmitters;
  }

  public getPickProbe(): Readonly<PickProbeInfo> {
    return this.probeInfo;
  }

  public subscribePickProbe(listener: PickProbeListener): () => void {
    this.probeListeners.push(listener);
    return () => {
      const idx = this.probeListeners.indexOf(listener);
      if (idx !== -1) this.probeListeners.splice(idx, 1);
    };
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.simRestoreTimer) {
      window.clearTimeout(this.simRestoreTimer);
      this.simRestoreTimer = 0;
    }
    window.removeEventListener('resize', this.onWindowResize);
    this.canvas.removeEventListener('webglcontextlost', this.onWebGLContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onWebGLContextRestored);

    this.cameraController.dispose();
    this.perfOverlay?.dispose();
    this.disposeSceneGpuObjects();
    this.assetRegistry.dispose();
    this.renderer.dispose();
    this.probeListeners.length = 0;
  }

  // ==========================================================================
  // INTERNAL SCENE GRAPH CONSTRUCTION & CONTEXT-LOSS REBUILD
  // ==========================================================================

  private buildSceneGraph(): void {
    this.entityMetaByNumericId.clear();
    this.entityMetaById.clear();
    this.auxPickCount = 0;

    // 1. Build 3 architectural floor shells: B1 (0.0m), F1 (3.2m), F2 (6.4m)
    this.createArchitecturalFloorShell('B1', FLOOR_BASE_Y.B1, [0, 0], [5, 0]);
    this.createArchitecturalFloorShell('F1', FLOOR_BASE_Y.F1, [2, 0], [1, 0]);
    this.createArchitecturalFloorShell('F2', FLOOR_BASE_Y.F2, [3, 0], [1, 0]);

    // 2. Build 1 FloorBatcher per floor
    const floors: readonly FloorId[] = ['B1', 'F1', 'F2'];
    for (let i = 0; i < floors.length; i++) {
      const fid = floors[i]!;
      const shell = this.floorShells.get(fid)!;
      const batcher = new FloorBatcher(
        fid,
        FLOOR_BASE_Y[fid],
        this.multiDrawSupported,
        this.matStaticProp,
        this.contactShadowTex,
        shell.group,
      );
      this.floorBatchers.set(fid, batcher);
    }

    // 3. Build B1 RackInstancer (cap 128)
    const b1Shell = this.floorShells.get('B1')!;
    this.rackInstancer = new RackInstancer(
      this.assetRegistry.getPrimaryGeometry('B1_Rack_GPUNode_42U'),
      this.matInstancedRack,
      this.contactShadowTex,
      b1Shell.group,
    );

    // Initial 4 racks (bind persistent EntityRoot anchors for UI + SFX_RackHum)
    const initRackXs = [-4.5, -1.5, 1.5, 4.5];
    for (let i = 0; i < initRackXs.length; i++) {
      const id = `rack-b1-0${i + 1}`;
      const numId = 1001 + i;
      const rx = initRackXs[i]!;
      this.registerEntityMeta({
        entityId: id,
        numericId: numId,
        displayName: GLOSSARY.actionCards.rackB1.title,
        floor: 'B1',
        summary: 'Running steady',
      });
      const rec = this.binder.bindEntity(
        id,
        numId,
        'B1_Rack_GPUNode_42U',
        'B1',
        b1Shell.group,
        this.assetRegistry,
        false,
      );
      rec.root.position.set(rx, 0, -2.0);
    }

    // B1 Coolers (1501..1502), Power Units (1701..1702), and Overhead Busways
    const b1Batcher = this.floorBatchers.get('B1')!;
    const coolerXs = [-4.5, 4.5];
    for (let i = 0; i < coolerXs.length; i++) {
      const id = `cooler-b1-0${i + 1}`;
      const numId = 1501 + i;
      const cx = coolerXs[i]!;
      b1Batcher.upsertProp(
        id,
        'B1_Cooling_CDU_ChillerUnit',
        this.assetRegistry,
        cx,
        0,
        3.0,
        Math.PI,
        1.55,
        1.1,
      );
      const rec = this.binder.bindEntity(
        id,
        numId,
        'B1_Cooling_CDU_ChillerUnit',
        'B1',
        b1Shell.group,
        this.assetRegistry,
        false,
      );
      rec.root.position.set(cx, 0, 3.0);
      this.registerEntityMeta({
        entityId: id,
        numericId: numId,
        displayName: 'Basement Cooler',
        floor: 'B1',
        summary: `${GLOSSARY.kpis.powerCooling.label} active`,
        batchKey: id,
      });
      this.pushAuxPickEntry(cx, 0, 3.0, 1.15, 0, numId);
    }

    const powerXs = [-1.5, 1.5];
    for (let i = 0; i < powerXs.length; i++) {
      const id = `power-b1-0${i + 1}`;
      const numId = 1701 + i;
      const px = powerXs[i]!;
      b1Batcher.upsertProp(
        id,
        'B1_Cooling_CDU_ChillerUnit',
        this.assetRegistry,
        px,
        0,
        3.0,
        Math.PI,
        1.45,
        1.05,
      );
      this.registerEntityMeta({
        entityId: id,
        numericId: numId,
        displayName: 'Basement Power Unit',
        floor: 'B1',
        summary: `${GLOSSARY.kpis.powerCooling.label} steady`,
        batchKey: id,
      });
      this.pushAuxPickEntry(px, 0, 3.0, 1.1, 0, numId);
    }

    b1Batcher.upsertProp(
      'busway-b1-01',
      'B1_Overhead_Busway_Junction',
      this.assetRegistry,
      -2.5,
      2.55,
      -2.0,
      0,
      0,
      0,
    );
    b1Batcher.upsertProp(
      'busway-b1-02',
      'B1_Overhead_Busway_Junction',
      this.assetRegistry,
      2.5,
      2.55,
      -2.0,
      0,
      0,
      0,
    );

    // 4. F1 Research Floor props + 4 Researchers
    const f1Shell = this.floorShells.get('F1')!;
    const f1Batcher = this.floorBatchers.get('F1')!;
    const deskXs = [-4.0, -1.3, 1.3, 4.0];
    const staffNames = ['Maya', 'Liam', 'Nadia', 'Owen'];
    const roleModels: readonly ModelId[] = [
      'Char_Role_Researcher',
      'Char_Role_InfraEngineer',
      'Char_Role_SafetyLead',
      'Char_Role_Researcher',
    ];
    const clutterModels: readonly ModelId[] = [
      'F1_Clutter_Tier1_Scrappy',
      'F1_Clutter_Tier2_SeriesA',
      'F1_Clutter_Tier3_Unicorn',
      'F1_Clutter_Tier2_SeriesA',
    ];

    for (let i = 0; i < deskXs.length; i++) {
      const dx = deskXs[i]!;
      const deskId = `desk-f1-0${i + 1}`;
      const deskNumId = 2001 + i;

      f1Batcher.upsertProp(
        deskId,
        'F1_Desk_StandingDual',
        this.assetRegistry,
        dx,
        0,
        -1.5,
        0,
        1.75,
        1.0,
      );
      f1Batcher.upsertProp(
        `clutter-f1-0${i + 1}`,
        clutterModels[i]!,
        this.assetRegistry,
        dx + 0.48,
        0.76,
        -1.58,
        0.25 * i,
        0,
        0,
      );

      const deskRec = this.binder.bindEntity(
        deskId,
        deskNumId,
        'F1_Desk_StandingDual',
        'F1',
        f1Shell.group,
        this.assetRegistry,
        false,
      );
      deskRec.root.position.set(dx, 0, -1.5);
      this.registerEntityMeta({
        entityId: deskId,
        numericId: deskNumId,
        displayName: GLOSSARY.actionCards.deskF1.title,
        floor: 'F1',
        summary: 'Ready for project',
        batchKey: deskId,
      });

      // Researcher standing in front of desk (receives -0.35m picking priority bias)
      const staffId = `staff-0${i + 1}`;
      const staffNumId = 3001 + i;
      const sz = -0.62;
      const staffRec = this.binder.bindEntity(
        staffId,
        staffNumId,
        'SK_Char_BaseBody',
        'F1',
        this.staffRootGroup,
        this.assetRegistry,
        true,
      );
      staffRec.root.position.set(dx, FLOOR_BASE_Y.F1, sz);
      staffRec.root.rotation.y = Math.PI;

      // Attach role garment overlay onto researcher EntityRoot
      const garment = this.assetRegistry.instantiateModel(roleModels[i]!);
      garment.position.set(0, 0.72, 0);
      staffRec.root.add(garment);

      this.registerEntityMeta({
        entityId: staffId,
        numericId: staffNumId,
        displayName: `${staffNames[i]!} · Researcher`,
        floor: 'F1',
        summary: `${GLOSSARY.kpis.teamEnergy.label} ready`,
      });
      this.pushAuxPickEntry(dx, FLOOR_BASE_Y.F1, sz, 0.52, 1, staffNumId);
    }

    // F1 Espresso Bar, Huddle Pod, and Sprint Whiteboard (bind SFX_EspressoSteam, SFX_HuddleMurmur, SFX_MarkerWrite)
    f1Batcher.upsertProp(
      'espresso-f1-01',
      'F1_Espresso_Station',
      this.assetRegistry,
      -5.2,
      0,
      2.6,
      Math.PI * 0.5,
      1.65,
      0.9,
    );
    const espRec = this.binder.bindEntity(
      'espresso-f1-01',
      0,
      'F1_Espresso_Station',
      'F1',
      f1Shell.group,
      this.assetRegistry,
      false,
    );
    espRec.root.position.set(-5.2, 0, 2.6);

    f1Batcher.upsertProp(
      'huddle-f1-01',
      'F1_WarRoom_HuddlePod',
      this.assetRegistry,
      4.8,
      0,
      2.4,
      -Math.PI * 0.5,
      2.15,
      1.75,
    );
    const podRec = this.binder.bindEntity(
      'huddle-f1-01',
      0,
      'F1_WarRoom_HuddlePod',
      'F1',
      f1Shell.group,
      this.assetRegistry,
      false,
    );
    podRec.root.position.set(4.8, 0, 2.4);

    f1Batcher.upsertProp(
      'whiteboard-f1-01',
      'F1_Whiteboard_Rolling',
      this.assetRegistry,
      0.0,
      0,
      3.1,
      Math.PI,
      1.6,
      0.7,
    );
    const wbRec = this.binder.bindEntity(
      'whiteboard-f1-01',
      0,
      'F1_Whiteboard_Rolling',
      'F1',
      f1Shell.group,
      this.assetRegistry,
      false,
    );
    wbRec.root.position.set(0.0, 0, 3.1);

    // 5. F2 Executive Boardroom (Board Table 4001 + Halo Light + SF Bay Window SFX_CityAmbient + Board Member)
    const f2Shell = this.floorShells.get('F2')!;
    const f2Batcher = this.floorBatchers.get('F2')!;

    f2Batcher.upsertProp(
      'board-f2-01',
      'F2_BoardTable_Cantilever',
      this.assetRegistry,
      0,
      0,
      0,
      0,
      4.0,
      1.65,
    );
    const boardRec = this.binder.bindEntity(
      'board-f2-01',
      4001,
      'F2_BoardTable_Cantilever',
      'F2',
      f2Shell.group,
      this.assetRegistry,
      false,
    );
    boardRec.root.position.set(0, 0, 0);
    this.registerEntityMeta({
      entityId: 'board-f2-01',
      numericId: 4001,
      displayName: GLOSSARY.actionCards.boardTableF2.title,
      floor: 'F2',
      summary: `${GLOSSARY.floors.F2.shortName} ready`,
      batchKey: 'board-f2-01',
    });

    f2Batcher.upsertProp(
      'halo-f2-01',
      'F2_Pendant_SculpturalRing',
      this.assetRegistry,
      0,
      2.35,
      0,
      0,
      0,
      0,
    );
    f2Batcher.upsertProp(
      'window-f2-01',
      'F2_Window_SFBayPanorama',
      this.assetRegistry,
      0,
      0.05,
      -4.72,
      0,
      0,
      0,
    );
    const winRec = this.binder.bindEntity(
      'window-f2-01',
      0,
      'F2_Window_SFBayPanorama',
      'F2',
      f2Shell.group,
      this.assetRegistry,
      false,
    );
    winRec.root.position.set(0, 0.05, -4.72);

    const execChar = this.binder.bindEntity(
      'board-exec-01',
      0,
      'SK_Char_BaseBody',
      'F2',
      f2Shell.group,
      this.assetRegistry,
      true,
    );
    execChar.root.position.set(0, 0, -1.15);
    const blazer = this.assetRegistry.instantiateModel('Char_Role_BoardMember');
    blazer.position.set(0, 0.72, 0);
    execChar.root.add(blazer);
  }

  private createArchitecturalFloorShell(
    floorId: FloorId,
    baseY: number,
    floorCell: readonly [number, number],
    wallCell: readonly [number, number],
  ): void {
    const group = new THREE.Group();
    group.name = `FloorShell_${floorId}`;
    group.position.set(0, baseY, 0);

    const slabW = 14.4;
    const slabD = 10.2;
    const slabThickness = 0.22;
    const wallH = 2.98;
    const wallT = 0.24;

    const slabGeo = new THREE.BoxGeometry(slabW, slabThickness, slabD, 2, 1, 2);
    slabGeo.translate(0, -slabThickness * 0.5, 0);
    mapGeometryUvsToSwatchCell(slabGeo, floorCell[0], floorCell[1]);
    ensureRgbaVertexColors(slabGeo, 0.94, 0.08, 0.0);

    const wallBackGeo = new THREE.BoxGeometry(slabW, wallH, wallT, 2, 2, 1);
    wallBackGeo.translate(0, wallH * 0.5, -slabD * 0.5 + wallT * 0.5);
    mapGeometryUvsToSwatchCell(wallBackGeo, wallCell[0], wallCell[1]);
    ensureRgbaVertexColors(wallBackGeo, 0.86, 0.2, 0.0);

    const wallLeftGeo = new THREE.BoxGeometry(wallT, wallH, slabD, 1, 2, 2);
    wallLeftGeo.translate(-slabW * 0.5 + wallT * 0.5, wallH * 0.5, 0);
    mapGeometryUvsToSwatchCell(wallLeftGeo, wallCell[0], wallCell[1]);
    ensureRgbaVertexColors(wallLeftGeo, 0.86, 0.2, 0.0);

    const slabMesh = new THREE.Mesh(slabGeo, this.matCutawayArch);
    slabMesh.name = `Slab_${floorId}`;
    slabMesh.receiveShadow = true;
    slabMesh.castShadow = floorId !== 'B1';

    const wallBackMesh = new THREE.Mesh(wallBackGeo, this.matCutawayArch);
    wallBackMesh.name = `WallBack_${floorId}`;
    wallBackMesh.castShadow = true;
    wallBackMesh.receiveShadow = true;

    const wallLeftMesh = new THREE.Mesh(wallLeftGeo, this.matCutawayArch);
    wallLeftMesh.name = `WallLeft_${floorId}`;
    wallLeftMesh.castShadow = true;
    wallLeftMesh.receiveShadow = true;

    group.add(slabMesh);
    group.add(wallBackMesh);
    group.add(wallLeftMesh);
    this.scene.add(group);

    this.floorShells.set(floorId, {
      group,
      slabMesh,
      wallBackMesh,
      wallLeftMesh,
      geometries: [slabGeo, wallBackGeo, wallLeftGeo],
    });
  }

  private applyFloorVisibilityAndCutaway(): void {
    const viewMode = this.cameraController.getViewMode();
    const focus = this.cameraController.getFloorFocus();
    const isCutaway = viewMode === 'V3' || focus === 'ALL';

    const b1 = this.floorShells.get('B1');
    const f1 = this.floorShells.get('F1');
    const f2 = this.floorShells.get('F2');

    if (isCutaway) {
      if (b1) b1.group.visible = true;
      if (f1) {
        f1.group.visible = true;
        // View 3 Cutaway: disable castShadow on upper floor slabs so B1 stays sunlit!
        f1.slabMesh.castShadow = false;
      }
      if (f2) {
        f2.group.visible = true;
        f2.slabMesh.castShadow = false;
      }
      this.staffRootGroup.visible = true;
      this.sharedUniforms.uFloorAmbientBoost.value = 0.34;
      // Slice top rim of F2 cutaway walls cleanly to showcase #232730 section cap
      this.cutawayPlane.constant = 9.28;
    } else {
      const single = this.cameraController.getActiveSingleFloor();
      if (b1) b1.group.visible = true;
      if (f1) {
        f1.group.visible = single === 'F1' || single === 'F2';
        f1.slabMesh.castShadow = true;
      }
      if (f2) {
        f2.group.visible = single === 'F2';
        f2.slabMesh.castShadow = true;
      }
      this.staffRootGroup.visible = single === 'F1' || single === 'F2';
      this.sharedUniforms.uFloorAmbientBoost.value = single === 'B1' ? 0.14 : 0.0;
      // Park clipping plane at y = +1000 when cutaway is inactive (never toggle localClippingEnabled)
      this.cutawayPlane.constant = 1000;
    }

    this.updateSelectionOutline();
  }

  private updateTexelSnappedShadowFrustum(): void {
    const cfg = QUALITY_TIERS[this.qualityTier];
    const dist = this.cameraController.getCurrentDistance();
    const halfExtent = Math.max(10.5, Math.min(cfg.maxShadowDistM * 0.55, dist * 0.52));
    const mapSize = cfg.shadowMapSize;
    const texelSize = (halfExtent * 2) / mapSize;

    this.cameraController.getFocusWorldPosition(_focusVec);

    // Build light view basis and snap focus point to shadow texel grid
    _snapVec.copy(_focusVec).add(_lightOffset);
    _lightViewMat.lookAt(_snapVec, _focusVec, THREE.Object3D.DEFAULT_UP);
    _lightViewInv.copy(_lightViewMat).invert();

    _snapVec.copy(_focusVec).applyMatrix4(_lightViewInv);
    _snapVec.x = Math.floor(_snapVec.x / texelSize) * texelSize;
    _snapVec.y = Math.floor(_snapVec.y / texelSize) * texelSize;
    _snapVec.applyMatrix4(_lightViewMat);

    this.dirLight.target.position.copy(_snapVec);
    this.dirLight.target.updateMatrixWorld();
    this.dirLight.position.copy(_snapVec).add(_lightOffset);

    const shadowCam = this.dirLight.shadow.camera;
    if (Math.abs(shadowCam.right - halfExtent) > 0.05) {
      shadowCam.left = -halfExtent;
      shadowCam.right = halfExtent;
      shadowCam.top = halfExtent;
      shadowCam.bottom = -halfExtent;
      shadowCam.updateProjectionMatrix();
    }
  }

  private updateDynamicRenderScale(dtSec: number): void {
    if (dtSec <= 0.0005 || dtSec >= 0.25) return;
    const instFps = 1 / dtSec;
    this.rollingFpsEma = this.rollingFpsEma * 0.92 + instFps * 0.08;

    if (this.qualityTier !== 'LOW') {
      if (this.dynamicRenderScale !== 1.0) {
        this.dynamicRenderScale = 1.0;
        this.updateRendererViewport();
      }
      return;
    }

    const minScale = QUALITY_TIERS.LOW.dynamicScaleMin; // 0.85
    if (this.rollingFpsEma < 54) {
      this.lowFpsDurationSec += dtSec;
      this.highFpsRecoverySec = 0;
      if (this.lowFpsDurationSec >= 2.0 && this.dynamicRenderScale > minScale) {
        this.dynamicRenderScale = minScale;
        this.lowFpsDurationSec = 0;
        this.updateRendererViewport();
      }
    } else if (this.rollingFpsEma >= 59) {
      this.lowFpsDurationSec = Math.max(0, this.lowFpsDurationSec - dtSec * 0.5);
      if (this.dynamicRenderScale < 1.0) {
        this.highFpsRecoverySec += dtSec;
        if (this.highFpsRecoverySec >= 3.0) {
          this.dynamicRenderScale = 1.0;
          this.highFpsRecoverySec = 0;
          this.updateRendererViewport();
        }
      }
    } else {
      this.lowFpsDurationSec = Math.max(0, this.lowFpsDurationSec - dtSec * 0.25);
    }
  }

  private evaluatePointerHover(): void {
    const isCutaway =
      this.cameraController.getViewMode() === 'V3' ||
      this.cameraController.getFloorFocus() === 'ALL';
    const hit = this.pickingController.pickAtNdc(
      this.lastPointerNdcX,
      this.lastPointerNdcY,
      this.cameraController.camera,
      this.latestSnapshot?.pickingBounds ?? null,
      this.auxPickData,
      this.auxPickCount,
      this.cameraController.getInputDeviceMode() === 'trackpad',
      isCutaway,
      this.cameraController.getActiveSingleFloor(),
    );

    const nextHoveredNum = hit.hit ? hit.numericId : 0;
    if (nextHoveredNum === this.probeInfo.hoveredNumericId) return;

    this.probeInfo.hoveredNumericId = nextHoveredNum;
    const meta = nextHoveredNum > 0 ? this.entityMetaByNumericId.get(nextHoveredNum) : undefined;
    this.probeInfo.hoveredEntityId = meta ? meta.entityId : null;
    this.sharedUniforms.uHoveredId.value = nextHoveredNum > 0 ? nextHoveredNum : -1;
    this.canvas.style.cursor = nextHoveredNum > 0 ? 'pointer' : 'default';
    this.refreshProbeSummaryAndEmit();
  }

  private handleTapSelect(tap: CameraPointerTapEvent): void {
    const isCutaway =
      this.cameraController.getViewMode() === 'V3' ||
      this.cameraController.getFloorFocus() === 'ALL';
    const hit = this.pickingController.pickAtNdc(
      tap.ndcX,
      tap.ndcY,
      this.cameraController.camera,
      this.latestSnapshot?.pickingBounds ?? null,
      this.auxPickData,
      this.auxPickCount,
      this.cameraController.getInputDeviceMode() === 'trackpad',
      isCutaway,
      this.cameraController.getActiveSingleFloor(),
    );

    const nextSelNum = hit.hit ? hit.numericId : 0;
    const meta = nextSelNum > 0 ? this.entityMetaByNumericId.get(nextSelNum) : undefined;
    const nextSelId = meta ? meta.entityId : null;

    this.probeInfo.selectedNumericId = nextSelNum;
    this.probeInfo.selectedEntityId = nextSelId;
    this.sharedUniforms.uSelectedId.value = nextSelNum > 0 ? nextSelNum : -1;

    this.updateSelectionOutline();
    this.refreshProbeSummaryAndEmit();
    this.options.onEntitySelect?.(nextSelId, nextSelNum);
  }

  private refreshProbeSummaryAndEmit(): void {
    const activeNum =
      this.probeInfo.hoveredNumericId > 0
        ? this.probeInfo.hoveredNumericId
        : this.probeInfo.selectedNumericId;
    const meta = activeNum > 0 ? this.entityMetaByNumericId.get(activeNum) : undefined;

    if (meta) {
      this.probeInfo.displayName = meta.displayName;
      this.probeInfo.floor = meta.floor;
      this.probeInfo.summary = meta.summary;
    } else {
      this.probeInfo.displayName = '';
      this.probeInfo.floor = null;
      this.probeInfo.summary = '';
    }

    for (let i = 0; i < this.probeListeners.length; i++) {
      this.probeListeners[i]!(this.probeInfo);
    }
  }

  private updateSelectionOutline(): void {
    const selNum = this.probeInfo.selectedNumericId;
    if (selNum <= 0) {
      this.selectionOutline.clear();
      return;
    }

    const meta = this.entityMetaByNumericId.get(selNum);
    if (!meta) {
      this.selectionOutline.clear();
      return;
    }

    // Check floor visibility first
    const shell = this.floorShells.get(meta.floor);
    if (shell && !shell.group.visible) {
      this.selectionOutline.clear();
      return;
    }

    // 1. Check B1 Instanced Rack
    if (this.rackInstancer && this.rackInstancer.getMatrixForNumericId(selNum, _outlineMat4)) {
      this.selectionOutline.attachToGeometryAndMatrix(
        this.rackInstancer.getGeometry(),
        _outlineMat4,
      );
      return;
    }

    // 2. Check BatchedMesh prop
    if (meta.batchKey) {
      const batcher = this.floorBatchers.get(meta.floor);
      if (batcher && batcher.getPropWorldMatrix(meta.batchKey, _outlineMat4)) {
        const bound = this.binder.getEntityByNumericId(selNum);
        const geo = bound
          ? this.assetRegistry.getPrimaryGeometry(bound.modelId)
          : this.assetRegistry.getPrimaryGeometry('F1_Desk_StandingDual');
        this.selectionOutline.attachToGeometryAndMatrix(geo, _outlineMat4);
        return;
      }
    }

    // 3. Check EntityRoot staff/character mesh
    const rec = this.binder.getEntityByNumericId(selNum);
    if (rec && rec.primaryMesh) {
      rec.primaryMesh.updateMatrixWorld();
      this.selectionOutline.attachToGeometryAndMatrix(
        rec.primaryMesh.geometry,
        rec.primaryMesh.matrixWorld,
      );
      return;
    }

    this.selectionOutline.clear();
  }

  private updateProjectedAnchors(): void {
    let count = 0;

    // Slot 0: Selected entity SOCKET_UI_TOP if active
    const selNum = this.probeInfo.selectedNumericId;
    if (selNum > 0 && count < 8) {
      const meta = this.entityMetaByNumericId.get(selNum);
      if (meta && this.binder.getUiTopWorldPosition(selNum, _uiTopVec)) {
        const slot = this.anchorInputs[count]!;
        slot.entityId = meta.entityId;
        slot.numericId = selNum;
        slot.floorId = meta.floor;
        slot.worldX = _uiTopVec.x;
        slot.worldY = _uiTopVec.y;
        slot.worldZ = _uiTopVec.z;
        count += 1;
      }
    }

    // Remaining slots: active diegetic badges from SimSnapshot
    const snap = this.latestSnapshot;
    if (snap) {
      const badges = snap.badges;
      for (let i = 0; i < badges.count && count < 8; i++) {
        const bNum = badges.entityIds[i]! | 0;
        if (bNum === selNum) continue;
        const meta = this.entityMetaByNumericId.get(bNum);
        const slot = this.anchorInputs[count]!;
        slot.entityId = meta ? meta.entityId : `entity-${bNum}`;
        slot.numericId = bNum;
        slot.floorId = meta ? meta.floor : bNum < 2000 ? 'B1' : bNum < 4000 ? 'F1' : 'F2';

        if (this.binder.getUiTopWorldPosition(bNum, _uiTopVec)) {
          slot.worldX = _uiTopVec.x;
          slot.worldY = _uiTopVec.y;
          slot.worldZ = _uiTopVec.z;
        } else {
          slot.worldX = badges.worldXYZ[i * 3]!;
          slot.worldY = badges.worldXYZ[i * 3 + 1]!;
          slot.worldZ = badges.worldXYZ[i * 3 + 2]!;
        }
        count += 1;
      }
    }

    const w = this.canvas.clientWidth || window.innerWidth || 1280;
    const h = this.canvas.clientHeight || window.innerHeight || 720;
    this.anchorBridge.projectTargets(this.anchorInputs, count, this.cameraController.camera, w, h);
  }

  private registerEntityMeta(meta: StaticEntityMeta): void {
    this.entityMetaById.set(meta.entityId, meta);
    if (meta.numericId > 0) {
      this.entityMetaByNumericId.set(meta.numericId, meta);
    }
  }

  private pushAuxPickEntry(
    x: number,
    y: number,
    z: number,
    radius: number,
    floorIdx: number,
    numericId: number,
  ): void {
    if (this.auxPickCount >= 16) return;
    const base = this.auxPickCount * PICK_STRIDE;
    this.auxPickData[base] = x;
    this.auxPickData[base + 1] = y;
    this.auxPickData[base + 2] = z;
    this.auxPickData[base + 3] = radius;
    this.auxPickData[base + 4] = floorIdx;
    this.auxPickData[base + 5] = numericId;
    this.auxPickCount += 1;
  }

  private rebindTexturesToMaterials(): void {
    const pal = this.assetRegistry.paletteTexture;
    const surf = this.assetRegistry.surfaceTexture;
    const mats = [this.matStaticProp, this.matInstancedRack, this.matCutawayArch];
    for (let i = 0; i < mats.length; i++) {
      const m = mats[i]!;
      if (m.map !== pal || m.roughnessMap !== surf) {
        m.map = pal;
        m.roughnessMap = surf;
        m.metalnessMap = surf;
        m.needsUpdate = true;
      }
    }
  }

  private updateRendererViewport(): void {
    const parent = this.canvas.parentElement;
    const width = Math.max(1, parent?.clientWidth || window.innerWidth || 1280);
    const height = Math.max(1, parent?.clientHeight || window.innerHeight || 720);
    const tierCfg = QUALITY_TIERS[this.qualityTier];
    const rawDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    const cappedDpr = Math.min(rawDpr, tierCfg.maxPixelRatio) * this.dynamicRenderScale;

    this.renderer.setPixelRatio(cappedDpr);
    this.renderer.setSize(width, height, true);
    this.cameraController.resize(width, height);
  }

  private readonly onWindowResize = (): void => {
    if (this.disposed) return;
    this.updateRendererViewport();
  };

  // ==========================================================================
  // WEBGL CONTEXT LOST & RESTORED FULL RECOVERY
  // ==========================================================================

  private simulateContextLoss(): void {
    if (this.disposed) return;
    const gl = this.renderer.getContext();
    const ext = gl.getExtension('WEBGL_lose_context');
    if (!ext) return;
    if (!this.isContextLost) {
      ext.loseContext();
      this.simRestoreTimer = window.setTimeout(() => {
        this.simRestoreTimer = 0;
        ext.restoreContext();
      }, 650);
    } else {
      ext.restoreContext();
    }
  }

  private readonly onWebGLContextLost = (ev: Event): void => {
    ev.preventDefault();
    this.isContextLost = true;
    this.disposeSceneGpuObjects();
  };

  private readonly onWebGLContextRestored = (): void => {
    if (this.disposed) return;
    void this.rebuildAfterContextRestore();
  };

  private async rebuildAfterContextRestore(): Promise<void> {
    this.assetRegistry.markTexturesNeedsUpdate();
    this.contactShadowTex = createBakedContactShadowTexture();

    this.matStaticProp = createFrontierStandardMaterial({
      variant: 'static_prop',
      paletteMap: this.assetRegistry.paletteTexture,
      surfaceMap: this.assetRegistry.surfaceTexture,
      sharedUniforms: this.sharedUniforms,
    });
    this.assetRegistry.setSharedStaticMaterial(this.matStaticProp);

    this.matInstancedRack = createFrontierStandardMaterial({
      variant: 'instanced_rack',
      paletteMap: this.assetRegistry.paletteTexture,
      surfaceMap: this.assetRegistry.surfaceTexture,
      sharedUniforms: this.sharedUniforms,
    });

    this.matCutawayArch = createFrontierStandardMaterial({
      variant: 'cutaway_arch',
      paletteMap: this.assetRegistry.paletteTexture,
      surfaceMap: this.assetRegistry.surfaceTexture,
      sharedUniforms: this.sharedUniforms,
      cutawayPlane: this.cutawayPlane,
    });

    this.selectionOutline = new PooledSelectionOutline();
    this.scene.add(this.selectionOutline.mesh);

    this.staffRootGroup = new THREE.Group();
    this.staffRootGroup.name = 'StaffCharactersRoot';
    this.scene.add(this.staffRootGroup);

    this.buildSceneGraph();
    this.applyFloorVisibilityAndCutaway();
    this.updateRendererViewport();

    this.isContextLost = false;
    await this.warmupCompile();

    const liveSnap = this.options.getLatestSnapshot
      ? this.options.getLatestSnapshot()
      : this.latestSnapshot;
    if (liveSnap) {
      this.syncFromSnapshot(liveSnap);
    }
    this.renderFrame(1 / 60);
  }

  private disposeSceneGpuObjects(): void {
    this.binder.clear();
    this.rackInstancer?.dispose();
    this.rackInstancer = null;

    this.floorBatchers.forEach((b) => b.dispose());
    this.floorBatchers.clear();

    this.floorShells.forEach((shell) => {
      shell.group.parent?.remove(shell.group);
      for (let i = 0; i < shell.geometries.length; i++) {
        shell.geometries[i]?.dispose();
      }
    });
    this.floorShells.clear();

    this.staffRootGroup.parent?.remove(this.staffRootGroup);
    this.selectionOutline.mesh.parent?.remove(this.selectionOutline.mesh);
    this.selectionOutline.dispose();

    this.matStaticProp.dispose();
    this.matInstancedRack.dispose();
    this.matCutawayArch.dispose();
    this.contactShadowTex.dispose();

    if (this.dirLight.shadow.map) {
      this.dirLight.shadow.map.dispose();
      this.dirLight.shadow.map = null;
    }
  }
}
