// ============================================================================
// FRONTIER AI LAB 3.0 — ZERO-GC O(N) SPATIAL PICKING CONTROLLER
// Pure analytical ray-vs-cylinder/AABB against SimSnapshot.pickingBounds
// (+1.20x trackpad pad, -0.35m priority bias for researcher in front of racks,
// 4 module-scoped scratch Vector3s, ZERO Raycaster / intersectObjects).
// ============================================================================

import * as THREE from 'three';
import { PICK_STRIDE, type FloorId, type PickingBoundsView } from '@frontier/protocol';

export const FLOOR_HEIGHT_M = 3.2 as const;

// Strictly 4 module-scoped scratch Vector3s (0 hot-loop allocations)
const _rayOrigin = new THREE.Vector3();
const _rayFarPoint = new THREE.Vector3();
const _rayDir = new THREE.Vector3();
const _aabbHalf = new THREE.Vector3();

export interface PickHitResult {
  hit: boolean;
  numericId: number;
  floorIdx: number;
  floor: FloorId;
  distance: number;
  worldX: number;
  worldY: number;
  worldZ: number;
}

function floorIdxToId(idx: number): FloorId {
  if (idx <= 0) return 'B1';
  if (idx === 1) return 'F1';
  return 'F2';
}

function floorIdToIdx(floor: FloorId): number {
  if (floor === 'B1') return 0;
  if (floor === 'F1') return 1;
  return 2;
}

function isResearcherNumericId(numericId: number): boolean {
  return numericId >= 3000 && numericId < 4000;
}

function resolveEntityHeightMeters(numericId: number, floorIdx: number): number {
  if (numericId >= 3000 && numericId < 4000) return 1.75; // Staff / Researcher
  if (numericId === 4001) return 1.05; // Executive Board Table
  if (numericId >= 1500 && numericId < 1700) return 1.9; // Liquid Cooling CDU
  if (numericId >= 1700 && numericId < 2000) return 1.55; // Power Unit
  if (numericId >= 2000 && numericId < 3000) return 1.35; // Standing Desk + Dual Monitors
  if (floorIdx === 0) return 2.15; // B1 GPU Server Rack
  if (floorIdx === 1) return 1.45; // F1 Dynamic Unit
  return 1.35;
}

/**
 * Analytical 3D ray vs capped vertical cylinder (or rectangular AABB for board table).
 * Returns hit distance `t >= 0` or `-1` on miss. Zero allocations.
 */
function intersectEntityBounds(
  cx: number,
  minY: number,
  maxY: number,
  cz: number,
  radius: number,
  numericId: number,
  padScale: number,
): number {
  const ox = _rayOrigin.x;
  const oy = _rayOrigin.y;
  const oz = _rayOrigin.z;
  const dx = _rayDir.x;
  const dy = _rayDir.y;
  const dz = _rayDir.z;

  // Boardroom table (4001) is 3.8m x 0.76m x 1.4m — test padded AABB for crisp corners
  if (numericId === 4001) {
    _aabbHalf.set(1.95 * padScale, (maxY - minY) * 0.5, 0.85 * padScale);
    const centerY = (minY + maxY) * 0.5;
    let tMin = 0.01;
    let tMax = 1e6;

    // X slab
    if (Math.abs(dx) < 1e-8) {
      if (Math.abs(ox - cx) > _aabbHalf.x) return -1;
    } else {
      const inv = 1 / dx;
      let t1 = (cx - _aabbHalf.x - ox) * inv;
      let t2 = (cx + _aabbHalf.x - ox) * inv;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      if (t1 > tMin) tMin = t1;
      if (t2 < tMax) tMax = t2;
      if (tMin > tMax) return -1;
    }

    // Y slab
    if (Math.abs(dy) < 1e-8) {
      if (Math.abs(oy - centerY) > _aabbHalf.y) return -1;
    } else {
      const inv = 1 / dy;
      let t1 = (centerY - _aabbHalf.y - oy) * inv;
      let t2 = (centerY + _aabbHalf.y - oy) * inv;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      if (t1 > tMin) tMin = t1;
      if (t2 < tMax) tMax = t2;
      if (tMin > tMax) return -1;
    }

    // Z slab
    if (Math.abs(dz) < 1e-8) {
      if (Math.abs(oz - cz) > _aabbHalf.z) return -1;
    } else {
      const inv = 1 / dz;
      let t1 = (cz - _aabbHalf.z - oz) * inv;
      let t2 = (cz + _aabbHalf.z - oz) * inv;
      if (t1 > t2) {
        const tmp = t1;
        t1 = t2;
        t2 = tmp;
      }
      if (t1 > tMin) tMin = t1;
      if (t2 < tMax) tMax = t2;
      if (tMin > tMax) return -1;
    }

    return tMin <= tMax ? tMin : -1;
  }

  // Capped vertical cylinder intersection
  const r = radius * padScale;
  const relX = ox - cx;
  const relZ = oz - cz;
  const a = dx * dx + dz * dz;
  let tHorizMin = -1e6;
  let tHorizMax = 1e6;

  if (a < 1e-8) {
    if (relX * relX + relZ * relZ > r * r) return -1;
  } else {
    const b = 2 * (relX * dx + relZ * dz);
    const c = relX * relX + relZ * relZ - r * r;
    const disc = b * b - 4 * a * c;
    if (disc < 0) return -1;
    const sqrtDisc = Math.sqrt(disc);
    const inv2a = 0.5 / a;
    tHorizMin = (-b - sqrtDisc) * inv2a;
    tHorizMax = (-b + sqrtDisc) * inv2a;
  }

  let tVertMin = -1e6;
  let tVertMax = 1e6;
  if (Math.abs(dy) < 1e-8) {
    if (oy < minY || oy > maxY) return -1;
  } else {
    const invDy = 1 / dy;
    const ty1 = (minY - oy) * invDy;
    const ty2 = (maxY - oy) * invDy;
    tVertMin = ty1 < ty2 ? ty1 : ty2;
    tVertMax = ty1 > ty2 ? ty1 : ty2;
  }

  const tEnter = Math.max(0.01, tHorizMin > tVertMin ? tHorizMin : tVertMin);
  const tExit = tHorizMax < tVertMax ? tHorizMax : tVertMax;
  return tEnter <= tExit ? tEnter : -1;
}

