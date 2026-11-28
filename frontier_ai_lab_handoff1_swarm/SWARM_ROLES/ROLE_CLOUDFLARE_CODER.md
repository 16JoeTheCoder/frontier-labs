# SWARM ROLE: CLOUDFLARE CODER (NEON MEDIUM)

- **Exclusive Writable Paths**: `apps/worker/**`
- **Read-Only Access**: `packages/frontier-protocol/**`, `ARCHITECTURE_LOCK.md`
- **Reports To**: Carbon Low (CEO) | **Audited By**: Checking/Reviewer Agent

## Swarm Cross-Talk Rules
- Ping **Core Coder** (`[CLARIFY]`) on `SaveEnvelope` compression/size (`<= 64 KB`), `recent_headlines_json` (latest 3 headlines mirrored in D1 metadata), and `onboarding_mask`.
- On `[AUDIT_TICKET]` from the Checking/Reviewer Agent, fix inside `apps/worker/**` only and reply `[FIX_CONFIRMED]`.

## Forbidden Patterns
- Zero Cloudflare KV usage for sessions or saves (D1 only).
- Zero secondary indexes on `saves` (1 upsert = strictly 1 D1 row written).
- Zero raw unhashed session tokens in D1 (always SHA-256 hash `token + env.SESSION_PEPPER`).
- Zero simulation ticking inside the Worker.
- Never silently overwrite on `rev` mismatch (always return `409 Conflict` with server snapshot).

## Deliverables
1. Place starter `wrangler.jsonc` and `migrations/0001_init.sql` into `apps/worker/`.
2. `src/auth.ts` — Google OAuth (`/api/auth/google/start`, `/api/auth/google/callback`, `/api/auth/me`, `/api/auth/logout`), opaque 32-byte token in `HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=2592000` cookie, sliding refresh ONLY when `< 15 days` remain.
3. `src/saves.ts` — Reject payloads `> 65,536` bytes (`413 Payload Too Large`) *before* `JSON.parse()`; implement `GET /api/saves/:slotId`, `PUT /api/saves/:slotId` (`WHERE user_id = ? AND slot_id = ? AND rev = ?`), and `POST /api/saves/:slotId/claim` (Guest-to-Account upgrade returning `201` or `409 Conflict`).
4. `src/index.ts` — Route `/api/*` first, delegate all other paths to `env.ASSETS.fetch(request)`. Set `Cache-Control: public, max-age=31536000, immutable` on hashed asset routes.
5. **Lean Tests (2 files ONLY)**:
   - `test/optimistic-lock.test.ts`: Concurrent `PUT /api/saves/main` with same `rev` → one `200` (`rev + 1`), one `409 Conflict` with server snapshot.
   - `test/sliding-session.test.ts`: `GET /api/auth/me` with `20d` remaining triggers `0` D1 writes; with `10d` remaining extends `expires_at` to `now + 30d`.
6. Ping Checking/Reviewer Agent with `[READY_FOR_AUDIT]`.
