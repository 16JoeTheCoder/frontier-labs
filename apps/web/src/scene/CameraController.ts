// ============================================================================
// FRONTIER AI LAB 3.0 — 28° PERSPECTIVE 3-VIEW CAMERA CONTROLLER
// View 1 (Sunlit 45°/34° D=26m), View 2 (180ms Warm Contrast), View 3 (Cutaway 32°/20° D=34m)
// Critically damped spring (zeta=1.0, omega=10 rad/s), Mouse + Trackpad modes,
// and zero-GC CameraAudioState telemetry with 90ms floor transition debounce.
// ============================================================================

import * as THREE from 'three';
import type { FloorId } from '@frontier/protocol';
import type {
  CameraAudioState,
  CameraViewMode,
  FloorFocusMode,
  FloorTransitionCallback,
  InputDeviceMode,
} from '../shell/types.js';

const DEG2RAD = Math.PI / 180;

// Frozen floor camera target heights (HANDOFF_2_TECH_SPEC.md Section 1)
export const FLOOR_TARGET_Y: Readonly<Record<FloorId, number>> = {
  B1: 1.2,
  F1: 4.4,
  F2: 7.6,
};
export const VIEW3_MIDPOINT_Y = 4.2;

const V1_YAW = 45 * DEG2RAD;
const V1_PITCH = 34 * DEG2RAD;
const V1_DEFAULT_DIST = 26;
const V1_MIN_DIST = 11;
const V1_MAX_DIST = 42;

const V3_YAW = 32 * DEG2RAD;
const V3_PITCH = 20 * DEG2RAD;
const V3_DEFAULT_DIST = 34;
const V3_MIN_DIST = 18;
const V3_MAX_DIST = 48;

const SPRING_OMEGA = 10.0; // rad/s (critically damped zeta = 1.0)
const THEME_TRANSITION_SEC = 0.18; // 180ms cubic ease-out
const FLOOR_DEBOUNCE_SEC = 0.09; // 90ms audio floor transition debounce
const PAN_BOUNDS_XZ = 14.0;

export interface CameraPointerTapEvent {
  clientX: number;
  clientY: number;
  ndcX: number;
  ndcY: number;
}

export interface CameraPointerCallbacks {
  onPointerHover: (ndcX: number, ndcY: number, clientX: number, clientY: number) => void;
  onPointerLeave: () => void;
  onTapSelect: (ev: CameraPointerTapEvent) => void;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

// Critically damped 1D spring step (zeta = 1.0, omega = 10 rad/s), 0 allocations
let _springNextVal = 0;
let _springNextVel = 0;
function stepCriticallyDamped(
  current: number,
  velocity: number,
  target: number,
  omega: number,
  dt: number,
): void {
  const x0 = current - target;
  const expTerm = Math.exp(-omega * dt);
  const temp = (velocity + omega * x0) * dt;
  _springNextVal = target + (x0 + temp) * expTerm;
  _springNextVel = (velocity - omega * temp) * expTerm;
}

export class CameraController {
  public readonly camera: THREE.PerspectiveCamera;
  public readonly audioState: CameraAudioState;

  private readonly canvas: HTMLCanvasElement;
  private readonly callbacks: CameraPointerCallbacks;
  private readonly floorBlendWeights: Float32Array;
  private readonly floorTransitionListeners: FloorTransitionCallback[] = [];

  private viewMode: CameraViewMode;
  private floorFocus: FloorFocusMode;
  private activeSingleFloor: FloorId;
  private inputMode: InputDeviceMode;

  // Spring state for target (x, y, z), angles, and distance
  private targetX = 0;
  private targetY = FLOOR_TARGET_Y.F1;
  private targetZ = 0;
  private currentX = 0;
  private currentY = FLOOR_TARGET_Y.F1;
  private currentZ = 0;
  private velX = 0;
  private velY = 0;
  private velZ = 0;

  private goalYaw = V1_YAW;
  private goalPitch = V1_PITCH;
  private goalDist = V1_DEFAULT_DIST;
  private currentYaw = V1_YAW;
  private currentPitch = V1_PITCH;
  private currentDist = V1_DEFAULT_DIST;
  private velYaw = 0;
  private velPitch = 0;
  private velDist = 0;

