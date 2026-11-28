// ============================================================================
// FRONTIER AI LAB 3.0 — PER-FLOOR DYNAMIC PROP BATCHER
// 1 THREE.BatchedMesh per floor (B1, F1, F2) with addInstance/deleteInstance/setMatrixAt
// (0 ms rebuild) + graceful fallback if !WEBGL_multi_draw + baked contact shadow quads.
// ============================================================================

import * as THREE from 'three';
import type { FloorId } from '@frontier/protocol';
import type { ModelId } from './generated/assetCatalog.js';
import type { AssetRegistry } from './AssetRegistry.js';

const MAX_INSTANCES_PER_FLOOR = 96;
const MAX_VERTS_PER_FLOOR = 36_000;
const MAX_INDICES_PER_FLOOR = 96_000;

const _batchMat4 = new THREE.Matrix4();
const _shadowMat4 = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _scale = new THREE.Vector3(1, 1, 1);

interface PropSlot {
  key: string;
  modelId: ModelId;
  batchInstanceId: number;
  fallbackMesh: THREE.Mesh | null;
  shadowIndex: number;
  x: number;
  y: number;
  z: number;
  rotY: number;
  shadowW: number;
  shadowD: number;
}

export class FloorBatcher {
  public readonly floorId: FloorId;
  public readonly floorBaseY: number;
  public readonly supportsMultiDraw: boolean;
  public batchedMesh: THREE.BatchedMesh | null = null;
  public readonly fallbackGroup: THREE.Group;
  public readonly shadowMesh: THREE.InstancedMesh;

  private readonly parentGroup: THREE.Object3D;
  private readonly sharedMaterial: THREE.Material;
  private readonly geometryIdByModel = new Map<ModelId, number>();
  private readonly slots = new Map<string, PropSlot>();
  private readonly shadowGeo: THREE.PlaneGeometry;
  private readonly shadowMat: THREE.MeshBasicMaterial;

  constructor(
    floorId: FloorId,
    floorBaseY: number,
    supportsMultiDraw: boolean,
    sharedMaterial: THREE.Material,
    contactShadowTex: THREE.Texture,
    parentGroup: THREE.Object3D,
  ) {
    this.floorId = floorId;
    this.floorBaseY = floorBaseY;
    this.supportsMultiDraw = supportsMultiDraw;
    this.sharedMaterial = sharedMaterial;
    this.parentGroup = parentGroup;

    this.fallbackGroup = new THREE.Group();
    this.fallbackGroup.name = `FloorFallbackProps_${floorId}`;

    // Use BatchedMesh when supported (and Three.js BatchedMesh also handles non-multi-draw,
    // wrapped in a clean try/catch fallback to individual shared-material Meshes if unavailable).
    if (typeof THREE.BatchedMesh === 'function') {
      try {
        this.batchedMesh = new THREE.BatchedMesh(
          MAX_INSTANCES_PER_FLOOR,
          MAX_VERTS_PER_FLOOR,
          MAX_INDICES_PER_FLOOR,
          sharedMaterial,
        );
        this.batchedMesh.name = `FloorBatchedMesh_${floorId}`;
        this.batchedMesh.castShadow = true;
        this.batchedMesh.receiveShadow = true;
        this.batchedMesh.perObjectFrustumCulled = false;
        this.batchedMesh.frustumCulled = false;
        parentGroup.add(this.batchedMesh);
      } catch {
        this.batchedMesh = null;
        parentGroup.add(this.fallbackGroup);
      }
    } else {
      parentGroup.add(this.fallbackGroup);
    }

    // Baked 64x64 multiply contact shadow quads at floorBaseY + 0.004m (castShadow = false)
    this.shadowGeo = new THREE.PlaneGeometry(1.0, 1.0);
    this.shadowGeo.rotateX(-Math.PI * 0.5);
    this.shadowMat = new THREE.MeshBasicMaterial({
      map: contactShadowTex,
      blending: THREE.MultiplyBlending,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      toneMapped: false,
    });
    this.shadowMat.customProgramCacheKey = function customProgramCacheKey(): string {
      return 'frontier_contact_shadow_quad';
    };

    this.shadowMesh = new THREE.InstancedMesh(
      this.shadowGeo,
      this.shadowMat,
      MAX_INSTANCES_PER_FLOOR,
    );
    this.shadowMesh.name = `FloorContactShadows_${floorId}`;
    this.shadowMesh.castShadow = false;
    this.shadowMesh.receiveShadow = false;
    this.shadowMesh.frustumCulled = false;
    this.shadowMesh.count = 0;
    parentGroup.add(this.shadowMesh);
  }

