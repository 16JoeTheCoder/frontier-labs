// ============================================================================
// FRONTIER AI LAB 3.0 — SANDBOX DEBUG BAR (apps/web/src/debug/SandboxDebugBar.ts)
// Temporary isolated 36px translucent bottom-center vanilla DOM pill.
// Every button sets tabIndex = -1 and blurs on pointerdown/click so Space never triggers UI.
// Zero 3D library imports, zero banned jargon.
// ============================================================================

import { GLOSSARY, type QualityTierId } from '@frontier/protocol';
import type { SimSpeed } from '@frontier/core';
import type {
  CameraViewMode,
  FloorFocusMode,
  InputDeviceMode,
  PickProbeInfo,
} from '../shell/types.js';

export type DebugSimSpeedOption = 0.25 | 1 | 4;

export interface SandboxDebugBarState {
  viewMode: CameraViewMode;
  floorFocus: FloorFocusMode;
  simSpeed: SimSpeed;
  qualityTier: QualityTierId;
  inputMode: InputDeviceMode;
}

export interface SandboxDebugBarCallbacks {
  onSelectView: (mode: CameraViewMode) => void;
  onSelectFloor: (focus: FloorFocusMode) => void;
  onSelectSpeed: (speed: DebugSimSpeedOption) => void;
  onSelectQuality: (tier: QualityTierId) => void;
  onSelectInputMode: (mode: InputDeviceMode) => void;
}

const STYLE_ELEMENT_ID = 'frontier-sandbox-debug-bar-styles';

const BAR_CSS = `
.frontier-debug-pill {
  position: fixed;
  left: 50%;
  bottom: 12px;
  transform: translateX(-50%);
  height: 36px;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 10px;
  border-radius: 999px;
  background: rgba(18, 22, 30, 0.84);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  border: 1px solid rgba(255, 255, 255, 0.14);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.36);
  color: #e6ebf5;
  font: 500 11px/1 system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
  z-index: 40;
  user-select: none;
  -webkit-user-select: none;
  max-width: calc(100vw - 16px);
  overflow-x: auto;
  scrollbar-width: none;
}
.frontier-debug-pill::-webkit-scrollbar {
  display: none;
}
.frontier-debug-group {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.05);
  flex-shrink: 0;
}
.frontier-debug-sep {
  width: 1px;
  height: 16px;
  background: rgba(255, 255, 255, 0.12);
  flex-shrink: 0;
}
.frontier-debug-btn {
  appearance: none;
  border: none;
  margin: 0;
  height: 24px;
  padding: 0 7px;
  border-radius: 999px;
  background: transparent;
  color: #aeb8cc;
  font: 600 11px/24px system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
  letter-spacing: 0.01em;
  cursor: pointer;
  transition: background-color 110ms ease, color 110ms ease;
  white-space: nowrap;
  outline: none;
}
.frontier-debug-btn:hover {
  background: rgba(255, 255, 255, 0.1);
  color: #ffffff;
}
.frontier-debug-btn[data-active="true"] {
  background: #f0b35a;
  color: #141820;
}
.frontier-debug-probe {
  display: inline-flex;
  align-items: center;
  padding: 0 6px;
  min-width: 150px;
  max-width: 260px;
  color: #d5deef;
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  flex-shrink: 1;
}
.frontier-debug-probe[data-idle="true"] {
  color: #8b96ad;
}
`;

function ensureStylesMounted(): void {
  if (typeof document === 'undefined') {
    return;
  }
  if (document.getElementById(STYLE_ELEMENT_ID)) {
    return;
  }
  const styleEl = document.createElement('style');
  styleEl.id = STYLE_ELEMENT_ID;
  styleEl.textContent = BAR_CSS;
  document.head.appendChild(styleEl);
}

export class SandboxDebugBar {
  private readonly rootEl: HTMLDivElement;
  private readonly probeEl: HTMLSpanElement;

  private readonly viewButtons = new Map<CameraViewMode, HTMLButtonElement>();
  private readonly floorButtons = new Map<FloorFocusMode, HTMLButtonElement>();
  private readonly speedButtons = new Map<DebugSimSpeedOption, HTMLButtonElement>();
  private readonly qualityButtons = new Map<QualityTierId, HTMLButtonElement>();
  private readonly inputButtons = new Map<InputDeviceMode, HTMLButtonElement>();

  private lastProbeText = '';
  private lastProbeIdle = true;

