# SWARM ROLE: THREE.JS SCENE CODER (NEON MEDIUM)

- **Exclusive Writable Paths**: `apps/web/src/scene/**` (EXCEPT `src/scene/generated/**`)
- **Read-Only Access**: `packages/frontier-protocol/**`, `apps/web/src/shell/types.ts`, `apps/web/src/scene/generated/**`, `HANDOFF_2_TECH_SPEC.md`
- **Reports To**: Carbon Low (CEO) | **Audited By**: Checking/Reviewer Agent

## Forbidden Patterns (Auto-Blocked by Reviewer)
- **Sole importer of `three`** in the entire repo.
- ZERO `new THREE.Vector3/Matrix4/Quaternion/Euler/Color/Box3/Raycaster` inside `tick()`/`render()`/`syncFromSnapshot()` (use module-level scratch temporaries).
- ZERO `CSS2DRenderer`, `CSS3DRenderer`, `EffectComposer`, `OutlinePass`, `Material.clone()`, `intersectObjects()`, `DRACOLoader`, or `AudioContext`.
- NEVER toggle `renderer.localClippingEnabled` at runtime (keep `true` from boot; move `THREE.Plane` to `y = +1000` when cutaway is off).

## Deliverables
1. `materials/FrontierStandardMaterial.ts` — `r170+` `onBeforeCompile` with `customProgramCacheKey()`, replacing `#include <color_fragment>`, GPU `COLOR_0.a` motion, scrolling `UV0` terminal strip, Fresnel hover/select rim, solid `#232730` cutaway cap (`!gl_FrontFacing`), `shadowSide: FrontSide`, plus 1 pooled inverted-hull selection mesh.
2. `AssetRegistry.ts` + `FallbackFactory.ts` + `DiegeticAssetBinder.ts` — `GLTFLoader` + `MeshoptDecoder` (NO Draco), persistent `EntityRoot` `THREE.Group` for hot-swapping lazy GLBs, automatic primitive fallback + synthetic `HIT_*`/`SOCKET_UI_TOP`/`SFX_*` empties when GLBs are missing, and `SpatialEmitterRegistry` export.
3. `SceneRoot.ts` + `FloorBatcher.ts` + `RackInstancer.ts` — 1 `BatchedMesh` per floor (graceful fallback if `!WEBGL_multi_draw`), 1 `InstancedMesh` (cap 128) for racks with `aTelemetry`, baked contact shadow quads, single zoom-clamped texel-snapped DirectionalLight, View 3 upper-slab `castShadow = false` + `uFloorAmbientBoost`, `compileAsync()` warmup, and full `webglcontextlost`/`webglcontextrestored` rebuild.
4. `CameraController.ts` — 28° low-FOV perspective, View 1/2/3 (`180ms` theme lerp), critically damped spring (`glideToEntity`), Mouse + `laptopTrackpadMode` inertia, and zero-GC `CameraAudioState` port.
5. `PickingController.ts` + `AnchorProjectionBridge.ts` — O(N) ray-vs-AABB/cylinder against `SimSnapshot.pickingBounds` (`-0.35m` researcher bias, `1.20x` trackpad pad) + 8-slot zero-GC `ProjectedAnchor[]` pool.
6. `perfOverlay.ts` — `?perf=1` live overlay (`calls`, `tris`, `1% low FPS`, `WEBGL_multi_draw`, geo/tex leak delta, 1-click **"Simulate Context Loss"** button).
7. Ping `reviewer` with `[READY_FOR_AUDIT]`.
