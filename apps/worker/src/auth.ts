import type { RequestContextOptions, WorkerEnv } from './env';

export const SESSION_COOKIE_NAME = 'frontier_session';
export const OAUTH_STATE_COOKIE_NAME = 'frontier_oauth_state';
export const DEFAULT_SESSION_TTL_SECONDS = 2_592_000; // 30 days
export const DEFAULT_SESSION_SLIDE_THRESHOLD_SECONDS = 1_296_000; // 15 days
const OAUTH_STATE_TTL_SECONDS = 600; // 10 minutes

export interface AuthenticatedUser {
  readonly id: string;
  readonly email: string | null;
  readonly displayName: string;
}

export interface ResolvedSession {
  readonly user: AuthenticatedUser;
  readonly tokenHash: string;
  readonly expiresAt: number; // Unix seconds
  readonly refreshedCookie: string | null;
}

interface SessionJoinRow {
  token_hash: string;
  user_id: string;
  expires_at: number;
  email: string | null;
  display_name: string;
}

interface UserIdRow {
  id: string;
}

interface GoogleTokenResponse {
  access_token?: string;
  error?: string;
}

interface GoogleUserInfo {
  sub?: string;
  email?: string;
  name?: string;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, '0');
  }
  return out;
}

export function generateOpaqueToken(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

/**
 * Computes SHA-256(token + pepper) as lowercase hex.
 * Raw session tokens are NEVER stored in D1.
 */
export async function hashSessionToken(token: string, pepper: string): Promise<string> {
  const encoded = new TextEncoder().encode(token + pepper);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return bytesToHex(new Uint8Array(digest));
}

export function parseCookies(cookieHeader: string | null): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx <= 0) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    if (key.length > 0) {
      result[key] = decodeURIComponent(val);
    }
  }
  return result;
}

