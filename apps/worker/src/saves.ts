import {
  MAX_SAVE_PAYLOAD_BYTES,
  SAVE_SCHEMA_VERSION,
  type CloudSettings,
  type SaveEnvelope,
  type TimelineEvent,
} from '@frontier/protocol';
import { jsonResponse, resolveSession } from './auth';
import type { RequestContextOptions, WorkerEnv } from './env';

const SLOT_ID_PATTERN = /^[a-zA-Z0-9_-]{1,32}$/;
const MAX_MIRRORED_HEADLINES = 3;

interface SaveRow {
  user_id: string;
  slot_id: string;
  schema_version: number;
  rev: number;
  sim_seed: number;
  sim_day: number;
  cash_left: number;
  onboarding_mask: number;
  recent_headlines_json: string;
  cloud_settings_json: string;
  state_json: string;
  updated_at: number;
}

interface IncomingSavePayload {
  schemaVersion?: number;
  slotId?: string;
  rev?: number;
  simSeed?: number;
  simDay?: number;
  cashLeft?: number;
  onboardingMask?: number;
  recentHeadlines?: readonly TimelineEvent[];
  cloudSettings?: CloudSettings;
  updatedAt?: number;
  state?: unknown;
}

function rowToEnvelope(row: SaveRow): SaveEnvelope {
  return {
    schemaVersion: SAVE_SCHEMA_VERSION,
    slotId: row.slot_id,
    rev: row.rev,
    simSeed: row.sim_seed,
    simDay: row.sim_day,
    cashLeft: row.cash_left,
    onboardingMask: row.onboarding_mask,
    recentHeadlines: JSON.parse(row.recent_headlines_json) as readonly TimelineEvent[],
    cloudSettings: JSON.parse(row.cloud_settings_json) as CloudSettings,
    updatedAt: row.updated_at,
    state: JSON.parse(row.state_json) as unknown,
  };
}

function mirrorRecentHeadlines(
  headlines: readonly TimelineEvent[] | undefined,
): readonly TimelineEvent[] {
  if (!Array.isArray(headlines)) return [];
  return headlines.slice(0, MAX_MIRRORED_HEADLINES);
}

/**
 * Enforces MAX_SAVE_PAYLOAD_BYTES (65,536 bytes) BEFORE JSON.parse().
 * Checks both Content-Length header and actual raw body byte length.
 */
async function readBoundedJsonBody(
  request: Request,
): Promise<{ ok: true; data: IncomingSavePayload } | { ok: false; response: Response }> {
  const contentLengthHeader = request.headers.get('Content-Length');
  if (contentLengthHeader !== null) {
    const declaredLength = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(declaredLength) && declaredLength > MAX_SAVE_PAYLOAD_BYTES) {
      return {
        ok: false,
        response: jsonResponse(
          {
            error: 'PAYLOAD_TOO_LARGE',
            maxBytes: MAX_SAVE_PAYLOAD_BYTES,
          },
          413,
        ),
      };
    }
  }

  const rawBytes = new Uint8Array(await request.arrayBuffer());
  if (rawBytes.byteLength > MAX_SAVE_PAYLOAD_BYTES) {
    return {
      ok: false,
      response: jsonResponse(
        {
          error: 'PAYLOAD_TOO_LARGE',
          maxBytes: MAX_SAVE_PAYLOAD_BYTES,
          actualBytes: rawBytes.byteLength,
        },
        413,
      ),
    };
  }

  try {
    const text = new TextDecoder().decode(rawBytes);
    const parsed = JSON.parse(text) as unknown;
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        ok: false,
        response: jsonResponse({ error: 'INVALID_SAVE_BODY' }, 400),
      };
    }
    return { ok: true, data: parsed as IncomingSavePayload };
  } catch {
    return {
      ok: false,
      response: jsonResponse({ error: 'INVALID_JSON' }, 400),
    };
  }
}

function isValidPayload(body: IncomingSavePayload, requireNonNegativeRev: boolean): boolean {
  if (typeof body.simSeed !== 'number' || !Number.isInteger(body.simSeed)) return false;
  if (typeof body.simDay !== 'number' || !Number.isInteger(body.simDay) || body.simDay < 0) {
    return false;
  }
  if (typeof body.cashLeft !== 'number' || !Number.isFinite(body.cashLeft)) return false;
  if (
    typeof body.onboardingMask !== 'number' ||
    !Number.isInteger(body.onboardingMask) ||
    body.onboardingMask < 0
  ) {
    return false;
  }
  if (body.state === undefined) return false;
  if (requireNonNegativeRev) {
    if (typeof body.rev !== 'number' || !Number.isInteger(body.rev) || body.rev < 0) {
      return false;
    }
  }
  return true;
}

