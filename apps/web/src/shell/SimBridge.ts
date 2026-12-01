// ============================================================================
// FRONTIER AI LAB 3.0 — DETERMINISTIC SIM BRIDGE (apps/web/src/shell/SimBridge.ts)
// Main-thread async-ready wrapper over @frontier/core with visibilitychange guard.
// Zero 3D library imports, zero hot-loop heap allocations inside step().
// ============================================================================

import {
  GLOSSARY,
  PERF_CAPS,
  type AnchoredActionCard,
  type Command,
  type FloorId,
  type SaveEnvelope,
  type SimSnapshot,
} from '@frontier/protocol';
import {
  BOARD_ENTITY_ID,
  BOARD_NUMERIC_ID,
  createSimBuffers,
  createSimulation,
  deserializeSave,
  dispatchCommand,
  getAnchoredActionCard,
  previewCommand,
  publishSnapshot,
  serializeSave,
  stepFixed,
  type SerializedSimState,
  type SimSpeed,
  type SimState,
} from '@frontier/core';
import type { ISimBridge, SnapshotListener } from './types.js';

/** Fixed simulation tick interval at 1x speed (4 ticks/sec -> 6s per lab day). */
export const FIXED_TICK_SEC = 0.25 as const;

/** Hard clamp on raw frame delta to prevent tab-switch or debugger spikes. */
const MAX_RAW_FRAME_DT_SEC = 0.25 as const;

export interface SimBridgeOptions {
  seed?: number;
  initialSpeed?: SimSpeed;
}

export class SimBridge implements ISimBridge {
  private state: SimState;
  private latestSnapshot: Readonly<SimSnapshot>;
  private readonly listeners: SnapshotListener[] = [];
  private accumulatorSec = 0;
  private running = false;
  private tabHidden = false;
  private disposed = false;

  private readonly onVisibilityChange = (): void => {
    if (typeof document === 'undefined') {
      return;
    }
    this.tabHidden = document.hidden;
    // Always clear accumulated backlog on visibility transitions so returning
    // to a backgrounded tab never triggers a multi-tick spike.
    this.accumulatorSec = 0;
  };

  public constructor(options: SimBridgeOptions = {}) {
    this.state = createSimulation(options.seed ?? 1337);
    if (!this.state.buffers) {
      this.state.buffers = createSimBuffers();
    }
    if (options.initialSpeed !== undefined) {
      this.state.simSpeed = options.initialSpeed;
    }
    this.latestSnapshot = publishSnapshot(this.state);

    if (typeof document !== 'undefined') {
      this.tabHidden = document.hidden;
      document.addEventListener('visibilitychange', this.onVisibilityChange);
    }
  }

  public start(): void {
    if (this.disposed) {
      return;
    }
    this.accumulatorSec = 0;
    this.running = true;
  }

  public stop(): void {
    this.running = false;
    this.accumulatorSec = 0;
  }

  public isRunning(): boolean {
    return this.running && !this.tabHidden && !this.disposed;
  }

  /**
   * Deterministic fixed-step accumulator capped at PERF_CAPS.MAX_TICKS_PER_FRAME.
   * Hot path: zero object/array/closure/template-string allocations.
   */
  public step(dtSec: number): Readonly<SimSnapshot> {
    if (!this.running || this.tabHidden || this.disposed) {
      return this.latestSnapshot;
    }
    if (!(dtSec > 0) || !Number.isFinite(dtSec)) {
      return this.latestSnapshot;
    }

    const speed = this.state.simSpeed;
    if (speed <= 0) {
      this.accumulatorSec = 0;
      return this.latestSnapshot;
    }

    const clampedDt = dtSec > MAX_RAW_FRAME_DT_SEC ? MAX_RAW_FRAME_DT_SEC : dtSec;
    this.accumulatorSec += clampedDt * speed;

    let ticksExecuted = 0;
    while (
      this.accumulatorSec >= FIXED_TICK_SEC &&
      ticksExecuted < PERF_CAPS.MAX_TICKS_PER_FRAME
    ) {
      stepFixed(this.state);
      this.accumulatorSec -= FIXED_TICK_SEC;
      ticksExecuted += 1;
    }

    if (this.accumulatorSec >= FIXED_TICK_SEC) {
      this.accumulatorSec = 0;
    }

    if (ticksExecuted > 0) {
      this.latestSnapshot = publishSnapshot(this.state);
      this.notifyListeners();
    }

    return this.latestSnapshot;
  }

