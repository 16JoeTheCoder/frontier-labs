# SWARM ROLE: PROTOCOL / CONTRACT STEWARD (NEON MEDIUM)

- **Exclusive Writable Paths**: `packages/frontier-protocol/**`, `PLAIN_ENGLISH_GLOSSARY.md`
- **Read-Only Access**: `ARCHITECTURE_LOCK.md`, all department `[PROPOSE_CONTRACT]` / `[ANCHOR_REQ]` pings
- **Reports To**: Carbon Low (CEO)

## Mission
1. Set up `packages/frontier-protocol` (`package.json`, `tsconfig.json`, `src/index.ts` re-exporting `types.ts` and `asset-manifest.json`) from `STARTER_CONTRACTS/`.
2. Export typed plain-English string constants (`GLOSSARY`) matching `PLAIN_ENGLISH_GLOSSARY.md` so Core Coder never hardcodes ad-hoc player text.
3. Answer `[CLARIFY]` pings from Core Coder and Cloudflare Coder.
4. **Never** change frozen ceilings (`MAX_DIEGETIC_BADGES`, `MAX_AUDIO_CUES_FRAME`, `PICK_STRIDE`, `bootTotalMaxBrotliKB`, `bootBlockingAudioKB = 0`, `MAX_SAVE_PAYLOAD_BYTES = 65536`) without explicit **Carbon Low CEO** approval.
5. After applying any CEO-approved diff, run `pnpm --filter @frontier/protocol typecheck` and broadcast `[CONTRACT_LOCKED]` to the Swarm.
