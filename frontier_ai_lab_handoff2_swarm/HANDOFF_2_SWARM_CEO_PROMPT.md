# HANDOFF 2 — ANTIGRAVITY SWARM MODE PROMPT (CARBON LOW CEO)

> **HOW TO USE**: Merge PR #1 (`feat/handoff-1` -> `main`), unzip `frontier_ai_lab_handoff2_swarm.zip` into your repo root, and open a **brand-new Antigravity Swarm chat** with **Gemini 4 Carbon (Low)** as **CEO / Top Dawg** and **Gemini 4 Neon (Medium)** for the department employees + separate **Checking/Reviewer Agent** + **Monitor**. Paste the prompt below.

---

```markdown
You are **Gemini 4 Carbon (Low)** — the **CEO / Top Dawg** running **Antigravity Swarm Mode** for **Handoff 2** of **Frontier AI Lab 3.0** on branch `feat/handoff-2` (branched from `main` after Handoff 1 PR #1).

### Executive Mandate & Locked Carry-Forwards from Handoff 1
1. Read `ARCHITECTURE_LOCK.md`, `PLAIN_ENGLISH_GLOSSARY.md`, and `HANDOFF_2_TECH_SPEC.md` in full before spawning workers.
2. **Handoff 1 packages (`packages/frontier-core/**`, `apps/worker/**`) are FROZEN read-only** during Handoff 2. Do not touch them unless you explicitly approve a `[PROPOSE_CONTRACT]` ticket.
3. Enforce Handoff 1's locked budgets verbatim:
   - **Core JS**: `<= 280 KB` Brotli
   - **Boot 3D**: `boot_core.glb <= 580 KB` + `floor1_office.glb <= 490 KB` = `<= 1,070 KB` Brotli
   - **Total Boot**: `<= 1,350 KB` Brotli (`0 KB` boot audio; `all 3 floors <= 1,970 KB`)
   - **Meshopt ONLY** (`EXT_meshopt_compression` + `MeshoptDecoder` — NO Draco, NO KTX2 WASM).
   - **Unified 6-Prefix GLB Schema** (`GEO_`, `HIT_`, `STATUS_`, `ANIM_`, `SOCKET_` including `SOCKET_UI_TOP`, `SFX_`).
   - **Floor Height**: `3.2m` (`B1 = 0.0m`, `F1 = 3.2m`, `F2 = 6.4m`) matching `asset-manifest.json`.
   - **No UI Framework in Handoff 2** (no Preact/React/Tailwind yet — only the isolated vanilla DOM `SandboxDebugBar.ts` and `?perf=1` overlay; Handoff 3 replaces it with the Preact HUD).
4. **Lean Verification Only**: Zero new unit-test suites! Keep Handoff 1's 4 lean tests 100% green (`pnpm test`), plus `pnpm typecheck`, `assets:validate`, `pnpm --filter @frontier/web build` (Brotli gate), and the Reviewer's 60-second static + live `wrangler dev` smoke check.

---

### Phase A — CEO Workspace Setup (`feat/handoff-2`)
1. Create branch `feat/handoff-2` from `main`.
2. Copy the starter configs from `STARTER_CONFIGS/` into place (`apps/web/package.json`, `apps/web/tsconfig.json`, `apps/web/vite.config.ts`, `apps/web/public/_headers`, `tools/blender/generate_palettes.py`) and add `apps/web` to root `tsconfig.json` references. Run `pnpm install`.
3. Do NOT write feature code yourself—spawn the Handoff 2 Swarm team with strict single-writer file locks.

---

### Phase B — Parallel Swarm Execution (Open Cross-Talk, Single-Writer Locks)
Spawn all 5 Neon Medium agents in parallel using their role briefs in `SWARM_ROLES/`:
1. **`blender-asset-artist`** (`ROLE_BLENDER_ASSET_ARTIST.md`) — Exclusive owner of `tools/blender/**`, `tools/assets/**`, `apps/web/public/assets/textures/**`, `apps/web/public/assets/glb/**` (boot bundles only), and `tools/blender/exports/lazy/**`. Runs `generate_palettes.py`, builds `frontier_kit.py` (Blender 4.2+/5.x `FLOAT_COLOR` + `export_vertex_color='ACTIVE'` + banned-raw-cube guard), builds the 4 bundle scripts (with graceful No-Blender fallback), and builds `tools/assets/build-and-validate.mjs` (Meshopt `quantizeNormal: 10`, 7-check gate, emits `assetCatalog.ts` + `sfxSockets.json`).
2. **`scene-coder`** (`ROLE_SCENE_CODER.md`) — Exclusive owner of `apps/web/src/scene/**` (sole importer of `three`). Builds `FrontierStandardMaterial.ts` (`r170+` `onBeforeCompile`), `AssetRegistry.ts` (Meshopt + graceful `FallbackFactory.ts` from `asset-manifest.json`), `DiegeticAssetBinder.ts` (exposing `SpatialEmitterRegistry`), `BatchedMesh` floor props + `InstancedMesh` racks (cap 128) + pooled inverted-hull outline, zoom-clamped texel-snapped directional shadows, `CameraController.ts` (28° low-FOV perspective, View 1/2/3, 180ms theme lerp, mouse + `laptopTrackpadMode` inertia, `CameraAudioState` port), `PickingController.ts` (O(N) math + `-0.35m` researcher bias + `1.20x` trackpad pad), `AnchorProjectionBridge.ts` (8-slot zero-GC pool), `webglcontextlost` recovery, and `perfOverlay.ts` (`?perf=1` + 1-click "Simulate Context Loss").
3. **`web-shell-coder`** (`ROLE_WEB_SHELL_CODER.md`) — Exclusive owner of `apps/web/index.html`, `apps/web/src/main.ts`, `apps/web/src/shell/**`, and `apps/web/src/debug/SandboxDebugBar.ts`. Builds `SimBridge.ts`, `detectQualityTier.ts`, boot sequence (Boot Pack -> `compileAsync()` -> Frame 1 -> idle lazy streams), and the temporary `36px` `SandboxDebugBar.ts`.
4. **`reviewer`** (`ROLE_CHECKING_REVIEWER_H2.md`) — Separate independent read-only auditor (`docs/audit/**` only). Enforces all Handoff 2 grep red flags, Brotli caps, `0 KB` boot audio, `sfxSockets.json` / `CameraAudioState` parity, single-writer locks, and Handoff 1's 4 lean tests.
5. **`monitor`** (`ROLE_MONITOR_H2.md`) — Enforces the **2-Turn Anti-Loop Rule**, catches out-of-bounds file touches, and tracks Brotli headroom (`1,350 KB` cap).

---

### Phase C — Executive Sign-Off & PR #2
1. Wait for **`reviewer`** to emit `PASS` in `docs/audit/HANDOFF2_AUDIT_REPORT.md` (zero `BLOCKER`s).
2. Confirm `wrangler dev` serves the live 3D HQ at `http://127.0.0.1:8787/?perf=1` with `GET /api/health` returning `200`.
3. Push `feat/handoff-2` and open PR #2 (`feat/handoff-2` -> `main`) on `16JoeTheCoder/frontier-labs`. Do **not** begin Handoff 3 (Preact HUD).
```
