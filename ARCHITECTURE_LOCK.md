# FRONTIER AI LAB 3.0 — ARCHITECTURE LOCK (SWARM MODE · PHASE 1)

> **IMMUTABLE CONTRACT**: Single source of truth for **Gemini 4 Carbon (Low)** (**CEO / Top Dawg**), all **Gemini 4 Neon (Medium)** department employees, and the independent **Checking/Reviewer Agent** across Handoffs 1–4.

## 1. Locked Product & Technical Identity
- **Platform**: Zero-download Browser 3D Game hosted 100% on **Cloudflare** (Single Worker with Static Assets + **D1** SQLite for accounts/saves + **R2** for progressive GLB/audio streaming).
- **3D Engine**: Raw **Three.js (`THREE.WebGLRenderer`, WebGL2)** in TypeScript (guarantees 60 FPS on 2016 MacBook Pro and 120 FPS on RTX 3060 desktop; no R3F, Babylon, or WebGPU in Phase 1).
- **HUD Layer**: **Preact + `@preact/signals` + Tailwind v4 + CSS Custom Properties** overlaid on canvas (`tabIndex={-1}` + blur guard so HUD buttons never steal `Space`).
- **Visual Direction**: Cohesive **Medium-Poly Stylized 3D** (*MODULUS / Art of Rally* craft — beveled silhouettes, 16×16 dual-tone gradient swatches, vertex-baked cavity AO, sunlit directional shadows, 3-View Camera System: View 1 Sunlit Isometric, View 2 High-Contrast Warm, View 3 3-Floor Cutaway HQ).
- **Player Accessibility & Tone**: Plain-English normal gaming terms everywhere (`PLAIN_ENGLISH_GLOSSARY.md`). Compact **3–4 button anchored action cards** (never circular radial wheels, never intimidating ML jargon).
- **Auth & Save Model**: Instant Guest Play in IndexedDB → optional 1-click **Google OAuth** upgrade with a sliding **30-day** `HttpOnly; Secure; SameSite=Lax` cookie in D1 (refreshed only when `< 15 days` remain). Debounced cloud sync writes **1 single D1 row** (`saves` has zero secondary indexes) with monotonic `rev` optimistic locking (`409 Conflict` triggers a 2-button device picker).

## 2. Antigravity Swarm Mode: Communication & Single-Writer Protocol
We run in **SWARM MODE** — open peer-to-peer communication across departments, paired with **strict single-writer file locks** so nobody overwrites another department's files.

### Structured Swarm Message Tags
- `[CLARIFY]` — Ask another department how a field, threshold, or edge case behaves.
- `[HEADS_UP]` — Flag an upcoming Handoff 2–4 dependency early.
- `[PROPOSE_CONTRACT]` — Request a `packages/frontier-protocol` diff (sent to **Carbon Low CEO**; only the Protocol Steward writes it after CEO approval).
- `[ANCHOR_REQ]` — Request a new `HIT_` / `STATUS_` / `ANIM_` / `SOCKET_` / `SFX_` anchor in `asset-manifest.json` (CC Carbon Low CEO).
- `[READY_FOR_AUDIT]` — Ping the independent **Checking/Reviewer Agent** when a department's deliverable is ready.
- `[AUDIT_TICKET]` — Sent by the Checking/Reviewer Agent directly to the owning coder (`Severity: BLOCKER | WARN`, `File:Line`, `Rule`, `Exact Fix`; CCs Carbon Low CEO on `BLOCKER`).
- `[ESCALATE]` — **2-Turn Anti-Loop Rule**: If any peer thread isn't resolved in 2 back-and-forth messages, immediately escalate to **Carbon Low CEO** with a 2-line summary of the two options.

### Hard Ceiling Protection (Zero "Polite Scope Drift")
- Employees may freely negotiate *how* to fit inside budgets locally (Tier 1 peer optimization) or propose zero-sum trades through the Checker Agent (Tier 2).
- **Neither Neon Medium employees nor the Checker Agent may raise a frozen ceiling** (`> 0.15 ms/tick`, `> 64 KB` save, `> 12` badges, `> 1.35 MB` boot, `> 0 KB` boot audio). Only **Carbon Low CEO** can grant a variance after a 3-line Variance Brief.

## 3. Handoff 1 Swarm Team Roster (Strict Single-Writer File Locks)
| Role & Model | Exclusive Writable Paths | Read-Only Access | Core Responsibility |
| :--- | :--- | :--- | :--- |
| **CEO / Top Dawg** *(Carbon Low)* | `ARCHITECTURE_LOCK.md`, `pnpm-workspace.yaml`, root `package.json`, `tsconfig.base.json` | Entire repo | Sets direction, approves `[PROPOSE_CONTRACT]` & `[ESCALATE]`, coordinates handoff sign-off. Never writes feature code. |
| **Protocol / Contract Steward** *(Neon Medium)* | `packages/frontier-protocol/**` (`types.ts`, `asset-manifest.json`, `index.ts`), `PLAIN_ENGLISH_GLOSSARY.md` | `ARCHITECTURE_LOCK.md`, all `[PROPOSE_CONTRACT]` diffs | Applies CEO-approved contract/glossary updates, answers `[CLARIFY]` pings, broadcasts `[CONTRACT_LOCKED]`. |
| **Core Coder** *(Neon Medium)* | `packages/frontier-core/**` (`src/**`, `test/**`) | `@frontier/protocol`, `PLAIN_ENGLISH_GLOSSARY.md`, `ARCHITECTURE_LOCK.md` | Builds pure deterministic sim, intuition APIs, zero-GC TypedArray views, save migration, and Tests #1–#2. |
| **Cloudflare Coder** *(Neon Medium)* | `apps/worker/**` (`wrangler.jsonc`, `migrations/**`, `src/**`, `test/**`) | `@frontier/protocol`, `ARCHITECTURE_LOCK.md` | Builds Single Worker SPA+API, Google OAuth 30-day sliding D1 cookie, `rev` optimistic-lock saves, and Tests #3–#4. |
| **Checking / Reviewer Agent** *(Separate Independent Neon Medium)* | `docs/audit/**` (audit reports ONLY — **zero write access to code/config**) | Entire repo + test runner | Runs the 60-second Performance + Plain-English UX + 3D Manifest + Audio + Cloudflare audit + 4 lean tests; issues `[AUDIT_TICKET]` or `PASS` to Carbon CEO. |

