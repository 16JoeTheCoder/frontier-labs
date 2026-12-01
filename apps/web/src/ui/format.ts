// ============================================================================
// FRONTIER AI LAB 3.0 — PLAIN-ENGLISH HUD FORMATTERS & HELPERS
// Strictly zero Three.js, zero @frontier/core runtime imports, zero jargon.
// ============================================================================

import {
  BadgeKind,
  GLOSSARY,
  OnboardingMilestone,
  type FloorId as ProtocolFloorId,
  type KpiId,
  type SimSnapshot,
} from '@frontier/protocol';
import type { FloorId as HudFloorId } from '../shell/types.js';

export const MAX_WORLD_BADGE_SLOTS = 8 as const;
export const BOARDROOM_TABLE_ENTITY_ID = 'board-f2-01' as const;

export function toHudFloor(floor: ProtocolFloorId): HudFloorId {
  if (floor === 'B1') return 'b1_vault';
  if (floor === 'F2') return 'floor2_boardroom';
  return 'floor1_office';
}

export function toProtocolFloor(floor: HudFloorId): ProtocolFloorId {
  if (floor === 'b1_vault') return 'B1';
  if (floor === 'floor2_boardroom') return 'F2';
  return 'F1';
}

export function formatFloorShort(floor: ProtocolFloorId): string {
  if (floor === 'B1') return 'B1 Vault';
  if (floor === 'F2') return 'Floor 2 Boardroom';
  return 'Floor 1 Office';
}

export function formatCash(amount: number): string {
  if (!Number.isFinite(amount)) return '$0';
  const sign = amount < 0 ? '-' : '';
  const abs = Math.abs(amount);
  if (abs >= 1_000_000_000) {
    return `${sign}$${(abs / 1_000_000_000).toFixed(2)}B`;
  }
  if (abs >= 1_000_000) {
    return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
  }
  if (abs >= 1_000) {
    return `${sign}$${Math.round(abs / 1_000)}K`;
  }
  return `${sign}$${Math.round(abs)}`;
}

export function formatSavedTime(timestampMs: number): string {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) {
    return 'Not saved yet';
  }
  try {
    const d = new Date(timestampMs);
    return d.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return 'Saved recently';
  }
}

export type MetricStatusTone = 'good' | 'neutral' | 'warn' | 'danger';

export interface TopBarMetricSpec {
  readonly id: string;
  readonly label: string;
  readonly valueText: string;
  readonly subText?: string;
  readonly kpiId: KpiId;
  readonly tone: MetricStatusTone;
  readonly fallbackWhy: string;
}

export function buildTopBarMetrics(snap: Readonly<SimSnapshot>): readonly TopBarMetricSpec[] {
  const heatPct = Math.round(Math.max(0, Math.min(100, snap.audioTelemetry.rackHeatAvg01 * 100)));
  const powerPct = Math.round(Math.max(0, snap.powerCoolingPct));
  const boostPct = Math.round(Math.max(0, Math.min(100, snap.computeUsedPct)));
  const burnoutPct = Math.round(Math.max(0, Math.min(100, 100 - snap.teamEnergyPct)));
  const riskPct = Math.round(Math.max(0, Math.min(100, snap.safetyRisk)));
  const runwayText = `${Math.max(0, snap.runwayMonths).toFixed(1)}m`;

  const cashTone: MetricStatusTone =
    snap.runwayMonths < 3 ? 'danger' : snap.runwayMonths < 6 ? 'warn' : 'good';
  const heatTone: MetricStatusTone =
    heatPct >= 82 ? 'danger' : heatPct >= 65 ? 'warn' : 'neutral';
  const powerTone: MetricStatusTone =
    powerPct >= 100 ? 'danger' : powerPct >= 82 ? 'warn' : 'neutral';
  const boostTone: MetricStatusTone =
    boostPct >= 75 ? 'good' : boostPct < 25 ? 'warn' : 'neutral';
  const burnoutTone: MetricStatusTone =
    burnoutPct >= 70 ? 'danger' : burnoutPct >= 45 ? 'warn' : 'good';
  const riskTone: MetricStatusTone =
    riskPct >= 70 ? 'danger' : riskPct >= 45 ? 'warn' : 'good';
  const repTone: MetricStatusTone = snap.labValue >= 150_000_000 ? 'good' : 'neutral';

  return [
    {
      id: 'cash-left',
      label: 'Cash Left',
      valueText: formatCash(snap.cashLeft),
      subText: runwayText,
      kpiId: 'runway',
      tone: cashTone,
      fallbackWhy: GLOSSARY.kpis.runway.hoverWhy,
    },
    {
      id: 'server-heat',
      label: 'Server Heat',
      valueText: `${heatPct}%`,
      kpiId: 'powerCooling',
      tone: heatTone,
      fallbackWhy: GLOSSARY.kpis.powerCooling.hoverWhy,
    },
    {
      id: 'power-load',
      label: 'Power Load',
      valueText: `${powerPct}%`,
      kpiId: 'powerCooling',
      tone: powerTone,
      fallbackWhy: GLOSSARY.kpis.powerCooling.hoverWhy,
    },
    {
      id: 'speed-boost',
      label: 'Speed Boost',
      valueText: `${boostPct}%`,
      kpiId: 'compute',
      tone: boostTone,
      fallbackWhy: GLOSSARY.kpis.compute.hoverWhy,
    },
    {
      id: 'team-burnout',
      label: 'Team Burnout',
      valueText: `${burnoutPct}%`,
      kpiId: 'teamEnergy',
      tone: burnoutTone,
      fallbackWhy: GLOSSARY.kpis.teamEnergy.hoverWhy,
    },
    {
      id: 'safety-risk',
      label: 'Safety Risk',
      valueText: `${riskPct}%`,
      kpiId: 'safetyRisk',
      tone: riskTone,
      fallbackWhy: GLOSSARY.kpis.safetyRisk.hoverWhy,
    },
    {
      id: 'lab-rep',
      label: 'Lab Rep',
      valueText: formatCash(snap.labValue),
      subText: `AI ${Math.round(snap.aiSmarts)}`,
      kpiId: 'labValue',
      tone: repTone,
      fallbackWhy: GLOSSARY.kpis.labValue.hoverWhy,
    },
  ];
}

