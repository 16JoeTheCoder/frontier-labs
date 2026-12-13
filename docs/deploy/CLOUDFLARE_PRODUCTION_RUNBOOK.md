# Frontier Labs: Cloudflare Production Runbook

Two tracks. **Track A** launches free on `*.workers.dev` + `r2.dev` in under 5 minutes. **Track B** moves to your own domain (`frontier.<domain>` for the game, `assets.<domain>` for audio) and is the one to use for real players, because `r2.dev` is rate-limited and meant for testing.

**Where to run every command:** a bash terminal at the **repo root** (`frontier-labs/`): the Claude Duet cloud VM shell, an Ubuntu/WSL terminal, or the VS Code terminal opened on the repo. Commands that start with `cd apps/worker` must be run from the repo root as written; each block returns to the root at the end. Windows PowerShell is not supported for these blocks (use WSL).

Placeholders: `<sub>` = your workers.dev subdomain, `<domain>` = your zone (for example `josefyang.com`), `<pub-id>` = the r2.dev id Cloudflare prints, `<DB_ID>` = the D1 id Cloudflare prints.

## 0. Prerequisites (once)

```bash
corepack enable && pnpm install --frozen-lockfile   # pnpm workspace (npm can't resolve workspace:* deps)
npx wrangler login                            # or: export CLOUDFLARE_API_TOKEN=... (agents/CI)
npx wrangler whoami                           # confirm the right account
python3 --version && ffmpeg -version | head -1  # baker needs Python 3 + ffmpeg (libopus + aac)
```

## Track A: free instant launch (`*.workers.dev` + `r2.dev`)

**A1. Create D1 and apply migrations**

```bash
cd apps/worker
npx wrangler d1 create frontier-db            # copy the printed database_id
cd ../..
```

Paste the id into `apps/worker/wrangler.jsonc` → `d1_databases[0].database_id`, then:

```bash
cd apps/worker && npx wrangler d1 migrations apply frontier-db --remote && cd ../..
```

**A2. Create the media bucket and turn on its r2.dev URL**

```bash
cd apps/worker
npx wrangler r2 bucket create frontier-media
npx wrangler r2 bucket dev-url enable frontier-media --force   # prints https://pub-<pub-id>.r2.dev
cd ../..
```

