// ============================================================================
// FRONTIER AI LAB 3.0 — DIEGETIC ASSET BINDER & SPATIAL EMITTER REGISTRY
// Persistent EntityRoot THREE.Group per entity so lazy GLB hot-swaps never
// break UI SOCKET_UI_TOP or Audio SFX_* refs. Covers all 8 SFX_* anchors.
// ============================================================================

import * as THREE from 'three';
import type { FloorId } from '@frontier/protocol';
import {
  ALL_SFX_SOCKET_IDS,
  ASSET_CATALOG,
  ASSET_MODELS,
  type ModelId,
  type SfxSocketId,
  type Vec3Tuple,
} from './generated/assetCatalog.js';
import type { AssetRegistry } from './AssetRegistry.js';

const _worldScratch = new THREE.Vector3();

export interface SpatialEmitterBinding {
  readonly entityId: string;
  readonly numericId: number;
  readonly modelId: ModelId;
  readonly floor: FloorId;
  readonly anchorId: SfxSocketId;
  node: THREE.Object3D;
}

/**
 * Spatial audio anchor registry covering all 8 SFX_* sockets for Handoff 4 WebAudio:
 * SFX_RackHum, SFX_CoolantPump, SFX_KeyClack, SFX_EspressoSteam,
 * SFX_HuddleMurmur, SFX_MarkerWrite, SFX_CityAmbient, SFX_FootstepRoot.
 * Zero WebAudio imports in boot.
 */
export class SpatialEmitterRegistry {
  private readonly byAnchor = new Map<SfxSocketId, SpatialEmitterBinding[]>();
  private readonly defaultOffsets = new Map<SfxSocketId, Vec3Tuple>();

  constructor() {
    for (let i = 0; i < ALL_SFX_SOCKET_IDS.length; i++) {
      const anchorId = ALL_SFX_SOCKET_IDS[i]!;
      this.byAnchor.set(anchorId, []);
      const entry = ASSET_CATALOG.sfxSockets[anchorId];
      this.defaultOffsets.set(anchorId, entry ? entry.localOffset : [0, 1.0, 0]);
    }
  }

  public getSupportedAnchors(): readonly SfxSocketId[] {
    return ALL_SFX_SOCKET_IDS;
  }

  public getDefaultOffset(anchorId: SfxSocketId): Vec3Tuple {
    return this.defaultOffsets.get(anchorId) ?? [0, 1.0, 0];
  }

  public getEmittersForAnchor(anchorId: SfxSocketId): readonly SpatialEmitterBinding[] {
    return this.byAnchor.get(anchorId) ?? [];
  }

  public upsertBinding(binding: SpatialEmitterBinding): void {
    const list = this.byAnchor.get(binding.anchorId);
    if (!list) return;
    for (let i = 0; i < list.length; i++) {
      if (list[i]!.entityId === binding.entityId) {
        list[i]!.node = binding.node;
        return;
      }
    }
    list.push(binding);
  }

  public removeEntity(entityId: string): void {
    this.byAnchor.forEach((list) => {
      for (let i = list.length - 1; i >= 0; i--) {
        if (list[i]!.entityId === entityId) {
          list.splice(i, 1);
        }
      }
    });
  }

  /**
   * Writes world XYZ of an entity's SFX_* anchor into `outXYZ` with zero allocations.
   */
  public sampleWorldPosition(
    anchorId: SfxSocketId,
    entityId: string,
    outXYZ: Float32Array,
    offsetIndex = 0,
  ): boolean {
    const list = this.byAnchor.get(anchorId);
    if (!list) return false;
    for (let i = 0; i < list.length; i++) {
      const item = list[i]!;
      if (item.entityId === entityId) {
        item.node.getWorldPosition(_worldScratch);
        outXYZ[offsetIndex] = _worldScratch.x;
        outXYZ[offsetIndex + 1] = _worldScratch.y;
        outXYZ[offsetIndex + 2] = _worldScratch.z;
        return true;
      }
    }
    return false;
  }

