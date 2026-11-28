# FRONTIER AI LAB 3.0 — HANDOFF 2 TECHNICAL SPECIFICATION

## 1. Frozen Handoff 2 Budgets & Coordinates
- **Floor Heights (`asset-manifest.json`)**: `floorHeightMeters = 3.2m` -> `B1 = 0.0m` (target `Y = 1.2m`), `F1 = 3.2m` (target `Y = 4.4m`), `F2 = 6.4m` (target `Y = 7.6m`), View 3 midpoint `Y = 4.2m`.
- **Wire Budgets (Brotli Quality 11)**:
  - `Core JS` (eager chunks): `<= 280 KB`
  - `boot_core.glb`: `<= 580 KB` | `floor1_office.glb`: `<= 490 KB` (`Boot 3D <= 1,070 KB`)
  - **Total Boot**: `<= 1,350 KB` | **Boot Audio**: `0 KB`
  - Lazy R2 bundles: `b1_vault.glb <= 480 KB`, `floor2_boardroom.glb <= 420 KB` (`All 3 Floors <= 1,970 KB`).
- **Mesh Compression**: `EXT_meshopt_compression` + `KHR_mesh_quantization` (`quantizePosition: 14, quantizeNormal: 10, quantizeTexcoord: 12, quantizeColor: 8`). **NO Draco, NO KTX2.**

## 2. Blender 4.2+ / 5.x Asset Pipeline (`tools/blender/` + `tools/assets/`)
1. **Deterministic Palettes (`tools/blender/generate_palettes.py`)**:
   - Pure Python stdlib PNG encoder (zero `pip` deps). Generates `apps/web/public/assets/textures/T_Frontier_Palette_256.png` (sRGB, 16×16 dual-tone gradient swatches with 1px clamped borders + bottom-right `64×128` animated terminal strip at `x: 192..255, y: 128..255`), `T_Frontier_Surface_256.png` (Linear glTF `G=Roughness, B=Metalness`), and `tools/blender/palette_coords.json`.
2. **Design Grammar (`tools/blender/frontier_kit.py`)**:
   - **Blender 4.2+/5.x API safety**: Never call `mesh.use_auto_smooth` or `mesh.vertex_colors`. Use `shade_smooth()` + `WeightedNormal(keep_sharp=True)` + `mesh.color_attributes.new("COLOR_0", type='FLOAT_COLOR', domain='CORNER')`.
   - **Banned-Raw-Cube Guard**: Every helper (`beveled_box`, `splayed_leg_set`, `recessed_vent_panel`, `cable_spline_tube`, `cantilever_slab`) stamps `obj["fk_validated"] = True`. `export_glb()` hard-fails if any `GEO_*` mesh lacks it.
   - **`COLOR_0` RGBA Baker (`bake_vertex_channels`)**: `R` = Cavity AO (concave dihedral + proximity), `G` = Convex Edge Curvature (`>25°`), `B` = Vertical Gradient (`0` floor -> `1` top), `A` = exact `motionId` from `asset-manifest.json` (`0.00 / 0.25 / 0.50 / 0.75`).
   - **`SOCKET_UI_TOP` Clamp**: Placed at `min(bbox_max_z + 0.18, 2.45m)` so View 3 cutaway cards never clip the slab above.
   - **Export Flags**: `bpy.ops.export_scene.gltf(..., export_format='GLB', export_yup=True, export_materials='PLACEHOLDER', export_vertex_color='ACTIVE', export_animations=True)` after `transform_apply(rotation=True, scale=True)`, `recalc_face_normals`, and bottom-center pivot `min_z == 0.0`.
3. **4 Bundle Builders + Graceful No-Blender Fallback**:
   - `build_boot_core.py`, `build_floor1_office.py`, `build_b1_vault.py`, `build_floor2_boardroom.py`.
   - If `blender` CLI is not installed on the machine, `assets:build` logs a `[WARN]` and exits `0` while `AssetRegistry.ts` hydrates clean 3D primitive silhouettes + synthetic `HIT_*`, `SOCKET_UI_TOP`, and `SFX_*` empties directly from `asset-manifest.json` so Vite + Three.js run immediately.