## 4. Canonical Monorepo Tree & `tsconfig` Boundaries
```text
frontier-ai-lab/
├── ARCHITECTURE_LOCK.md
├── PLAIN_ENGLISH_GLOSSARY.md
├── pnpm-workspace.yaml
├── tsconfig.base.json
├── docs/audit/                   # Checking/Reviewer Agent reports only
├── packages/
│   ├── frontier-protocol/        # LEAF: Frozen TS contracts + versioned asset-manifest.json
│   └── frontier-core/            # PURE TS SIM: Deterministic tick, intuition APIs, save migration
└── apps/
    ├── worker/                   # SINGLE CLOUDFLARE WORKER: Static Assets + /api/auth/* + /api/saves/*
    └── web/                      # Handoffs 2–4: Vite + Three.js + Preact HUD + Web Audio
```

| Package | Allowed Workspace Imports | Strictly Banned Imports / Globals |
| :--- | :--- | :--- |
| `packages/frontier-protocol` | *(None — leaf package)* | `three`, DOM (`window`/`document`), Node `fs`, Cloudflare APIs |
| `packages/frontier-core` | `@frontier/protocol` | `three`, DOM, `AudioContext`, `fetch`, `Math.random()`, `Date.now()` |
| `apps/worker` | `@frontier/protocol` | `three`, DOM, `frontier-core` runtime loops (Worker = auth + `≤ 64 KB` save I/O only) |
| `apps/web` *(Handoffs 2–4)* | `@frontier/protocol`, `@frontier/core` | Direct mutation of `SimSnapshot` buffers; `three` inside `ui/` or `audio/` |

## 5. Mandatory "Forbidden Patterns" (Auto-Blocked by Checking Agent)
1. **Zero Hot-Loop Heap Allocations**: No `new Array/Map/Set/Object`, `new THREE.Vector3/Matrix4`, `.map/.filter/.reduce`, `Object.keys`, template strings, or `JSON.stringify` inside `stepFixed()` / `publishSnapshot()` / `renderFrame()`.
2. **Zero Non-Determinism in `frontier-core`**: No `Math.random()` or `Date.now()`; use seeded PRNG + integer `tick`.
3. **Zero KV Writes for Saves/Sessions**: D1 only; zero secondary indexes on `saves` (1 upsert = strictly 1 D1 row write).
4. **Zero Unhashed Session Tokens**: Always SHA-256 hash `(token + SESSION_PEPPER)` before D1 storage.
5. **Zero Hardcoded ML Jargon**: All player-facing labels/headlines/drivers must come from `PLAIN_ENGLISH_GLOSSARY.md` (`headline <= 42` chars, `driver label <= 32` chars, `oneLineWhy <= 85` chars).
6. **Zero Blocking Audio or Raw PCM Music**: `0 KB` audio in `tier: "boot"`; stream multi-minute music stems via `<audio>` + `MediaElementAudioSourceNode`.
7. **Zero Heavy WebGL2 Traps (Handoffs 2–4)**: Ban `CSS2DRenderer`, `EffectComposer`/`OutlinePass` on `LOW` tier, mesh `Raycaster`, per-entity `Material.clone()`, and raw `bpy.ops.mesh.primitive_cube_add()`.

## 6. Frozen Budgets, Shader & Asset Specs (Handoffs 2–4)
- **Brotli Caps (Updated Handoff 3 CEO Variance)**: Core JS `≤ 380 KB` (`389,120 B`); Boot 3D (`boot_core.glb` `≤ 580 KB`, `floor1_office.glb` `≤ 490 KB`); Blocking Audio `0 KB`; **Total Boot `≤ 1.50 MB` (`1,536,000 B`)** (`< 3s` TTP); All 3 Floors 3D `≤ 2.15 MB`; Tier 1 post-frame SFX `≤ 180 KB`; Save payload `≤ 64 KB`.
- **6-Prefix GLB Node Schema**: `GEO_*` (`MAT_PALETTE`, `MAT_EMISSIVE`, `MAT_GLASS`, `MAT_SCREEN`), `HIT_*` (+15–20% padded trackpad collider), `STATUS_*`, `ANIM_*`, `SOCKET_*` (includes `SOCKET_UI_TOP`), `SFX_*`.
- **`COLOR_0` RGBA**: `R` = Cavity AO, `G` = Edge Curvature, `B` = Vertical Gradient, `A` = GPU Motion ID (`0.00` static, `0.25` sway/fan, `0.50` staff bob/spin, `0.75` steam/hum).
- **`UV0` External Palettes (0 Embedded Textures)**: `T_Frontier_Palette_256.png` (`SRGBColorSpace`, 16×16 dual-tone gradients + `64×128` terminal strip) + `T_Frontier_Surface_256.png` (`NoColorSpace`, glTF 2.0 `G=Roughness, B=Metalness`).
- **Lean Test Cap**: 4 Handoff 1 suites + at most 1 lean Handoff 3 unit test (`apps/web/src/sync/SyncClient.test.ts` — 5 suites max total). Zero Playwright/DOM snapshot bloat.
