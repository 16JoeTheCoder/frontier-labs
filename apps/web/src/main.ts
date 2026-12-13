// ============================================================================
// FRONTIER AI LAB 3.0 — WEB SHELL ENTRYPOINT (apps/web/src/main.ts)
// Enforces Handoff 2/3 boot sequence:
//   Step 1: Mount canvas + #hud-root, init SimBridge + SyncClient + SceneController,
//           load <= 1.35 MB boot pack in parallel with SyncClient.bootstrap()
//   Step 2: await scene.warmupCompile() + hydrate bootstrapped save + sync Frame 1
//   Step 3: Mount Preact HUD (+ optional ?debug=1 SandboxDebugBar), schedule lazy floors
// Zero 3D library imports, zero audio in boot, zero per-frame heap allocations.
// ============================================================================

import type {
  CloudSettings,
  Command,
  LocalDeviceSettings,
  QualityTierId,
  SaveEnvelope,
} from '@frontier/protocol';
import type { SerializedSimState } from '@frontier/core';
import { SandboxDebugBar } from './debug/SandboxDebugBar.js';
import { attachAudioDebugHooks } from './debug/audioDebugHooks.js';
import { createSceneController } from './scene/index.js';
import { SimBridge } from './shell/SimBridge.js';
import { wireAudio } from './shell/audioWiring.js';
import {
  clearStoredQualityTier,
  detectHardwareQualityTier,
  persistQualityTier,
} from './shell/detectQualityTier.js';
import {
  applyUiScaleToRoot,
  loadLocalDeviceSettings,
  mergeLocalDeviceSettings,
  resolveEffectiveQualityTier,
  saveLocalDeviceSettings,
} from './shell/localSettings.js';
import type {
  CameraViewMode,
  FloorFocusMode,
  FloorId,
  HudMountProps,
  InputDeviceMode,
  ISceneController,
  PickProbeInfo,
  ProjectedAnchor,
  SceneFloorId,
} from './shell/types.js';
import { SyncClient } from './sync/SyncClient.js';
import { mountHud } from './ui/index.js';

const VIEW_CYCLE_ORDER: readonly CameraViewMode[] = ['V1', 'V2', 'V3'];

function hudFloorToSceneFloor(floor: FloorId): SceneFloorId {
  switch (floor) {
    case 'b1_vault':
      return 'B1';
    case 'floor2_boardroom':
      return 'F2';
    case 'floor1_office':
    default:
      return 'F1';
  }
}

function sceneFloorToHudFloor(floor: SceneFloorId): FloorId {
  switch (floor) {
    case 'B1':
      return 'b1_vault';
    case 'F2':
      return 'floor2_boardroom';
    case 'F1':
    default:
      return 'floor1_office';
  }
}

