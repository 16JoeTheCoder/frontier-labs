// ============================================================================
// FRONTIER AI LAB 3.0 — LOCAL DEVICE SETTINGS (apps/web/src/shell/localSettings.ts)
// Persisted strictly in browser localStorage under 'frontier_local_device_settings_v2'.
// NEVER stored in D1 / IndexedDB SaveEnvelope. Zero 3D library imports.
// ============================================================================

import {
  QUALITY_TIERS,
  type LocalDeviceSettings,
  type QualityTierId,
} from '@frontier/protocol';

export const LOCAL_SETTINGS_STORAGE_KEY = 'frontier_local_device_settings_v2' as const;

const MIN_UI_SCALE_PERCENT = 80;
const MAX_UI_SCALE_PERCENT = 140;

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function asBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function asPreset(value: unknown, fallback: 'AUTO' | 'LOW' | 'HIGH'): 'AUTO' | 'LOW' | 'HIGH' {
  if (value === 'AUTO' || value === 'LOW' || value === 'HIGH') {
    return value;
  }
  return fallback;
}

function asMaxDpr(value: unknown, fallback: 1.0 | 1.5): 1.0 | 1.5 {
  if (value === 1.0 || value === 1.5) {
    return value;
  }
  return fallback;
}

function asTargetFps(value: unknown, fallback: 60 | 120): 60 | 120 {
  if (value === 60 || value === 120) {
    return value;
  }
  return fallback;
}

function asUltrawideClamp(
  value: unknown,
  fallback: 'Clamp16By9' | 'EdgeAnchored',
): 'Clamp16By9' | 'EdgeAnchored' {
  if (value === 'Clamp16By9' || value === 'EdgeAnchored') {
    return value;
  }
  return fallback;
}

export function createDefaultLocalDeviceSettings(
  detectedTier: QualityTierId,
): LocalDeviceSettings {
  const tierCfg = QUALITY_TIERS[detectedTier];
  const isHigh = detectedTier === 'HIGH';
  return {
    schemaVersion: 2,
    graphics: {
      preset: 'AUTO',
      renderScale: 1.0,
      maxDpr: isHigh ? 1.5 : 1.0,
      targetFps: isHigh ? 120 : 60,
      shadowsEnabled: true,
      bloomEnabled: tierCfg.enableBloom,
    },
    display: {
      uiScalePercent: 100,
      ultrawideHudClamp: 'Clamp16By9',
    },
    audio: {
      master: 0.8,
      ambience: 0.7,
      uiHardwareSfx: 0.85,
      crisisAlerts: 0.9,
      music: 0.65,
      muteOnUnfocus: true,
    },
    inputDevice: {
      laptopTrackpadMode: false,
      trackpadNaturalScroll: true,
      edgePanEnabled: false,
    },
  };
}

export function mergeLocalDeviceSettings(
  current: LocalDeviceSettings,
  patch: Partial<LocalDeviceSettings>,
): LocalDeviceSettings {
  const gPatch = patch.graphics as Partial<LocalDeviceSettings['graphics']> | undefined;
  const dPatch = patch.display as Partial<LocalDeviceSettings['display']> | undefined;
  const aPatch = patch.audio as Partial<LocalDeviceSettings['audio']> | undefined;
  const iPatch = patch.inputDevice as Partial<LocalDeviceSettings['inputDevice']> | undefined;

  return {
    schemaVersion: 2,
    graphics: {
      preset: asPreset(gPatch?.preset, current.graphics.preset),
      renderScale: clampNumber(gPatch?.renderScale, 0.75, 1.0, current.graphics.renderScale),
      maxDpr: asMaxDpr(gPatch?.maxDpr, current.graphics.maxDpr),
      targetFps: asTargetFps(gPatch?.targetFps, current.graphics.targetFps),
      shadowsEnabled: asBoolean(gPatch?.shadowsEnabled, current.graphics.shadowsEnabled),
      bloomEnabled: asBoolean(gPatch?.bloomEnabled, current.graphics.bloomEnabled),
    },
    display: {
      uiScalePercent: Math.round(
        clampNumber(
          dPatch?.uiScalePercent,
          MIN_UI_SCALE_PERCENT,
          MAX_UI_SCALE_PERCENT,
          current.display.uiScalePercent,
        ),
      ),
      ultrawideHudClamp: asUltrawideClamp(
        dPatch?.ultrawideHudClamp,
        current.display.ultrawideHudClamp,
      ),
    },
    audio: {
      master: clampNumber(aPatch?.master, 0, 1, current.audio.master),
      ambience: clampNumber(aPatch?.ambience, 0, 1, current.audio.ambience),
      uiHardwareSfx: clampNumber(aPatch?.uiHardwareSfx, 0, 1, current.audio.uiHardwareSfx),
      crisisAlerts: clampNumber(aPatch?.crisisAlerts, 0, 1, current.audio.crisisAlerts),
      music: clampNumber(aPatch?.music, 0, 1, current.audio.music),
      muteOnUnfocus: asBoolean(aPatch?.muteOnUnfocus, current.audio.muteOnUnfocus),
    },
    inputDevice: {
      laptopTrackpadMode: asBoolean(
        iPatch?.laptopTrackpadMode,
        current.inputDevice.laptopTrackpadMode,
      ),
      trackpadNaturalScroll: asBoolean(
        iPatch?.trackpadNaturalScroll,
        current.inputDevice.trackpadNaturalScroll,
      ),
      edgePanEnabled: asBoolean(iPatch?.edgePanEnabled, current.inputDevice.edgePanEnabled),
    },
  };
}

export function loadLocalDeviceSettings(detectedTier: QualityTierId): LocalDeviceSettings {
  const defaults = createDefaultLocalDeviceSettings(detectedTier);
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return defaults;
    }
    const raw = window.localStorage.getItem(LOCAL_SETTINGS_STORAGE_KEY);
    if (!raw) {
      return defaults;
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) {
      return defaults;
    }
    return mergeLocalDeviceSettings(defaults, parsed as Partial<LocalDeviceSettings>);
  } catch {
    return defaults;
  }
}

export function saveLocalDeviceSettings(settings: LocalDeviceSettings): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(LOCAL_SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    }
  } catch {
    // Ignore storage quota or restricted privacy errors.
  }
}

export function resolveEffectiveQualityTier(
  settings: LocalDeviceSettings,
  hardwareTier: QualityTierId,
): QualityTierId {
  if (settings.graphics.preset === 'LOW' || settings.graphics.preset === 'HIGH') {
    return settings.graphics.preset;
  }
  return hardwareTier;
}

export function applyUiScaleToRoot(hudRoot: HTMLElement, uiScalePercent: number): void {
  const clamped = clampNumber(uiScalePercent, MIN_UI_SCALE_PERCENT, MAX_UI_SCALE_PERCENT, 100);
  hudRoot.style.setProperty('--ui-scale', String(clamped / 100));
}
