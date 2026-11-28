// ============================================================================
// FRONTIER AI LAB 3.0 — INTUITION APIS (packages/frontier-core)
// Pure, zero-mutation previewCommand, getKpiDrivers, and getRecentTimeline.
// Strict Plain-English caps: headline <= 42, driver label <= 32, oneLineWhy <= 85.
// ============================================================================

import {
  GLOSSARY,
  GLOSSARY_LIMITS,
  PERF_CAPS,
  type ActionPreviewDelta,
  type CausalDriver,
  type Command,
  type IFrontierCoreIntuition,
  type KpiId,
  type MetricDelta,
  type RiskFlag,
  type TimelineEvent,
} from '@frontier/protocol';
import {
  BOARD_ENTITY_ID,
  UNIT_COSTS,
  findDesk,
  findRack,
  findStaff,
  type SimState,
} from './simulation.js';

function truncate(text: string, maxLen: number): string {
  return text.length <= maxLen ? text : text.slice(0, maxLen);
}

/**
 * Pure, zero-mutation command preview.
 * Returns <= 4 MetricDeltas and oneLineWhy <= 85 chars.
 */
export function previewCommand(
  state: Readonly<SimState>,
  command: Readonly<Command>,
): ActionPreviewDelta {
  const deltas: MetricDelta[] = [];
  const riskFlags: RiskFlag[] = [];

  switch (command.type) {
    case 'BUILD_UNIT': {
      const cost = UNIT_COSTS[command.unitKind];
      const canExecute = state.cashLeft >= cost;
      const monthsDelta = -(cost / Math.max(1, state.monthlyBurn));
      deltas.push({
        kpi: 'runway',
        label: 'Runway',
        formattedDelta: monthsDelta.toFixed(1) + ' mo',
        numericDelta: monthsDelta,
        sentiment: 'caution',
      });
      if (command.unitKind === 'SERVER_RACK') {
        deltas.push({
          kpi: 'compute',
          label: 'Compute',
          formattedDelta: '+18%',
          numericDelta: 18,
          sentiment: 'positive',
        });
        deltas.push({
          kpi: 'powerCooling',
          label: 'Power & Cooling',
          formattedDelta: '+14% load',
          numericDelta: 14,
          sentiment: 'caution',
        });
      } else if (command.unitKind === 'COOLER' || command.unitKind === 'POWER_CELL') {
        deltas.push({
          kpi: 'powerCooling',
          label: 'Power & Cooling',
          formattedDelta: '-22% load',
          numericDelta: -22,
          sentiment: 'positive',
        });
      } else {
        deltas.push({
          kpi: 'aiSmarts',
          label: 'AI Smarts',
          formattedDelta: '+1 desk',
          numericDelta: 1,
          sentiment: 'positive',
        });
      }
      return {
        commandId: 'BUILD_UNIT',
        canExecute,
        blockedReason: canExecute ? undefined : 'Not enough cash in lab account.',
        oneLineWhy: truncate('Adds new lab hardware to grow capacity and speed up progress.', 85),
        deltas,
        riskFlags,
      };
    }

    case 'UPGRADE_UNIT': {
      const rack = findRack(state, command.entityId);
      const desk = findDesk(state, command.entityId);
      const tier = rack ? rack.tier : desk ? desk.tier : 3;
      const cost = UNIT_COSTS.UPGRADE_BASE * tier;
      const canExecute = (rack !== null || desk !== null) && tier < 3 && state.cashLeft >= cost;
      deltas.push({
        kpi: 'runway',
        label: 'Runway',
        formattedDelta: '-' + (cost / Math.max(1, state.monthlyBurn)).toFixed(1) + ' mo',
        numericDelta: -(cost / Math.max(1, state.monthlyBurn)),
        sentiment: 'caution',
      });
      deltas.push({
        kpi: rack ? 'compute' : 'aiSmarts',
        label: rack ? 'Compute' : 'AI Smarts',
        formattedDelta: '+25% speed',
        numericDelta: 25,
        sentiment: 'positive',
      });
      return {
        commandId: 'UPGRADE_UNIT',
        canExecute,
        blockedReason: canExecute ? undefined : 'Max level reached or low cash.',
        oneLineWhy: truncate('Upgrades this unit for faster AI progress without extra floor space.', 85),
        deltas,
        riskFlags,
      };
    }

    case 'PUSH_HARD': {
      const rack = findRack(state, command.entityId);
      const canExecute = rack !== null && !rack.isBroken;
      if (command.enabled) {
        deltas.push({
          kpi: 'compute',
          label: 'Compute',
          formattedDelta: '+20%',
          numericDelta: 20,
          sentiment: 'positive',
        });
        deltas.push({
          kpi: 'powerCooling',
          label: 'Power & Cooling',
          formattedDelta: '+18% load',
          numericDelta: 18,
          sentiment: 'danger',
        });
        if (state.powerCoolingPct >= 85 || (rack && rack.heat >= 70)) {
          riskFlags.push({
            code: 'RACK_HEAT_HIGH',
            severity: 'warning',
            plainEnglishWarning: 'Rack may overheat or trip the basement breaker.',
          });
        }
      } else {
        deltas.push({
          kpi: 'powerCooling',
          label: 'Power & Cooling',
          formattedDelta: '-18% load',
          numericDelta: -18,
          sentiment: 'positive',
        });
      }
      return {
        commandId: 'PUSH_HARD',
        canExecute,
        blockedReason: canExecute ? undefined : 'Fix broken rack before pushing hard.',
        oneLineWhy: truncate('Speeds up training fast, but spikes rack heat and power draw.', 85),
        deltas,
        riskFlags,
      };
    }

    case 'COOL_DOWN': {
      const rack = findRack(state, command.entityId);
      deltas.push({
        kpi: 'powerCooling',
        label: 'Power & Cooling',
        formattedDelta: '-25 heat',
        numericDelta: -25,
        sentiment: 'positive',
      });
      deltas.push({
        kpi: 'compute',
        label: 'Compute',
        formattedDelta: '-10%',
        numericDelta: -10,
        sentiment: 'caution',
      });
      return {
        commandId: 'COOL_DOWN',
        canExecute: rack !== null,
        blockedReason: rack ? undefined : 'Select a Server Basement rack first.',
        oneLineWhy: truncate('Cuts power and heat right away at the cost of slower AI progress.', 85),
        deltas,
        riskFlags,
      };
    }

    case 'FIX_RACK': {
      const rack = findRack(state, command.entityId);
      const canExecute = rack !== null && state.cashLeft >= UNIT_COSTS.FIX_RACK;
      deltas.push({
        kpi: 'powerCooling',
        label: 'Power & Cooling',
        formattedDelta: 'Reset safe',
        numericDelta: -30,
        sentiment: 'positive',
      });
      deltas.push({
        kpi: 'runway',
        label: 'Runway',
        formattedDelta: '-0.1 mo',
        numericDelta: -0.1,
        sentiment: 'caution',
      });
      return {
        commandId: 'FIX_RACK',
        canExecute,
        blockedReason: canExecute ? undefined : 'Need $250K cash to repair this rack.',
        oneLineWhy: truncate('Repairs rack damage and resets the basement breaker back online.', 85),
        deltas,
        riskFlags,
      };
    }

    case 'SHUT_OFF_RACK': {
      const rack = findRack(state, command.entityId);
      deltas.push({
        kpi: 'powerCooling',
        label: 'Power & Cooling',
        formattedDelta: '-15% load',
        numericDelta: -15,
        sentiment: 'positive',
      });
      deltas.push({
        kpi: 'compute',
        label: 'Compute',
        formattedDelta: '-20%',
        numericDelta: -20,
        sentiment: 'caution',
      });
      return {
        commandId: 'SHUT_OFF_RACK',
        canExecute: rack !== null,
        blockedReason: rack ? undefined : 'Select a Server Basement rack first.',
        oneLineWhy: truncate('Powers down this rack to stop overheating and save power.', 85),
        deltas,
        riskFlags,
      };
    }

    case 'START_TRAINING_RUN': {
      const desk = findDesk(state, command.entityId);
      const canExecute = desk !== null && state.cashLeft >= UNIT_COSTS.TRAINING_RUN;
      deltas.push({
        kpi: 'aiSmarts',
        label: 'AI Smarts',
        formattedDelta: '+5.5',
        numericDelta: 5.5,
        sentiment: 'positive',
      });
      deltas.push({
        kpi: 'runway',
        label: 'Runway',
        formattedDelta: '-' + (UNIT_COSTS.TRAINING_RUN / Math.max(1, state.monthlyBurn)).toFixed(1) + ' mo',
        numericDelta: -(UNIT_COSTS.TRAINING_RUN / Math.max(1, state.monthlyBurn)),
        sentiment: 'caution',
      });
      deltas.push({
        kpi: 'safetyRisk',
        label: 'Safety Risk',
        formattedDelta: '+4%',
        numericDelta: 4,
        sentiment: 'caution',
      });
      if (state.safetyRisk >= 65) {
        riskFlags.push({
          code: 'HIGH_SAFETY_RISK',
          severity: 'warning',
          plainEnglishWarning: 'Safety Risk is high—run a Safety Check soon.',
        });
      }
      return {
        commandId: 'START_TRAINING_RUN',
        canExecute,
        blockedReason: canExecute ? undefined : 'Need $1.5M cash to start a Big Training Run.',
        oneLineWhy: truncate('Major project that levels up your AI—costs heavy Compute and cash.', 85),
        deltas,
        riskFlags,
      };
    }

    case 'RUN_SAFETY_CHECK': {
      const desk = findDesk(state, command.entityId);
      deltas.push({
        kpi: 'safetyRisk',
        label: 'Safety Risk',
        formattedDelta: '-14%',
        numericDelta: -14,
        sentiment: 'positive',
      });
      deltas.push({
        kpi: 'aiSmarts',
        label: 'AI Smarts',
        formattedDelta: 'Paused',
        numericDelta: 0,
        sentiment: 'neutral',
      });
      return {
        commandId: 'RUN_SAFETY_CHECK',
        canExecute: desk !== null,
        blockedReason: desk ? undefined : 'Select a Research Floor desk first.',
        oneLineWhy: truncate('Pauses raw progress briefly to slash Safety Risk before launch.', 85),
        deltas,
        riskFlags,
      };
    }

    case 'TAKE_BREAK': {
      const member = findStaff(state, command.staffId);
      deltas.push({
        kpi: 'teamEnergy',
        label: 'Team Energy',
        formattedDelta: '+25%',
        numericDelta: 25,
        sentiment: 'positive',
      });
      return {
        commandId: 'TAKE_BREAK',
        canExecute: member !== null,
        blockedReason: member ? undefined : 'Select a researcher first.',
        oneLineWhy: truncate('Gives an exhausted researcher rest so they avoid Team Burnout.', 85),
        deltas,
        riskFlags,
      };
    }

    case 'MOVE_TEAM': {
      const member = findStaff(state, command.staffId);
      const hasTarget =
        findDesk(state, command.targetEntityId) !== null ||
        findRack(state, command.targetEntityId) !== null;
      deltas.push({
        kpi: 'teamEnergy',
        label: 'Team Energy',
        formattedDelta: 'Refocus',
        numericDelta: 0,
        sentiment: 'neutral',
      });
      return {
        commandId: 'MOVE_TEAM',
        canExecute: member !== null && hasTarget,
        blockedReason: member && hasTarget ? undefined : 'Pick a valid researcher and target unit.',
        oneLineWhy: truncate('Moves a researcher to another desk or rack to shift lab focus.', 85),
        deltas,
        riskFlags,
      };
    }

    case 'BOARDROOM_ACTION': {
      if (command.action === 'PITCH_INVESTORS') {
        const canExecute = state.pitchCooldownTicks === 0;
        const estRaise = state.labValue * (0.08 + (state.boardConfidence / 100) * 0.08);
        const monthsGain = estRaise / Math.max(1, state.monthlyBurn);
        deltas.push({
          kpi: 'runway',
          label: 'Runway',
          formattedDelta: '+' + monthsGain.toFixed(1) + ' mo',
          numericDelta: monthsGain,
          sentiment: 'positive',
        });
        return {
          commandId: 'PITCH_INVESTORS',
          canExecute,
          blockedReason: canExecute ? undefined : 'Investors need a short cooldown between rounds.',
          oneLineWhy: truncate('Raises fresh cash from investors based on your current Lab Value.', 85),
          deltas,
          riskFlags,
        };
      }

      if (command.action === 'SHIP_RELEASE') {
        const canExecute = state.releaseCooldownTicks === 0;
        deltas.push({
          kpi: 'labValue',
          label: 'Lab Value',
          formattedDelta: '+$' + Math.round((state.aiSmarts * 1.8)).toString() + 'M',
          numericDelta: state.aiSmarts * 1_800_000,
          sentiment: 'positive',
        });
        deltas.push({
          kpi: 'safetyRisk',
          label: 'Safety Risk',
          formattedDelta: '+8%',
          numericDelta: 8,
          sentiment: 'caution',
        });
        if (state.safetyRisk >= 68) {
          riskFlags.push({
            code: 'SHIP_RISK_SCANDAL',
            severity: 'critical',
            plainEnglishWarning: 'Shipping now may trigger AI Gone Rogue.',
          });
        }
        return {
          commandId: 'SHIP_RELEASE',
          canExecute,
          blockedReason: canExecute ? undefined : 'Wait before shipping another public release.',
          oneLineWhy: truncate('Launches your AI to the world for huge Lab Value and scrutiny.', 85),
          deltas,
          riskFlags,
        };
      }

      deltas.push({
        kpi: 'labValue',
        label: 'Lab Value',
        formattedDelta: 'Board +18',
        numericDelta: 18,
        sentiment: 'positive',
      });
      return {
        commandId: 'CALM_BOARD',
        canExecute: true,
        oneLineWhy: truncate('Steadies spooked investors and clears Board Panic in the Boardroom.', 85),
        deltas,
        riskFlags,
      };
    }

    case 'RESOLVE_CRISIS': {
      deltas.push({
        kpi: 'safetyRisk',
        label: 'Safety Risk',
        formattedDelta: command.choiceIndex === 0 ? '-10%' : 'Steady',
        numericDelta: command.choiceIndex === 0 ? -10 : 0,
        sentiment: command.choiceIndex === 0 ? 'positive' : 'neutral',
      });
      return {
        commandId: 'RESOLVE_CRISIS',
        canExecute: true,
        oneLineWhy: truncate('Handles an active lab crisis before it damages your company.', 85),
        deltas,
        riskFlags,
      };
    }

    case 'COMPLETE_ONBOARDING_BIT':
    case 'SET_SIM_SPEED': {
      return {
        commandId: command.type,
        canExecute: true,
        oneLineWhy: truncate('Updates your lab controls immediately with no resource cost.', 85),
        deltas,
        riskFlags,
      };
    }
  }
}

