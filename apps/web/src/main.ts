// ============================================================================
// FRONTIER AI LAB 3.0 — WEB SHELL ENTRYPOINT (apps/web/src/main.ts)
// Enforces exact Handoff 2 boot sequence:
//   Step 1: Mount canvas, init SimBridge + scene controller, load <= 1.35 MB boot pack
//   Step 2: await scene.warmupCompile() + sync initial SimSnapshot + render Frame 1
//   Step 3: Schedule lazy floor streaming (b1_vault, floor2_boardroom) via requestIdleCallback
// Zero 3D library imports, zero audio in boot.
// ============================================================================

import type { QualityTierId } from '@frontier/protocol';
import { SandboxDebugBar } from './debug/SandboxDebugBar.js';
import { createSceneController } from './scene/index.js';
import { SimBridge } from './shell/SimBridge.js';
import { detectQualityTier, persistQualityTier } from './shell/detectQualityTier.js';
import type {
  CameraViewMode,
  FloorFocusMode,
  InputDeviceMode,
  PickProbeInfo,
} from './shell/types.js';

const INPUT_MODE_STORAGE_KEY = 'frontier_input_mode' as const;
const VIEW_CYCLE_ORDER: readonly CameraViewMode[] = ['V1', 'V2', 'V3'];

function readStoredInputMode(): InputDeviceMode {
  try {
    const raw = window.localStorage.getItem(INPUT_MODE_STORAGE_KEY);
    if (raw === 'mouse' || raw === 'trackpad') {
      return raw;
    }
  } catch {
    // Ignore storage read restrictions.
  }
  return 'mouse';
}

function persistInputMode(mode: InputDeviceMode): void {
  try {
    window.localStorage.setItem(INPUT_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage write restrictions.
  }
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  return (
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    target.isContentEditable
  );
}

function scheduleLazyTask(task: () => void): void {
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(() => task(), { timeout: 1500 });
  } else {
    window.setTimeout(task, 120);
  }
}

function resolveCanvas(mountRoot: HTMLElement): HTMLCanvasElement {
  const existing = document.getElementById('frontier-canvas');
  if (existing instanceof HTMLCanvasElement) {
    return existing;
  }
  const created = document.createElement('canvas');
  created.id = 'frontier-canvas';
  mountRoot.appendChild(created);
  return created;
}

function enrichProbeWithSim(
  simBridge: SimBridge,
  rawProbe: Readonly<PickProbeInfo>,
): PickProbeInfo {
  const activeStringId = rawProbe.hoveredEntityId ?? rawProbe.selectedEntityId;
  const activeNumericId =
    rawProbe.hoveredNumericId > 0
      ? rawProbe.hoveredNumericId
      : rawProbe.selectedNumericId;

  const lookupKey: string | number | null =
    activeStringId !== null && activeStringId.length > 0
      ? activeStringId
      : activeNumericId > 0
        ? activeNumericId
        : null;

  if (lookupKey === null) {
    return {
      hoveredEntityId: null,
      hoveredNumericId: 0,
      selectedEntityId: null,
      selectedNumericId: 0,
      displayName: '',
      floor: null,
      summary: '',
    };
  }

  const simInfo = simBridge.describeEntity(lookupKey);
  if (simInfo) {
    return {
      hoveredEntityId:
        rawProbe.hoveredNumericId > 0 || rawProbe.hoveredEntityId !== null
          ? simInfo.entityId
          : null,
      hoveredNumericId: rawProbe.hoveredNumericId,
      selectedEntityId:
        rawProbe.selectedNumericId > 0 || rawProbe.selectedEntityId !== null
          ? simInfo.entityId
          : null,
      selectedNumericId: rawProbe.selectedNumericId,
      displayName: simInfo.displayName,
      floor: simInfo.floor,
      summary: simInfo.summary,
    };
  }

  return {
    hoveredEntityId: rawProbe.hoveredEntityId,
    hoveredNumericId: rawProbe.hoveredNumericId,
    selectedEntityId: rawProbe.selectedEntityId,
    selectedNumericId: rawProbe.selectedNumericId,
    displayName: rawProbe.displayName,
    floor: rawProbe.floor,
    summary: rawProbe.summary,
  };
}