  public upsertProp(
    key: string,
    modelId: ModelId,
    registry: AssetRegistry,
    x: number,
    localY: number,
    z: number,
    rotY = 0,
    shadowW = 1.2,
    shadowD = 1.0,
  ): void {
    const worldY = this.floorBaseY + localY;
    const existing = this.slots.get(key);

    _euler.set(0, rotY, 0);
    _quat.setFromEuler(_euler);
    _pos.set(x, worldY, z);
    _scale.set(1, 1, 1);
    _batchMat4.compose(_pos, _quat, _scale);

    if (existing && existing.modelId === modelId) {
      existing.x = x;
      existing.y = localY;
      existing.z = z;
      existing.rotY = rotY;
      existing.shadowW = shadowW;
      existing.shadowD = shadowD;

      if (this.batchedMesh && existing.batchInstanceId >= 0) {
        this.batchedMesh.setMatrixAt(existing.batchInstanceId, _batchMat4);
      } else if (existing.fallbackMesh) {
        existing.fallbackMesh.position.set(x, worldY, z);
        existing.fallbackMesh.quaternion.copy(_quat);
      }
      this.refreshContactShadows();
      return;
    }

    if (existing) {
      this.removeProp(key);
    }

    let batchInstanceId = -1;
    let fallbackMesh: THREE.Mesh | null = null;
    const geo = registry.getPrimaryGeometry(modelId);

    if (this.batchedMesh) {
      const geoId = this.ensureGeometryRegistered(modelId, geo);
      if (geoId >= 0) {
        batchInstanceId = this.batchedMesh.addInstance(geoId);
        this.batchedMesh.setMatrixAt(batchInstanceId, _batchMat4);
      }
    }

    if (batchInstanceId < 0) {
      if (!this.fallbackGroup.parent) {
        this.parentGroup.add(this.fallbackGroup);
      }
      fallbackMesh = new THREE.Mesh(geo, this.sharedMaterial);
      fallbackMesh.castShadow = true;
      fallbackMesh.receiveShadow = true;
      fallbackMesh.position.set(x, worldY, z);
      fallbackMesh.quaternion.copy(_quat);
      this.fallbackGroup.add(fallbackMesh);
    }

    this.slots.set(key, {
      key,
      modelId,
      batchInstanceId,
      fallbackMesh,
      shadowIndex: -1,
      x,
      y: localY,
      z,
      rotY,
      shadowW,
      shadowD,
    });
    this.refreshContactShadows();
  }

  public removeProp(key: string): void {
    const slot = this.slots.get(key);
    if (!slot) return;
    if (this.batchedMesh && slot.batchInstanceId >= 0) {
      this.batchedMesh.deleteInstance(slot.batchInstanceId);
    }
    if (slot.fallbackMesh) {
      this.fallbackGroup.remove(slot.fallbackMesh);
    }
    this.slots.delete(key);
    this.refreshContactShadows();
  }

  public hasProp(key: string): boolean {
    return this.slots.has(key);
  }

  public getPropWorldMatrix(key: string, outMatrix: THREE.Matrix4): boolean {
    const slot = this.slots.get(key);
    if (!slot) return false;
    if (this.batchedMesh && slot.batchInstanceId >= 0) {
      this.batchedMesh.getMatrixAt(slot.batchInstanceId, outMatrix);
      return true;
    }
    if (slot.fallbackMesh) {
      slot.fallbackMesh.updateMatrixWorld();
      outMatrix.copy(slot.fallbackMesh.matrixWorld);
      return true;
    }
    return false;
  }