/**
 * Returns <= 3 causal drivers for any top-bar KPI.
 * Every label <= 32 chars, with a valid targetFloorId and targetEntityId.
 */
export function getKpiDrivers(state: Readonly<SimState>, kpi: KpiId): readonly CausalDriver[] {
  const drivers: CausalDriver[] = [];

  if (kpi === 'runway') {
    const rackCount = state.racks.length;
    drivers.push({
      id: 'drv-runway-staff',
      label: truncate('Research team salaries', 32),
      impactText: '-' + Math.round((state.staff.length * 220) / 1000).toString() + 'M/mo',
      sentiment: 'caution',
      targetFloorId: 'F1',
      targetEntityId: state.desks[0] ? state.desks[0].id : 'desk-f1-01',
    });
    drivers.push({
      id: 'drv-runway-racks',
      label: truncate('Server Basement power bill', 32),
      impactText: rackCount.toString() + ' racks',
      sentiment: 'caution',
      targetFloorId: 'B1',
      targetEntityId: state.racks[0] ? state.racks[0].id : 'rack-b1-01',
    });
    if (state.runwayMonths < 6) {
      drivers.push({
        id: 'drv-runway-pitch',
        label: truncate('Pitch Investors in Boardroom', 32),
        impactText: 'Add cash',
        sentiment: 'positive',
        targetFloorId: 'F2',
        targetEntityId: BOARD_ENTITY_ID,
      });
    }
    return drivers;
  }

  if (kpi === 'labValue') {
    drivers.push({
      id: 'drv-val-smarts',
      label: truncate('AI Smarts momentum', 32),
      impactText: 'Score ' + Math.round(state.aiSmarts).toString(),
      sentiment: 'positive',
      targetFloorId: 'F1',
      targetEntityId: state.desks[0] ? state.desks[0].id : 'desk-f1-01',
    });
    drivers.push({
      id: 'drv-val-board',
      label: truncate('Boardroom trust level', 32),
      impactText: Math.round(state.boardConfidence).toString() + '%',
      sentiment: state.boardConfidence >= 55 ? 'positive' : 'danger',
      targetFloorId: 'F2',
      targetEntityId: BOARD_ENTITY_ID,
    });
    return drivers;
  }

  if (kpi === 'aiSmarts') {
    let activeRuns = 0;
    let firstDeskId = state.desks[0] ? state.desks[0].id : 'desk-f1-01';
    for (let i = 0; i < state.desks.length; i++) {
      const d = state.desks[i];
      if (d && d.activeTask === 'TRAINING') {
        if (activeRuns === 0) firstDeskId = d.id;
        activeRuns += 1;
      }
    }
    drivers.push({
      id: 'drv-smarts-runs',
      label: truncate('Active training desks', 32),
      impactText: activeRuns.toString() + ' running',
      sentiment: activeRuns > 0 ? 'positive' : 'caution',
      targetFloorId: 'F1',
      targetEntityId: firstDeskId,
    });
    drivers.push({
      id: 'drv-smarts-compute',
      label: truncate('Basement Compute supply', 32),
      impactText: Math.round(state.computeUsedPct).toString() + '% used',
      sentiment: state.breakerTripped ? 'danger' : 'positive',
      targetFloorId: 'B1',
      targetEntityId: state.racks[0] ? state.racks[0].id : 'rack-b1-01',
    });
    return drivers;
  }

  if (kpi === 'safetyRisk') {
    for (let i = 0; i < state.desks.length && drivers.length < 2; i++) {
      const d = state.desks[i];
      if (d && d.activeTask === 'TRAINING') {
        drivers.push({
          id: 'drv-risk-' + d.id,
          label: truncate('Desk training adds risk', 32),
          impactText: '+Risk',
          sentiment: 'caution',
          targetFloorId: 'F1',
          targetEntityId: d.id,
        });
      }
    }
    drivers.push({
      id: 'drv-risk-check',
      label: truncate('Run Safety Check on F1', 32),
      impactText: '-14% Risk',
      sentiment: 'positive',
      targetFloorId: 'F1',
      targetEntityId: state.desks[0] ? state.desks[0].id : 'desk-f1-01',
    });
    return drivers;
  }

  if (kpi === 'compute') {
    for (let i = 0; i < state.racks.length && drivers.length < 3; i++) {
      const r = state.racks[i];
      if (!r) continue;
      if (r.isBroken || r.isOff || r.pushingHard) {
        drivers.push({
          id: 'drv-comp-' + r.id,
          label: truncate(
            r.isBroken ? 'Broken rack offline' : r.isOff ? 'Rack shut off' : 'Rack pushing hard',
            32,
          ),
          impactText: r.pushingHard ? '+20%' : '-25%',
          sentiment: r.pushingHard ? 'positive' : 'danger',
          targetFloorId: 'B1',
          targetEntityId: r.id,
        });
      }
    }
    if (drivers.length === 0) {
      drivers.push({
        id: 'drv-comp-nominal',
        label: truncate('Server Basement steady', 32),
        impactText: Math.round(state.computeUsedPct).toString() + '% used',
        sentiment: 'positive',
        targetFloorId: 'B1',
        targetEntityId: state.racks[0] ? state.racks[0].id : 'rack-b1-01',
      });
    }
    return drivers;
  }

  if (kpi === 'powerCooling') {
    for (let i = 0; i < state.racks.length && drivers.length < 3; i++) {
      const r = state.racks[i];
      if (!r) continue;
      if (r.heat >= 65 || r.pushingHard) {
        drivers.push({
          id: 'drv-pwr-' + r.id,
          label: truncate(r.pushingHard ? 'Rack pushing hard' : 'Rack running hot', 32),
          impactText: Math.round(r.heat).toString() + '% heat',
          sentiment: r.heat >= 85 ? 'danger' : 'caution',
          targetFloorId: 'B1',
          targetEntityId: r.id,
        });
      }
    }
    if (drivers.length === 0) {
      drivers.push({
        id: 'drv-pwr-ok',
        label: truncate('Basement cooling healthy', 32),
        impactText: Math.round(state.powerCoolingPct).toString() + '% load',
        sentiment: 'positive',
        targetFloorId: 'B1',
        targetEntityId: state.racks[0] ? state.racks[0].id : 'rack-b1-01',
      });
    }
    return drivers;
  }

  // teamEnergy
  for (let i = 0; i < state.staff.length && drivers.length < 3; i++) {
    const s = state.staff[i];
    if (!s) continue;
    if (s.burnedOut || s.energy < 60) {
      drivers.push({
        id: 'drv-eng-' + s.id,
        label: truncate(s.name + (s.burnedOut ? ' needs break now' : ' getting tired'), 32),
        impactText: Math.round(s.energy).toString() + '% energy',
        sentiment: s.burnedOut ? 'danger' : 'caution',
        targetFloorId: 'F1',
        targetEntityId: s.assignedEntityId || (state.desks[0] ? state.desks[0].id : 'desk-f1-01'),
      });
    }
  }
  if (drivers.length === 0) {
    drivers.push({
      id: 'drv-eng-good',
      label: truncate('Research team well rested', 32),
      impactText: Math.round(state.teamEnergyPct).toString() + '% avg',
      sentiment: 'positive',
      targetFloorId: 'F1',
      targetEntityId: state.desks[0] ? state.desks[0].id : 'desk-f1-01',
    });
  }
  return drivers;
}

