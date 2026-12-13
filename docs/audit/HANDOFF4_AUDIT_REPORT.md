# Handoff 4 Audit Report (Task 3, verifier)

Date: 2026-12-13 (UTC). Branch `feat/handoff-4`, HEAD = BASE_SHA `ff55ecdb25c5fce511c54143829fac28080cc772` with uncommitted Phase 1-2 changes.
Checks ran in a local copy (`/home/user/fl-verify`, `pnpm install --frozen-lockfile`). Read-only: no git writes, no live Cloudflare calls.

| Gate | Verdict |
| :--- | :--- |
| 1. Typecheck and lean tests | **PASS** |
| 2. Brotli Q11 and zero boot audio | **PASS** |
| 3. Frozen folders, leak and pipeline integrity | **PASS** |
| 4. Browser smoke check | **FAIL (not run)**: no headless browser could be installed in this VM |

Code blockers: **0**. Open item: Gate 4's in-browser part still has to be run once (see Gate 4).

## Gate 1: Typecheck and tests (PASS)
- `pnpm typecheck` (`tsc -b`, references protocol, core, worker, web): exit 0, 0 errors.
- `pnpm test` (vitest 3.2.7): 6 files, **20/20 passed**, including `apps/web/src/audio/AudioEngine.test.ts` (5 tests). The frontier-core memory-growth test passed on the first run (no flake this time).
- `vitest.config.ts` change is one include line for `apps/web/src/audio/**/*.test.ts` (Lead-owned).

## Gate 2: Budgets (PASS)
- `pnpm --filter @frontier/web build`: exit 0. Plugin line: `JS(br): 190.4KB | boot_core(br): 57.1KB | floor1(br): 64.8KB | Total: 312.2KB / 1500KB`.
- Independent Brotli Q11 (node zlib, quality 11): index 73.69 KB + preact 4.95 KB + three 111.78 KB = **Core JS 190.42 KB <= 380.00 KB** (+5.84 KB vs 184.58 baseline). CSS 3.25 KB, html 0.41 KB, textures 5.71 KB; even counting those, boot = 321.62 KB <= 1,500 KB.
- `find apps/web/dist -regex '.*\.\(webm\|m4a\|mp3\|wav\|ogg\)$'`: empty. **Boot Audio = 0 B.**
- Build is reproducible: same `index-chOH1P9Z.js` hash as the Lead's dist in the shared folder.
- INFO: `apps/web/dist` is tracked in git. The Phase 4 commit must include the rebuilt dist (old `index-CPgC1tJM.js` removed, `index-chOH1P9Z.js` added, `index.html` changed).

## Gate 3: Frozen folders, leaks, pipeline (PASS)
**Diff vs BASE_SHA** (tracked + untracked, excluding dist): `apps/web/src/main.ts`, `apps/web/src/shell/types.ts`, `apps/web/src/shell/audioWiring.ts`, `apps/web/src/debug/audioDebugHooks.ts`, `vitest.config.ts` (Lead); `apps/web/src/audio/*` (audio-engine, `types.ts` Lead); `tools/audio/*`, `scripts/deploy/preflight_check.mjs`, `docs/deploy/CLOUDFLARE_PRODUCTION_RUNBOOK.md` (r2-deploy-kit); `decision.md`, `log.md` (repo notes).
- **0 files** in `packages/frontier-protocol/**`, `packages/frontier-core/**`, `apps/worker/src/**`, `apps/worker/migrations/**`, `apps/web/src/scene/**`, `tools/blender/**`.
- Pre-existing, not Handoff 4 work, not frozen: `apps/web/public/assets/textures/T_Frontier_{Palette,Surface}_256.png` and their copies in `apps/web/dist/assets/textures/` (4 PNGs). Leave them out of the commit as planned. Note the build copies the modified public PNGs into dist, so restore them before the final build if dist is committed.
- `apps/worker/wrangler.jsonc` unchanged.

