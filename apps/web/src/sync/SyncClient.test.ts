import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SAVE_SCHEMA_VERSION,
  type CloudSettings,
  type SaveEnvelope,
} from '@frontier/protocol';
import { createIdbSaveStore } from './idbStore';
import { SyncClient } from './SyncClient';

const DEFAULT_CLOUD_SETTINGS: CloudSettings = {
  schemaVersion: 2,
  updatedAtUtc: '2026-01-01T00:00:00.000Z',
  hasCompletedFirstLaunchSetup: true,
  onboardingMilestonesMask: 0,
  theme: { visualTheme: 'SunlitMediumPoly', themeTransitionMs: 180 },
  controls: {
    inputSchemaVersion: 1,
    keybinds: {
      timeSlowToggle: 'Space',
      timeFast: 'ShiftLeft',
      floorB1: 'Digit1',
      floorF1: 'Digit2',
      floorF2: 'Digit3',
      themeQuickSwap: 'KeyV',
    },
    fastForwardMode: 'Hold',
    protectedKeys: ['Escape'],
  },
  accessibility: {
    colorblindPreset: 'None',
    alwaysPairStatusIcons: true,
    reducedScreenShake: false,
    reducedCrisisStrobe: false,
    autoSlowMoOnTier1Crisis: true,
  },
  saves: {
    ironmanRollingSlots: 3,
    autoSaveIntervalMinutes: 5,
    flightRecorderTickWindow: 600,
  },
};

