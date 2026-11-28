import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { MAX_SAVE_PAYLOAD_BYTES, SAVE_SCHEMA_VERSION, type SaveEnvelope } from '@frontier/protocol';
import { hashSessionToken, SESSION_COOKIE_NAME } from '../src/auth';
import type { WorkerEnv } from '../src/env';
import { handleRequest } from '../src/index';

const __dirname = dirname(fileURLToPath(import.meta.url));
const INIT_SQL = readFileSync(resolve(__dirname, '../migrations/0001_init.sql'), 'utf8');

function createSqliteD1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(INIT_SQL);
  let writeCount = 0;

  const isWriteQuery = (sql: string) => /^\s*(INSERT|UPDATE|DELETE|REPLACE)\b/i.test(sql);

  const db = {
    prepare(query: string) {
      let bound: SQLInputValue[] = [];
      const stmtApi = {
        bind(...values: unknown[]) {
          bound = values as SQLInputValue[];
          return stmtApi;
        },
        async first<T = unknown>() {
          if (isWriteQuery(query)) writeCount++;
          const row = sqlite.prepare(query).get(...bound);
          return (row ?? null) as T | null;
        },
        async run() {
          if (isWriteQuery(query)) writeCount++;
          const res = sqlite.prepare(query).run(...bound);
          return {
            success: true,
            results: [],
            meta: { changes: Number(res.changes), last_row_id: Number(res.lastInsertRowid) },
          };
        },
        async all<T = unknown>() {
          if (isWriteQuery(query)) writeCount++;
          const rows = sqlite.prepare(query).all(...bound);
          return { success: true, results: rows as T[], meta: { changes: 0 } };
        },
      };
      return stmtApi;
    },
  } as unknown as D1Database;

  return {
    db,
    sqlite,
    getWriteCount: () => writeCount,
    resetWriteCount: () => {
      writeCount = 0;
    },
  };
}

function makeEnv(db: D1Database): WorkerEnv {
  return {
    DB: db,
    ASSETS: {
      fetch: async (req: Request) => new Response(`asset:${new URL(req.url).pathname}`, { status: 200 }),
    } as unknown as Fetcher,
    APP_ORIGIN: 'https://frontier.example.com',
    GOOGLE_CLIENT_ID: 'test-client-id',
    GOOGLE_CLIENT_SECRET: 'test-client-secret',
    GOOGLE_REDIRECT_URI: 'https://frontier.example.com/api/auth/google/callback',
    SESSION_PEPPER: 'test-pepper-secret',
    SESSION_TTL_SECONDS: '2592000',
    SESSION_SLIDE_THRESHOLD_SECONDS: '1296000',
  };
}

async function seedAuthenticatedUser(
  sqlite: DatabaseSync,
  pepper: string,
  nowSec: number,
): Promise<{ userId: string; cookieHeader: string }> {
  const userId = 'user-1';
  const rawToken = 'a'.repeat(64);
  const tokenHash = await hashSessionToken(rawToken, pepper);

  sqlite
    .prepare(
      `INSERT INTO users (id, google_sub, email, display_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(userId, 'sub-1', 'director@frontier.example.com', 'Lab Director', nowSec, nowSec);

  sqlite
    .prepare(
      `INSERT INTO sessions (token_hash, user_id, created_at, expires_at, last_seen_at, user_agent)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(tokenHash, userId, nowSec, nowSec + 2_592_000, nowSec, 'vitest');

  return { userId, cookieHeader: `${SESSION_COOKIE_NAME}=${rawToken}` };
}

function makeSavePayload(overrides: Partial<SaveEnvelope> = {}): SaveEnvelope {
  return {
    schemaVersion: SAVE_SCHEMA_VERSION,
    slotId: 'main',
    rev: 1,
    simSeed: 42,
    simDay: 5,
    cashLeft: 4_500_000,
    onboardingMask: 3,
    recentHeadlines: [
      {
        id: 'evt-1',
        day: 5,
        severity: 'nominal',
        headline: 'Lab opens its doors',
        causeSummary: 'First server rack online',
        targetFloorId: 'B1',
      },
      {
        id: 'evt-2',
        day: 4,
        severity: 'elevated',
        headline: 'Power load rising',
        causeSummary: 'Push Hard active on Rack B1-01',
        targetFloorId: 'B1',
      },
      {
        id: 'evt-3',
        day: 3,
        severity: 'nominal',
        headline: 'Team rested and ready',
        causeSummary: 'Energy back at 100%',
        targetFloorId: 'F1',
      },
      {
        id: 'evt-4',
        day: 2,
        severity: 'nominal',
        headline: 'Older event trimmed',
        causeSummary: 'Should not be mirrored in D1 metadata',
        targetFloorId: 'F2',
      },
    ],
    cloudSettings: {
      schemaVersion: 2,
      updatedAtUtc: '2026-11-28T00:00:00Z',
      hasCompletedFirstLaunchSetup: true,
      onboardingMilestonesMask: 3,
      theme: { visualTheme: 'SunlitMediumPoly', themeTransitionMs: 250 },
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
        autoSaveIntervalMinutes: 2,
        flightRecorderTickWindow: 300,
      },
    },
    updatedAt: 1_700_000_000_000,
    state: { tick: 1200, racks: [1, 2, 3] },
    ...overrides,
  };
}

