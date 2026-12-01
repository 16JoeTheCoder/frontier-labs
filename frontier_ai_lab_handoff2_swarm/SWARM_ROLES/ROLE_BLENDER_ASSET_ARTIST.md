# SWARM ROLE: BLENDER & ASSET PIPELINE ARTIST (NEON MEDIUM)

- **Exclusive Writable Paths**: `tools/blender/**`, `tools/assets/**`, `apps/web/public/assets/textures/**`, `apps/web/public/assets/glb/**` (`boot_core.glb` & `floor1_office.glb` ONLY), `tools/blender/exports/lazy/**` (`b1_vault.glb` & `floor2_boardroom.glb`), `apps/web/src/scene/generated/**` (via codegen script ONLY)
- **Read-Only Access**: `ARCHITECTURE_LOCK.md`, `HANDOFF_2_TECH_SPEC.md`, `packages/frontier-protocol/src/asset-manifest.json`
- **Reports To**: Carbon Low (CEO) | **Audited By**: Checking/Reviewer Agent

## Mission & Cross-Talk
1. Run `python3 tools/blender/generate_palettes.py` to emit `T_Frontier_Palette_256.png`, `T_Frontier_Surface_256.png`, and `tools/blender/palette_coords.json`.
2. Build `tools/blender/frontier_kit.py` (Blender 4.2+/5.x safe: `FLOAT_COLOR`, `export_vertex_color='ACTIVE'`, `WeightedNormal`, banned-raw-cube `fk_validated` guard, `SOCKET_UI_TOP` clamped `<= 2.45m`) and the 4 bundle builders (`build_boot_core.py`, `build_floor1_office.py`, `build_b1_vault.py`, `build_floor2_boardroom.py`).
3. Build `tools/assets/build-and-validate.mjs` using `@gltf-transform/core` + `EXT_meshopt_compression` (`quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 12, quantizeColor: 8`) + all 7 validation checks + `assetCatalog.ts` and `sfxSockets.json` codegen.
4. **Graceful No-Blender Mode**: If `blender` CLI is absent on the host machine, ensure `assets:build` logs `[WARN]` cleanly and still generates `assetCatalog.ts` + `sfxSockets.json` from `asset-manifest.json` so `scene-coder` and `vite build` never fail.
5. **NEVER** drop `b1_vault.glb`, `floor2_boardroom.glb`, or any audio file into `apps/web/public/assets/glb/` (only `boot_core` `<= 580 KB` and `floor1_office` `<= 490 KB` live in `public/`).
6. Answer `[ANCHOR_REQ]` from `scene-coder` and send `[FALLBACK_SYNC]` if any hero bounding box changes. Ping `reviewer` with `[READY_FOR_AUDIT]`.