  // Pan inertia velocity in world XZ (m/s)
  private panVelX = 0;
  private panVelZ = 0;

  // View 2 HighContrastWarm 180ms cubic ease-out state
  private themeBlend = 0;
  private themeStart = 0;
  private themeGoal = 0;
  private themeElapsedSec = THEME_TRANSITION_SEC;

  // 90ms audio floor transition debounce
  private committedAudioFloor: FloorId = 'F1';
  private pendingAudioFloor: FloorId = 'F1';
  private pendingAudioCutaway = false;
  private floorDebounceTimerSec = 0;

  // Pointer gesture tracking (zero heap allocations during events)
  private activePointerId = -1;
  private pointerDownButton = -1;
  private pointerStartX = 0;
  private pointerStartY = 0;
  private pointerLastX = 0;
  private pointerLastY = 0;
  private pointerMaxTravelPx = 0;
  private isDraggingPan = false;

  private readonly lookAtScratch: THREE.Vector3;

  constructor(
    canvas: HTMLCanvasElement,
    initialView: CameraViewMode,
    initialFocus: FloorFocusMode,
    initialInputMode: InputDeviceMode,
    callbacks: CameraPointerCallbacks,
  ) {
    this.canvas = canvas;
    this.callbacks = callbacks;
    this.viewMode = initialView;
    this.floorFocus = initialFocus;
    this.activeSingleFloor = initialFocus === 'ALL' ? 'F1' : initialFocus;
    this.inputMode = initialInputMode;

    const width = Math.max(1, canvas.clientWidth || window.innerWidth || 1280);
    const height = Math.max(1, canvas.clientHeight || window.innerHeight || 720);
    this.camera = new THREE.PerspectiveCamera(28, width / height, 0.5, 220);
    this.lookAtScratch = new THREE.Vector3();

    this.floorBlendWeights = new Float32Array([0, 1, 0]);
    this.audioState = {
      activeFloor: this.activeSingleFloor,
      floorBlendWeights: this.floorBlendWeights,
      zoomNormalized01: 0.48,
      isCutawayView: initialView === 'V3',
      onFloorTransition: (cb: FloorTransitionCallback) => {
        this.floorTransitionListeners.push(cb);
        return () => {
          const idx = this.floorTransitionListeners.indexOf(cb);
          if (idx !== -1) {
            this.floorTransitionListeners.splice(idx, 1);
          }
        };
      },
    };

    this.applyModeGoalsImmediate(initialView, initialFocus);
    this.syncCameraTransform();
    this.bindEvents();
  }

  public getViewMode(): CameraViewMode {
    return this.viewMode;
  }

  public getFloorFocus(): FloorFocusMode {
    return this.floorFocus;
  }

  public getActiveSingleFloor(): FloorId {
    return this.activeSingleFloor;
  }

  public getInputDeviceMode(): InputDeviceMode {
    return this.inputMode;
  }

  public getThemeBlend(): number {
    return this.themeBlend;
  }

  public setInputDeviceMode(mode: InputDeviceMode): void {
    this.inputMode = mode;
  }

  public setViewMode(mode: CameraViewMode): void {
    if (this.viewMode === mode) return;
    const prevMode = this.viewMode;
    this.viewMode = mode;

    // Theme blend target: V2 -> 1.0 (HighContrastWarm), V1/V3 -> 0.0 (SunlitMediumPoly)
    const nextThemeGoal = mode === 'V2' ? 1.0 : 0.0;
    if (Math.abs(nextThemeGoal - this.themeGoal) > 0.001) {
      this.themeStart = this.themeBlend;
      this.themeGoal = nextThemeGoal;
      this.themeElapsedSec = 0;
    }

    if (mode === 'V3') {
      // View 3: 3-Floor Cutaway (Yaw 32°, Pitch 20°, D=34m, midpoint Y=4.2m)
      this.goalYaw = V3_YAW;
      this.goalPitch = V3_PITCH;
      this.goalDist = clamp(V3_DEFAULT_DIST, V3_MIN_DIST, V3_MAX_DIST);
      this.targetY = VIEW3_MIDPOINT_Y;
      this.floorFocus = 'ALL';
      this.queueAudioFloorTransition(this.activeSingleFloor, true);
    } else if (prevMode === 'V3') {
      // Returning from V3 Cutaway to V1 or V2 single-floor isometric
      this.goalYaw = V1_YAW;
      this.goalPitch = V1_PITCH;
      this.goalDist = clamp(V1_DEFAULT_DIST, V1_MIN_DIST, V1_MAX_DIST);
      if (this.floorFocus === 'ALL') {
        this.floorFocus = this.activeSingleFloor;
      }
      this.targetY = FLOOR_TARGET_Y[this.activeSingleFloor];
      this.queueAudioFloorTransition(this.activeSingleFloor, false);
    } else {
      // V1 <-> V2 preserves exact camera pose, distance, and pan!
      this.goalDist = clamp(this.goalDist, V1_MIN_DIST, V1_MAX_DIST);
    }
  }