  public constructor(
    mountParent: HTMLElement,
    initialState: SandboxDebugBarState,
    private readonly callbacks: SandboxDebugBarCallbacks,
  ) {
    ensureStylesMounted();

    this.rootEl = document.createElement('div');
    this.rootEl.className = 'frontier-debug-pill';
    this.rootEl.setAttribute('role', 'toolbar');
    this.rootEl.setAttribute('aria-label', 'Lab Sandbox Controls');

    // 1. Camera Views: V1 | V2 | V3
    const viewGroup = this.createGroup();
    const viewOptions: readonly { id: CameraViewMode; label: string; hint: string }[] = [
      { id: 'V1', label: 'V1', hint: 'Sunlit Isometric View (Key V)' },
      { id: 'V2', label: 'V2', hint: 'Warm Contrast View (Key V)' },
      { id: 'V3', label: 'V3', hint: '3-Floor Cutaway View (Key V)' },
    ];
    for (let i = 0; i < viewOptions.length; i++) {
      const opt = viewOptions[i];
      if (!opt) continue;
      const btn = this.createSafeButton(opt.label, opt.hint, () => {
        this.callbacks.onSelectView(opt.id);
      });
      this.viewButtons.set(opt.id, btn);
      viewGroup.appendChild(btn);
    }
    this.rootEl.appendChild(viewGroup);

    // 2. Floor Focus: B1 | F1 | F2 | ALL
    const floorGroup = this.createGroup();
    const floorOptions: readonly { id: FloorFocusMode; label: string; hint: string }[] = [
      { id: 'B1', label: 'B1', hint: `${GLOSSARY.floors.B1.label} (Key 1)` },
      { id: 'F1', label: 'F1', hint: `${GLOSSARY.floors.F1.label} (Key 2)` },
      { id: 'F2', label: 'F2', hint: `${GLOSSARY.floors.F2.label} (Key 3)` },
      { id: 'ALL', label: 'ALL', hint: 'Show All 3 Lab Floors' },
    ];
    for (let i = 0; i < floorOptions.length; i++) {
      const opt = floorOptions[i];
      if (!opt) continue;
      const btn = this.createSafeButton(opt.label, opt.hint, () => {
        this.callbacks.onSelectFloor(opt.id);
      });
      this.floorButtons.set(opt.id, btn);
      floorGroup.appendChild(btn);
    }
    this.rootEl.appendChild(floorGroup);

    // 3. Sim Speed: 0.25x | 1x | 4x
    const speedGroup = this.createGroup();
    const speedOptions: readonly { id: DebugSimSpeedOption; label: string; hint: string }[] = [
      { id: 0.25, label: '0.25x', hint: 'Slow Motion (Space toggles 0.25x / 1x)' },
      { id: 1, label: '1x', hint: 'Normal Lab Speed (Space toggles 0.25x / 1x)' },
      { id: 4, label: '4x', hint: 'Fast Forward Speed' },
    ];
    for (let i = 0; i < speedOptions.length; i++) {
      const opt = speedOptions[i];
      if (!opt) continue;
      const btn = this.createSafeButton(opt.label, opt.hint, () => {
        this.callbacks.onSelectSpeed(opt.id);
      });
      this.speedButtons.set(opt.id, btn);
      speedGroup.appendChild(btn);
    }
    this.rootEl.appendChild(speedGroup);

    // 4. Quality Tier: LOW | HIGH
    const qualityGroup = this.createGroup();
    const qualityOptions: readonly { id: QualityTierId; label: string; hint: string }[] = [
      { id: 'LOW', label: 'LOW', hint: '60 FPS Laptop Graphics Preset' },
      { id: 'HIGH', label: 'HIGH', hint: '120 FPS Desktop Graphics Preset' },
    ];
    for (let i = 0; i < qualityOptions.length; i++) {
      const opt = qualityOptions[i];
      if (!opt) continue;
      const btn = this.createSafeButton(opt.label, opt.hint, () => {
        this.callbacks.onSelectQuality(opt.id);
      });
      this.qualityButtons.set(opt.id, btn);
      qualityGroup.appendChild(btn);
    }
    this.rootEl.appendChild(qualityGroup);

    // 5. Input Device Mode: Mouse | Trackpad
    const inputGroup = this.createGroup();
    const inputOptions: readonly { id: InputDeviceMode; label: string; hint: string }[] = [
      { id: 'mouse', label: 'Mouse', hint: '3-Button Mouse Camera Controls' },
      { id: 'trackpad', label: 'Trackpad', hint: 'Two-Finger Trackpad Pan & Pinch Zoom' },
    ];
    for (let i = 0; i < inputOptions.length; i++) {
      const opt = inputOptions[i];
      if (!opt) continue;
      const btn = this.createSafeButton(opt.label, opt.hint, () => {
        this.callbacks.onSelectInputMode(opt.id);
      });
      this.inputButtons.set(opt.id, btn);
      inputGroup.appendChild(btn);
    }
    this.rootEl.appendChild(inputGroup);

    // Divider + Live Plain-English Pick Probe Readout
    const sep = document.createElement('span');
    sep.className = 'frontier-debug-sep';
    sep.setAttribute('aria-hidden', 'true');
    this.rootEl.appendChild(sep);

    this.probeEl = document.createElement('span');
    this.probeEl.className = 'frontier-debug-probe';
    this.probeEl.dataset['idle'] = 'true';
    this.probeEl.textContent = 'Hover a lab unit to inspect';
    this.lastProbeText = this.probeEl.textContent;
    this.rootEl.appendChild(this.probeEl);

    this.syncState(initialState);
    mountParent.appendChild(this.rootEl);
  }