4. **Optimizer & 7-Check Validator (`tools/assets/build-and-validate.mjs`)**:
   - Runs `@gltf-transform` (`dedup -> prune -> quantize(14/10/12/8) -> meshopt`).
   - Enforces: (1) Whitelisted materials (`MAT_PALETTE`, `MAT_EMISSIVE`, `MAT_GLASS`, `MAT_SCREEN`) & 0 embedded textures; (2) 6-prefix node schema + manifest anchor parity; (3) `scale===[1,1,1]`, positive determinant, `|minY| < 0.005`; (4) `tris <= maxTris`; (5) `COLOR_0.R` variance `> 0.15` & `COLOR_0.A` within `±0.02` of `motionId`; (6) Exact Brotli caps (`580 / 490 / 480 / 420 KB`); (7) Emits `apps/web/src/scene/generated/assetCatalog.ts` and `apps/web/src/scene/generated/sfxSockets.json`.

## 3. Three.js WebGL2 Renderer (`apps/web/src/scene/`)
1. **`FrontierStandardMaterial.ts` (Three.js `r170+`)**:
   - Uses `customProgramCacheKey()` for at most **3 WebGL2 programs** (`static_prop`, `instanced_rack`, `cutaway_arch`).
   - Sets `vertexColors: true`, `shadowSide: THREE.FrontSide`, `clipShadows: isCutawayArch`, and **replaces `#include <color_fragment>`** (prevents Three.js from multiplying `COLOR_0.a` Motion ID into diffuse alpha!).
   - `#include <begin_vertex>`: GPU procedural motion from `COLOR_0.a` (`0.25` fan/plant spin/sway, `0.50` staff bob/typing bounce, `0.75` steam/heat wave) driven by `uTime + vPhase`.
   - `#include <map_fragment>`: Scrolls `UV0` bottom-right `64×128` terminal strip (`u >= 0.75 && v >= 0.5`) via `uTime`.
   - `#include <color_fragment>`: Warm Cavity AO (`mix(vec3(0.75,0.71,0.68), vec3(1.0), vFrontierMeta.r)`), floor grounding (`vFrontierMeta.b`), sunlit edge highlight (`vFrontierMeta.g`), and rack thermal glow (`aTelemetry.x`).
   - `#include <dithering_fragment>`: Post-tonemap solid `#232730` cutaway cap (`if (!gl_FrontFacing)`) + `uHoveredId`/`uSelectedId` Fresnel rim glow.
   - **Pooled Inverted-Hull Selection Outline**: 1 pre-allocated `THREE.Mesh` (`BackSide`, `0.025m` normal extrusion) swapped onto the active selection (`1` draw call).
2. **Instancing, Shadows & Cutaway**:
   - **1 `THREE.BatchedMesh` per floor** (`B1`, `F1`, `F2`) for dynamic props (`addInstance`/`deleteInstance`/`setMatrixAt`, `0 ms` rebuild).
   - **1 `THREE.InstancedMesh` (cap 128)** for B1 server racks with `aTelemetry` (`Float32Array(512)`) + `aEntityId` (`Float32Array(128)`).
   - **Baked contact shadow quads** (`64×64` multiply quad at `Y=+0.004m`, `castShadow=false`) merged at prop bases.
   - **Single DirectionalLight** (`PCFSoftShadowMap`, `1024²` `LOW` / `2048²` `HIGH`), zoom-clamped ortho frustum snapped to shadow texel increments.
   - **`renderer.localClippingEnabled = true` permanently from boot** (never toggle at runtime; park `THREE.Plane` at `y = +1000` when inactive). In View 3 Cutaway, disable `castShadow` on upper floor slabs and apply `uFloorAmbientBoost` so B1 stays bright without extra shadow-casting lights.
