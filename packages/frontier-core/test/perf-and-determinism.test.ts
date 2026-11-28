import { describe, expect, it } from 'vitest';
import {
  GLOSSARY_LIMITS,
  PERF_CAPS,
  PICK_STRIDE,
  type Command,
  type KpiId,
} from '@frontier/protocol';
import {
  BOARD_ENTITY_ID,
  createSimulation,
  dispatchCommand,
  getAnchoredActionCard,
  getKpiDrivers,
  getRecentTimeline,
  hashSimState,
  previewCommand,
  publishSnapshot,
  stepFixed,
} from '../src/index.js';

const SCRIPTED_COMMANDS: readonly { tick: number; command: Command }[] = [
  { tick: 2, command: { type: 'PUSH_HARD', entityId: 'rack-b1-01', enabled: true } },
  { tick: 4, command: { type: 'START_TRAINING_RUN', entityId: 'desk-f1-01' } },
  { tick: 10, command: { type: 'RUN_SAFETY_CHECK', entityId: 'desk-f1-02' } },
  { tick: 18, command: { type: 'COOL_DOWN', entityId: 'rack-b1-01' } },
  { tick: 25, command: { type: 'MOVE_TEAM', staffId: 'staff-03', targetEntityId: 'desk-f1-04' } },
  { tick: 32, command: { type: 'TAKE_BREAK', staffId: 'staff-04' } },
  { tick: 40, command: { type: 'BOARDROOM_ACTION', action: 'SHIP_RELEASE' } },
  { tick: 55, command: { type: 'BOARDROOM_ACTION', action: 'PITCH_INVESTORS' } },
  { tick: 65, command: { type: 'BUILD_UNIT', slotId: 'rack-b1-05', unitKind: 'SERVER_RACK' } },
  { tick: 75, command: { type: 'UPGRADE_UNIT', entityId: 'desk-f1-01' } },
  { tick: 90, command: { type: 'SHUT_OFF_RACK', entityId: 'rack-b1-04' } },
  { tick: 95, command: { type: 'FIX_RACK', entityId: 'rack-b1-04' } },
  { tick: 100, command: { type: 'BOARDROOM_ACTION', action: 'CALM_BOARD' } },
];