async function fetchSaveRow(
  db: D1Database,
  userId: string,
  slotId: string,
): Promise<SaveRow | null> {
  return db
    .prepare(
      `SELECT user_id, slot_id, schema_version, rev, sim_seed, sim_day, cash_left,
              onboarding_mask, recent_headlines_json, cloud_settings_json, state_json, updated_at
       FROM saves
       WHERE user_id = ? AND slot_id = ?`,
    )
    .bind(userId, slotId)
    .first<SaveRow>();
}

function attachCookie(response: Response, refreshedCookie: string | null): Response {
  if (!refreshedCookie) return response;
  const headers = new Headers(response.headers);
  headers.append('Set-Cookie', refreshedCookie);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function handleGetSave(
  env: WorkerEnv,
  userId: string,
  slotId: string,
): Promise<Response> {
  const row = await fetchSaveRow(env.DB, userId, slotId);
  if (!row) {
    return jsonResponse({ error: 'SAVE_NOT_FOUND' }, 404);
  }
  return jsonResponse(rowToEnvelope(row), 200);
}

async function handlePutSave(
  request: Request,
  env: WorkerEnv,
  userId: string,
  slotId: string,
  options?: RequestContextOptions,
): Promise<Response> {
  const parsed = await readBoundedJsonBody(request);
  if (!parsed.ok) return parsed.response;

  const body = parsed.data;
  if (!isValidPayload(body, true)) {
    return jsonResponse({ error: 'INVALID_SAVE_ENVELOPE' }, 400);
  }

  const expectedRev = body.rev!;
  const nowMs = options?.nowMs ?? Date.now();
  const mirroredHeadlines = mirrorRecentHeadlines(body.recentHeadlines);
  const headlinesJson = JSON.stringify(mirroredHeadlines);
  const cloudSettingsJson = JSON.stringify(body.cloudSettings ?? {});
  const stateJson = JSON.stringify(body.state);
  const cashLeftInt = Math.trunc(body.cashLeft!);

  // Optimistic-locked single-row update (zero secondary indexes -> strictly 1 D1 row written)
  const updateResult = await env.DB.prepare(
    `UPDATE saves
     SET schema_version = ?,
         rev = rev + 1,
         sim_seed = ?,
         sim_day = ?,
         cash_left = ?,
         onboarding_mask = ?,
         recent_headlines_json = ?,
         cloud_settings_json = ?,
         state_json = ?,
         updated_at = ?
     WHERE user_id = ? AND slot_id = ? AND rev = ?`,
  )
    .bind(
      SAVE_SCHEMA_VERSION,
      body.simSeed!,
      body.simDay!,
      cashLeftInt,
      body.onboardingMask!,
      headlinesJson,
      cloudSettingsJson,
      stateJson,
      nowMs,
      userId,
      slotId,
      expectedRev,
    )
    .run();

  if (updateResult.meta.changes === 1) {
    const updatedEnvelope: SaveEnvelope = {
      schemaVersion: SAVE_SCHEMA_VERSION,
      slotId,
      rev: expectedRev + 1,
      simSeed: body.simSeed!,
      simDay: body.simDay!,
      cashLeft: cashLeftInt,
      onboardingMask: body.onboardingMask!,
      recentHeadlines: mirroredHeadlines,
      cloudSettings: (body.cloudSettings ?? {}) as CloudSettings,
      updatedAt: nowMs,
      state: body.state,
    };
    return jsonResponse(updatedEnvelope, 200);
  }

  // Zero rows updated: either rev mismatch (409 Conflict) or slot does not exist yet
  const existing = await fetchSaveRow(env.DB, userId, slotId);
  if (existing) {
    return jsonResponse(
      {
        error: 'CONFLICT_409',
        serverSnapshot: rowToEnvelope(existing),
      },
      409,
    );
  }

  if (expectedRev === 0) {
    const insertResult = await env.DB.prepare(
      `INSERT INTO saves (
         user_id, slot_id, schema_version, rev, sim_seed, sim_day, cash_left,
         onboarding_mask, recent_headlines_json, cloud_settings_json, state_json, updated_at
       )
       VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, slot_id) DO NOTHING`,
    )
      .bind(
        userId,
        slotId,
        SAVE_SCHEMA_VERSION,
        body.simSeed!,
        body.simDay!,
        cashLeftInt,
        body.onboardingMask!,
        headlinesJson,
        cloudSettingsJson,
        stateJson,
        nowMs,
      )
      .run();

    if (insertResult.meta.changes === 1) {
      const createdEnvelope: SaveEnvelope = {
        schemaVersion: SAVE_SCHEMA_VERSION,
        slotId,
        rev: 1,
        simSeed: body.simSeed!,
        simDay: body.simDay!,
        cashLeft: cashLeftInt,
        onboardingMask: body.onboardingMask!,
        recentHeadlines: mirroredHeadlines,
        cloudSettings: (body.cloudSettings ?? {}) as CloudSettings,
        updatedAt: nowMs,
        state: body.state,
      };
      return jsonResponse(createdEnvelope, 200);
    }

    const winner = await fetchSaveRow(env.DB, userId, slotId);
    if (winner) {
      return jsonResponse(
        {
          error: 'CONFLICT_409',
          serverSnapshot: rowToEnvelope(winner),
        },
        409,
      );
    }
  }

  return jsonResponse({ error: 'SAVE_NOT_FOUND' }, 404);
}

async function handleClaimSave(
  request: Request,
  env: WorkerEnv,
  userId: string,
  slotId: string,
  options?: RequestContextOptions,
): Promise<Response> {
  const parsed = await readBoundedJsonBody(request);
  if (!parsed.ok) return parsed.response;

  const body = parsed.data;
  if (!isValidPayload(body, false)) {
    return jsonResponse({ error: 'INVALID_SAVE_ENVELOPE' }, 400);
  }

  const nowMs = options?.nowMs ?? Date.now();
  const mirroredHeadlines = mirrorRecentHeadlines(body.recentHeadlines);
  const headlinesJson = JSON.stringify(mirroredHeadlines);
  const cloudSettingsJson = JSON.stringify(body.cloudSettings ?? {});
  const stateJson = JSON.stringify(body.state);
  const cashLeftInt = Math.trunc(body.cashLeft!);

  const insertResult = await env.DB.prepare(
    `INSERT INTO saves (
       user_id, slot_id, schema_version, rev, sim_seed, sim_day, cash_left,
       onboarding_mask, recent_headlines_json, cloud_settings_json, state_json, updated_at
     )
     VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, slot_id) DO NOTHING`,
  )
    .bind(
      userId,
      slotId,
      SAVE_SCHEMA_VERSION,
      body.simSeed!,
      body.simDay!,
      cashLeftInt,
      body.onboardingMask!,
      headlinesJson,
      cloudSettingsJson,
      stateJson,
      nowMs,
    )
    .run();

  if (insertResult.meta.changes === 1) {
    const claimedEnvelope: SaveEnvelope = {
      schemaVersion: SAVE_SCHEMA_VERSION,
      slotId,
      rev: 1,
      simSeed: body.simSeed!,
      simDay: body.simDay!,
      cashLeft: cashLeftInt,
      onboardingMask: body.onboardingMask!,
      recentHeadlines: mirroredHeadlines,
      cloudSettings: (body.cloudSettings ?? {}) as CloudSettings,
      updatedAt: nowMs,
      state: body.state,
    };
    return jsonResponse(claimedEnvelope, 201);
  }

  const existing = await fetchSaveRow(env.DB, userId, slotId);
  return jsonResponse(
    {
      error: 'CONFLICT_409',
      serverSnapshot: existing ? rowToEnvelope(existing) : null,
    },
    409,
  );
}

export async function handleSavesRequest(
  request: Request,
  env: WorkerEnv,
  options?: RequestContextOptions,
): Promise<Response> {
  const session = await resolveSession(request, env, options);
  if (!session) {
    return jsonResponse({ error: 'UNAUTHORIZED' }, 401);
  }

  const url = new URL(request.url);
  const segments = url.pathname.split('/').filter((s) => s.length > 0);
  // Expected: ['api', 'saves', slotId] or ['api', 'saves', slotId, 'claim']
  if (segments.length < 3 || segments.length > 4) {
    return attachCookie(jsonResponse({ error: 'NOT_FOUND' }, 404), session.refreshedCookie);
  }

  const slotId = segments[2]!;
  if (!SLOT_ID_PATTERN.test(slotId)) {
    return attachCookie(
      jsonResponse({ error: 'INVALID_SLOT_ID' }, 400),
      session.refreshedCookie,
    );
  }

  let response: Response;
  if (segments.length === 3 && request.method === 'GET') {
    response = await handleGetSave(env, session.user.id, slotId);
  } else if (segments.length === 3 && request.method === 'PUT') {
    response = await handlePutSave(request, env, session.user.id, slotId, options);
  } else if (segments.length === 4 && segments[3] === 'claim' && request.method === 'POST') {
    response = await handleClaimSave(request, env, session.user.id, slotId, options);
  } else {
    response = jsonResponse({ error: 'METHOD_NOT_ALLOWED' }, 405);
  }

  return attachCookie(response, session.refreshedCookie);
}
