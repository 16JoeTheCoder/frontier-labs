# Decisions

## Handoff 4 (Phase 0, 2026-12-13)
- Base: branch `feat/handoff-4` from `main` @ ff55ecd (PR #3 merged).
- Media URL: worker has no `/api/config`, so the web app reads `import.meta.env.VITE_MEDIA_PUBLIC_BASE_URL ?? ''`. Empty = audio never fetches and uses the procedural synth (avoids the SPA fallback returning index.html for missing audio).
- Settings: SettingsDrawer already saves master, UI/hardware SFX and music sliders through `updateLocalSettings`; no SettingsDrawer edit needed. Ambience and crisis levels have no slider and keep their saved defaults. Mute (M key) is session-only, not saved.
- Spatial pan: the camera exposes no listener position, so pan = world X / 12 m clamped to ±0.45 and distance gain comes from zoom (0.3..1.0).
- Audio reads the scene's emitter registry through a three-free interface (`SpatialEmitterSource`) and never imports `scene/**`.
- Note: asset-manifest.json `budgets.coreJsMaxBrotliKB` is 280, the Handoff 4 spec says 380. The spec value is used for gates; the frozen manifest is left as is.
- Bus mapping from saved settings: sfx and ui both follow the "UI / hardware" slider; chatter follows ambience. `crisisAlerts` has no bus yet.
- Hiding the tab pauses audio only when the saved `muteOnUnfocus` setting is on (it defaults to on).
- Verifier preview: `wrangler dev` on port 8787 works locally with the placeholder D1 id; `vite preview` on 4173 is the fallback.

## Handoff 4 (Phase 4, 2026-12-13)
- Gate 4 (live browser check) is pending Josef's manual check: the cloud VM couldn't run a browser against localhost. Gates 1-3 passed with 0 blockers.
- Runbook fixed: pnpm instead of npm (npm can't install `workspace:*` deps), added the missing `SESSION_PEPPER` secret, and added a local smoke-test block that kills the whole wrangler process group (`setsid` + `kill -- -$PID`).
- The 4 pre-existing texture PNG changes are not in the commit. Built JS/HTML are identical with HEAD's PNGs. A copy of the modified PNGs is in the project folder at handoff4/texture-backup/.
- Not pushed. The branch is delivered as a git bundle; Josef pushes from his own clone.