function isMilestoneCommand(cmd: Command): boolean {
  return (
    cmd.type === 'BOARDROOM_ACTION' ||
    cmd.type === 'RESOLVE_CRISIS' ||
    cmd.type === 'START_TRAINING_RUN'
  );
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

function resolveHudRoot(mountRoot: HTMLElement): HTMLDivElement {
  const existing = document.getElementById('hud-root');
  if (existing instanceof HTMLDivElement) {
    existing.style.position = 'fixed';
    existing.style.inset = '0';
    existing.style.pointerEvents = 'none';
    existing.style.zIndex = '20';
    return existing;
  }
  const created = document.createElement('div');
  created.id = 'hud-root';
  created.style.position = 'fixed';
  created.style.inset = '0';
  created.style.pointerEvents = 'none';
  created.style.zIndex = '20';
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
  const hudRoot = resolveHudRoot(mountRoot);

  const params = new URLSearchParams(window.location.search);
  const isDebugBarEnabled = params.get('debug') === '1';
  const isPerfOverlay = params.get('perf') === '1';

  const hardwareTier = detectHardwareQualityTier();
  let localSettings: LocalDeviceSettings = loadLocalDeviceSettings(hardwareTier);
  const initialQualityTier = resolveEffectiveQualityTier(localSettings, hardwareTier);
  const initialInputMode: InputDeviceMode = localSettings.inputDevice.laptopTrackpadMode
    ? 'trackpad'
    : 'mouse';
  applyUiScaleToRoot(hudRoot, localSettings.display.uiScalePercent);

  // Step 1: Init SimBridge + selection/anchor bridges + SyncClient + SceneController
  const simBridge = new SimBridge({ seed: 1337, initialSpeed: 1 });
  let debugBar: SandboxDebugBar | null = null;
  let sceneRef: ISceneController | null = null;
  let latestRawProbe: Readonly<PickProbeInfo> | null = null;
  let currentRev = 0;
  let lastSyncedDay = simBridge.getLatestSnapshot().day;
  let currentHudFloor: FloorId = 'floor1_office';
  let currentSelectedEntityId: string | null = null;

  const selectionListeners: Array<(entityId: string | null) => void> = [];
  const frameListeners: Array<() => void> = [];
  // Single pre-allocated Map mutated in-place each frame (ZERO hot-loop allocations).
  const projectedAnchorMap = new Map<string, ProjectedAnchor>();

  const setSelectedEntity = (entityId: string | null): void => {
    const normalized = entityId !== null && entityId.length > 0 ? entityId : null;
    if (normalized === currentSelectedEntityId) {
      return;
    }
    currentSelectedEntityId = normalized;
    for (let i = 0; i < selectionListeners.length; i++) {
      const cb = selectionListeners[i];
      if (cb) {
        cb(normalized);
      }
    }
  };

  const resolveEntityId = (entityId: string | null, numericId: number): string | null => {
    if (entityId !== null && entityId.length > 0) {
      const info = simBridge.describeEntity(entityId);
      return info ? info.entityId : entityId;
    }
    if (numericId > 0) {
      const info = simBridge.describeEntity(numericId);
      return info ? info.entityId : null;
    }
    return null;
  };

  const syncAnchorMapInPlace = (): void => {
    projectedAnchorMap.clear();
    if (!sceneRef || !sceneRef.getProjectedAnchors) {
      return;
    }
    const anchors = sceneRef.getProjectedAnchors();
    for (let i = 0; i < anchors.length; i++) {
      const anchor = anchors[i];
      if (anchor && anchor.entityId.length > 0) {
        projectedAnchorMap.set(anchor.entityId, anchor);
      }
    }
  };

  const hydrateEnvelope = (envelope: SaveEnvelope<unknown>): void => {
    const snap = simBridge.loadSave(envelope as SaveEnvelope<SerializedSimState>);
    currentRev = envelope.rev;
    lastSyncedDay = snap.day;
    if (
      currentSelectedEntityId !== null &&
      simBridge.describeEntity(currentSelectedEntityId) === null
    ) {
      setSelectedEntity(null);
    }
    if (sceneRef) {
      sceneRef.syncFromSnapshot(snap);
      syncAnchorMapInPlace();
    }
  };

  let syncClientRef: SyncClient | null = null;
  const syncClient = new SyncClient({
    slotId: 'main',
    onHydrateEnvelope: (envelope) => {
      hydrateEnvelope(envelope);
    },
    getLatestEnvelope: () =>
      simBridge.exportSave('main', syncClientRef ? syncClientRef.getLatestRev() : currentRev),
  });
  syncClientRef = syncClient;

  // Start IndexedDB / cloud bootstrap in parallel with WebGL boot pack loading.
  const bootstrapPromise = syncClient.bootstrap().catch((err: unknown) => {
    console.warn('[Frontier] SyncClient bootstrap fell back to fresh lab:', err);
    return null;
  });

  const pushProbeToBar = (probe: Readonly<PickProbeInfo>): void => {
    latestRawProbe = probe;
    const nextSel = resolveEntityId(probe.selectedEntityId, probe.selectedNumericId);
    setSelectedEntity(nextSel);
    if (debugBar) {
      debugBar.updatePickProbe(enrichProbeWithSim(simBridge, probe));
    }
  };

  const scene = createSceneController({
    canvas,
    qualityTier: initialQualityTier,
    initialViewMode: 'V1',
    initialFloorFocus: 'F1',
    initialInputMode,
    enablePerfOverlay: isPerfOverlay,
    getLatestSnapshot: () => simBridge.getLatestSnapshot(),
    onPickProbeChange: pushProbeToBar,
    onEntitySelect: (entityId, numericId) => {
      setSelectedEntity(resolveEntityId(entityId, numericId));
    },
  });
  sceneRef = scene;

  await scene.loadBootPack();

  // Handoff 4 audio: zero boot bytes; context + fetches start on the first gesture.
  const audio = wireAudio({
    hudRoot,
    scene,
    simBridge,
    qualityTier: initialQualityTier,
    getLocalSettings: () => localSettings,
  });
  const detachAudioDebug = isPerfOverlay ? attachAudioDebugHooks(audio.engine) : null;

  // Step 2: Warmup shader compilation (compileAsync), hydrate save, sync initial SimSnapshot, render Frame 1
  await scene.warmupCompile();

  const bootstrappedEnvelope = await bootstrapPromise;
  if (bootstrappedEnvelope) {
    hydrateEnvelope(bootstrappedEnvelope);
  }

  scene.syncFromSnapshot(simBridge.getLatestSnapshot());
  scene.renderFrame(1 / 60);
  syncAnchorMapInPlace();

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

  const applyFloorSwitch = (hudFloor: FloorId): void => {
    currentHudFloor = hudFloor;
    const sceneFloor = hudFloorToSceneFloor(hudFloor);
    if (scene.getViewMode() === 'V3') {
      scene.setViewMode('V1');
    }
    scene.setFloorFocus(sceneFloor);
    syncDebugBarState();
  };

  const applyViewMode = (mode: CameraViewMode): void => {
    scene.setViewMode(mode);
    if (mode === 'V3') {
      scene.setFloorFocus('ALL');
    } else if (scene.getFloorFocus() === 'ALL') {
      scene.setFloorFocus(hudFloorToSceneFloor(currentHudFloor));
    }
    syncDebugBarState();
  };

  const updateLocalSettings = (patch: Partial<LocalDeviceSettings>): void => {
    localSettings = mergeLocalDeviceSettings(localSettings, patch);
    saveLocalDeviceSettings(localSettings);

    const resolvedTier = resolveEffectiveQualityTier(localSettings, hardwareTier);
    if (localSettings.graphics.preset === 'AUTO') {
      clearStoredQualityTier();
    } else {
      persistQualityTier(resolvedTier);
    }
    scene.setQualityTier(resolvedTier);
    scene.setInputDeviceMode(
      localSettings.inputDevice.laptopTrackpadMode ? 'trackpad' : 'mouse',
    );
    applyUiScaleToRoot(hudRoot, localSettings.display.uiScalePercent);
    audio.applySettings(localSettings);
    syncDebugBarState();
  };

  const dispatchWithSync = (cmd: Command): void => {
    const applied = simBridge.dispatch(cmd);
    if (!applied) {
      return;
    }
    const envelope = simBridge.exportSave('main', syncClient.getLatestRev());
    syncClient.markDirty(envelope);
    if (isMilestoneCommand(cmd)) {
      void syncClient.triggerMilestoneSync(envelope);
    }
    syncDebugBarState();
  };

  const glideToEntity = (entityId: string): void => {
    const info = simBridge.describeEntity(entityId);
    if (info) {
      currentHudFloor = sceneFloorToHudFloor(info.floor);
      if (scene.getViewMode() === 'V3') {
        scene.setViewMode('V1');
      }
    }
    scene.glideToEntity?.(entityId);
    syncDebugBarState();
  };

  const hudProps: HudMountProps = {
    getSnapshot: () => simBridge.getLatestSnapshot(),
    subscribeSnapshot: (cb) => simBridge.subscribeSnapshot(cb),
    dispatch: dispatchWithSync,
    selectedEntityId: () => currentSelectedEntityId,
    subscribeSelection: (cb) => {
      selectionListeners.push(cb);
      return () => {
        const idx = selectionListeners.indexOf(cb);
        if (idx !== -1) {
          selectionListeners.splice(idx, 1);
        }
      };
    },
    getAnchorMap: () => projectedAnchorMap,
    subscribeFrame: (cb) => {
      frameListeners.push(cb);
      return () => {
        const idx = frameListeners.indexOf(cb);
        if (idx !== -1) {
          frameListeners.splice(idx, 1);
        }
      };
    },
    activeFloor: () => currentHudFloor,
    setActiveFloor: applyFloorSwitch,
    sync: syncClient,
    getLocalSettings: () => localSettings,
    updateLocalSettings,
    getActionCard: (entityId) => simBridge.getActionCard(entityId),
    getKpiDrivers: (kpi) => simBridge.getKpiDrivers(kpi),
    getActiveCrises: () => simBridge.getActiveCrises(),
    describeEntity: (entityIdOrNumericId) => simBridge.describeEntity(entityIdOrNumericId),
    getCloudSettings: () => simBridge.getCloudSettings(),
    updateCloudSettings: (patch: Partial<CloudSettings>) => {
      simBridge.updateCloudSettings(patch);
      syncClient.markDirty(simBridge.exportSave('main', syncClient.getLatestRev()));
    },
    getCameraViewMode: () => scene.getViewMode(),
    setCameraViewMode: applyViewMode,
    glideToEntity,
  };

  const unmountHud = mountHud(hudRoot, hudProps);

  if (isDebugBarEnabled) {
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
        onSelectView: applyViewMode,
        onSelectFloor: (focus: FloorFocusMode) => {
          if (focus === 'ALL') {
            scene.setFloorFocus('ALL');
            if (scene.getViewMode() !== 'V3') {
              scene.setViewMode('V3');
            }
            syncDebugBarState();
          } else {
            applyFloorSwitch(sceneFloorToHudFloor(focus));
          }
        },
        onSelectSpeed: (speed) => {
          simBridge.setSimSpeed(speed);
          syncDebugBarState();
        },
        onSelectQuality: (tier: QualityTierId) => {
          updateLocalSettings({
            graphics: {
              ...localSettings.graphics,
              preset: tier,
            },
          });
        },
        onSelectInputMode: (mode: InputDeviceMode) => {
          updateLocalSettings({
            inputDevice: {
              ...localSettings.inputDevice,
              laptopTrackpadMode: mode === 'trackpad',
            },
          });
        },
      },
    );
  }

  const unsubscribeProbe = scene.subscribePickProbe(pushProbeToBar);
  pushProbeToBar(scene.getPickProbe());

  const unsubscribeSim = simBridge.subscribeSnapshot((snapshot) => {
    scene.syncFromSnapshot(snapshot);
    if (snapshot.day > lastSyncedDay) {
      lastSyncedDay = snapshot.day;
      syncClient.markDirty(simBridge.exportSave('main', syncClient.getLatestRev()));
    }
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

  // Keyboard shortcuts: Space (0.25x <-> 1x), Digit1/2/3 (B1/F1/F2), KeyV (V1/V2/V3), KeyM (mute)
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
        applyFloorSwitch('b1_vault');
        return;
      }
      case 'Digit2': {
        if (ev.repeat) return;
        applyFloorSwitch('floor1_office');
        return;
      }
      case 'Digit3': {
        if (ev.repeat) return;
        applyFloorSwitch('floor2_boardroom');
        return;
      }
      case 'KeyM': {
        if (ev.repeat) return;
        audio.engine.toggleMute();
        return;
      }
      case 'KeyV': {
        if (ev.repeat) return;
        const currentView = scene.getViewMode();
        const idx = VIEW_CYCLE_ORDER.indexOf(currentView);
        const nextView = VIEW_CYCLE_ORDER[(idx + 1) % VIEW_CYCLE_ORDER.length] ?? 'V1';
        applyViewMode(nextView);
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
    audio.frame(clampedDtSec);
    syncAnchorMapInPlace();
    for (let i = 0; i < frameListeners.length; i++) {
      const cb = frameListeners[i];
      if (cb) {
        cb();
      }
    }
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
      unmountHud();
      syncClient.dispose();
      debugBar?.dispose();
      detachAudioDebug?.();
      audio.dispose();
      simBridge.dispose();
      scene.dispose();
      selectionListeners.length = 0;
      frameListeners.length = 0;
      projectedAnchorMap.clear();
    },
    { once: true },
  );
}

void bootFrontierApp().catch((err: unknown) => {
  console.error('[Frontier] Fatal boot error:', err);
});
