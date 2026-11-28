import { describe, expect, it } from 'vitest';
import { MAX_SAVE_PAYLOAD_BYTES, OnboardingMilestone, SAVE_SCHEMA_VERSION } from '@frontier/protocol';
import {
  createSimulation,
  deserializeSave,
  dispatchCommand,
  hashSimState,
  migrateSave,
  serializeSave,
  serializeSaveToJson,
  stepFixed,
  utf8ByteLength,
} from '../src/index.js';

describe('frontier-core save roundtrip and migration', () => {
  it('roundtrips save via JSON + migrateSave and matches uninterrupted sim bit-for-bit after 100 ticks', () => {
    const original = createSimulation(778899);

    dispatchCommand(original, { type: 'PUSH_HARD', entityId: 'rack-b1-01', enabled: true });
    dispatchCommand(original, { type: 'START_TRAINING_RUN', entityId: 'desk-f1-01' });
    dispatchCommand(original, { type: 'RUN_SAFETY_CHECK', entityId: 'desk-f1-02' });
    dispatchCommand(original, {
      type: 'COMPLETE_ONBOARDING_BIT',
      bit: OnboardingMilestone.InspectedRack | OnboardingMilestone.MovedResearcher,
    });

    for (let i = 0; i < 60; i++) {
      stepFixed(original);
    }

    const json = serializeSaveToJson(original, {
      slotId: 'main',
      rev: 3,
      updatedAt: 1730000000000,
    });
    const payloadBytes = utf8ByteLength(json);
    expect(payloadBytes).toBeLessThanOrEqual(MAX_SAVE_PAYLOAD_BYTES);
    expect(payloadBytes).toBeGreaterThan(200);

    const parsed = JSON.parse(json) as unknown;
    const migrated = migrateSave(parsed);
    expect(migrated.schemaVersion).toBe(SAVE_SCHEMA_VERSION);
    expect(migrated.slotId).toBe('main');
    expect(migrated.rev).toBe(3);
    expect(migrated.recentHeadlines.length).toBeLessThanOrEqual(3);
    expect(migrated.onboardingMask).toBe(original.onboardingMask);

    const restored = deserializeSave(migrated);
    expect(hashSimState(restored)).toBe(hashSimState(original));

    // Step both simulations 100 more ticks with identical commands
    for (let i = 0; i < 100; i++) {
      if (i === 20) {
        dispatchCommand(original, { type: 'COOL_DOWN', entityId: 'rack-b1-01' });
        dispatchCommand(restored, { type: 'COOL_DOWN', entityId: 'rack-b1-01' });
      }
      if (i === 50) {
        dispatchCommand(original, { type: 'BOARDROOM_ACTION', action: 'SHIP_RELEASE' });
        dispatchCommand(restored, { type: 'BOARDROOM_ACTION', action: 'SHIP_RELEASE' });
      }
      stepFixed(original);
      stepFixed(restored);
    }

    expect(hashSimState(restored)).toBe(hashSimState(original));
  });

  it('migrates legacy schemaVersion 0 envelopes and rejects oversized JSON payloads', () => {
    const sim = createSimulation(12345);
    const envelope = serializeSave(sim, { slotId: 'slot-legacy', rev: 1, updatedAt: 1000 });
    const legacyRaw = {
      ...envelope,
      schemaVersion: 0,
      recentHeadlines: [
        ...envelope.recentHeadlines,
        ...envelope.recentHeadlines,
        ...envelope.recentHeadlines,
        ...envelope.recentHeadlines,
      ],
    };

    const migrated = migrateSave(legacyRaw);
    expect(migrated.schemaVersion).toBe(SAVE_SCHEMA_VERSION);
    expect(migrated.recentHeadlines.length).toBeLessThanOrEqual(3);

    const oversized = 'x'.repeat(MAX_SAVE_PAYLOAD_BYTES + 1);
    expect(() => deserializeSave(oversized)).toThrow();
  });
});
