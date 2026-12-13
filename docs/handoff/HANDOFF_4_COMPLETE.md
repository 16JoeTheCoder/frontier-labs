# Handoff 4 Complete: Living 3-Floor Web Audio + R2 Pipeline + Deploy Kit

**Budgets (Brotli Q11):** Core JS 190.42 KB / 380 KB (+5.84 KB). Boot total 312.2 KB / 1,500 KB. Boot audio 0 B. R2 pack: SFX webm 114.1 KB, m4a 141.6 KB (<= 180 KB); totals webm 1.92 MB, m4a 2.49 MB (<= 4.8 MB).

**Audio exports** (`apps/web/src/audio`): `createAudioEngine`, `AudioEngine`, `UNLOCK_TIMEOUT_MS`, `AUDIO_KEYS`, `SFX_SPRITE`, `CHATTER_SPRITE`, `detectCodec`, `resolveAudioUrl`, and the contract types in `types.ts`. Wired via `apps/web/src/shell/audioWiring.ts`. Media base: `VITE_MEDIA_PUBLIC_BASE_URL` (empty = procedural synth only).

**Debug hooks (`?perf=1`):** `window.__FRONTIER_DEBUG__.unlockAudio()`, `.triggerAudioCue(id | 'BuildPlace')`, `.toggleMute()`, `.getAudioState()`. Hotkey `M` mutes.

**Audit:** Gates 1-3 PASS, 0 blockers (`docs/audit/HANDOFF4_AUDIT_REPORT.md`). Gate 4 (live browser) is **pending Josef's manual check** below.

## 2-minute ear test (local speakers)
1. `npx wrangler dev --config apps/worker/wrangler.jsonc --port 8787`, open `http://127.0.0.1:8787/?perf=1`.
2. Click once: ambience and music fade in (synth noise bed and drone when no R2 URL is set).
3. Press 1 / 2 / 3: ambience crossfades B1 hum, F1 office, F2 boardroom. Press V to cutaway: sound gets muffled.
4. Click HUD buttons: soft click each time, no pops.
5. Space (0.25x): pitch drops. Press M: silent; M again: back.
6. Move the Master slider, reload: the level stays.
7. DevTools: `__FRONTIER_DEBUG__.getAudioState()` shows `totalCuesPlayed >= 1`, no console errors.

## Deploy (Track A, see docs/deploy/CLOUDFLARE_PRODUCTION_RUNBOOK.md)
```bash
python3 tools/audio/bake_r2_audio.py && node tools/audio/upload_r2_audio.mjs
VITE_MEDIA_PUBLIC_BASE_URL=https://pub-<pub-id>.r2.dev pnpm --filter @frontier/web build && node scripts/deploy/preflight_check.mjs
cd apps/worker && npx wrangler deploy
```