export class PickingController {
  private readonly lastResult: PickHitResult = {
    hit: false,
    numericId: 0,
    floorIdx: 1,
    floor: 'F1',
    distance: Infinity,
    worldX: 0,
    worldY: 0,
    worldZ: 0,
  };

  /**
   * Pure O(N) analytical raycast against SimSnapshot.pickingBounds and optional
   * auxiliary scene entities (staff/coolers/power units). Zero heap allocations.
   */
  public pickAtNdc(
    ndcX: number,
    ndcY: number,
    camera: THREE.PerspectiveCamera,
    simBounds: PickingBoundsView | null,
    auxBoundsData: Float32Array | null,
    auxCount: number,
    isTrackpadMode: boolean,
    isCutawayView: boolean,
    activeFloor: FloorId,
  ): Readonly<PickHitResult> {
    this.lastResult.hit = false;
    this.lastResult.numericId = 0;
    this.lastResult.distance = Infinity;

    if (ndcX < -1 || ndcX > 1 || ndcY < -1 || ndcY > 1) {
      return this.lastResult;
    }

    // Compute world ray directly from camera matrices using scratch Vector3s
    _rayOrigin.setFromMatrixPosition(camera.matrixWorld);
    _rayFarPoint.set(ndcX, ndcY, 0.5).unproject(camera);
    _rayDir.copy(_rayFarPoint).sub(_rayOrigin).normalize();

    const padScale = isTrackpadMode ? 1.2 : 1.0;
    const heightPad = isTrackpadMode ? 1.12 : 1.0;
    const activeFloorIdx = floorIdToIdx(activeFloor);

    let bestScore = Infinity;

    if (simBounds && simBounds.count > 0) {
      bestScore = this.scanBuffer(
        simBounds.data,
        simBounds.count,
        padScale,
        heightPad,
        isCutawayView,
        activeFloorIdx,
        bestScore,
      );
    }

    if (auxBoundsData && auxCount > 0) {
      bestScore = this.scanBuffer(
        auxBoundsData,
        auxCount,
        padScale,
        heightPad,
        isCutawayView,
        activeFloorIdx,
        bestScore,
      );
    }

    return this.lastResult;
  }

  private scanBuffer(
    data: Float32Array,
    count: number,
    padScale: number,
    heightPad: number,
    isCutawayView: boolean,
    activeFloorIdx: number,
    currentBestScore: number,
  ): number {
    let bestScore = currentBestScore;

    for (let i = 0; i < count; i++) {
      const base = i * PICK_STRIDE;
      const cx = data[base]!;
      const cz = data[base + 2]!;
      const radius = data[base + 3]!;
      const floorIdx = data[base + 4]! | 0;
      const numericId = data[base + 5]! | 0;

      if (numericId <= 0 || radius <= 0) continue;
      if (!isCutawayView && floorIdx !== activeFloorIdx) continue;

      const floorY = floorIdx * FLOOR_HEIGHT_M;
      const h = resolveEntityHeightMeters(numericId, floorIdx) * heightPad;
      const tHit = intersectEntityBounds(cx, floorY, floorY + h, cz, radius, numericId, padScale);

      if (tHit > 0) {
        // -0.35m priority bias for researcher in front of racks/desks
        const score = isResearcherNumericId(numericId) ? tHit - 0.35 : tHit;
        if (score < bestScore) {
          bestScore = score;
          this.lastResult.hit = true;
          this.lastResult.numericId = numericId;
          this.lastResult.floorIdx = floorIdx;
          this.lastResult.floor = floorIdxToId(floorIdx);
          this.lastResult.distance = tHit;
          this.lastResult.worldX = cx;
          this.lastResult.worldY = floorY;
          this.lastResult.worldZ = cz;
        }
      }
    }

    return bestScore;
  }
}
