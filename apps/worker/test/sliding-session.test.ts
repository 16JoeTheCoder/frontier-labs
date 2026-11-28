import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SESSION_TTL_SECONDS,
  hashSessionToken,
  OAUTH_STATE_COOKIE_NAME,
  SESSION_COOKIE_NAME,
} from '../src/auth';
import type { WorkerEnv } from '../src/env';
import { handleRequest } from '../src/index';

const __dirname = dirname(fileURLToPath(import.meta.url));
const INIT_SQL = readFileSync(resolve(__dirname, '../migrations/0001_init.sql'), 'utf8');
const DAY_SECONDS = 86_400;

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
      fetch: async () => new Response('spa', { status: 200 }),
    } as unknown as Fetcher,
    APP_ORIGIN: 'https://frontier.example.com',
    GOOGLE_CLIENT_ID: 'test-client-id',
    GOOGLE_CLIENT_SECRET: 'test-client-secret',
    GOOGLE_REDIRECT_URI: 'https://frontier.example.com/api/auth/google/callback',
    SESSION_PEPPER: 'super-secret-pepper',
    SESSION_TTL_SECONDS: '2592000',
    SESSION_SLIDE_THRESHOLD_SECONDS: '1296000',
  };
}

describe('Sliding 30-day D1 sessions and SHA-256 token hashing', () => {
  it('triggers 0 D1 writes when 20d remain, and extends expires_at to now+30d (1 write) when 10d remain', async () => {
    const { db, sqlite, getWriteCount, resetWriteCount } = createSqliteD1();
    const env = makeEnv(db);

    const baseSec = 1_750_000_000;
    const rawToken = 'b'.repeat(64);
    const tokenHash = await hashSessionToken(rawToken, env.SESSION_PEPPER);

    sqlite
      .prepare(
        `INSERT INTO users (id, google_sub, email, display_name, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run('user-slide', 'google-sub-slide', 'founder@frontier.example.com', 'Founder', baseSec, baseSec);

    const initialExpiresAt = baseSec + 30 * DAY_SECONDS;
    sqlite
      .prepare(
        `INSERT INTO sessions (token_hash, user_id, created_at, expires_at, last_seen_at, user_agent)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(tokenHash, 'user-slide', baseSec, initialExpiresAt, baseSec, 'vitest');

    // Case 1: 10 days elapsed -> 20 days remaining (>= 15d threshold) => 0 D1 writes!
    resetWriteCount();
    const day10Ms = (baseSec + 10 * DAY_SECONDS) * 1000;
    const res20d = await handleRequest(
      new Request('https://frontier.example.com/api/auth/me', {
        method: 'GET',
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${rawToken}` },
      }),
      env,
      { nowMs: day10Ms },
    );

    expect(res20d.status).toBe(200);
    expect(getWriteCount()).toBe(0);
    expect(res20d.headers.get('Set-Cookie')).toBeNull();
    const body20d = (await res20d.json()) as {
      authenticated: boolean;
      expiresAt: number;
      user: { id: string };
    };
    expect(body20d.authenticated).toBe(true);
    expect(body20d.user.id).toBe('user-slide');
    expect(body20d.expiresAt).toBe(initialExpiresAt);

    // Case 2: 20 days elapsed -> 10 days remaining (< 15d threshold) => 1 D1 write + extends to now+30d + refreshes cookie!
    resetWriteCount();
    const day20Sec = baseSec + 20 * DAY_SECONDS;
    const day20Ms = day20Sec * 1000;
    const res10d = await handleRequest(
      new Request('https://frontier.example.com/api/auth/me', {
        method: 'GET',
        headers: { Cookie: `${SESSION_COOKIE_NAME}=${rawToken}` },
      }),
      env,
      { nowMs: day20Ms },
    );

    expect(res10d.status).toBe(200);
    expect(getWriteCount()).toBe(1);

    const setCookie = res10d.headers.get('Set-Cookie');
    expect(setCookie).toContain(`${SESSION_COOKIE_NAME}=${rawToken}`);
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('Secure');
    expect(setCookie).toContain('SameSite=Lax');
    expect(setCookie).toContain(`Max-Age=${DEFAULT_SESSION_TTL_SECONDS}`);

    const expectedExtendedExpiresAt = day20Sec + DEFAULT_SESSION_TTL_SECONDS;
    const body10d = (await res10d.json()) as { expiresAt: number };
    expect(body10d.expiresAt).toBe(expectedExtendedExpiresAt);

    const dbRow = sqlite
      .prepare(`SELECT token_hash, expires_at, last_seen_at FROM sessions WHERE token_hash = ?`)
      .get(tokenHash) as { token_hash: string; expires_at: number; last_seen_at: number };
    expect(dbRow.expires_at).toBe(expectedExtendedExpiresAt);
    expect(dbRow.last_seen_at).toBe(day20Sec);
  });

  it('stores only SHA-256(token + SESSION_PEPPER) in D1 during OAuth callback and never stores raw tokens', async () => {
    const { db, sqlite } = createSqliteD1();
    const env = makeEnv(db);
    const nowMs = 1_750_000_000_000;

    // Step 1: /api/auth/google/start sets CSRF state cookie
    const startRes = await handleRequest(
      new Request('https://frontier.example.com/api/auth/google/start', { method: 'GET' }),
      env,
      { nowMs },
    );
    expect(startRes.status).toBe(302);
    const stateCookieHeader = startRes.headers.get('Set-Cookie') ?? '';
    const stateMatch = stateCookieHeader.match(new RegExp(`${OAUTH_STATE_COOKIE_NAME}=([^;]+)`));
    expect(stateMatch).not.toBeNull();
    const state = decodeURIComponent(stateMatch![1]!);

    // Step 2: /api/auth/google/callback validates state and creates hashed session
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('oauth2.googleapis.com/token')) {
        return new Response(JSON.stringify({ access_token: 'mock-access-token' }), { status: 200 });
      }
      if (url.includes('openidconnect.googleapis.com/v1/userinfo')) {
        return new Response(
          JSON.stringify({ sub: 'google-123', email: 'ceo@frontier.example.com', name: 'Lab CEO' }),
          { status: 200 },
        );
      }
      return new Response('unexpected', { status: 500 });
    };

    const callbackRes = await handleRequest(
      new Request(
        `https://frontier.example.com/api/auth/google/callback?code=auth-code-1&state=${encodeURIComponent(state)}`,
        {
          method: 'GET',
          headers: { Cookie: `${OAUTH_STATE_COOKIE_NAME}=${state}` },
        },
      ),
      env,
      { nowMs, fetchImpl: mockFetch },
    );
    expect(callbackRes.status).toBe(302);

    const setCookieHeader = callbackRes.headers.get('Set-Cookie') ?? '';
    const sessionMatch = setCookieHeader.match(new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`));
    expect(sessionMatch).not.toBeNull();
    const rawToken = decodeURIComponent(sessionMatch![1]!);
    expect(rawToken.length).toBe(64); // 32 random bytes hex

    const rows = sqlite.prepare(`SELECT token_hash FROM sessions`).all() as Array<{
      token_hash: string;
    }>;
    expect(rows).toHaveLength(1);
    const storedHash = rows[0]!.token_hash;
    const expectedHash = await hashSessionToken(rawToken, env.SESSION_PEPPER);

    expect(storedHash).toBe(expectedHash);
    expect(storedHash).not.toBe(rawToken);
  });
});
