// ============================================================================
// Deterministic Seeded PRNG (Mulberry32)
// Pure integer math, zero heap allocations, cross-platform deterministic.
// ============================================================================

export interface PrngState {
  seed: number;
  state: number;
}

export function createPrng(seed: number): PrngState {
  const s = (seed >>> 0) || 1;
  return { seed: s, state: s };
}

/**
 * Advances Mulberry32 state in place and returns a 32-bit unsigned integer.
 * Zero allocations.
 */
export function nextUint32(prng: PrngState): number {
  let t = (prng.state + 0x6d2b79f5) | 0;
  prng.state = t;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0);
}

/**
 * Returns a deterministic float in [0, 1).
 * Zero allocations.
 */
export function nextFloat01(prng: PrngState): number {
  return nextUint32(prng) / 4294967296;
}

/**
 * Returns a deterministic integer in [minInclusive, maxInclusive].
 * Zero allocations.
 */
export function nextIntRange(
  prng: PrngState,
  minInclusive: number,
  maxInclusive: number,
): number {
  if (maxInclusive <= minInclusive) {
    return minInclusive;
  }
  const span = (maxInclusive - minInclusive + 1) >>> 0;
  return minInclusive + (nextUint32(prng) % span);
}