  public setFloorFocus(focus: FloorFocusMode): void {
    this.floorFocus = focus;
    if (focus === 'ALL') {
      this.targetY = VIEW3_MIDPOINT_Y;
      if (this.viewMode !== 'V3') {
        this.setViewMode('V3');
      } else {
        this.queueAudioFloorTransition(this.activeSingleFloor, true);
      }
      return;
    }

    this.activeSingleFloor = focus;
    this.targetY = FLOOR_TARGET_Y[focus];
    if (this.viewMode === 'V3') {
      // Keep cutaway angles only if explicitly in V3, otherwise V1/V2 tracks single floor
      this.queueAudioFloorTransition(focus, true);
    } else {
      this.queueAudioFloorTransition(focus, false);
    }
  }

  public glideToWorldPoint(x: number, floor: FloorId, z: number): void {
    this.activeSingleFloor = floor;
    if (this.viewMode !== 'V3') {
      this.floorFocus = floor;
      this.targetY = FLOOR_TARGET_Y[floor];
    }
    this.targetX = clamp(x, -PAN_BOUNDS_XZ, PAN_BOUNDS_XZ);
    this.targetZ = clamp(z, -PAN_BOUNDS_XZ, PAN_BOUNDS_XZ);
    this.panVelX = 0;
    this.panVelZ = 0;
    this.queueAudioFloorTransition(floor, this.viewMode === 'V3');
  }

  public resize(width: number, height: number): void {
    const safeW = Math.max(1, width);
    const safeH = Math.max(1, height);
    this.camera.aspect = safeW / safeH;
    this.camera.updateProjectionMatrix();
  }

  public update(dtSec: number): void {
    const dt = clamp(dtSec, 0.0005, 0.1);

    // 1. Apply pan inertia decay: Mouse exp(-10*dt) vs Trackpad exp(-14*dt)
    if (!this.isDraggingPan && (Math.abs(this.panVelX) > 1e-4 || Math.abs(this.panVelZ) > 1e-4)) {
      this.targetX = clamp(this.targetX + this.panVelX * dt, -PAN_BOUNDS_XZ, PAN_BOUNDS_XZ);
      this.targetZ = clamp(this.targetZ + this.panVelZ * dt, -PAN_BOUNDS_XZ, PAN_BOUNDS_XZ);
      const decay = Math.exp((this.inputMode === 'trackpad' ? -14.0 : -10.0) * dt);
      this.panVelX *= decay;
      this.panVelZ *= decay;
    }

    // 2. Step critically damped springs (zeta = 1.0, omega = 10 rad/s)
    stepCriticallyDamped(this.currentX, this.velX, this.targetX, SPRING_OMEGA, dt);
    this.currentX = _springNextVal;
    this.velX = _springNextVel;

    stepCriticallyDamped(this.currentY, this.velY, this.targetY, SPRING_OMEGA, dt);
    this.currentY = _springNextVal;
    this.velY = _springNextVel;

    stepCriticallyDamped(this.currentZ, this.velZ, this.targetZ, SPRING_OMEGA, dt);
    this.currentZ = _springNextVal;
    this.velZ = _springNextVel;

    stepCriticallyDamped(this.currentYaw, this.velYaw, this.goalYaw, SPRING_OMEGA, dt);
    this.currentYaw = _springNextVal;
    this.velYaw = _springNextVel;

    stepCriticallyDamped(this.currentPitch, this.velPitch, this.goalPitch, SPRING_OMEGA, dt);
    this.currentPitch = _springNextVal;
    this.velPitch = _springNextVel;

    stepCriticallyDamped(this.currentDist, this.velDist, this.goalDist, SPRING_OMEGA, dt);
    this.currentDist = _springNextVal;
    this.velDist = _springNextVel;

    // 3. Step 180ms cubic ease-out theme blend
    if (this.themeElapsedSec < THEME_TRANSITION_SEC) {
      this.themeElapsedSec = Math.min(THEME_TRANSITION_SEC, this.themeElapsedSec + dt);
      const u = this.themeElapsedSec / THEME_TRANSITION_SEC;
      const inv = 1.0 - u;
      const eased = 1.0 - inv * inv * inv;
      this.themeBlend = this.themeStart + (this.themeGoal - this.themeStart) * eased;
    } else {
      this.themeBlend = this.themeGoal;
    }

    // 4. Sync camera matrix
    this.syncCameraTransform();

    // 5. Update zero-GC CameraAudioState in-place
    this.updateAudioTelemetry(dt);
  }