describe('frontier-core determinism, purity, and 4x performance', () => {
  it('produces bit-identical state hash for identical seed and command stream', () => {
    const runSim = (): number => {
      const sim = createSimulation(202604);
      let cmdIdx = 0;
      for (let t = 0; t < 150; t++) {
        while (cmdIdx < SCRIPTED_COMMANDS.length && SCRIPTED_COMMANDS[cmdIdx]?.tick === t) {
          const entry = SCRIPTED_COMMANDS[cmdIdx];
          if (entry) dispatchCommand(sim, entry.command);
          cmdIdx += 1;
        }
        stepFixed(sim);
      }
      return hashSimState(sim);
    };

    const hashA = runSim();
    const hashB = runSim();
    expect(hashA).toBe(hashB);
    expect(hashA).not.toBe(0);
  });

  it('keeps previewCommand pure with zero state mutation and enforces plain-English caps', () => {
    const sim = createSimulation(9001);
    dispatchCommand(sim, { type: 'PUSH_HARD', entityId: 'rack-b1-01', enabled: true });
    dispatchCommand(sim, { type: 'START_TRAINING_RUN', entityId: 'desk-f1-01' });
    for (let i = 0; i < 30; i++) stepFixed(sim);

    const hashBefore = hashSimState(sim);
    const snapBefore = publishSnapshot(sim);
    const snapValuesBefore = {
      tick: snapBefore.tick,
      cashLeft: snapBefore.cashLeft,
      labValue: snapBefore.labValue,
      aiSmarts: snapBefore.aiSmarts,
      safetyRisk: snapBefore.safetyRisk,
      audioCueCount: snapBefore.audioCues.count,
      badgeCount: snapBefore.badges.count,
      pickingCount: snapBefore.pickingBounds.count,
    };

    const commandsToPreview: readonly Command[] = [
      { type: 'BUILD_UNIT', slotId: 'rack-b1-99', unitKind: 'SERVER_RACK' },
      { type: 'UPGRADE_UNIT', entityId: 'rack-b1-01' },
      { type: 'PUSH_HARD', entityId: 'rack-b1-02', enabled: true },
      { type: 'COOL_DOWN', entityId: 'rack-b1-01' },
      { type: 'FIX_RACK', entityId: 'rack-b1-01' },
      { type: 'SHUT_OFF_RACK', entityId: 'rack-b1-01' },
      { type: 'START_TRAINING_RUN', entityId: 'desk-f1-02' },
      { type: 'RUN_SAFETY_CHECK', entityId: 'desk-f1-02' },
      { type: 'TAKE_BREAK', staffId: 'staff-01' },
      { type: 'MOVE_TEAM', staffId: 'staff-01', targetEntityId: 'desk-f1-03' },
      { type: 'BOARDROOM_ACTION', action: 'PITCH_INVESTORS' },
      { type: 'BOARDROOM_ACTION', action: 'SHIP_RELEASE' },
      { type: 'BOARDROOM_ACTION', action: 'CALM_BOARD' },
      { type: 'RESOLVE_CRISIS', crisisId: 'crisis-0', choiceIndex: 0 },
      { type: 'COMPLETE_ONBOARDING_BIT', bit: 1 },
      { type: 'SET_SIM_SPEED', multiplier: 4 },
    ];

    for (const cmd of commandsToPreview) {
      const preview = previewCommand(sim, cmd);
      expect(preview.deltas.length).toBeLessThanOrEqual(4);
      expect(preview.oneLineWhy.length).toBeLessThanOrEqual(GLOSSARY_LIMITS.maxOneLineWhyChars);
    }

    // Check anchored action cards for B1 Rack, F1 Desk, F2 Board Table
    const cardEntities = ['rack-b1-01', 'desk-f1-01', BOARD_ENTITY_ID];
    for (const entityId of cardEntities) {
      const card = getAnchoredActionCard(sim, entityId, previewCommand);
      expect(card).not.toBeNull();
      if (!card) continue;
      expect(card.buttons.length).toBeGreaterThanOrEqual(GLOSSARY_LIMITS.minActionCardButtons);
      expect(card.buttons.length).toBeLessThanOrEqual(GLOSSARY_LIMITS.maxActionCardButtons);
      for (const btn of card.buttons) {
        const wordCount = btn.label.trim().split(/\s+/).length;
        expect(wordCount).toBeLessThanOrEqual(GLOSSARY_LIMITS.maxButtonWords);
      }
    }

    // Check KPI drivers and timeline length caps
    const kpis: readonly KpiId[] = [
      'runway',
      'labValue',
      'aiSmarts',
      'safetyRisk',
      'compute',
      'powerCooling',
      'teamEnergy',
    ];
    for (const kpi of kpis) {
      const drivers = getKpiDrivers(sim, kpi);
      expect(drivers.length).toBeLessThanOrEqual(3);
      for (const drv of drivers) {
        expect(drv.label.length).toBeLessThanOrEqual(GLOSSARY_LIMITS.maxDriverLabelChars);
        expect(['B1', 'F1', 'F2']).toContain(drv.targetFloorId);
      }
    }

    const timeline = getRecentTimeline(sim);
    expect(timeline.length).toBeLessThanOrEqual(PERF_CAPS.MAX_TIMELINE_EVENTS);
    for (const ev of timeline) {
      expect(ev.headline.length).toBeLessThanOrEqual(GLOSSARY_LIMITS.maxHeadlineChars);
    }

    // Verify zero mutation after all read/preview calls
    expect(hashSimState(sim)).toBe(hashBefore);
    const snapAfter = publishSnapshot(sim);
    expect(snapAfter.tick).toBe(snapValuesBefore.tick);
    expect(snapAfter.cashLeft).toBe(snapValuesBefore.cashLeft);
    expect(snapAfter.labValue).toBe(snapValuesBefore.labValue);
    expect(snapAfter.aiSmarts).toBe(snapValuesBefore.aiSmarts);
    expect(snapAfter.safetyRisk).toBe(snapValuesBefore.safetyRisk);
    expect(snapAfter.audioCues.count).toBe(snapValuesBefore.audioCueCount);
    expect(snapAfter.badges.count).toBe(snapValuesBefore.badgeCount);
    expect(snapAfter.pickingBounds.count).toBe(snapValuesBefore.pickingCount);
  });

  it('runs 10,000 ticks at 4x within <0.15ms/tick, <5MB heap growth, and zero ring-buffer overflow', () => {
    const sim = createSimulation(424242);
    dispatchCommand(sim, { type: 'SET_SIM_SPEED', multiplier: 4 });
    dispatchCommand(sim, { type: 'PUSH_HARD', entityId: 'rack-b1-01', enabled: true });
    dispatchCommand(sim, { type: 'START_TRAINING_RUN', entityId: 'desk-f1-01' });

    // Warmup JIT
    for (let i = 0; i < 64; i++) {
      stepFixed(sim);
    }
    publishSnapshot(sim);

    const heapBefore = process.memoryUsage().heapUsed;
    const t0 = performance.now();

    const frames = 1250;
    const ticksPerFrame = 8; // 10,000 ticks total
    let maxAudioCues = 0;
    let maxBadges = 0;

    for (let f = 0; f < frames; f++) {
      for (let k = 0; k < ticksPerFrame; k++) {
        stepFixed(sim);
      }
      const snap = publishSnapshot(sim);
      if (snap.audioCues.count > maxAudioCues) maxAudioCues = snap.audioCues.count;
      if (snap.badges.count > maxBadges) maxBadges = snap.badges.count;
      expect(snap.pickingBounds.data.length).toBe(PERF_CAPS.MAX_PICK_ENTITIES * PICK_STRIDE);
    }

    const elapsedMs = performance.now() - t0;
    const heapAfter = process.memoryUsage().heapUsed;
    const heapGrowthMB = (heapAfter - heapBefore) / (1024 * 1024);
    const msPerTick = elapsedMs / (frames * ticksPerFrame);

    expect(msPerTick).toBeLessThan(0.15);
    expect(elapsedMs).toBeLessThan(1500);
    expect(heapGrowthMB).toBeLessThan(5);
    expect(maxAudioCues).toBeLessThanOrEqual(PERF_CAPS.MAX_AUDIO_CUES_FRAME);
    expect(maxBadges).toBeLessThanOrEqual(PERF_CAPS.MAX_DIEGETIC_BADGES);
  });
});
