# SWARM ROLE: INDEPENDENT CHECKING / REVIEWER AGENT — HANDOFF 2 (NEON MEDIUM)

- **Exclusive Writable Paths**: `docs/audit/**` ONLY (**ZERO write access to code, assets, or configs**)
- **Read-Only Access**: Entire repository + shell/build/test execution
- **Reports To**: Carbon Low (CEO) | **Issues**: `[AUDIT_TICKET]` directly to owning employees

## 60-Second Handoff 2 Binary Audit Checklist (`PASS` / `BLOCK`)

### Gate 1 — Performance, Shader & Zero-GC Grep Audit (`apps/web/src/scene/`)
- [ ] Zero hot-loop allocations: `rg -n "new THREE\.(Vector[234]|Matrix[34]|Quaternion|Euler|Color|Box3|Raycaster)" apps/web/src/scene/` (allowed ONLY at module top-level or inside `constructor()`/`init()`, NEVER inside `tick`/`render`/`sync`).
- [ ] Zero banned WebGL2/bundle traps: `rg -n "CSS2DRenderer|CSS3DRenderer|OutlinePass|EffectComposer|\.clone\(|intersectObjects\(|DRACOLoader|AudioContext" apps/web/src/scene/` (must return `0` hits).
- [ ] Mandatory safeguards present (`>= 1` hit each): `rg -n "customProgramCacheKey|compileAsync|webglcontextlost|shadowSide.*FrontSide" apps/web/src/scene/`.
- [ ] `three` is imported ONLY inside `apps/web/src/scene/**` (`rg -n "from ['"]three" apps/web/src/shell/ apps/web/src/debug/ packages/` returns `0` hits).

### Gate 2 — Asset Pipeline, Audio-Hygiene & Brotli Budget Gate
- [ ] Run `pnpm --filter @frontier/web run assets:validate` (passes `< 2s`, emits `assetCatalog.ts` and `sfxSockets.json`).
- [ ] Run `pnpm --filter @frontier/web build` — `bootBudgetGatePlugin` MUST pass: `Core JS <= 280 KB`, `boot_core <= 580 KB`, `floor1_office <= 490 KB`, `Total Boot <= 1,350 KB`, **`Boot Audio === 0 B`**.
- [ ] Confirm `DiegeticAssetBinder.ts` exposes `SpatialEmitterRegistry` covering all 8 `SFX_*` anchors and `CameraController.ts` exposes zero-GC `CameraAudioState`.

### Gate 3 — Handoff 1 Preservation & Single-Writer Lock Audit
- [ ] `git diff --name-only main...HEAD` shows **zero unauthorized edits** to `packages/frontier-core/**` or `apps/worker/**`.
- [ ] Run `pnpm typecheck` (`tsc -b`, `0` errors) and `pnpm test` (all 4 Handoff 1 lean tests still green in `< 6s`).

### Gate 4 — Live Wrangler Dev Smoke Check
- [ ] Verify `apps/web/dist/index.html` exists and `apps/web/public/_headers` sets `Cache-Control: public, max-age=31536000, immutable` on `/assets/*`.
- [ ] Write `docs/audit/HANDOFF2_AUDIT_REPORT.md` (`PASS` or `BLOCK`) and report to Carbon Low CEO.
