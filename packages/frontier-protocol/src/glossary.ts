// ============================================================================
// FRONTIER AI LAB 3.0 — PLAIN-ENGLISH GAMING GLOSSARY CONSTANTS
// Strictly aligned with PLAIN_ENGLISH_GLOSSARY.md (zero technical jargon).
// ============================================================================

import type { FloorId, KpiId } from './types.js';

export const GLOSSARY_LIMITS = {
  maxHeadlineChars: 42,
  maxDriverLabelChars: 32,
  maxOneLineWhyChars: 85,
  minActionCardButtons: 2,
  maxActionCardButtons: 4,
  maxButtonWords: 2,
} as const;

export interface GlossaryKpiEntry {
  readonly label: string;
  readonly unitHint: string;
  readonly hoverWhy: string;
}

export interface GlossaryFloorEntry {
  readonly label: string;
  readonly shortName: string;
  readonly hoverWhy: string;
}

export interface GlossaryActionEntry {
  readonly label: string;
  readonly hoverWhy: string;
}

export interface GlossaryCrisisEntry {
  readonly tier: 1 | 2;
  readonly headline: string;
  readonly hoverWhy: string;
}

export type ActionKey =
  | 'pushHard'
  | 'coolDown'
  | 'fixRack'
  | 'shutOff'
  | 'startTraining'
  | 'safetyCheck'
  | 'takeBreak'
  | 'moveTeam'
  | 'pitchInvestors'
  | 'shipRelease'
  | 'calmBoard';

export type CrisisKey =
  | 'rackOverheating'
  | 'powerOutage'
  | 'aiGoneRogue'
  | 'teamBurnout'
  | 'boardPanic'
  | 'rivalBreakthrough';

export interface GlossaryActionCardSpec {
  readonly title: string;
  readonly floorId: FloorId;
  readonly actionKeys: readonly ActionKey[];
}

export const GLOSSARY = {
  kpis: {
    runway: {
      label: 'Runway',
      unitHint: 'mo',
      hoverWhy: 'Months left before your lab runs out of cash and shuts down.',
    },
    labValue: {
      label: 'Lab Value',
      unitHint: '$',
      hoverWhy: 'Drives how much cash investors will offer in your next funding round.',
    },
    aiSmarts: {
      label: 'AI Smarts',
      unitHint: 'score',
      hoverWhy: 'How impressive your AI is—higher Smarts wins headlines and investors.',
    },
    safetyRisk: {
      label: 'Safety Risk',
      unitHint: '%',
      hoverWhy: 'High risk triggers public scandals, regulator freezes, or a rogue model.',
    },
    compute: {
      label: 'Compute',
      unitHint: '% Used',
      hoverWhy: 'Raw brainpower from your Basement racks that speeds up AI training.',
    },
    powerCooling: {
      label: 'Power & Cooling',
      unitHint: '% Safe',
      hoverWhy: 'Push past 100% and basement racks overheat or trip the building breaker.',
    },
    teamEnergy: {
      label: 'Team Energy',
      unitHint: '%',
      hoverWhy: 'Exhausted researchers slow down, make mistakes, or walk out to rivals.',
    },
  } as const satisfies Record<KpiId, GlossaryKpiEntry>,

  floors: {
    B1: {
      label: 'B1 · Server Basement',
      shortName: 'Server Basement',
      hoverWhy: 'Houses your GPU racks and cooling—keep it powered and below redline.',
    },
    F1: {
      label: 'F1 · Research Floor',
      shortName: 'Research Floor',
      hoverWhy: 'Where your team builds AI upgrades, fixes bugs, and runs safety checks.',
    },
    F2: {
      label: 'F2 · Boardroom',
      shortName: 'Boardroom',
      hoverWhy: 'Pitch investors, handle press storms, and make big company calls.',
    },
  } as const satisfies Record<FloorId, GlossaryFloorEntry>,

  actions: {
    pushHard: {
      label: 'Push Hard',
      hoverWhy: 'Speeds up training fast, but spikes rack heat and power draw.',
    },
    coolDown: {
      label: 'Cool Down',
      hoverWhy: 'Cuts power and heat immediately at the cost of slower AI progress.',
    },
    fixRack: {
      label: 'Fix Rack',
      hoverWhy: 'Repairs a damaged rack so it stops overheating and rejoins training.',
    },
    shutOff: {
      label: 'Shut Off',
      hoverWhy: 'Cuts power to this rack right away to save energy and prevent trips.',
    },
    startTraining: {
      label: 'Train AI',
      hoverWhy: 'Major project that levels up your AI—costs heavy Compute and Cash.',
    },
    safetyCheck: {
      label: 'Safety Check',
      hoverWhy: 'Pauses raw progress briefly to slash Safety Risk before launch.',
    },
    takeBreak: {
      label: 'Take Break',
      hoverWhy: 'Lets a tired researcher recharge energy before burnout hits.',
    },
    moveTeam: {
      label: 'Move Team',
      hoverWhy: 'Click a researcher, then click any desk or rack to shift focus.',
    },
    pitchInvestors: {
      label: 'Pitch Investors',
      hoverWhy: 'Meet investors in the Boardroom to raise fresh cash and extend Runway.',
    },
    shipRelease: {
      label: 'Ship Release',
      hoverWhy: 'Launches your AI to the world for huge Lab Value, hype, and scrutiny.',
    },
    calmBoard: {
      label: 'Calm Board',
      hoverWhy: 'Reassure nervous board members to steady confidence and buy time.',
    },
  } as const satisfies Record<ActionKey, GlossaryActionEntry>,

  crises: {
    rackOverheating: {
      tier: 1,
      headline: 'Rack Overheating',
      hoverWhy: 'Cool it down now or the rack melts and knocks out your Compute.',
    },
    powerOutage: {
      tier: 1,
      headline: 'Power Outage',
      hoverWhy: 'Basement lost power—cut load and flip the breaker to resume training.',
    },
    aiGoneRogue: {
      tier: 1,
      headline: 'AI Gone Rogue',
      hoverWhy: 'Your AI did something dangerous—contain it fast before regulators act.',
    },
    teamBurnout: {
      tier: 2,
      headline: 'Team Burnout',
      hoverWhy: 'Give them a break or lighten their load before they quit for a rival.',
    },
    boardPanic: {
      tier: 2,
      headline: 'Board Panic',
      hoverWhy: 'Investors are spooked—ship a win or calm them in the Boardroom.',
    },
    rivalBreakthrough: {
      tier: 2,
      headline: 'Rival Breakthrough',
      hoverWhy: 'A competitor beat you to the headlines—respond or lose Lab Value.',
    },
  } as const satisfies Record<CrisisKey, GlossaryCrisisEntry>,

  actionCards: {
    rackB1: {
      title: 'GPU Server Rack',
      floorId: 'B1',
      actionKeys: ['pushHard', 'coolDown', 'fixRack', 'shutOff'],
    },
    deskF1: {
      title: 'Researcher Desk',
      floorId: 'F1',
      actionKeys: ['startTraining', 'safetyCheck', 'takeBreak', 'moveTeam'],
    },
    boardTableF2: {
      title: 'Boardroom Table',
      floorId: 'F2',
      actionKeys: ['pitchInvestors', 'shipRelease', 'calmBoard'],
    },
  } as const satisfies Record<'rackB1' | 'deskF1' | 'boardTableF2', GlossaryActionCardSpec>,
} as const;
