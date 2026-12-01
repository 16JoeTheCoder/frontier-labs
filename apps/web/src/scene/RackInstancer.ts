// ============================================================================
// FRONTIER AI LAB 3.0 — B1 GPU RACK INSTANCER (CAP 128)
// 1 THREE.InstancedMesh (cap 128) with pre-allocated aTelemetry (Float32Array(512))
// + aEntityId (Float32Array(128)) + baked 64x64 multiply contact shadow quads.
// ============================================================================

import * as THREE from 'three';
import { PERF_CAPS, PICK_STRIDE, type SimSnapshot } from '@frontier/protocol';

const MAX_RACKS = PERF_CAPS.MAX_RACKS; // 128

const _mat4 = new THREE.Matrix4();
const _shadowMat4 = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3(1, 1, 1);

export function createBakedContactShadowTexture(): THREE.DataTexture {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  const half = (size - 1) * 0.5;

  for (let y = 0; y < size; y++) {
    const ny = (y - half) / half;
    for (let x = 0; x < size; x++) {
      const nx = (x - half) / half;
      const dist = Math.min(1, Math.hypot(nx, ny));
      const falloff = Math.pow(1 - dist, 1.85);
      // Multiply blending: white (255) = neutral, darker gray (145) = soft contact AO
      const shade = Math.round(255 - falloff * 105);
      const idx = (y * size + x) * 4;
      data[idx] = shade;
      data[idx + 1] = shade;
      data[idx + 2] = Math.min(255, shade + 4);
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

export class RackInstancer {
  public mesh: THREE.InstancedMesh;
  public shadowMesh: THREE.InstancedMesh;

  public readonly telemetryArray: Float32Array;
  public readonly entityIdArray: Float32Array;
  private telemetryAttr: THREE.InstancedBufferAttribute;
  private entityIdAttr: THREE.InstancedBufferAttribute;

  private readonly shadowGeo: THREE.PlaneGeometry;
  private readonly shadowMat: THREE.MeshBasicMaterial;
  private activeCount = 0;

  constructor(
    initialGeometry: THREE.BufferGeometry,
    rackMaterial: THREE.Material,
    contactShadowTex: THREE.Texture,
    parentGroup: THREE.Object3D,
  ) {
    this.telemetryArray = new Float32Array(MAX_RACKS * 4); // Float32Array(512)
    this.entityIdArray = new Float32Array(MAX_RACKS); // Float32Array(128)

    this.telemetryAttr = new THREE.InstancedBufferAttribute(this.telemetryArray, 4);
    this.telemetryAttr.setUsage(THREE.DynamicDrawUsage);

    this.entityIdAttr = new THREE.InstancedBufferAttribute(this.entityIdArray, 1);
    this.entityIdAttr.setUsage(THREE.DynamicDrawUsage);

    this.attachAttributes(initialGeometry);

    this.mesh = new THREE.InstancedMesh(initialGeometry, rackMaterial, MAX_RACKS);
    this.mesh.name = 'B1_InstancedRacks_128';
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;

    // Baked 64x64 multiply contact shadow quads at Y = +0.004m (castShadow = false)
    this.shadowGeo = new THREE.PlaneGeometry(1.18, 1.35);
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

    this.shadowMesh = new THREE.InstancedMesh(this.shadowGeo, this.shadowMat, MAX_RACKS);
    this.shadowMesh.name = 'B1_RackContactShadows';
    this.shadowMesh.castShadow = false;
    this.shadowMesh.receiveShadow = false;
    this.shadowMesh.frustumCulled = false;
    this.shadowMesh.count = 0;

    parentGroup.add(this.mesh);
    parentGroup.add(this.shadowMesh);
  }

  public getActiveCount(): number {
    return this.activeCount;
  }

  public getGeometry(): THREE.BufferGeometry {
    return this.mesh.geometry;
  }

  /**
   * Seeds 1 dummy offscreen/origin rack during warmupCompile() so compileAsync
   * compiles the instanced_rack shader program before Frame 1.
   */
  public prepareWarmupDummy(): void {
    if (this.mesh.count > 0) return;
    _pos.set(-4.5, 0, -2.0);
    _quat.identity();
    _scale.set(1, 1, 1);
    _mat4.compose(_pos, _quat, _scale);
    this.mesh.setMatrixAt(0, _mat4);

    _pos.set(-4.5, 0.004, -2.0);
    _shadowMat4.compose(_pos, _quat, _scale);
    this.shadowMesh.setMatrixAt(0, _shadowMat4);

    this.entityIdArray[0] = 1001;
    this.telemetryArray[0] = 0.38;
    this.telemetryArray[1] = 0.0;
    this.telemetryArray[2] = 0.0;
    this.telemetryArray[3] = 0.33;

    this.mesh.count = 1;
    this.shadowMesh.count = 1;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.shadowMesh.instanceMatrix.needsUpdate = true;
    this.telemetryAttr.needsUpdate = true;
    this.entityIdAttr.needsUpdate = true;
  }

  public replaceGeometry(nextGeometry: THREE.BufferGeometry): void {
    this.attachAttributes(nextGeometry);
    this.mesh.geometry = nextGeometry;
  }

  /**
   * Zero-GC sync from SimSnapshot.pickingBounds + badges/telemetry.
   */
  public syncFromSnapshot(snapshot: Readonly<SimSnapshot>): void {
    const pb = snapshot.pickingBounds;
    const pData = pb.data;
    const badges = snapshot.badges;
    const avgHeat01 = snapshot.audioTelemetry.rackHeatAvg01;
    const pushingLoad01 = snapshot.computeUsedPct > 65 ? 1.0 : 0.0;

    // Detect global power outage badge (BadgeKind.PowerOutage === 2)
    let hasPowerOutage = false;
    for (let b = 0; b < badges.count; b++) {
      if (badges.kinds[b] === 2) {
        hasPowerOutage = true;
        break;
      }
    }

    let rackIdx = 0;
    _quat.identity();
    _scale.set(1, 1, 1);

    for (let i = 0; i < pb.count && rackIdx < MAX_RACKS; i++) {
      const base = i * PICK_STRIDE;
      const floorIdx = pData[base + 4]! | 0;
      const numericId = pData[base + 5]! | 0;

      // B1 racks have floorIdx === 0 and numericId in 1000..1499 or >= 5000
      if (floorIdx !== 0) continue;
      if (numericId >= 1500 && numericId < 2000) continue;

      const rx = pData[base]!;
      const rz = pData[base + 2]!;

      _pos.set(rx, 0.0, rz);
      _mat4.compose(_pos, _quat, _scale);
      this.mesh.setMatrixAt(rackIdx, _mat4);

      _pos.set(rx, 0.004, rz);
      _shadowMat4.compose(_pos, _quat, _scale);
      this.shadowMesh.setMatrixAt(rackIdx, _shadowMat4);

      // Check per-rack overheat badge if active (BadgeKind.RackOverheating === 1)
      let heat01 = avgHeat01;
      let statusCode = hasPowerOutage ? 2.0 : pushingLoad01 > 0.5 ? 1.0 : 0.0;
      for (let b = 0; b < badges.count; b++) {
        if (badges.entityIds[b] === numericId && badges.kinds[b] === 1) {
          heat01 = Math.max(heat01, Math.min(1.0, (badges.valueInts[b] ?? 85) / 100));
          if ((badges.severities[b] ?? 0) >= 3) {
            statusCode = 3.0;
          }
          break;
        }
      }

      const tBase = rackIdx * 4;
      this.telemetryArray[tBase] = heat01;
      this.telemetryArray[tBase + 1] = pushingLoad01;
      this.telemetryArray[tBase + 2] = statusCode;
      this.telemetryArray[tBase + 3] = 0.33;
      this.entityIdArray[rackIdx] = numericId;

      rackIdx += 1;
    }

    this.activeCount = rackIdx;
    this.mesh.count = rackIdx;
    this.shadowMesh.count = rackIdx;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.shadowMesh.instanceMatrix.needsUpdate = true;
    this.telemetryAttr.needsUpdate = true;
    this.entityIdAttr.needsUpdate = true;
  }

  public getMatrixForNumericId(numericId: number, outMatrix: THREE.Matrix4): boolean {
    for (let i = 0; i < this.activeCount; i++) {
      if ((this.entityIdArray[i]! | 0) === numericId) {
        this.mesh.getMatrixAt(i, outMatrix);
        return true;
      }
    }
    return false;
  }

  public dispose(): void {
    this.mesh.parent?.remove(this.mesh);
    this.shadowMesh.parent?.remove(this.shadowMesh);
    this.mesh.dispose();
    this.shadowMesh.dispose();
    this.shadowGeo.dispose();
    this.shadowMat.dispose();
  }

  private attachAttributes(geometry: THREE.BufferGeometry): void {
    geometry.setAttribute('aTelemetry', this.telemetryAttr);
    geometry.setAttribute('aEntityId', this.entityIdAttr);
  }
}