  public dispatch(command: Command): boolean {
    if (this.disposed) {
      return false;
    }
    const applied = dispatchCommand(this.state, command);
    if (applied) {
      if (command.type === 'SET_SIM_SPEED' && command.multiplier === 0) {
        this.accumulatorSec = 0;
      }
      this.latestSnapshot = publishSnapshot(this.state);
      this.notifyListeners();
    }
    return applied;
  }

  public setSimSpeed(speed: SimSpeed): void {
    this.dispatch({ type: 'SET_SIM_SPEED', multiplier: speed });
  }

  public getSimSpeed(): SimSpeed {
    return this.state.simSpeed;
  }

  public getLatestSnapshot(): Readonly<SimSnapshot> {
    return this.latestSnapshot;
  }

  public subscribeSnapshot(listener: SnapshotListener): () => void {
    this.listeners.push(listener);
    return () => {
      const idx = this.listeners.indexOf(listener);
      if (idx !== -1) {
        this.listeners.splice(idx, 1);
      }
    };
  }

  public getActionCard(entityId: string): AnchoredActionCard | null {
    return getAnchoredActionCard(this.state, entityId, previewCommand);
  }

  /**
   * Cold-path plain-English entity lookup for hover/select UI and SandboxDebugBar.
   * Uses strictly approved terms from PLAIN_ENGLISH_GLOSSARY.md.
   */
  public describeEntity(entityIdOrNumericId: string | number): {
    entityId: string;
    displayName: string;
    floor: FloorId;
    summary: string;
  } | null {
    const isNum = typeof entityIdOrNumericId === 'number';

    for (let i = 0; i < this.state.racks.length; i++) {
      const r = this.state.racks[i];
      if (!r) continue;
      if (isNum ? r.numericId === entityIdOrNumericId : r.id === entityIdOrNumericId) {
        const heatPct = Math.round(r.heat);
        let status = `Running steady · ${heatPct}% heat`;
        if (r.isBroken) {
          status = `Damaged · Needs ${GLOSSARY.actions.fixRack.label}`;
        } else if (r.isOff) {
          status = `${GLOSSARY.actions.shutOff.label} · Saving power`;
        } else if (r.heat >= 85) {
          status = `${GLOSSARY.crises.rackOverheating.headline} · ${heatPct}% heat`;
        } else if (r.pushingHard) {
          status = `${GLOSSARY.actions.pushHard.label} · ${heatPct}% heat`;
        }
        return {
          entityId: r.id,
          displayName: GLOSSARY.actionCards.rackB1.title,
          floor: 'B1',
          summary: status,
        };
      }
    }

    for (let i = 0; i < this.state.coolers.length; i++) {
      const c = this.state.coolers[i];
      if (!c) continue;
      if (isNum ? c.numericId === entityIdOrNumericId : c.id === entityIdOrNumericId) {
        return {
          entityId: c.id,
          displayName: 'Basement Cooler',
          floor: 'B1',
          summary: `${GLOSSARY.kpis.powerCooling.label} · ${Math.round(this.state.powerCoolingPct)}% load`,
        };
      }
    }

    for (let i = 0; i < this.state.powerCells.length; i++) {
      const p = this.state.powerCells[i];
      if (!p) continue;
      if (isNum ? p.numericId === entityIdOrNumericId : p.id === entityIdOrNumericId) {
        return {
          entityId: p.id,
          displayName: 'Basement Power Unit',
          floor: 'B1',
          summary: this.state.breakerTripped
            ? `${GLOSSARY.crises.powerOutage.headline} · Breaker tripped`
            : `${GLOSSARY.kpis.powerCooling.label} steady`,
        };
      }
    }

    for (let i = 0; i < this.state.desks.length; i++) {
      const d = this.state.desks[i];
      if (!d) continue;
      if (isNum ? d.numericId === entityIdOrNumericId : d.id === entityIdOrNumericId) {
        let staffName = '';
        for (let j = 0; j < this.state.staff.length; j++) {
          const s = this.state.staff[j];
          if (s && s.id === d.assignedStaffId) {
            staffName = s.name;
            break;
          }
        }
        let taskLabel = 'Ready for project';
        if (d.activeTask === 'TRAINING') {
          taskLabel = `${GLOSSARY.actions.startTraining.label} ${Math.round(d.taskProgress)}%`;
        } else if (d.activeTask === 'SAFETY') {
          taskLabel = `${GLOSSARY.actions.safetyCheck.label} ${Math.round(d.taskProgress)}%`;
        }
        return {
          entityId: d.id,
          displayName: GLOSSARY.actionCards.deskF1.title,
          floor: 'F1',
          summary: staffName.length > 0 ? `${staffName} · ${taskLabel}` : taskLabel,
        };
      }
    }

    for (let i = 0; i < this.state.staff.length; i++) {
      const s = this.state.staff[i];
      if (!s) continue;
      if (isNum ? s.numericId === entityIdOrNumericId : s.id === entityIdOrNumericId) {
        let status = `${GLOSSARY.kpis.teamEnergy.label} ${Math.round(s.energy)}%`;
        if (s.burnedOut) {
          status = `${GLOSSARY.crises.teamBurnout.headline} · Needs ${GLOSSARY.actions.takeBreak.label}`;
        } else if (s.restingTicks > 0) {
          status = `Resting · ${GLOSSARY.kpis.teamEnergy.label} ${Math.round(s.energy)}%`;
        }
        return {
          entityId: s.id,
          displayName: `${s.name} · Researcher`,
          floor: 'F1',
          summary: status,
        };
      }
    }

    if (
      (isNum && entityIdOrNumericId === BOARD_NUMERIC_ID) ||
      (!isNum && entityIdOrNumericId === BOARD_ENTITY_ID)
    ) {
      const valueMillions = Math.round(this.state.labValue / 1_000_000);
      return {
        entityId: BOARD_ENTITY_ID,
        displayName: GLOSSARY.actionCards.boardTableF2.title,
        floor: 'F2',
        summary: `${GLOSSARY.kpis.runway.label} ${this.state.runwayMonths.toFixed(1)} mo · ${GLOSSARY.kpis.labValue.label} $${valueMillions}M`,
      };
    }

    return null;
  }

  public exportSave(slotId = 'slot-1', rev = 1): SaveEnvelope<SerializedSimState> {
    return serializeSave(this.state, {
      slotId,
      rev,
      updatedAt: Date.now(),
    });
  }

  public loadSave(
    envelope: string | SaveEnvelope<SerializedSimState>,
  ): Readonly<SimSnapshot> {
    this.state = deserializeSave(envelope);
    if (!this.state.buffers) {
      this.state.buffers = createSimBuffers();
    }
    this.accumulatorSec = 0;
    this.latestSnapshot = publishSnapshot(this.state);
    this.notifyListeners();
    return this.latestSnapshot;
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.running = false;
    this.accumulatorSec = 0;
    this.listeners.length = 0;
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
    }
  }

  private notifyListeners(): void {
    const snap = this.latestSnapshot;
    for (let i = 0; i < this.listeners.length; i++) {
      const cb = this.listeners[i];
      if (cb) {
        cb(snap);
      }
    }
  }
}