  public getCurrentDistance(): number {
    return this.currentDist;
  }

  public getFocusWorldPosition(out: THREE.Vector3): THREE.Vector3 {
    return out.set(this.currentX, this.currentY, this.currentZ);
  }

  public dispose(): void {
    this.unbindEvents();
    this.floorTransitionListeners.length = 0;
  }

  private applyModeGoalsImmediate(view: CameraViewMode, focus: FloorFocusMode): void {
    if (view === 'V3' || focus === 'ALL') {
      this.goalYaw = V3_YAW;
      this.goalPitch = V3_PITCH;
      this.goalDist = V3_DEFAULT_DIST;
      this.targetY = VIEW3_MIDPOINT_Y;
    } else {
      this.goalYaw = V1_YAW;
      this.goalPitch = V1_PITCH;
      this.goalDist = V1_DEFAULT_DIST;
      this.targetY = FLOOR_TARGET_Y[focus];
    }
    this.currentYaw = this.goalYaw;
    this.currentPitch = this.goalPitch;
    this.currentDist = this.goalDist;
    this.currentY = this.targetY;
    this.themeGoal = view === 'V2' ? 1.0 : 0.0;
    this.themeBlend = this.themeGoal;
    this.themeElapsedSec = THEME_TRANSITION_SEC;
  }

  private syncCameraTransform(): void {
    const cosPitch = Math.cos(this.currentPitch);
    const sinPitch = Math.sin(this.currentPitch);
    const horizontalDist = this.currentDist * cosPitch;

    const camX = this.currentX + Math.sin(this.currentYaw) * horizontalDist;
    const camY = this.currentY + this.currentDist * sinPitch;
    const camZ = this.currentZ + Math.cos(this.currentYaw) * horizontalDist;

    this.camera.position.set(camX, camY, camZ);
    this.lookAtScratch.set(this.currentX, this.currentY, this.currentZ);
    this.camera.lookAt(this.lookAtScratch);
    this.camera.updateMatrixWorld();
  }

  private queueAudioFloorTransition(floor: FloorId, isCutaway: boolean): void {
    this.pendingAudioFloor = floor;
    this.pendingAudioCutaway = isCutaway;
    this.floorDebounceTimerSec = 0;
  }