  public syncState(state: SandboxDebugBarState): void {
    this.updateActiveMap(this.viewButtons, state.viewMode);
    this.updateActiveMap(this.floorButtons, state.floorFocus);
    this.updateActiveMap(
      this.speedButtons,
      state.simSpeed === 0.25 || state.simSpeed === 1 || state.simSpeed === 4
        ? state.simSpeed
        : null,
    );
    this.updateActiveMap(this.qualityButtons, state.qualityTier);
    this.updateActiveMap(this.inputButtons, state.inputMode);
  }

  public updatePickProbe(probe: Readonly<PickProbeInfo>): void {
    const hasEntity =
      (probe.hoveredEntityId !== null && probe.hoveredEntityId.length > 0) ||
      probe.hoveredNumericId > 0 ||
      (probe.selectedEntityId !== null && probe.selectedEntityId.length > 0) ||
      probe.selectedNumericId > 0;

    let nextText = 'Hover a lab unit to inspect';
    let isIdle = true;

    if (hasEntity && probe.displayName.length > 0) {
      isIdle = false;
      const floorPrefix = probe.floor ? `${probe.floor} · ` : '';
      const detail = probe.summary.length > 0 ? ` — ${probe.summary}` : '';
      nextText = `${floorPrefix}${probe.displayName}${detail}`;
    }

    if (nextText !== this.lastProbeText) {
      this.lastProbeText = nextText;
      this.probeEl.textContent = nextText;
      this.probeEl.title = nextText;
    }
    if (isIdle !== this.lastProbeIdle) {
      this.lastProbeIdle = isIdle;
      this.probeEl.dataset['idle'] = isIdle ? 'true' : 'false';
    }
  }

  public dispose(): void {
    this.rootEl.remove();
  }

  private createGroup(): HTMLDivElement {
    const group = document.createElement('div');
    group.className = 'frontier-debug-group';
    return group;
  }

  private createSafeButton(
    label: string,
    tooltip: string,
    onActivate: () => void,
  ): HTMLButtonElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'frontier-debug-btn';
    btn.tabIndex = -1;
    btn.textContent = label;
    btn.title = tooltip;
    btn.dataset['active'] = 'false';

    btn.addEventListener('pointerdown', (ev: PointerEvent) => {
      // Prevent focus acquisition so Spacebar always controls simulation speed.
      ev.preventDefault();
      btn.blur();
    });

    btn.addEventListener('click', (ev: MouseEvent) => {
      ev.stopPropagation();
      btn.blur();
      onActivate();
    });

    btn.addEventListener('keydown', (ev: KeyboardEvent) => {
      if (ev.code === 'Space' || ev.code === 'Enter') {
        ev.preventDefault();
        btn.blur();
      }
    });

    return btn;
  }

  private updateActiveMap<TKey>(
    map: ReadonlyMap<TKey, HTMLButtonElement>,
    activeKey: TKey | null,
  ): void {
    for (const [key, btn] of map.entries()) {
      const active = activeKey !== null && key === activeKey;
      const expected = active ? 'true' : 'false';
      if (btn.dataset['active'] !== expected) {
        btn.dataset['active'] = expected;
      }
    }
  }
}