  public clear(): void {
    this.byAnchor.forEach((list) => {
      list.length = 0;
    });
  }
}

export interface BoundEntityRecord {
  readonly entityId: string;
  readonly numericId: number;
  readonly floor: FloorId;
  modelId: ModelId;
  /** Persistent EntityRoot THREE.Group — never replaced across lazy GLB hot-swaps */
  readonly root: THREE.Group;
  visualChild: THREE.Group;
  primaryMesh: THREE.Mesh | null;
  uiTopSocket: THREE.Object3D;
  readonly hitNodes: Map<string, THREE.Object3D>;
  readonly statusNodes: Map<string, THREE.Object3D>;
  readonly animNodes: Map<string, THREE.Object3D>;
  readonly socketNodes: Map<string, THREE.Object3D>;
  readonly sfxNodes: Map<SfxSocketId, THREE.Object3D>;
}

export class DiegeticAssetBinder {
  public readonly spatialEmitters = new SpatialEmitterRegistry();
  private readonly entitiesById = new Map<string, BoundEntityRecord>();
  private readonly entitiesByNumericId = new Map<number, BoundEntityRecord>();

  public getEntity(entityId: string): BoundEntityRecord | undefined {
    return this.entitiesById.get(entityId);
  }

  public getEntityByNumericId(numericId: number): BoundEntityRecord | undefined {
    return this.entitiesByNumericId.get(numericId);
  }

  public getAllEntities(): IterableIterator<BoundEntityRecord> {
    return this.entitiesById.values();
  }

  public bindEntity(
    entityId: string,
    numericId: number,
    modelId: ModelId,
    floor: FloorId,
    parentGroup: THREE.Object3D,
    registry: AssetRegistry,
    mountVisualMesh = true,
  ): BoundEntityRecord {
    const existing = this.entitiesById.get(entityId);
    if (existing) {
      return existing;
    }

    const root = new THREE.Group();
    root.name = `EntityRoot_${entityId}`;
    root.userData.entityId = entityId;
    root.userData.numericId = numericId;
    parentGroup.add(root);

    const visualChild = registry.instantiateModel(modelId);
    if (!mountVisualMesh) {
      // Instanced or batched entities keep anchors live in EntityRoot while hiding duplicate mesh draws
      visualChild.traverse((node) => {
        if ((node as THREE.Mesh).isMesh) {
          node.visible = false;
        }
      });
    }
    root.add(visualChild);

    const uiFallback = new THREE.Object3D();
    uiFallback.name = 'SOCKET_UI_TOP_FALLBACK';
    const meta = ASSET_MODELS[modelId];
    uiFallback.position.set(meta.uiTopOffset[0], meta.uiTopOffset[1], meta.uiTopOffset[2]);
    root.add(uiFallback);

    const record: BoundEntityRecord = {
      entityId,
      numericId,
      floor,
      modelId,
      root,
      visualChild,
      primaryMesh: null,
      uiTopSocket: uiFallback,
      hitNodes: new Map(),
      statusNodes: new Map(),
      animNodes: new Map(),
      socketNodes: new Map(),
      sfxNodes: new Map(),
    };

    this.indexHierarchy(record, uiFallback);
    this.entitiesById.set(entityId, record);
    if (numericId > 0) {
      this.entitiesByNumericId.set(numericId, record);
    }
    return record;
  }

