// ============================================================================
// FRONTIER AI LAB 3.0 — GPU QUALITY TIER DETECTOR (apps/web/src/shell/detectQualityTier.ts)
// Zero 3D library imports. Auto-selects LOW vs HIGH and honors localStorage override.
// ============================================================================

import {
  QUALITY_TIERS,
  type QualityTierConfig,
  type QualityTierId,
} from '@frontier/protocol';
import type { DetectedQualityResult } from './types.js';

export const QUALITY_STORAGE_KEY = 'frontier_quality_tier' as const;

interface WebGLDebugRendererInfoExt {
  readonly UNMASKED_RENDERER_WEBGL: number;
}

/**
 * Software rasterizers and integrated GPUs that must always default to LOW
 * (maxPixelRatio: 1.0, enableBloom: false, dynamicScaleMin: 0.85).
 */
const LOW_TIER_RENDERER_PATTERN =
  /\b(intel|iris|uhd|hd\s*graphics|mesa|llvmpipe|swiftshader|software|microsoft\s*basic\s*render|virgl|gdi\s*generic|mali|adreno|powervr)\b/i;

/**
 * Known discrete desktop GPUs and high-bandwidth Apple Silicon Pro/Max/Ultra GPUs
 * eligible for HIGH (maxPixelRatio: 1.5, 2048 shadows, bloom enabled).
 */
const HIGH_TIER_NVIDIA_PATTERN = /\b(geforce\s*rtx|nvidia\s*rtx|quadro\s*rtx|rtx\s*\d{3,4})\b/i;
const HIGH_TIER_AMD_PATTERN = /\b(radeon\s*rx\s*\d{3,4}|radeon\s*pro\s*w\d{3,4})\b/i;
const HIGH_TIER_APPLE_PATTERN = /\bapple\s*m([2-9]|\d{2,})\s*(pro|max|ultra)\b/i;

/**
 * Reads persisted manual override ('LOW' | 'HIGH') from localStorage if valid.
 */
export function readStoredQualityTier(): QualityTierId | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return null;
    }
    const raw = window.localStorage.getItem(QUALITY_STORAGE_KEY);
    if (raw === 'LOW' || raw === 'HIGH') {
      return raw;
    }
  } catch {
    // Ignore storage access errors in restricted privacy contexts.
  }
  return null;
}

/**
 * Persists user-selected quality tier override ('LOW' | 'HIGH') in localStorage.
 */
export function persistQualityTier(tier: QualityTierId): QualityTierConfig {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(QUALITY_STORAGE_KEY, tier);
    }
  } catch {
    // Ignore storage quota / privacy errors.
  }
  return QUALITY_TIERS[tier];
}

/**
 * Clears any stored manual quality tier override so AUTO hardware detection applies.
 */
export function clearStoredQualityTier(): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(QUALITY_STORAGE_KEY);
    }
  } catch {
    // Ignore storage privacy errors.
  }
}

/**
 * Pure renderer-string classifier:
 * - Intel / Iris / UHD / HD Graphics / Mesa / SwiftShader / unknown -> 'LOW'
 * - Discrete RTX / Radeon RX / Apple M2+ Pro/Max/Ultra -> 'HIGH'
 */
export function classifyRendererString(rendererString: string): QualityTierId {
  const normalized = rendererString.trim();
  if (normalized.length === 0) {
    return 'LOW';
  }
  if (LOW_TIER_RENDERER_PATTERN.test(normalized)) {
    return 'LOW';
  }
  if (
    HIGH_TIER_NVIDIA_PATTERN.test(normalized) ||
    HIGH_TIER_AMD_PATTERN.test(normalized) ||
    HIGH_TIER_APPLE_PATTERN.test(normalized)
  ) {
    return 'HIGH';
  }
  return 'LOW';
}