  private updateAudioTelemetry(dt: number): void {
    const isCutaway = this.viewMode === 'V3';
    this.audioState.isCutawayView = isCutaway;

    const minD = isCutaway ? V3_MIN_DIST : V1_MIN_DIST;
    const maxD = isCutaway ? V3_MAX_DIST : V1_MAX_DIST;
    this.audioState.zoomNormalized01 = clamp((this.currentDist - minD) / (maxD - minD), 0, 1);

    // Compute smooth [b1, f1, f2] weights in-place
    if (isCutaway) {
      this.floorBlendWeights[0] = 0.34;
      this.floorBlendWeights[1] = 0.33;
      this.floorBlendWeights[2] = 0.33;
    } else {
      const y = this.currentY;
      const w0 = Math.max(0, 1.0 - Math.abs(y - FLOOR_TARGET_Y.B1) / 3.2);
      const w1 = Math.max(0, 1.0 - Math.abs(y - FLOOR_TARGET_Y.F1) / 3.2);
      const w2 = Math.max(0, 1.0 - Math.abs(y - FLOOR_TARGET_Y.F2) / 3.2);
      const sum = w0 + w1 + w2;
      if (sum > 1e-5) {
        this.floorBlendWeights[0] = w0 / sum;
        this.floorBlendWeights[1] = w1 / sum;
        this.floorBlendWeights[2] = w2 / sum;
      } else {
        this.floorBlendWeights[0] = 0;
        this.floorBlendWeights[1] = 1;
        this.floorBlendWeights[2] = 0;
      }
    }

    // 90ms debounce on floor transition callback
    if (
      this.pendingAudioFloor !== this.committedAudioFloor ||
      this.pendingAudioCutaway !== isCutaway
    ) {
      this.floorDebounceTimerSec += dt;
      if (this.floorDebounceTimerSec >= FLOOR_DEBOUNCE_SEC) {
        this.committedAudioFloor = this.pendingAudioFloor;
        this.audioState.activeFloor = this.committedAudioFloor;
        this.floorDebounceTimerSec = 0;
        for (let i = 0; i < this.floorTransitionListeners.length; i++) {
          this.floorTransitionListeners[i]!(this.committedAudioFloor, isCutaway);
        }
      }
    }
  }

  private panScreenPixels(dxPx: number, dyPx: number, dtGuessSec: number): void {
    const viewH = Math.max(1, this.canvas.clientHeight || 720);
    // World meters per screen pixel at current distance and 28° FOV
    const worldPerPx = (2 * this.currentDist * Math.tan(14 * DEG2RAD)) / viewH;

    // Camera right in XZ: (cos(yaw), -sin(yaw)); ground forward in XZ: (-sin(yaw), -cos(yaw))
    const cosY = Math.cos(this.currentYaw);
    const sinY = Math.sin(this.currentYaw);
    const pitchScale = 1 / Math.max(0.32, Math.sin(this.currentPitch));

    const moveRight = -dxPx * worldPerPx;
    const moveFwd = dyPx * worldPerPx * pitchScale;

    const deltaX = moveRight * cosY - moveFwd * sinY;
    const deltaZ = -moveRight * sinY - moveFwd * cosY;

    this.targetX = clamp(this.targetX + deltaX, -PAN_BOUNDS_XZ, PAN_BOUNDS_XZ);
    this.targetZ = clamp(this.targetZ + deltaZ, -PAN_BOUNDS_XZ, PAN_BOUNDS_XZ);

    const invDt = 1 / Math.max(0.008, dtGuessSec);
    this.panVelX = deltaX * invDt * 0.35;
    this.panVelZ = deltaZ * invDt * 0.35;
  }

  private applyZoomDelta(deltaNormalized: number): void {
    const minD = this.viewMode === 'V3' ? V3_MIN_DIST : V1_MIN_DIST;
    const maxD = this.viewMode === 'V3' ? V3_MAX_DIST : V1_MAX_DIST;
    this.goalDist = clamp(this.goalDist * (1 + deltaNormalized), minD, maxD);
  }

  private readonly onContextMenu = (ev: MouseEvent): void => {
    ev.preventDefault();
  };

  private readonly onPointerDown = (ev: PointerEvent): void => {
    if (this.activePointerId !== -1) return;
    this.activePointerId = ev.pointerId;
    this.pointerDownButton = ev.button;
    this.pointerStartX = ev.clientX;
    this.pointerStartY = ev.clientY;
    this.pointerLastX = ev.clientX;
    this.pointerLastY = ev.clientY;
    this.pointerMaxTravelPx = 0;

    // Mouse: Middle (1) or Right (2) initiates immediate pan; Trackpad: primary drag > 8px pans
    this.isDraggingPan = ev.button === 1 || ev.button === 2;
    if (this.isDraggingPan) {
      this.panVelX = 0;
      this.panVelZ = 0;
    }
    try {
      this.canvas.setPointerCapture(ev.pointerId);
    } catch {
      // Ignore synthetic events without active pointer capture support
    }
  };

  private readonly onPointerMove = (ev: PointerEvent): void => {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height);
    const ndcX = ((ev.clientX - rect.left) / w) * 2 - 1;
    const ndcY = -(((ev.clientY - rect.top) / h) * 2 - 1);