  /**
   * Hot-swaps newly streamed lazy GLBs inside persistent EntityRoot groups
   * without breaking external UI or SpatialEmitterRegistry references.
   */
  public hotSwapModels(
    updatedModels: readonly ModelId[],
    registry: AssetRegistry,
    instancedOrBatchedModels: ReadonlySet<ModelId>,
  ): void {
    const targetSet = new Set<ModelId>(updatedModels);
    this.entitiesById.forEach((record) => {
      if (!targetSet.has(record.modelId)) return;

      record.root.remove(record.visualChild);
      const nextVisual = registry.instantiateModel(record.modelId);
      if (instancedOrBatchedModels.has(record.modelId)) {
        nextVisual.traverse((node) => {
          if ((node as THREE.Mesh).isMesh) {
            node.visible = false;
          }
        });
      }
      record.visualChild = nextVisual;
      record.root.add(nextVisual);

      const fallbackUi =
        record.root.getObjectByName('SOCKET_UI_TOP_FALLBACK') ?? record.uiTopSocket;
      this.indexHierarchy(record, fallbackUi);
    });
  }

  public getUiTopWorldPosition(entityIdOrNumeric: string | number, out: THREE.Vector3): boolean {
    const rec =
      typeof entityIdOrNumeric === 'number'
        ? this.entitiesByNumericId.get(entityIdOrNumeric)
        : this.entitiesById.get(entityIdOrNumeric);
    if (!rec) return false;
    rec.root.updateMatrixWorld();
    rec.uiTopSocket.getWorldPosition(out);
    return true;
  }

  public clear(): void {
    this.entitiesById.forEach((rec) => {
      rec.root.parent?.remove(rec.root);
    });
    this.entitiesById.clear();
    this.entitiesByNumericId.clear();
    this.spatialEmitters.clear();
  }

  private indexHierarchy(record: BoundEntityRecord, fallbackUiSocket: THREE.Object3D): void {
    record.hitNodes.clear();
    record.statusNodes.clear();
    record.animNodes.clear();
    record.socketNodes.clear();
    record.sfxNodes.clear();
    record.primaryMesh = null;
    record.uiTopSocket = fallbackUiSocket;

    const sfxSet = new Set<string>(ALL_SFX_SOCKET_IDS);

    record.visualChild.traverse((node) => {
      const rawUserName = node.userData?.name as unknown;
      const name =
        typeof rawUserName === 'string' && rawUserName.length > 0 ? rawUserName : node.name;
      if ((node as THREE.Mesh).isMesh && record.primaryMesh === null && !name.startsWith('HIT_')) {
        record.primaryMesh = node as THREE.Mesh;
      }
      if (name.startsWith('HIT_')) {
        record.hitNodes.set(name, node);
      } else if (name.startsWith('STATUS_')) {
        record.statusNodes.set(name, node);
      } else if (name.startsWith('ANIM_')) {
        record.animNodes.set(name, node);
      } else if (name.startsWith('SOCKET_')) {
        record.socketNodes.set(name, node);
        if (name === 'SOCKET_UI_TOP') {
          record.uiTopSocket = node;
        }
      } else if (sfxSet.has(name)) {
        const sfxId = name as SfxSocketId;
        record.sfxNodes.set(sfxId, node);
        this.spatialEmitters.upsertBinding({
          entityId: record.entityId,
          numericId: record.numericId,
          modelId: record.modelId,
          floor: record.floor,
          anchorId: sfxId,
          node,
        });
      }
    });

    // Guarantee every manifest-declared SFX_* on this model has a live node binding
    const modelMeta = ASSET_MODELS[record.modelId];
    for (let i = 0; i < modelMeta.anchors.sfx.length; i++) {
      const sfxId = modelMeta.anchors.sfx[i]!;
      if (!record.sfxNodes.has(sfxId)) {
        const synthetic = new THREE.Object3D();
        synthetic.name = sfxId;
        const off = modelMeta.anchorOffsets[sfxId] ?? this.spatialEmitters.getDefaultOffset(sfxId);
        synthetic.position.set(off[0], off[1], off[2]);
        record.visualChild.add(synthetic);
        record.sfxNodes.set(sfxId, synthetic);
        this.spatialEmitters.upsertBinding({
          entityId: record.entityId,
          numericId: record.numericId,
          modelId: record.modelId,
          floor: record.floor,
          anchorId: sfxId,
          node: synthetic,
        });
      }
    }
  }
}
