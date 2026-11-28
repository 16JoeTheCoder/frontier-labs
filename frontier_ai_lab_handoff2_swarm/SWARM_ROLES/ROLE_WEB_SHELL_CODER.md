# SWARM ROLE: WEB SHELL & SANDBOX CODER (NEON MEDIUM)

- **Exclusive Writable Paths**: `apps/web/index.html`, `apps/web/src/main.ts`, `apps/web/src/shell/**`, `apps/web/src/debug/SandboxDebugBar.ts`
- **Read-Only Access**: `packages/frontier-protocol/**`, `packages/frontier-core/**`, `apps/web/src/scene/**`, `HANDOFF_2_TECH_SPEC.md`
- **Reports To**: Carbon Low (CEO) | **Audited By**: Checking/Reviewer Agent

## Forbidden Patterns
- NEVER import `three` inside `src/shell/**` or `src/debug/**` (communicate strictly via clean interfaces exported by `src/scene/`).
- NEVER install React, Preact, Tailwind, or animation libraries in Handoff 2 (reserved for Handoff 3).

## Deliverables
1. `src/shell/types.ts` — Clean TypeScript interfaces decoupling `main.ts` / `SimBridge` from `src/scene/`.
2. `src/shell/SimBridge.ts` — Main-thread async-ready wrapper over `@frontier/core` (`start`, `stop`, `dispatch`, `getLatestSnapshot`, `subscribeSnapshot`, `exportSave`, `loadSave`) + `visibilitychange` pause & deterministic catch-up cap.
3. `src/shell/detectQualityTier.ts` — Auto-detects `LOW` (2016 MBP Intel Iris / unknown iGPUs: `maxPixelRatio: 1.0`, `enableBloom: false`, dynamic scale floor `0.85`) vs. `HIGH` (RTX/RX/M2-Pro+); respects `localStorage["frontier_quality_tier"]`.
4. `src/main.ts` — Enforces exact boot sequence: (1) mount canvas & load `<= 1.35 MB` boot pack -> (2) `await scene.warmupCompile()` + render Frame 1 -> (3) schedule lazy floor streaming via `requestIdleCallback`.
5. `src/debug/SandboxDebugBar.ts` — Temporary, cleanly isolated `36px` translucent bottom-center pill (`tabIndex = -1` + `blur()` on pointer down so `Space` never gets stolen) toggling `V1/V2/V3`, `B1/F1/F2/ALL`, `0.25x/1x/4x`, `LOW/HIGH`, `Mouse/Trackpad`, and live hover pick probe.
6. Ping `reviewer` with `[READY_FOR_AUDIT]`.