  /**
   * Swaps geometries in-place when lazy GLB bundles stream in.
   */
  public refreshModels(updatedModels: readonly ModelId[], registry: AssetRegistry): void {
    const targetSet = new Set<ModelId>(updatedModels);
    let touched = false;

    for (let i = 0; i < updatedModels.length; i++) {
      const modelId = updatedModels[i]!;
      if (!this.geometryIdByModel.has(modelId)) continue;
      touched = true;
      if (this.batchedMesh) {
        const nextGeo = registry.getPrimaryGeometry(modelId);
        const newGeoId = this.addGeometrySafe(nextGeo);
        if (newGeoId >= 0) {
          this.geometryIdByModel.set(modelId, newGeoId);
        }
      }
    }

    if (!touched) {
      this.slots.forEach((slot) => {
        if (targetSet.has(slot.modelId)) touched = true;
      });
    }
    if (!touched) return;

    this.slots.forEach((slot) => {
      if (!targetSet.has(slot.modelId)) return;
      const nextGeo = registry.getPrimaryGeometry(slot.modelId);
      if (this.batchedMesh && slot.batchInstanceId >= 0) {
        const geoId = this.ensureGeometryRegistered(slot.modelId, nextGeo);
        if (geoId >= 0) {
          this.batchedMesh.setGeometryIdAt(slot.batchInstanceId, geoId);
        }
      } else if (slot.fallbackMesh) {
        slot.fallbackMesh.geometry = nextGeo;
      }
    });
  }

  public dispose(): void {
    if (this.batchedMesh) {
      this.batchedMesh.parent?.remove(this.batchedMesh);
      this.batchedMesh.dispose();
      this.batchedMesh = null;
    }
    this.fallbackGroup.parent?.remove(this.fallbackGroup);
    this.shadowMesh.parent?.remove(this.shadowMesh);
    this.shadowMesh.dispose();
    this.shadowGeo.dispose();
    this.shadowMat.dispose();
    this.slots.clear();
    this.geometryIdByModel.clear();
  }

  private ensureGeometryRegistered(modelId: ModelId, geo: THREE.BufferGeometry): number {
    const cached = this.geometryIdByModel.get(modelId);
    if (cached !== undefined) return cached;
    const id = this.addGeometrySafe(geo);
    if (id >= 0) {
      this.geometryIdByModel.set(modelId, id);
    }
    return id;
  }

  private addGeometrySafe(geo: THREE.BufferGeometry): number {
    if (!this.batchedMesh) return -1;
    try {
      const posCount = geo.getAttribute('position')?.count ?? 256;
      const idxCount = geo.getIndex()?.count ?? posCount * 3;
      return this.batchedMesh.addGeometry(
        geo,
        Math.max(posCount, 2600),
        Math.max(idxCount, 7800),
      );
    } catch {
      return -1;
    }
  }

  private refreshContactShadows(): void {
    let idx = 0;
    this.slots.forEach((slot) => {
      if (slot.shadowW <= 0 || slot.shadowD <= 0 || slot.y > 0.25) {
        slot.shadowIndex = -1;
        return;
      }
      if (idx >= MAX_INSTANCES_PER_FLOOR) return;
      _euler.set(0, slot.rotY, 0);
      _quat.setFromEuler(_euler);
      _pos.set(slot.x, this.floorBaseY + 0.004, slot.z);
      _scale.set(slot.shadowW, 1, slot.shadowD);
      _shadowMat4.compose(_pos, _quat, _scale);
      this.shadowMesh.setMatrixAt(idx, _shadowMat4);
      slot.shadowIndex = idx;
      idx += 1;
    });
    this.shadowMesh.count = idx;
    this.shadowMesh.instanceMatrix.needsUpdate = true;
  }
}
