# Build log

## Handoff 4
- [Phase 0] Branch feat/handoff-4, BASE_SHA=ff55ecdb25c5fce511c54143829fac28080cc772.
- [Phase 0] Wrote apps/web/src/audio/types.ts (frozen contract). Added `apps/web/src/audio/**/*.test.ts` to root vitest.config.ts.
- [Phase 0] types.ts compiles standalone. Full `pnpm typecheck` / `pnpm test` not run yet: node_modules absent, `pnpm install` waits on Josef's OK.
- [Phase 0] Pre-existing unstaged changes to 4 texture PNGs (apps/web/{public,dist}/assets/textures) were in the working tree before this branch; leave them out of Handoff 4 commits unless Josef says otherwise.
- Next: Phase 2 wiring (main.ts, shell, debug hooks) after audio-engine builder finishes.
- [Phase 0] `pnpm install` on the shared rclone folder is too slow (timed out at 10 min). Verified instead in a local copy at /home/user/fl (tar copy without node_modules, install takes ~2 s). Removing the partial shared node_modules. Every thread should do the same: copy, install locally, run there, write source changes back to the shared folder.
- [Phase 0] Local results: `pnpm typecheck` 0 errors; `pnpm test` 20/20 (6 files, includes builder's AudioEngine.test.ts 5/5). frontier-core heap-growth check flaked once (5.02 MB vs 5 MB cap), passed on 4 reruns.
- [Phase 2] Wired audio: new apps/web/src/shell/audioWiring.ts (engine creation, gesture unlock kept until ctx 'running', delegated #hud-root click cue, visibilitychange, per-frame updateFrame + drainCueRing), main.ts hooks (KeyM mute, frame call, settings -> setVolumes, dispose on pagehide), shell/types.ts gains optional `getSpatialEmitterRegistry?()`.
- [Phase 2] ?perf=1 exposes window.__FRONTIER_DEBUG__.{unlockAudio, triggerAudioCue(id|name), toggleMute, getAudioState} (apps/web/src/debug/audioDebugHooks.ts).
- [Phase 2] typecheck 0 errors, tests 20/20, web build OK: JS 190.4 KB br (budget 380), total boot 312.2 KB (budget 1500), boot audio 0 B. dist rebuilt and copied back (old index-CPgC1tJM.js removed).
- [Phase 3] Verifier: Gates 1-3 PASS, 0 blockers. Gate 4 not run (no browser in VM) -> pending Josef's manual check.
- [Phase 4] Runbook fixes applied; wrote docs/handoff/HANDOFF_4_COMPLETE.md; committed on feat/handoff-4 (texture PNGs excluded); bundle at project folder handoff4/feat-handoff-4.bundle.