function extractRendererFromContext(
  gl: WebGLRenderingContext | WebGL2RenderingContext,
): string {
  try {
    const debugInfo = gl.getExtension(
      'WEBGL_debug_renderer_info',
    ) as WebGLDebugRendererInfoExt | null;
    if (debugInfo) {
      const unmasked = gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) as unknown;
      if (typeof unmasked === 'string' && unmasked.trim().length > 0) {
        return unmasked.trim();
      }
    }
    const basicRenderer = gl.getParameter(gl.RENDERER) as unknown;
    if (typeof basicRenderer === 'string') {
      return basicRenderer.trim();
    }
  } catch {
    // Context lost or parameter blocked.
  }
  return '';
}

/**
 * Probes an offscreen 1x1 WebGL context (without touching the main game canvas)
 * and releases the temporary context slot immediately.
 */
function probeOffscreenRendererString(): string {
  if (typeof document === 'undefined') {
    return '';
  }
  try {
    const probeCanvas = document.createElement('canvas');
    probeCanvas.width = 1;
    probeCanvas.height = 1;
    const gl =
      (probeCanvas.getContext('webgl2', {
        powerPreference: 'high-performance',
      }) as WebGL2RenderingContext | null) ??
      (probeCanvas.getContext('webgl', {
        powerPreference: 'high-performance',
      }) as WebGLRenderingContext | null);

    if (!gl) {
      return '';
    }
    const renderer = extractRendererFromContext(gl);
    const loseExt = gl.getExtension('WEBGL_lose_context');
    if (loseExt) {
      loseExt.loseContext();
    }
    return renderer;
  } catch {
    return '';
  }
}

/**
 * Inspects localStorage override first, then WebGL renderer info (from an existing
 * GL context, explicit renderer string, or temporary offscreen probe), returning
 * full tier detection details.
 */
export function detectQualityDetails(
  glOrRenderer?: WebGLRenderingContext | WebGL2RenderingContext | string | null,
): DetectedQualityResult {
  const override = readStoredQualityTier();
  if (override !== null) {
    return {
      tier: override,
      config: QUALITY_TIERS[override],
      source: 'override',
      rendererString: typeof glOrRenderer === 'string' ? glOrRenderer : 'localStorage override',
    };
  }

  let rendererString = '';
  if (typeof glOrRenderer === 'string') {
    rendererString = glOrRenderer.trim();
  } else if (glOrRenderer) {
    rendererString = extractRendererFromContext(glOrRenderer);
  } else {
    rendererString = probeOffscreenRendererString();
  }

  if (rendererString.length === 0) {
    return {
      tier: 'LOW',
      config: QUALITY_TIERS.LOW,
      source: 'fallback-low',
      rendererString: 'unknown',
    };
  }

  const tier = classifyRendererString(rendererString);
  return {
    tier,
    config: QUALITY_TIERS[tier],
    source: 'webgl-renderer',
    rendererString,
  };
}

/**
 * Convenience entry point returning the resolved QualityTierConfig ('LOW' | 'HIGH').
 */
export function detectQualityTier(
  glOrRenderer?: WebGLRenderingContext | WebGL2RenderingContext | string | null,
): QualityTierConfig {
  return detectQualityDetails(glOrRenderer).config;
}

/**
 * Classifies the underlying GPU hardware without consulting localStorage override.
 * Used when LocalDeviceSettings.graphics.preset is set to 'AUTO'.
 */
export function detectHardwareQualityTier(
  glOrRenderer?: WebGLRenderingContext | WebGL2RenderingContext | string | null,
): QualityTierId {
  let rendererString = '';
  if (typeof glOrRenderer === 'string') {
    rendererString = glOrRenderer.trim();
  } else if (glOrRenderer) {
    rendererString = extractRendererFromContext(glOrRenderer);
  } else {
    rendererString = probeOffscreenRendererString();
  }
  if (rendererString.length === 0) {
    return 'LOW';
  }
  return classifyRendererString(rendererString);
}