export function buildSessionCookie(rawToken: string, maxAgeSeconds: number): string {
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAgeSeconds}`;
}

function buildClearSessionCookie(): string {
  return `${SESSION_COOKIE_NAME}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`;
}

function buildOAuthStateCookie(state: string): string {
  return `${OAUTH_STATE_COOKIE_NAME}=${encodeURIComponent(state)}; HttpOnly; Secure; SameSite=Lax; Path=/api/auth/google/callback; Max-Age=${OAUTH_STATE_TTL_SECONDS}`;
}

function buildClearOAuthStateCookie(): string {
  return `${OAUTH_STATE_COOKIE_NAME}=; HttpOnly; Secure; SameSite=Lax; Path=/api/auth/google/callback; Max-Age=0`;
}

function getSessionTtlSeconds(env: WorkerEnv): number {
  const parsed = Number.parseInt(env.SESSION_TTL_SECONDS, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_SESSION_TTL_SECONDS;
}

function getSlideThresholdSeconds(env: WorkerEnv): number {
  const parsed = Number.parseInt(env.SESSION_SLIDE_THRESHOLD_SECONDS, 10);
  return Number.isFinite(parsed) && parsed > 0
    ? parsed
    : DEFAULT_SESSION_SLIDE_THRESHOLD_SECONDS;
}

function constantTimeEquals(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders?: Record<string, string | string[]>,
): Response {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  if (extraHeaders) {
    for (const [key, value] of Object.entries(extraHeaders)) {
      if (Array.isArray(value)) {
        for (const item of value) {
          headers.append(key, item);
        }
      } else {
        headers.set(key, value);
      }
    }
  }
  return new Response(JSON.stringify(body), { status, headers });
}

/**
 * Resolves the active session from the HttpOnly cookie.
 * Sliding refresh rule: ONLY writes to D1 and refreshes Set-Cookie when
 * remaining TTL is strictly less than SESSION_SLIDE_THRESHOLD_SECONDS (15 days).
 * When >= 15 days remain, performs 0 D1 writes.
 */
export async function resolveSession(
  request: Request,
  env: WorkerEnv,
  options?: RequestContextOptions,
): Promise<ResolvedSession | null> {
  const cookies = parseCookies(request.headers.get('Cookie'));
  const rawToken = cookies[SESSION_COOKIE_NAME];
  if (!rawToken) return null;

  const tokenHash = await hashSessionToken(rawToken, env.SESSION_PEPPER);
  const nowSec = Math.floor((options?.nowMs ?? Date.now()) / 1000);

  const row = await env.DB.prepare(
    `SELECT s.token_hash, s.user_id, s.expires_at, u.email, u.display_name
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?`,
  )
    .bind(tokenHash)
    .first<SessionJoinRow>();

  if (!row || row.expires_at <= nowSec) {
    return null;
  }

  const ttlSeconds = getSessionTtlSeconds(env);
  const slideThresholdSeconds = getSlideThresholdSeconds(env);
  const remainingSeconds = row.expires_at - nowSec;

  let expiresAt = row.expires_at;
  let refreshedCookie: string | null = null;

  if (remainingSeconds < slideThresholdSeconds) {
    expiresAt = nowSec + ttlSeconds;
    await env.DB.prepare(
      `UPDATE sessions SET expires_at = ?, last_seen_at = ? WHERE token_hash = ?`,
    )
      .bind(expiresAt, nowSec, tokenHash)
      .run();
    refreshedCookie = buildSessionCookie(rawToken, ttlSeconds);
  }

  return {
    user: {
      id: row.user_id,
      email: row.email,
      displayName: row.display_name,
    },
    tokenHash: row.token_hash,
    expiresAt,
    refreshedCookie,
  };
}

function handleGoogleStart(env: WorkerEnv): Response {
  const state = generateOpaqueToken(24);
  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', env.GOOGLE_CLIENT_ID);
  authUrl.searchParams.set('redirect_uri', env.GOOGLE_REDIRECT_URI);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', 'openid email profile');
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('prompt', 'select_account');

  const headers = new Headers({
    Location: authUrl.toString(),
    'Cache-Control': 'no-store',
  });
  headers.append('Set-Cookie', buildOAuthStateCookie(state));
  return new Response(null, { status: 302, headers });
}

async function handleGoogleCallback(
  request: Request,
  env: WorkerEnv,
  options?: RequestContextOptions,
): Promise<Response> {
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const stateParam = url.searchParams.get('state');
  const oauthError = url.searchParams.get('error');

  if (oauthError) {
    return jsonResponse({ error: 'OAUTH_DENIED', detail: oauthError }, 400, {
      'Set-Cookie': buildClearOAuthStateCookie(),
    });
  }

  const cookies = parseCookies(request.headers.get('Cookie'));
  const stateCookie = cookies[OAUTH_STATE_COOKIE_NAME];

  if (!code || !stateParam || !stateCookie || !constantTimeEquals(stateParam, stateCookie)) {
    return jsonResponse({ error: 'INVALID_OAUTH_STATE' }, 400, {
      'Set-Cookie': buildClearOAuthStateCookie(),
    });
  }

  const fetchFn = options?.fetchImpl ?? fetch;
  const tokenRes = await fetchFn('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: env.GOOGLE_REDIRECT_URI,
      grant_type: 'authorization_code',
    }).toString(),
  });

  if (!tokenRes.ok) {
    return jsonResponse({ error: 'OAUTH_TOKEN_EXCHANGE_FAILED' }, 502, {
      'Set-Cookie': buildClearOAuthStateCookie(),
    });
  }

  const tokenData = (await tokenRes.json()) as GoogleTokenResponse;
  if (!tokenData.access_token) {
    return jsonResponse({ error: 'OAUTH_MISSING_ACCESS_TOKEN' }, 502, {
      'Set-Cookie': buildClearOAuthStateCookie(),
    });
  }

  const userInfoRes = await fetchFn('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });

  if (!userInfoRes.ok) {
    return jsonResponse({ error: 'OAUTH_USERINFO_FAILED' }, 502, {
      'Set-Cookie': buildClearOAuthStateCookie(),
    });
  }

  const userInfo = (await userInfoRes.json()) as GoogleUserInfo;
  if (!userInfo.sub) {
    return jsonResponse({ error: 'OAUTH_INVALID_PROFILE' }, 502, {
      'Set-Cookie': buildClearOAuthStateCookie(),
    });
  }

  const nowSec = Math.floor((options?.nowMs ?? Date.now()) / 1000);
  const newUserId = crypto.randomUUID();
  const displayName = userInfo.name?.trim() || userInfo.email || 'Lab Director';
  const email = userInfo.email ?? null;

  await env.DB.prepare(
    `INSERT INTO users (id, google_sub, email, display_name, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(google_sub) DO UPDATE SET
       email = excluded.email,
       display_name = excluded.display_name,
       updated_at = excluded.updated_at`,
  )
    .bind(newUserId, userInfo.sub, email, displayName, nowSec, nowSec)
    .run();

  const userRow = await env.DB.prepare(`SELECT id FROM users WHERE google_sub = ?`)
    .bind(userInfo.sub)
    .first<UserIdRow>();

  if (!userRow) {
    return jsonResponse({ error: 'USER_UPSERT_FAILED' }, 500);
  }

  const rawToken = generateOpaqueToken(32);
  const tokenHash = await hashSessionToken(rawToken, env.SESSION_PEPPER);
  const ttlSeconds = getSessionTtlSeconds(env);
  const expiresAt = nowSec + ttlSeconds;
  const userAgent = request.headers.get('User-Agent')?.slice(0, 256) ?? null;

  await env.DB.prepare(
    `INSERT INTO sessions (token_hash, user_id, created_at, expires_at, last_seen_at, user_agent)
     VALUES (?, ?, ?, ?, ?, ?)`,
  )
    .bind(tokenHash, userRow.id, nowSec, expiresAt, nowSec, userAgent)
    .run();

  const headers = new Headers({
    Location: env.APP_ORIGIN || '/',
    'Cache-Control': 'no-store',
  });
  headers.append('Set-Cookie', buildSessionCookie(rawToken, ttlSeconds));
  headers.append('Set-Cookie', buildClearOAuthStateCookie());
  return new Response(null, { status: 302, headers });
}

async function handleAuthMe(
  request: Request,
  env: WorkerEnv,
  options?: RequestContextOptions,
): Promise<Response> {
  const session = await resolveSession(request, env, options);
  if (!session) {
    return jsonResponse({ authenticated: false, user: null }, 401);
  }

  const headers = session.refreshedCookie
    ? { 'Set-Cookie': session.refreshedCookie }
    : undefined;

  return jsonResponse(
    {
      authenticated: true,
      user: session.user,
      expiresAt: session.expiresAt,
    },
    200,
    headers,
  );
}

async function handleLogout(request: Request, env: WorkerEnv): Promise<Response> {
  const cookies = parseCookies(request.headers.get('Cookie'));
  const rawToken = cookies[SESSION_COOKIE_NAME];
  if (rawToken) {
    const tokenHash = await hashSessionToken(rawToken, env.SESSION_PEPPER);
    await env.DB.prepare(`DELETE FROM sessions WHERE token_hash = ?`)
      .bind(tokenHash)
      .run();
  }

  return jsonResponse({ ok: true }, 200, {
    'Set-Cookie': buildClearSessionCookie(),
  });
}

export async function handleAuthRequest(
  request: Request,
  env: WorkerEnv,
  options?: RequestContextOptions,
): Promise<Response> {
  const url = new URL(request.url);
  const { pathname } = url;

  if (pathname === '/api/auth/google/start' && request.method === 'GET') {
    return handleGoogleStart(env);
  }
  if (pathname === '/api/auth/google/callback' && request.method === 'GET') {
    return handleGoogleCallback(request, env, options);
  }
  if (pathname === '/api/auth/me' && request.method === 'GET') {
    return handleAuthMe(request, env, options);
  }
  if (pathname === '/api/auth/logout' && request.method === 'POST') {
    return handleLogout(request, env);
  }

  return jsonResponse({ error: 'NOT_FOUND' }, 404);
}