    if (this.activePointerId === ev.pointerId) {
      const dx = ev.clientX - this.pointerLastX;
      const dy = ev.clientY - this.pointerLastY;
      this.pointerLastX = ev.clientX;
      this.pointerLastY = ev.clientY;

      const totalTravel = Math.hypot(
        ev.clientX - this.pointerStartX,
        ev.clientY - this.pointerStartY,
      );
      if (totalTravel > this.pointerMaxTravelPx) {
        this.pointerMaxTravelPx = totalTravel;
      }

      const deadzone = this.inputMode === 'trackpad' ? 8 : 4;
      if (
        !this.isDraggingPan &&
        this.inputMode === 'trackpad' &&
        this.pointerDownButton === 0 &&
        this.pointerMaxTravelPx > deadzone
      ) {
        this.isDraggingPan = true;
      }

      if (this.isDraggingPan) {
        this.panScreenPixels(dx, dy, 1 / 60);
        return;
      }
    }

    this.callbacks.onPointerHover(ndcX, ndcY, ev.clientX, ev.clientY);
  };

  private readonly onPointerUp = (ev: PointerEvent): void => {
    if (this.activePointerId !== ev.pointerId) return;
    try {
      this.canvas.releasePointerCapture(ev.pointerId);
    } catch {
      // Ignore
    }

    const deadzone = this.inputMode === 'trackpad' ? 8 : 4;
    const wasPrimaryTap =
      this.pointerDownButton === 0 && !this.isDraggingPan && this.pointerMaxTravelPx <= deadzone;

    this.activePointerId = -1;
    this.pointerDownButton = -1;
    this.isDraggingPan = false;

    if (wasPrimaryTap) {
      const rect = this.canvas.getBoundingClientRect();
      const w = Math.max(1, rect.width);
      const h = Math.max(1, rect.height);
      const ndcX = ((ev.clientX - rect.left) / w) * 2 - 1;
      const ndcY = -(((ev.clientY - rect.top) / h) * 2 - 1);
      this.callbacks.onTapSelect({
        clientX: ev.clientX,
        clientY: ev.clientY,
        ndcX,
        ndcY,
      });
    }
  };

  private readonly onPointerCancel = (ev: PointerEvent): void => {
    if (this.activePointerId === ev.pointerId) {
      this.activePointerId = -1;
      this.pointerDownButton = -1;
      this.isDraggingPan = false;
    }
    this.callbacks.onPointerLeave();
  };

  private readonly onPointerLeave = (): void => {
    if (!this.isDraggingPan) {
      this.callbacks.onPointerLeave();
    }
  };

  private readonly onWheel = (ev: WheelEvent): void => {
    // { passive: false } — prevent browser zoom or back-swipe
    ev.preventDefault();

    const modeScale = ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? 120 : 1;
    const dx = ev.deltaX * modeScale;
    const dy = ev.deltaY * modeScale;

    if (this.inputMode === 'trackpad') {
      if (ev.ctrlKey) {
        // Two-finger pinch zoom on trackpad
        this.applyZoomDelta(clamp(dy * 0.0085, -0.25, 0.25));
      } else {
        // Two-finger trackpad pan with exp(-14*dt) inertia
        this.panScreenPixels(-dx * 0.85, -dy * 0.85, 1 / 60);
      }
    } else {
      // Mouse wheel zoom (also honors ctrlKey pinch if user touches pad)
      const zoomStep = ev.ctrlKey ? dy * 0.0085 : dy * 0.0011;
      this.applyZoomDelta(clamp(zoomStep, -0.28, 0.28));
    }
  };

  private bindEvents(): void {
    this.canvas.addEventListener('contextmenu', this.onContextMenu);
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointermove', this.onPointerMove);
    this.canvas.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('pointercancel', this.onPointerCancel);
    this.canvas.addEventListener('pointerleave', this.onPointerLeave);
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
  }

  private unbindEvents(): void {
    this.canvas.removeEventListener('contextmenu', this.onContextMenu);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerCancel);
    this.canvas.removeEventListener('pointerleave', this.onPointerLeave);
    this.canvas.removeEventListener('wheel', this.onWheel);
  }
}