function makeEnvelope(overrides: Partial<SaveEnvelope> = {}): SaveEnvelope {
  return {
    schemaVersion: SAVE_SCHEMA_VERSION,
    slotId: 'main',
    rev: 1,
    simSeed: 42,
    simDay: 5,
    cashLeft: 250_000,
    onboardingMask: 3,
    recentHeadlines: [],
    cloudSettings: DEFAULT_CLOUD_SETTINGS,
    updatedAt: 1_700_000_000_000,
    state: { tick: 100 },
    ...overrides,
  };
}

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('SyncClient', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('coalesces rapid markDirty calls into 1 PUT /api/saves/main after debounce window', async () => {
    const putCalls: Array<{ url: string; body: SaveEnvelope }> = [];
    const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url === '/api/auth/me' && method === 'GET') {
        return jsonRes({
          authenticated: true,
          user: { id: 'u1', email: 'ada@frontier.ai', displayName: 'Ada' },
          expiresAt: 9_999_999_999,
        });
      }
      if (url === '/api/saves/main' && method === 'GET') {
        return jsonRes(makeEnvelope({ rev: 2, simDay: 5 }));
      }
      if (url === '/api/saves/main' && method === 'PUT') {
        const body = JSON.parse(String(init?.body)) as SaveEnvelope;
        putCalls.push({ url, body });
        return jsonRes({ ...body, rev: body.rev + 1, updatedAt: body.updatedAt + 10 });
      }
      return jsonRes({ error: 'NOT_FOUND' }, 404);
    });

    const client = new SyncClient({
      fetchImpl,
      idbStore: createIdbSaveStore({ debounceMs: 5_000 }),
      debounceMs: 65_000,
    });

    await client.bootstrap();
    expect(client.getStatus()).toBe('SYNCED');
    expect(client.getLatestRev()).toBe(2);

    client.markDirty(makeEnvelope({ rev: 2, simDay: 6, cashLeft: 240_000 }));
    await vi.advanceTimersByTimeAsync(10_000);
    client.markDirty(makeEnvelope({ rev: 2, simDay: 7, cashLeft: 230_000 }));
    await vi.advanceTimersByTimeAsync(10_000);
    client.markDirty(makeEnvelope({ rev: 2, simDay: 8, cashLeft: 220_000 }));

    expect(client.getStatus()).toBe('DIRTY_LOCAL');
    expect(putCalls).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(65_000);

    expect(putCalls).toHaveLength(1);
    expect(putCalls[0]!.url).toBe('/api/saves/main');
    expect(putCalls[0]!.body.rev).toBe(2);
    expect(putCalls[0]!.body.simDay).toBe(8);
    expect(client.getStatus()).toBe('SYNCED');
    expect(client.getLatestRev()).toBe(3);

    client.dispose();
  });

  it('transitions to CONFLICT_409 on 409 and resolves KEEP_LOCAL using server rev', async () => {
    const serverSnapshot = makeEnvelope({
      rev: 5,
      simDay: 12,
      cashLeft: 400_000,
      updatedAt: 1_700_000_050_000,
      state: { tick: 500 },
    });
    const localEdit = makeEnvelope({
      rev: 2,
      simDay: 9,
      cashLeft: 180_000,
      updatedAt: 1_700_000_060_000,
      state: { tick: 310 },
    });

    const putRevs: number[] = [];
    const hydrated: SaveEnvelope[] = [];
    let putCount = 0;

    const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url === '/api/auth/me') {
        return jsonRes({
          authenticated: true,
          user: { id: 'u1', email: 'ada@frontier.ai', displayName: 'Ada' },
          expiresAt: 9_999_999_999,
        });
      }
      if (url === '/api/saves/main' && method === 'GET') {
        return jsonRes(makeEnvelope({ rev: 2 }));
      }
      if (url === '/api/saves/main' && method === 'PUT') {
        putCount += 1;
        const body = JSON.parse(String(init?.body)) as SaveEnvelope;
        putRevs.push(body.rev);
        if (putCount === 1) {
          return jsonRes({ error: 'CONFLICT_409', serverSnapshot }, 409);
        }
        return jsonRes({ ...body, rev: body.rev + 1 });
      }
      return jsonRes({ error: 'NOT_FOUND' }, 404);
    });

    const client = new SyncClient({
      fetchImpl,
      idbStore: createIdbSaveStore({ debounceMs: 5_000 }),
      debounceMs: 65_000,
      onHydrateEnvelope: (env) => hydrated.push(env),
    });

    await client.bootstrap();
    await client.triggerMilestoneSync(localEdit);

    expect(client.getStatus()).toBe('CONFLICT_409');
    expect(client.getConflict()).toEqual({
      local: { rev: 2, simDay: 9, cashLeft: 180_000, updatedAt: 1_700_000_060_000 },
      cloud: { rev: 5, simDay: 12, cashLeft: 400_000, updatedAt: 1_700_000_050_000 },
    });

    const resolved = await client.resolveConflict('KEEP_LOCAL');
    expect(putRevs).toEqual([2, 5]);
    expect(resolved.rev).toBe(6);
    expect(resolved.simDay).toBe(9);
    expect(client.getStatus()).toBe('SYNCED');
    expect(client.getConflict()).toBeNull();
    expect(hydrated[hydrated.length - 1]!.rev).toBe(6);

    client.dispose();
  });

  it('resolves CONFLICT_409 via LOAD_CLOUD by hydrating cloud snapshot', async () => {
    const serverSnapshot = makeEnvelope({
      rev: 7,
      simDay: 20,
      cashLeft: 900_000,
      updatedAt: 1_700_000_090_000,
      state: { tick: 999 },
    });
    const hydrated: SaveEnvelope[] = [];

    const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url === '/api/auth/me') {
        return jsonRes({
          authenticated: true,
          user: { id: 'u1', email: null, displayName: 'Director' },
          expiresAt: 9_999_999_999,
        });
      }
      if (url === '/api/saves/main' && method === 'GET') {
        return jsonRes(makeEnvelope({ rev: 1 }));
      }
      if (url === '/api/saves/main' && method === 'PUT') {
        return jsonRes({ error: 'CONFLICT_409', serverSnapshot }, 409);
      }
      return jsonRes({ error: 'NOT_FOUND' }, 404);
    });

    const idbStore = createIdbSaveStore({ debounceMs: 5_000 });
    const client = new SyncClient({
      fetchImpl,
      idbStore,
      onHydrateEnvelope: (env) => hydrated.push(env),
    });

    await client.bootstrap();
    await client.triggerMilestoneSync(makeEnvelope({ rev: 1, simDay: 3, cashLeft: 100_000 }));
    expect(client.getStatus()).toBe('CONFLICT_409');

    const loaded = await client.resolveConflict('LOAD_CLOUD');
    expect(loaded).toEqual(serverSnapshot);
    expect(client.getStatus()).toBe('SYNCED');
    expect(client.getLatestRev()).toBe(7);
    expect(client.getConflict()).toBeNull();
    expect(hydrated[hydrated.length - 1]).toEqual(serverSnapshot);
    expect(await idbStore.loadLatest('main')).toEqual(serverSnapshot);

    client.dispose();
  });

  it('claims guest save via POST /api/saves/main/claim on authenticated bootstrap', async () => {
    const idbStore = createIdbSaveStore({ debounceMs: 5_000 });
    await idbStore.flushNow(makeEnvelope({ rev: 0, simDay: 4, cashLeft: 320_000 }));

    const calledUrls: string[] = [];
    const fetchImpl = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calledUrls.push(`${method} ${url}`);
      if (url === '/api/auth/me') {
        return jsonRes({
          authenticated: true,
          user: { id: 'u2', email: 'guest@frontier.ai', displayName: 'New User' },
          expiresAt: 9_999_999_999,
        });
      }
      if (url === '/api/saves/main/claim' && method === 'POST') {
        const body = JSON.parse(String(init?.body)) as SaveEnvelope;
        return jsonRes({ ...body, rev: 1 }, 201);
      }
      return jsonRes({ error: 'NOT_FOUND' }, 404);
    });

    const client = new SyncClient({ fetchImpl, idbStore });
    const bootstrapped = await client.bootstrap();

    expect(calledUrls).toEqual(['GET /api/auth/me', 'POST /api/saves/main/claim']);
    expect(bootstrapped?.rev).toBe(1);
    expect(client.getStatus()).toBe('SYNCED');
    expect(client.getAuthState()).toEqual({
      mode: 'AUTHENTICATED',
      displayName: 'New User',
      email: 'guest@frontier.ai',
    });

    client.dispose();
  });
});