export type WorldBadgeChipText = 'HOT' | 'IDLE' | 'BOOSTED' | 'TIRED' | 'RISK';

export interface WorldBadgeDisplay {
  readonly chip: WorldBadgeChipText;
  readonly tone: MetricStatusTone;
  readonly detail: string;
}

export function mapBadgeKindToChip(kind: BadgeKind, valueInt: number): WorldBadgeDisplay | null {
  switch (kind) {
    case BadgeKind.RackOverheating:
      return { chip: 'HOT', tone: valueInt >= 88 ? 'danger' : 'warn', detail: `${valueInt}%` };
    case BadgeKind.PowerOutage:
      return { chip: 'RISK', tone: 'danger', detail: 'OFF' };
    case BadgeKind.TeamBurnout:
      return { chip: 'TIRED', tone: 'warn', detail: `${valueInt}%` };
    case BadgeKind.BoardPanic:
      return { chip: 'RISK', tone: 'danger', detail: 'BOARD' };
    case BadgeKind.TrainingDone:
      return { chip: 'BOOSTED', tone: 'good', detail: 'READY' };
    case BadgeKind.UpgradeReady:
      return { chip: 'BOOSTED', tone: 'good', detail: 'UP' };
    default:
      return null;
  }
}

export function inferBadgeFromSummary(summary: string): WorldBadgeDisplay | null {
  const lower = summary.toLowerCase();
  if (lower.includes('overheat') || lower.includes('damaged')) {
    return { chip: 'HOT', tone: 'danger', detail: '' };
  }
  if (lower.includes('push hard')) {
    return { chip: 'BOOSTED', tone: 'good', detail: '' };
  }
  if (lower.includes('burnout') || lower.includes('resting')) {
    return { chip: 'TIRED', tone: 'warn', detail: '' };
  }
  if (lower.includes('breaker') || lower.includes('panic') || lower.includes('risk')) {
    return { chip: 'RISK', tone: 'danger', detail: '' };
  }
  if (lower.includes('ready for project') || lower.includes('shut off')) {
    return { chip: 'IDLE', tone: 'neutral', detail: '' };
  }
  return null;
}

export interface OnboardingHintSpec {
  readonly bit: number;
  readonly title: string;
  readonly body: string;
  readonly floorTarget: HudFloorId;
  readonly actionLabel: string;
}

export const ONBOARDING_HINTS: readonly OnboardingHintSpec[] = [
  {
    bit: OnboardingMilestone.InspectedRack,
    title: 'Check Your Server Basement',
    body: 'Visit B1 Vault and click a server rack to boost speed or keep heat in check.',
    floorTarget: 'b1_vault',
    actionLabel: 'Go to B1',
  },
  {
    bit: OnboardingMilestone.MovedResearcher,
    title: 'Direct Your Research Team',
    body: 'Click a desk on Floor 1 Office to start training, run a Safety Check, or move your team.',
    floorTarget: 'floor1_office',
    actionLabel: 'Go to F1',
  },
  {
    bit: OnboardingMilestone.BalancedPowerOrCooling,
    title: 'Watch Power Load & Heat',
    body: 'Keep Power Load under 100%. Cool down hot racks before they trip the basement breaker.',
    floorTarget: 'b1_vault',
    actionLabel: 'Check Heat',
  },
  {
    bit: OnboardingMilestone.HandledBoardDecision,
    title: 'Make a Boardroom Call',
    body: 'Open Floor 2 Boardroom to Pitch Investors for cash or Ship Release to grow Lab Rep.',
    floorTarget: 'floor2_boardroom',
    actionLabel: 'Open Boardroom',
  },
];

export function getNextOnboardingHint(mask: number): OnboardingHintSpec | null {
  for (let i = 0; i < ONBOARDING_HINTS.length; i++) {
    const hint = ONBOARDING_HINTS[i];
    if (hint && (mask & hint.bit) === 0) {
      return hint;
    }
  }
  return null;
}

export interface CrisisChoiceSpec {
  readonly choiceIndex: 0 | 1 | 2;
  readonly label: string;
  readonly effectHint: string;
  readonly tone: MetricStatusTone;
}

export const CRISIS_CHOICES: readonly CrisisChoiceSpec[] = [
  {
    choiceIndex: 0,
    label: 'Fast Fix',
    effectHint: '-$500K · -10% Risk',
    tone: 'good',
  },
  {
    choiceIndex: 1,
    label: 'Brief Board',
    effectHint: '+Board Trust',
    tone: 'neutral',
  },
  {
    choiceIndex: 2,
    label: 'Hold Course',
    effectHint: '+4% Risk',
    tone: 'warn',
  },
];

export function blurTarget(e: { currentTarget: EventTarget | null }): void {
  const target = e.currentTarget;
  if (target instanceof HTMLElement) {
    target.blur();
  }
}