/**
 * Returns <= 20 recent TimelineEvents, newest-first.
 * Pure, zero mutation of simulation state.
 */
export function getRecentTimeline(
  state: Readonly<SimState>,
  limit: number = PERF_CAPS.MAX_TIMELINE_EVENTS,
): readonly TimelineEvent[] {
  const cap = limit < 0 ? 0 : limit > PERF_CAPS.MAX_TIMELINE_EVENTS ? PERF_CAPS.MAX_TIMELINE_EVENTS : limit;
  const count = state.timelineCount < cap ? state.timelineCount : cap;
  const out: TimelineEvent[] = [];
  for (let i = 0; i < count; i++) {
    const idx =
      (state.timelineHead - 1 - i + PERF_CAPS.MAX_TIMELINE_EVENTS) %
      PERF_CAPS.MAX_TIMELINE_EVENTS;
    const slot = state.timelinePool[idx];
    if (slot) {
      out.push({
        id: slot.id,
        day: slot.day,
        severity: slot.severity,
        headline: truncate(slot.headline, GLOSSARY_LIMITS.maxHeadlineChars),
        causeSummary: slot.causeSummary,
        targetFloorId: slot.targetFloorId,
        targetEntityId: slot.targetEntityId || undefined,
      });
    }
  }
  return out;
}

export function getKpiDisplayLabel(kpi: KpiId): string {
  return GLOSSARY.kpis[kpi].label;
}

export const FrontierCoreIntuition: IFrontierCoreIntuition<SimState> = {
  previewCommand,
  getKpiDrivers,
  getRecentTimeline,
};
