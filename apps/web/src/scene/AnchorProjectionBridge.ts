// ============================================================================
// FRONTIER AI LAB 3.0 — ZERO-GC 8-SLOT SOCKET_UI_TOP PROJECTION BRIDGE
// Projects world-space SOCKET_UI_TOP anchors to CSS viewport coordinates
// with 36px viewport clamping and offscreenEdge indicators.
// ============================================================================

import * as THREE from 'three';
import type { FloorId } from '@frontier/protocol';
import type { OffscreenEdge, ProjectedAnchor } from '../shell/types.js';

export const MAX_PROJECTED_ANCHORS = 8 as const;
export const VIEWPORT_CLAMP_MARGIN_PX = 36 as const;

const _projVec = new THREE.Vector3();

export interface AnchorTargetInput {
  entityId: string;
  numericId: number;
  floorId: FloorId;
  worldX: number;
  worldY: number;
  worldZ: number;
}

export class AnchorProjectionBridge {
  private readonly slots: ProjectedAnchor[];

  constructor() {
    this.slots = [];
    for (let i = 0; i < MAX_PROJECTED_ANCHORS; i++) {
      this.slots.push({
        entityId: '',
        numericId: 0,
        floorId: 'F1',
        x: 0,
        y: 0,
        visible: false,
        offscreenEdge: 'none',
      });
    }
  }

  public getPool(): readonly Readonly<ProjectedAnchor>[] {
    return this.slots;
  }

  /**
   * Projects up to 8 active targets into the pre-allocated pool in-place.
   * Zero object/array allocations per frame.
   */
  public projectTargets(
    targets: readonly AnchorTargetInput[],
    activeCount: number,
    camera: THREE.PerspectiveCamera,
    viewportWidth: number,
    viewportHeight: number,
  ): readonly Readonly<ProjectedAnchor>[] {
    const w = Math.max(72, viewportWidth);
    const h = Math.max(72, viewportHeight);
    const minX = VIEWPORT_CLAMP_MARGIN_PX;
    const maxX = w - VIEWPORT_CLAMP_MARGIN_PX;
    const minY = VIEWPORT_CLAMP_MARGIN_PX;
    const maxY = h - VIEWPORT_CLAMP_MARGIN_PX;

    const count = activeCount < MAX_PROJECTED_ANCHORS ? activeCount : MAX_PROJECTED_ANCHORS;

    for (let i = 0; i < MAX_PROJECTED_ANCHORS; i++) {
      const slot = this.slots[i]!;
      if (i >= count) {
        slot.visible = false;
        slot.entityId = '';
        slot.numericId = 0;
        slot.offscreenEdge = 'none';
        continue;
      }

      const src = targets[i]!;
      slot.entityId = src.entityId;
      slot.numericId = src.numericId;
      slot.floorId = src.floorId;
      slot.visible = true;

      _projVec.set(src.worldX, src.worldY, src.worldZ).project(camera);

      const behindCamera = _projVec.z > 1.0;
      let ndcX = _projVec.x;
      let ndcY = _projVec.y;
      if (behindCamera) {
        ndcX = -ndcX;
        ndcY = -ndcY;
      }

      let rawX = (ndcX * 0.5 + 0.5) * w;
      let rawY = (-ndcY * 0.5 + 0.5) * h;

      if (behindCamera) {
        // Push behind-camera point outside bounds toward nearest horizontal edge
        rawX = rawX < w * 0.5 ? minX - 1 : maxX + 1;
      }

      let edge: OffscreenEdge = 'none';
      if (rawX < minX) {
        rawX = minX;
        edge = 'left';
      } else if (rawX > maxX) {
        rawX = maxX;
        edge = 'right';
      }

      if (rawY < minY) {
        rawY = minY;
        if (edge === 'none') edge = 'top';
      } else if (rawY > maxY) {
        rawY = maxY;
        if (edge === 'none') edge = 'bottom';
      }

      slot.x = rawX;
      slot.y = rawY;
      slot.offscreenEdge = edge;
    }

    return this.slots;
  }
}