3. **Boot Sequence, `QualityTier` & Context-Loss Recovery**:
   - `detectQualityTier(gl)` defaults Intel/Iris/unknown iGPUs to `LOW` (`maxPixelRatio: 1.0`, `enableBloom: false`, dynamic scale floor `0.85` if rolling FPS `< 54` for 2s) and RTX/RX/M2-Pro+ to `HIGH` (`maxPixelRatio: 1.5`, `2048²` shadows).
   - **Strict Boot Order**: Load `<= 1.35 MB` boot pack -> `await renderer.compileAsync(scene, camera)` with 1 dummy rack/prop/cutaway slab -> render Frame 1 -> fire lazy floor fetches (`b1_vault`, `floor2_boardroom`) on `requestIdleCallback`.
   - **`webglcontextlost` / `webglcontextrestored`**: Prevent default, cancel `rAF`, dispose stale GPU buffers, recreate materials/meshes, re-run `compileAsync()`, re-hydrate from live `SimSnapshot`, resume `rAF`.

## 4. Camera, Spatial Picking, Audio Ports & Sandbox Shell
1. **`CameraController.ts`**:
   - **28° low-FOV perspective** (prevents orthographic 3-floor Escher flattening).
   - View 1 (`SunlitMediumPoly`): Yaw `45°`, Pitch `34°`, `D=26m` (`11–42m`). View 2 (`HighContrastWarm`): preserves camera, runs `180ms` cubic ease-out light + `uThemeBlend` lerp. View 3 (`3-Floor Cutaway`): Yaw `32°`, Pitch `20°`, `D=34m` (`18–48m`), all 3 floors visible.
   - Critically damped spring (`ζ=1.0, ω=10 rad/s`) for floor glides and `glideToEntity()`.
   - Mouse (`Middle` or `Right` drag pan, `Wheel` zoom, `4px` click deadzone, `exp(-10*dt)` inertia) vs. `laptopTrackpadMode` (two-finger pan, `ctrlKey` pinch zoom, `8px` click deadzone, `exp(-14*dt)` inertia, `{ passive: false }` wheel preventDefault).
   - Publishes zero-GC **`CameraAudioState`** (`activeFloor`, `floorBlendWeights: [b1, f1, f2]`, `zoomNormalized01`, `isCutawayView`, 90ms debounced `onFloorTransition`) for Handoff 4 Audio.
2. **`PickingController.ts` & `AnchorProjectionBridge.ts`**:
   - Pure O(N) ray-vs-AABB/cylinder against `SimSnapshot.pickingBounds` (zero mesh raycasting, 4 module-scoped scratch `Vector3`s). Applies `1.20x` trackpad forgiveness and `-0.35m` priority bias for `researcher` in front of racks.
   - Projects `SOCKET_UI_TOP` into a pre-allocated **8-slot `ProjectedAnchor[]`** (`entityId, floorId, x, y, visible, offscreenEdge`) with `36px` viewport clamping.
3. **`DiegeticAssetBinder.ts`**:
   - Mounts every entity inside a persistent `EntityRoot` `THREE.Group` so lazy GLB hot-swaps never break UI or Audio refs; indexes `HIT_*`, `STATUS_*`, `ANIM_*`, `SOCKET_*`, and exposes `SpatialEmitterRegistry` for all 8 `SFX_*` anchors.
4. **`SandboxDebugBar.ts` & `?perf=1` Overlay**:
   - Isolated `36px` vanilla DOM bottom-center pill (`V1/V2/V3`, `B1/F1/F2/ALL`, `0.25x/1x/4x`, `LOW/HIGH`, `Mouse/Trackpad`, hover pick probe) + `?perf=1` stress overlay (`calls <= 65`, `tris <= 180k`, `1% low >= 55`, `WEBGL_multi_draw`, geo/tex leak delta `0`, 1-click **"Simulate Context Loss"** button).