async function bootFrontierApp(): Promise<void> {
  const mountRoot = document.getElementById('app') ?? document.body;
  const canvas = resolveCanvas(mountRoot);

  const initialQuality = detectQualityTier();
  const initialInputMode = readStoredInputMode();
  const isPerfOverlay = new URLSearchParams(window.location.search).get('perf') === '1';

  // Step 1: Init SimBridge + SceneController and load <= 1.35 MB boot pack
  const simBridge = new SimBridge({ seed: 1337, initialSpeed: 1 });
  let debugBar: SandboxDebugBar | null = null;
  let latestRawProbe: Readonly<PickProbeInfo> | null = null;

  const pushProbeToBar = (probe: Readonly<PickProbeInfo>): void => {
    latestRawProbe = probe;
    if (debugBar) {
      debugBar.updatePickProbe(enrichProbeWithSim(simBridge, probe));
    }
  };

  const scene = createSceneController({
    canvas,
    qualityTier: initialQuality.id,
    initialViewMode: 'V1',
    initialFloorFocus: 'F1',
    initialInputMode,
    enablePerfOverlay: isPerfOverlay,
    getLatestSnapshot: () => simBridge.getLatestSnapshot(),
    onPickProbeChange: pushProbeToBar,
  });

  await scene.loadBootPack();

  // Step 2: Warmup shader compilation (compileAsync), sync initial SimSnapshot, render Frame 1
  await scene.warmupCompile();
  scene.syncFromSnapshot(simBridge.getLatestSnapshot());
  scene.renderFrame(1 / 60);

  const syncDebugBarState = (): void => {
    if (!debugBar) {
      return;
    }
    debugBar.syncState({
      viewMode: scene.getViewMode(),
      floorFocus: scene.getFloorFocus(),
      simSpeed: simBridge.getSimSpeed(),
      qualityTier: scene.getQualityTier(),
      inputMode: scene.getInputDeviceMode(),
    });
  };

  debugBar = new SandboxDebugBar(
    mountRoot,
    {
      viewMode: scene.getViewMode(),
      floorFocus: scene.getFloorFocus(),
      simSpeed: simBridge.getSimSpeed(),
      qualityTier: scene.getQualityTier(),
      inputMode: scene.getInputDeviceMode(),
    },
    {
      onSelectView: (mode: CameraViewMode) => {
        scene.setViewMode(mode);
        if (mode === 'V3') {
          scene.setFloorFocus('ALL');
        } else if (scene.getFloorFocus() === 'ALL') {
          scene.setFloorFocus('F1');
        }
        syncDebugBarState();
      },
      onSelectFloor: (focus: FloorFocusMode) => {
        scene.setFloorFocus(focus);
        if (focus === 'ALL' && scene.getViewMode() !== 'V3') {
          scene.setViewMode('V3');
        } else if (focus !== 'ALL' && scene.getViewMode() === 'V3') {
          scene.setViewMode('V1');
        }
        syncDebugBarState();
      },
      onSelectSpeed: (speed) => {
        simBridge.setSimSpeed(speed);
        syncDebugBarState();
      },
      onSelectQuality: (tier: QualityTierId) => {
        persistQualityTier(tier);
        scene.setQualityTier(tier);
        syncDebugBarState();
      },
      onSelectInputMode: (mode: InputDeviceMode) => {
        persistInputMode(mode);
        scene.setInputDeviceMode(mode);
        syncDebugBarState();
      },
    },
  );

  const unsubscribeProbe = scene.subscribePickProbe(pushProbeToBar);
  pushProbeToBar(scene.getPickProbe());

  const unsubscribeSim = simBridge.subscribeSnapshot((snapshot) => {
    scene.syncFromSnapshot(snapshot);
    if (latestRawProbe && debugBar) {
      debugBar.updatePickProbe(enrichProbeWithSim(simBridge, latestRawProbe));
    }
  });

  // Step 3: Schedule lazy floor streaming (b1_vault, floor2_boardroom) on idle
  scheduleLazyTask(() => {
    void scene.streamLazyFloors().catch((err: unknown) => {
      console.warn('[Frontier] Lazy floor streaming deferred to fallback:', err);
    });
  });

  // Keyboard shortcuts: Space (0.25x <-> 1x), Digit1/2/3 (B1/F1/F2), KeyV (V1/V2/V3)
  const onKeyDown = (ev: KeyboardEvent): void => {
    if (ev.metaKey || ev.ctrlKey || ev.altKey) {
      return;
    }
    if (isEditableTarget(ev.target)) {
      return;
    }

    switch (ev.code) {
      case 'Space': {
        ev.preventDefault();
        if (ev.repeat) {
          return;
        }
        const currentSpeed = simBridge.getSimSpeed();
        const nextSpeed = currentSpeed === 0.25 || currentSpeed === 0 ? 1 : 0.25;
        simBridge.setSimSpeed(nextSpeed);
        syncDebugBarState();
        return;
      }
      case 'Digit1': {
        if (ev.repeat) return;
        if (scene.getViewMode() === 'V3') {
          scene.setViewMode('V1');
        }
        scene.setFloorFocus('B1');
        syncDebugBarState();
        return;
      }
      case 'Digit2': {
        if (ev.repeat) return;
        if (scene.getViewMode() === 'V3') {
          scene.setViewMode('V1');
        }
        scene.setFloorFocus('F1');
        syncDebugBarState();
        return;
      }
      case 'Digit3': {
        if (ev.repeat) return;
        if (scene.getViewMode() === 'V3') {
          scene.setViewMode('V1');
        }
        scene.setFloorFocus('F2');
        syncDebugBarState();
        return;
      }
      case 'KeyV': {
        if (ev.repeat) return;
        const currentView = scene.getViewMode();
        const idx = VIEW_CYCLE_ORDER.indexOf(currentView);
        const nextView = VIEW_CYCLE_ORDER[(idx + 1) % VIEW_CYCLE_ORDER.length] ?? 'V1';
        scene.setViewMode(nextView);
        if (nextView === 'V3') {
          scene.setFloorFocus('ALL');
        } else if (scene.getFloorFocus() === 'ALL') {
          scene.setFloorFocus('F1');
        }
        syncDebugBarState();
        return;
      }
      default:
        return;
    }
  };

  window.addEventListener('keydown', onKeyDown);

  simBridge.start();

  let rafHandle = 0;
  let lastFrameTimeMs = performance.now();

  const onVisibilityResume = (): void => {
    if (!document.hidden) {
      lastFrameTimeMs = performance.now();
    }
  };
  document.addEventListener('visibilitychange', onVisibilityResume);

  const frameLoop = (nowMs: number): void => {
    rafHandle = window.requestAnimationFrame(frameLoop);
    if (document.hidden) {
      lastFrameTimeMs = nowMs;
      return;
    }
    const rawDtSec = (nowMs - lastFrameTimeMs) * 0.001;
    lastFrameTimeMs = nowMs;
    const clampedDtSec =
      rawDtSec > 0 && Number.isFinite(rawDtSec)
        ? rawDtSec > 0.1
          ? 0.1
          : rawDtSec
        : 1 / 60;

    simBridge.step(clampedDtSec);
    scene.renderFrame(clampedDtSec);
  };

  rafHandle = window.requestAnimationFrame(frameLoop);

  window.addEventListener(
    'pagehide',
    () => {
      window.cancelAnimationFrame(rafHandle);
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('visibilitychange', onVisibilityResume);
      unsubscribeProbe();
      unsubscribeSim();
      debugBar?.dispose();
      simBridge.dispose();
      scene.dispose();
    },
    { once: true },
  );
}

void bootFrontierApp().catch((err: unknown) => {
  console.error('[Frontier] Fatal boot error:', err);
});