**A3. Bake and upload audio** (about 40 s to bake, 22 objects, about 4.5 MB). Sprite cue names come from `tools/audio/sprite_order.json` (`{"sfx_core_pack": [18 names], "chatter_sprite": [3 names]}`, matching the engine's sprite order); without it the baker uses default names.

```bash
python3 tools/audio/bake_r2_audio.py --verify-manifest
python3 tools/audio/bake_r2_audio.py
node tools/audio/upload_r2_audio.mjs --dry-run   # read the plan
node tools/audio/upload_r2_audio.mjs             # real upload (uses --remote)
```

**A4. Set vars for workers.dev** in `apps/worker/wrangler.jsonc`:

```jsonc
"APP_ORIGIN": "https://frontier-ai-lab.<sub>.workers.dev",
"MEDIA_PUBLIC_BASE_URL": "https://pub-<pub-id>.r2.dev",
"GOOGLE_REDIRECT_URI": "https://frontier-ai-lab.<sub>.workers.dev/api/auth/google/callback",
```

In `tools/audio/r2-cors-policy.json`, replace `YOUR_SUBDOMAIN` with `<sub>` (leave the `frontier.YOUR_DOMAIN` line until Track B), then:

```bash
cd apps/worker && npx wrangler r2 bucket cors set frontier-media --file ../../tools/audio/r2-cors-policy.json && cd ../..
```

**A5. Google OAuth.** In Google Cloud Console → APIs & Services → Credentials → your OAuth client → Authorized redirect URIs, add `https://frontier-ai-lab.<sub>.workers.dev/api/auth/google/callback`. Then store the secrets (each command prompts for the value):

```bash
cd apps/worker
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler secret put SESSION_PEPPER        # any long random string, e.g. from: openssl rand -hex 32
cd ../..
```

**A6. Build, preflight, deploy**

```bash
VITE_MEDIA_PUBLIC_BASE_URL=https://pub-<pub-id>.r2.dev pnpm --filter @frontier/web build
node scripts/deploy/preflight_check.mjs       # must end READY; remaining WARNs should only be Track B items
cd apps/worker && npx wrangler deploy && cd ../..
```

Open `https://frontier-ai-lab.<sub>.workers.dev`, click once to unlock audio, and check DevTools → Network for `audio/tier1/sfx_core_pack.v1.webm` (or `.m4a` on Safari) returning 200/206.

## Track B: custom domain (`frontier.<domain>` + `assets.<domain>`)

The zone must already be on Cloudflare. Find its Zone ID on the domain's Overview page in the dashboard.

**B1. Serve audio from `assets.<domain>`**

```bash
cd apps/worker
npx wrangler r2 bucket domain add frontier-media --domain assets.<domain> --zone-id <ZONE_ID>
npx wrangler r2 bucket dev-url disable frontier-media --force     # optional: stop public r2.dev access
cd ../..
```

**B2. Serve the game from `frontier.<domain>`.** Add to `apps/worker/wrangler.jsonc` (top level) and update vars:

```jsonc
"routes": [{ "pattern": "frontier.<domain>", "custom_domain": true }],
"vars": {
  "APP_ORIGIN": "https://frontier.<domain>",
  "MEDIA_PUBLIC_BASE_URL": "https://assets.<domain>",
  "GOOGLE_REDIRECT_URI": "https://frontier.<domain>/api/auth/google/callback",
  ...keep SESSION_* vars as they are
}
```

**B3. CORS.** In `tools/audio/r2-cors-policy.json` replace `frontier.YOUR_DOMAIN` with `frontier.<domain>`, then re-apply:

```bash
cd apps/worker && npx wrangler r2 bucket cors set frontier-media --file ../../tools/audio/r2-cors-policy.json && cd ../..
```

**B4. Google OAuth.** Add `https://frontier.<domain>/api/auth/google/callback` to the OAuth client's Authorized redirect URIs (keep the workers.dev one until Track A is retired). Secrets carry over; re-run `npx wrangler secret put ...` from `apps/worker` only if they change.

**B5. Rebuild, preflight, deploy**

```bash
VITE_MEDIA_PUBLIC_BASE_URL=https://assets.<domain> pnpm --filter @frontier/web build
node scripts/deploy/preflight_check.mjs       # expect READY with 0 warnings
cd apps/worker && npx wrangler deploy && cd ../..
```

## Local smoke test (before any deploy)

`npx wrangler dev` starts wrangler plus `workerd` child processes, and killing only the `npx` PID leaves them running. Start it in its own process group and kill the whole group:

```bash
setsid npx wrangler dev --config apps/worker/wrangler.jsonc --port 8787 --ip 127.0.0.1 > /tmp/wrangler-dev.log 2>&1 &
PID=$!
trap 'kill -- -$PID 2>/dev/null || true' EXIT
for i in $(seq 1 15); do curl -sf -o /dev/null http://127.0.0.1:8787/ && break; sleep 1; done
```

Open `http://127.0.0.1:8787/?perf=1`, then in DevTools: `await __FRONTIER_DEBUG__.unlockAudio(); __FRONTIER_DEBUG__.triggerAudioCue('BuildPlace'); __FRONTIER_DEBUG__.getAudioState()`. Expect `totalCuesPlayed >= 1`. Stop with `kill -- -$PID` (or close the shell, which runs the trap).

## Updating audio later

Audio objects are cached as `immutable` for a year, so never overwrite a published file with new sound. Bump the version in `asset-manifest.json` (`*.v1.*` → `*.v2.*`), re-run A3, redeploy. Sprite maps (`*.sprites.json`) are cached for 1 hour only.

## Rollback

```bash
cd apps/worker
npx wrangler deployments list
npx wrangler rollback                          # returns the Worker to the previous version
cd ../..
```

R2 objects and D1 data are not touched by a rollback.
