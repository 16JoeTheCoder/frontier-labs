// ============================================================================
// FRONTIER AI LAB 3.0 — SPLIT SETTINGS DRAWER
// Section 1: Account Preferences (Synced to Cloud -> CloudSettings)
// Section 2: This Device Only (Saved Locally -> LocalDeviceSettings)
// ============================================================================

import type {
  CloudSettings,
  ColorblindPreset,
  LocalDeviceSettings,
  ThemeMode,
} from '@frontier/protocol';
import { blurTarget } from './format.js';
import { CloseIcon } from './icons.js';

export interface SettingsDrawerProps {
  readonly isOpen: boolean;
  readonly cloudSettings: CloudSettings | null;
  readonly localSettings: LocalDeviceSettings;
  readonly onUpdateCloudSettings?: (patch: Partial<CloudSettings>) => void;
  readonly onUpdateLocalSettings: (patch: Partial<LocalDeviceSettings>) => void;
  readonly onClose: () => void;
}

const COLORBLIND_OPTIONS: readonly ColorblindPreset[] = [
  'None',
  'Deuteranopia',
  'Protanopia',
  'Tritanopia',
];

const GRAPHICS_PRESETS: readonly ('AUTO' | 'LOW' | 'HIGH')[] = ['AUTO', 'LOW', 'HIGH'];
const DPR_OPTIONS: readonly (1.0 | 1.5)[] = [1.0, 1.5];