**Targeted rg on `apps/web/src/audio`:**
- `three` imports: none. Only imports are relative files, `@frontier/protocol`, its `asset-manifest.json`, and `vitest` in the test.
- Third-party audio packages (howler, tone, etc.): none (only a comment in `types.ts` saying they are banned).
- `new AudioContext(...)`: one site, `AudioEngine.ts:126` inside `build()`, which is only called from `doUnlock()` (`AudioEngine.ts:111`) behind `unlock()` (`AudioEngine.ts:102`). Tests inject `createContext`.
- `voicePool.ts`: `src.onended = finish` (line 25) disconnects all nodes and fires callbacks once; `VoicePool.add` splices the voice on `onEnded` (line 67); `stop()` releases immediately even when the context is suspended (line 36).

**Pipeline (ffmpeg present, real bake run):**
- `python3 tools/audio/bake_r2_audio.py --verify-manifest`: `OK: 10 manifest audio keys match 10 recipes`.
- Full bake: exit 0 in 34 s, 10 tracks x 2 codecs + 2 sprite maps. All 20 audio paths match `asset-manifest.json`; ffprobe shows Opus/48 kHz in `.webm` and AAC/48 kHz in `.m4a`. Tier-1 SFX pack: webm 114.1 KB, m4a 141.6 KB (<= 180 KB). Totals: webm 1.92 MB, m4a 2.49 MB (<= 4.8 MB). Masters peak at or below -1.0 dBFS.
- Determinism: a second bake produced byte-identical SHA-256 for all 22 outputs.
- Sprite contract: `tools/audio/sprite_order.json` (18 SFX, 3 chatter) matches `SFX_SPRITE_ORDER` / `CHATTER_SPRITE_ORDER` in `codecAndManifest.ts` (1 s and 3 s slots match the 18 s and 9 s masters).
- `node tools/audio/upload_r2_audio.mjs --dry-run`: exit 0, 22 objects -> `r2://frontier-media` (4.42 MB), immutable cache headers on audio, nothing uploaded.
- `node scripts/deploy/preflight_check.mjs`: exit 0, `READY: 0 error(s), 6 warning(s)`. All warnings are expected placeholders (D1 `database_id`, `APP_ORIGIN`, `MEDIA_PUBLIC_BASE_URL`, `GOOGLE_REDIRECT_URI`, 2 CORS origins) that Josef fills in at deploy time.

## Gate 4: Browser smoke check (FAIL: not run)
What ran:
- `wrangler dev --config apps/worker/wrangler.jsonc --port 8787 --ip 127.0.0.1` with a readiness poll: ready after 6 polls (about 3 s). `/?perf=1` 200; all 4 boot assets 200 with correct content types; no audio requested at boot.
- Static evidence: `?perf=1` attaches `window.__FRONTIER_DEBUG__` (`main.ts:333`); the built bundle contains `unlockAudio`, `triggerAudioCue`, `toggleMute`, `getAudioState`; `getDebugSnapshot()` exposes `ctxState`, `activeVoices`, `maxVoices`, `loadedPacks`, `fallbackSynthActive`, `totalCuesPlayed`; `KeyM` mutes (`main.ts:573`).

What could not run: this VM blocks browser downloads (Playwright's download host is disabled and no Chromium is installed), and the Duet cloud browser cannot open localhost. So console errors, autoplay warnings, the live `totalCuesPlayed >= 1` check and the volume-survives-reload check were **not** verified. I did not work around the block.

To close it, run on a machine with Chrome (about 2 minutes): `npx wrangler dev --config apps/worker/wrangler.jsonc --port 8787`, open `http://127.0.0.1:8787/?perf=1`, then in DevTools: `await __FRONTIER_DEBUG__.unlockAudio(); __FRONTIER_DEBUG__.triggerAudioCue('BuildPlace'); __FRONTIER_DEBUG__.getAudioState()` and expect `totalCuesPlayed >= 1`, `activeVoices <= maxVoices`, `fallbackSynthActive || loadedPacks.length`; press M, move a volume slider, reload, and check it stuck.

WARN (spec pattern): `trap 'kill $PID' EXIT` on `npx wrangler dev` only kills the npx wrapper; wrangler and two `workerd` processes kept running and had to be killed by PID. Suggest `setsid ... &` and `kill -- -$PID` in the runbook pattern.

## Summary
Blockers: 0 in code. Warnings: 1 (server cleanup pattern). Open: Gate 4 live browser check, owned by Josef/Lead (environment, not code).