describe('Optimistic-lock saves, 64 KB cap, and claim flow', () => {
  it('enforces zero secondary indexes on saves table', () => {
    const { sqlite } = createSqliteD1();
    const indexes = sqlite.prepare(`PRAGMA index_list('saves')`).all() as Array<{
      name: string;
      origin: string;
    }>;
    // Only SQLite's auto-generated PRIMARY KEY index ('pk') may exist
    const secondaryIndexes = indexes.filter((idx) => idx.origin !== 'pk');
    expect(secondaryIndexes).toHaveLength(0);
  });

  it('handles concurrent PUT /api/saves/main with same rev -> one 200 (rev+1) and one 409 with serverSnapshot', async () => {
    const nowMs = 1_750_000_000_000;
    const nowSec = Math.floor(nowMs / 1000);
    const { db, sqlite, getWriteCount, resetWriteCount } = createSqliteD1();
    const env = makeEnv(db);
    const { cookieHeader } = await seedAuthenticatedUser(sqlite, env.SESSION_PEPPER, nowSec);

    // Claim initial slot (rev 1)
    const claimReq = new Request('https://frontier.example.com/api/saves/main/claim', {
      method: 'POST',
      headers: { Cookie: cookieHeader, 'Content-Type': 'application/json' },
      body: JSON.stringify(makeSavePayload({ rev: 0, cashLeft: 5_000_000 })),
    });
    const claimRes = await handleRequest(claimReq, env, { nowMs });
    expect(claimRes.status).toBe(201);
    const claimed = (await claimRes.json()) as SaveEnvelope;
    expect(claimed.rev).toBe(1);
    // Latest 3 headlines mirrored in D1 metadata
    expect(claimed.recentHeadlines).toHaveLength(3);

    // Second claim on same slot returns 409 Conflict with existing serverSnapshot
    const dupClaimRes = await handleRequest(
      new Request('https://frontier.example.com/api/saves/main/claim', {
        method: 'POST',
        headers: { Cookie: cookieHeader, 'Content-Type': 'application/json' },
        body: JSON.stringify(makeSavePayload({ rev: 0, cashLeft: 999 })),
      }),
      env,
      { nowMs },
    );
    expect(dupClaimRes.status).toBe(409);
    const dupBody = (await dupClaimRes.json()) as { error: string; serverSnapshot: SaveEnvelope };
    expect(dupBody.error).toBe('CONFLICT_409');
    expect(dupBody.serverSnapshot.rev).toBe(1);
    expect(dupBody.serverSnapshot.cashLeft).toBe(5_000_000);

    // Fire two concurrent PUTs with the same rev: 1
    resetWriteCount();
    const putA = handleRequest(
      new Request('https://frontier.example.com/api/saves/main', {
        method: 'PUT',
        headers: { Cookie: cookieHeader, 'Content-Type': 'application/json' },
        body: JSON.stringify(makeSavePayload({ rev: 1, simDay: 6, cashLeft: 4_100_000 })),
      }),
      env,
      { nowMs: nowMs + 1000 },
    );
    const putB = handleRequest(
      new Request('https://frontier.example.com/api/saves/main', {
        method: 'PUT',
        headers: { Cookie: cookieHeader, 'Content-Type': 'application/json' },
        body: JSON.stringify(makeSavePayload({ rev: 1, simDay: 7, cashLeft: 3_900_000 })),
      }),
      env,
      { nowMs: nowMs + 1000 },
    );

    const [resA, resB] = await Promise.all([putA, putB]);
    const statuses = [resA.status, resB.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);

    const winnerRes = resA.status === 200 ? resA : resB;
    const loserRes = resA.status === 409 ? resA : resB;

    const winnerBody = (await winnerRes.json()) as SaveEnvelope;
    const loserBody = (await loserRes.json()) as { error: string; serverSnapshot: SaveEnvelope };

    expect(winnerBody.rev).toBe(2);
    expect(loserBody.error).toBe('CONFLICT_409');
    expect(loserBody.serverSnapshot.rev).toBe(2);
    expect(loserBody.serverSnapshot.cashLeft).toBe(winnerBody.cashLeft);
    // 2 UPDATE attempts total (1 matched 1 row, 1 matched 0 rows); zero session writes
    expect(getWriteCount()).toBe(2);

    // GET confirms winner was not overwritten
    const getRes = await handleRequest(
      new Request('https://frontier.example.com/api/saves/main', {
        method: 'GET',
        headers: { Cookie: cookieHeader },
      }),
      env,
      { nowMs: nowMs + 2000 },
    );
    expect(getRes.status).toBe(200);
    const persisted = (await getRes.json()) as SaveEnvelope;
    expect(persisted.rev).toBe(2);
    expect(persisted.cashLeft).toBe(winnerBody.cashLeft);
  });

  it('rejects payloads > 65,536 bytes with 413 BEFORE JSON.parse()', async () => {
    const nowMs = 1_750_000_000_000;
    const nowSec = Math.floor(nowMs / 1000);
    const { db, sqlite } = createSqliteD1();
    const env = makeEnv(db);
    const { cookieHeader } = await seedAuthenticatedUser(sqlite, env.SESSION_PEPPER, nowSec);

    const parseSpy = vi.spyOn(JSON, 'parse');
    const oversizedNotJson = 'X'.repeat(MAX_SAVE_PAYLOAD_BYTES + 1);

    const res = await handleRequest(
      new Request('https://frontier.example.com/api/saves/main', {
        method: 'PUT',
        headers: { Cookie: cookieHeader, 'Content-Type': 'application/json' },
        body: oversizedNotJson,
      }),
      env,
      { nowMs },
    );

    expect(res.status).toBe(413);
    expect(parseSpy).not.toHaveBeenCalled();
    parseSpy.mockRestore();
  });

  it('sets immutable Cache-Control on hashed static assets', async () => {
    const { db } = createSqliteD1();
    const env = makeEnv(db);

    const res = await handleRequest(
      new Request('https://frontier.example.com/assets/main.a1b2c3d4.js'),
      env,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
  });
});