export function SettingsDrawer({
  isOpen,
  cloudSettings,
  localSettings,
  onUpdateCloudSettings,
  onUpdateLocalSettings,
  onClose,
}: SettingsDrawerProps) {
  if (!isOpen) {
    return null;
  }

  const setTheme = (visualTheme: ThemeMode) => {
    if (!cloudSettings || !onUpdateCloudSettings) return;
    onUpdateCloudSettings({
      theme: {
        ...cloudSettings.theme,
        visualTheme,
      },
    });
  };

  const setAccessibility = (patch: Partial<CloudSettings['accessibility']>) => {
    if (!cloudSettings || !onUpdateCloudSettings) return;
    onUpdateCloudSettings({
      accessibility: {
        ...cloudSettings.accessibility,
        ...patch,
      },
    });
  };

  const setGraphics = (patch: Partial<LocalDeviceSettings['graphics']>) => {
    onUpdateLocalSettings({
      graphics: {
        ...localSettings.graphics,
        ...patch,
      },
    });
  };

  const setDisplay = (patch: Partial<LocalDeviceSettings['display']>) => {
    onUpdateLocalSettings({
      display: {
        ...localSettings.display,
        ...patch,
      },
    });
  };

  const setAudio = (patch: Partial<LocalDeviceSettings['audio']>) => {
    onUpdateLocalSettings({
      audio: {
        ...localSettings.audio,
        ...patch,
      },
    });
  };

  const setInputDevice = (patch: Partial<LocalDeviceSettings['inputDevice']>) => {
    onUpdateLocalSettings({
      inputDevice: {
        ...localSettings.inputDevice,
        ...patch,
      },
    });
  };

  return (
    <div
      className="fl-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Lab Settings"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="fl-drawer">
        <div className="fl-modal-head">
          <h2 className="fl-modal-title">Settings</h2>
          <button
            type="button"
            tabIndex={-1}
            className="fl-btn fl-btn-icon"
            aria-label="Close Settings"
            onClick={(e) => {
              blurTarget(e);
              onClose();
            }}
          >
            <CloseIcon size={15} />
          </button>
        </div>

        {/* Section 1: Account Preferences (Synced to Cloud) */}
        <section className="fl-setting-section" aria-label="Account Preferences">
          <span className="fl-setting-badge">Synced to Cloud</span>
          <h3 className="fl-section-title" style={{ marginTop: 0 }}>
            Account Preferences
          </h3>

          {cloudSettings && onUpdateCloudSettings ? (
            <>
              <div className="fl-setting-row">
                <div>
                  <div className="fl-setting-label">Visual Theme</div>
                  <div className="fl-setting-sub">Sunlit daylight or warm high contrast</div>
                </div>
                <div className="fl-seg-group">
                  <button
                    type="button"
                    tabIndex={-1}
                    className={`fl-btn ${
                      cloudSettings.theme.visualTheme === 'SunlitMediumPoly'
                        ? 'fl-btn-active'
                        : ''
                    }`}
                    onClick={(e) => {
                      blurTarget(e);
                      setTheme('SunlitMediumPoly');
                    }}
                  >
                    Sunlit
                  </button>
                  <button
                    type="button"
                    tabIndex={-1}
                    className={`fl-btn ${
                      cloudSettings.theme.visualTheme === 'HighContrastWarm'
                        ? 'fl-btn-active'
                        : ''
                    }`}
                    onClick={(e) => {
                      blurTarget(e);
                      setTheme('HighContrastWarm');
                    }}
                  >
                    Warm Contrast
                  </button>
                </div>
              </div>

              <div className="fl-setting-row">
                <div>
                  <div className="fl-setting-label">Colorblind Preset</div>
                  <div className="fl-setting-sub">Adjusts status colors across the HUD</div>
                </div>
                <select
                  className="fl-select"
                  value={cloudSettings.accessibility.colorblindPreset}
                  onChange={(e) => {
                    const val = e.currentTarget.value as ColorblindPreset;
                    setAccessibility({ colorblindPreset: val });
                    blurTarget(e);
                  }}
                >
                  {COLORBLIND_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>

              <div className="fl-setting-row">
                <div>
                  <div className="fl-setting-label">Pair Status Icons</div>
                  <div className="fl-setting-sub">Always show icons beside status colors</div>
                </div>
                <button
                  type="button"
                  tabIndex={-1}
                  className={`fl-btn ${
                    cloudSettings.accessibility.alwaysPairStatusIcons ? 'fl-btn-active' : ''
                  }`}
                  onClick={(e) => {
                    blurTarget(e);
                    setAccessibility({
                      alwaysPairStatusIcons: !cloudSettings.accessibility.alwaysPairStatusIcons,
                    });
                  }}
                >
                  {cloudSettings.accessibility.alwaysPairStatusIcons ? 'On' : 'Off'}
                </button>
              </div>

              <div className="fl-setting-row">
                <div>
                  <div className="fl-setting-label">Reduced Screen Shake</div>
                  <div className="fl-setting-sub">Softens camera and alert motion</div>
                </div>
                <button
                  type="button"
                  tabIndex={-1}
                  className={`fl-btn ${
                    cloudSettings.accessibility.reducedScreenShake ? 'fl-btn-active' : ''
                  }`}
                  onClick={(e) => {
                    blurTarget(e);
                    setAccessibility({
                      reducedScreenShake: !cloudSettings.accessibility.reducedScreenShake,
                    });
                  }}
                >
                  {cloudSettings.accessibility.reducedScreenShake ? 'On' : 'Off'}
                </button>
              </div>

              <div className="fl-setting-row">
                <div>
                  <div className="fl-setting-label">Auto Slow-Mo on Crisis</div>
                  <div className="fl-setting-sub">Slows time when a major alert hits</div>
                </div>
                <button
                  type="button"
                  tabIndex={-1}
                  className={`fl-btn ${
                    cloudSettings.accessibility.autoSlowMoOnTier1Crisis ? 'fl-btn-active' : ''
                  }`}
                  onClick={(e) => {
                    blurTarget(e);
                    setAccessibility({
                      autoSlowMoOnTier1Crisis:
                        !cloudSettings.accessibility.autoSlowMoOnTier1Crisis,
                    });
                  }}
                >
                  {cloudSettings.accessibility.autoSlowMoOnTier1Crisis ? 'On' : 'Off'}
                </button>
              </div>
            </>
          ) : (
            <div className="fl-setting-sub">Account preferences unavailable in this view.</div>
          )}
        </section>

        {/* Section 2: This Device Only (Saved Locally) */}
        <section className="fl-setting-section" aria-label="This Device Only">
          <span className="fl-setting-badge">Saved Locally</span>
          <h3 className="fl-section-title" style={{ marginTop: 0 }}>
            This Device Only
          </h3>

          <div className="fl-setting-row">
            <div>
              <div className="fl-setting-label">Graphics Quality</div>
              <div className="fl-setting-sub">Auto detects your device performance</div>
            </div>
            <div className="fl-seg-group">
              {GRAPHICS_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  tabIndex={-1}
                  className={`fl-btn ${
                    localSettings.graphics.preset === preset ? 'fl-btn-active' : ''
                  }`}
                  onClick={(e) => {
                    blurTarget(e);
                    setGraphics({ preset });
                  }}
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>

          <div className="fl-setting-row">
            <div>
              <div className="fl-setting-label">Max Sharpness</div>
              <div className="fl-setting-sub">Higher looks crisper, 1.0x saves battery</div>
            </div>
            <div className="fl-seg-group">
              {DPR_OPTIONS.map((dpr) => (
                <button
                  key={dpr}
                  type="button"
                  tabIndex={-1}
                  className={`fl-btn ${
                    localSettings.graphics.maxDpr === dpr ? 'fl-btn-active' : ''
                  }`}
                  onClick={(e) => {
                    blurTarget(e);
                    setGraphics({ maxDpr: dpr });
                  }}
                >
                  {dpr.toFixed(1)}x
                </button>
              ))}
            </div>
          </div>

          <div className="fl-setting-row">
            <div>
              <div className="fl-setting-label">Shadows</div>
              <div className="fl-setting-sub">Turn off on older laptops for higher FPS</div>
            </div>
            <button
              type="button"
              tabIndex={-1}
              className={`fl-btn ${localSettings.graphics.shadowsEnabled ? 'fl-btn-active' : ''}`}
              onClick={(e) => {
                blurTarget(e);
                setGraphics({ shadowsEnabled: !localSettings.graphics.shadowsEnabled });
              }}
            >
              {localSettings.graphics.shadowsEnabled ? 'On' : 'Off'}
            </button>
          </div>

          <div className="fl-setting-row">
            <div>
              <div className="fl-setting-label">UI Scale</div>
              <div className="fl-setting-sub">Resize HUD text and buttons (80%–140%)</div>
            </div>
            <div className="fl-range-wrap">
              <input
                type="range"
                className="fl-range"
                min={80}
                max={140}
                step={5}
                value={localSettings.display.uiScalePercent}
                onInput={(e) => {
                  const pct = Number(e.currentTarget.value);
                  setDisplay({ uiScalePercent: pct });
                }}
                onChange={(e) => blurTarget(e)}
              />
              <span className="fl-range-val">{localSettings.display.uiScalePercent}%</span>
            </div>
          </div>

          <div className="fl-setting-row">
            <div className="fl-setting-label">Master Volume</div>
            <div className="fl-range-wrap">
              <input
                type="range"
                className="fl-range"
                min={0}
                max={100}
                step={5}
                value={Math.round(localSettings.audio.master * 100)}
                onInput={(e) => {
                  setAudio({ master: Number(e.currentTarget.value) / 100 });
                }}
                onChange={(e) => blurTarget(e)}
              />
              <span className="fl-range-val">
                {Math.round(localSettings.audio.master * 100)}%
              </span>
            </div>
          </div>

          <div className="fl-setting-row">
            <div className="fl-setting-label">Effects Volume</div>
            <div className="fl-range-wrap">
              <input
                type="range"
                className="fl-range"
                min={0}
                max={100}
                step={5}
                value={Math.round(localSettings.audio.uiHardwareSfx * 100)}
                onInput={(e) => {
                  setAudio({ uiHardwareSfx: Number(e.currentTarget.value) / 100 });
                }}
                onChange={(e) => blurTarget(e)}
              />
              <span className="fl-range-val">
                {Math.round(localSettings.audio.uiHardwareSfx * 100)}%
              </span>
            </div>
          </div>

          <div className="fl-setting-row">
            <div className="fl-setting-label">Music Volume</div>
            <div className="fl-range-wrap">
              <input
                type="range"
                className="fl-range"
                min={0}
                max={100}
                step={5}
                value={Math.round(localSettings.audio.music * 100)}
                onInput={(e) => {
                  setAudio({ music: Number(e.currentTarget.value) / 100 });
                }}
                onChange={(e) => blurTarget(e)}
              />
              <span className="fl-range-val">
                {Math.round(localSettings.audio.music * 100)}%
              </span>
            </div>
          </div>

          <div className="fl-setting-row">
            <div>
              <div className="fl-setting-label">Trackpad Mode</div>
              <div className="fl-setting-sub">Two-finger pan & pinch for laptops</div>
            </div>
            <button
              type="button"
              tabIndex={-1}
              className={`fl-btn ${
                localSettings.inputDevice.laptopTrackpadMode ? 'fl-btn-active' : ''
              }`}
              onClick={(e) => {
                blurTarget(e);
                setInputDevice({
                  laptopTrackpadMode: !localSettings.inputDevice.laptopTrackpadMode,
                });
              }}
            >
              {localSettings.inputDevice.laptopTrackpadMode ? 'On' : 'Off'}
            </button>
          </div>

          <div className="fl-setting-row">
            <div>
              <div className="fl-setting-label">Natural Scroll</div>
              <div className="fl-setting-sub">Invert scroll zoom direction</div>
            </div>
            <button
              type="button"
              tabIndex={-1}
              className={`fl-btn ${
                localSettings.inputDevice.trackpadNaturalScroll ? 'fl-btn-active' : ''
              }`}
              onClick={(e) => {
                blurTarget(e);
                setInputDevice({
                  trackpadNaturalScroll: !localSettings.inputDevice.trackpadNaturalScroll,
                });
              }}
            >
              {localSettings.inputDevice.trackpadNaturalScroll ? 'Natural' : 'Classic'}
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
