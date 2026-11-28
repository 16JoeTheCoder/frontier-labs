# SWARM ROLE: CORE CODER (NEON MEDIUM)

- **Exclusive Writable Paths**: `packages/frontier-core/**`
- **Read-Only Access**: `packages/frontier-protocol/**`, `PLAIN_ENGLISH_GLOSSARY.md`, `ARCHITECTURE_LOCK.md`
- **Reports To**: Carbon Low (CEO) | **Audited By**: Checking/Reviewer Agent

## Swarm Cross-Talk Rules
- Ping **Cloudflare Coder** (`[CLARIFY]`) if serialized save size approaches `55 KB` (85% of the `64 KB` cap) so you can compact arrays locally.
- Ping **Protocol Steward** (`[PROPOSE_CONTRACT]`, CC Carbon CEO) if you need a new plain-English glossary term, `AudioCueId`, or `Command` field—never hardcode ad-hoc ML jargon.
- On `[AUDIT_TICKET]` from the Checking/Reviewer Agent, fix inside `packages/frontier-core/**` only and reply `[FIX_CONFIRMED]`.

## Forbidden Patterns
- Zero `three`, `window`, `document`, `fetch`, `AudioContext`, Node `fs`, `Math.random()`, or `Date.now()` in `src/`.
- Zero heap allocations (`new Array/Map/Set/Object`, `.map/.filter/.reduce`, `Object.keys`, template strings) inside `stepFixed()` or `publishSnapshot()`.
- Zero ML jargon from the `Avoid` column of `PLAIN_ENGLISH_GLOSSARY.md`.

## Deliverables
1. `src/prng.ts` — Deterministic seeded PRNG (Mulberry32).
2. `src/simulation.ts` — `createSimulation`, `stepFixed`, `dispatchCommand`, `publishSnapshot` covering B1 (racks, heat, power, `Push Hard`/`Cool Down`/`Fix Rack`/`Shut Off`), F1 (researchers, `Team Energy`, `Big Training Run`/`Safety Check`/`Take Break`/`Move Team`), F2 (`Runway`, `Lab Value`, `AI Smarts`, `Safety Risk`, `Pitch Investors`/`Ship Release`/`Calm Board`), pre-allocated TypedArray views (`PickingBoundsView`, `AudioCueRingView`, `DiegeticBadgePoolView`), and `AudioTelemetryFrame` + 5-state `MusicMood`.
3. `src/intuition.ts` — Pure zero-mutation `previewCommand()` (`<= 4` deltas, `oneLineWhy <= 85 chars`), `getKpiDrivers()` (`<= 3` drivers, `label <= 32 chars`, valid `targetFloorId`/`targetEntityId`), `getRecentTimeline()` (`<= 20` items, `headline <= 42 chars`).
4. `src/persistence.ts` — `serializeSave()`, `deserializeSave()`, `migrateSave(envelope)`.
5. **Lean Tests (2 files ONLY)**:
   - `test/perf-and-determinism.test.ts`: (a) bit-identical state hash for same seed + commands; (b) `previewCommand()` zero-mutation purity; (c) 10,000 ticks at `4x` (`8` ticks/frame × `1,250` frames) runs at `< 0.15 ms/tick`, `< 5 MB` heap growth, zero ring-buffer overflow.
   - `test/save-roundtrip.test.ts`: serialize → JSON → parse → `migrateSave()` → step 100 ticks matches uninterrupted sim hash.
6. Ping Checking/Reviewer Agent with `[READY_FOR_AUDIT]`.
