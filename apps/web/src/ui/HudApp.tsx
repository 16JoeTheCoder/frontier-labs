// ============================================================================
// FRONTIER AI LAB 3.0 — ROOT PREACT HUD APPLICATION
// Cold-path reactive HUD shell + Zero-GC WorldSpaceLayer.
// Zero Three.js imports, zero @frontier/core runtime imports, zero jargon.
// ============================================================================

import { useCallback, useEffect, useState } from 'preact/hooks';
import type {
  CloudSettings,
  LocalDeviceSettings,
  SimSnapshot,
  SyncStatus,
  TimelineEvent,
} from '@frontier/protocol';
import type {
  AuthState,
  CameraViewMode,
  ConflictPayload,
  FloorId,
  HudMountProps,
} from '../shell/types.js';
import { BoardroomModal } from './BoardroomModal.js';
import { ConflictModal } from './ConflictModal.js';
import { ContextualHintToast } from './ContextualHintToast.js';
import { FloorSwitcher } from './FloorSwitcher.js';
import { toHudFloor } from './format.js';
import { HeadlineTicker } from './HeadlineTicker.js';
import { SettingsDrawer } from './SettingsDrawer.js';
import { TopResourceBar } from './TopResourceBar.js';
import { WorldSpaceLayer } from './WorldSpaceLayer.js';

export interface HudAppProps {
  readonly props: HudMountProps;
}

export function HudApp({ props }: HudAppProps) {
  // SimSnapshot is mutated in-place by @frontier/core; snapVersion guarantees re-render on tick.
  const [snapState, setSnapState] = useState<{
    readonly snapshot: Readonly<SimSnapshot>;
    readonly version: number;
  }>(() => ({
    snapshot: props.getSnapshot(),
    version: 0,
  }));

  const [selectedEntityId, setSelectedEntityId] = useState<string | null>(() =>
    props.selectedEntityId(),
  );
  const [dismissedEntityId, setDismissedEntityId] = useState<string | null>(null);

  const [activeFloor, setActiveFloorState] = useState<FloorId>(() => props.activeFloor());
  const [cameraViewMode, setCameraViewModeState] = useState<CameraViewMode | null>(() =>
    props.getCameraViewMode ? props.getCameraViewMode() : null,
  );

  const [syncState, setSyncState] = useState<{
    readonly status: SyncStatus;
    readonly auth: AuthState;
    readonly conflict: ConflictPayload | null;
  }>(() => ({
    status: props.sync.getStatus(),
    auth: props.sync.getAuthState(),
    conflict: props.sync.getConflict(),
  }));

  const [cloudSettings, setCloudSettings] = useState<CloudSettings | null>(() =>
    props.getCloudSettings ? props.getCloudSettings() : null,
  );
  const [localSettings, setLocalSettings] = useState<LocalDeviceSettings>(() =>
    props.getLocalSettings(),
  );

  const [boardroomOpen, setBoardroomOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Subscribe to cold-path snapshot ticks
  useEffect(() => {
    return props.subscribeSnapshot((nextSnap) => {
      setSnapState((prev) => ({ snapshot: nextSnap, version: prev.version + 1 }));
      setActiveFloorState(props.activeFloor());
      if (props.getCameraViewMode) {
        setCameraViewModeState(props.getCameraViewMode());
      }
      if (props.getCloudSettings) {
        setCloudSettings(props.getCloudSettings());
      }
    });
  }, [props]);

  // Subscribe to 3D entity selection changes
  useEffect(() => {
    return props.subscribeSelection((entityId) => {
      setSelectedEntityId(entityId);
      setDismissedEntityId(null);
    });
  }, [props]);

  // Subscribe to SyncController status, auth, and 409 conflicts
  useEffect(() => {
    const refreshSync = () => {
      setSyncState({
        status: props.sync.getStatus(),
        auth: props.sync.getAuthState(),
        conflict: props.sync.getConflict(),
      });
      if (props.getCloudSettings) {
        setCloudSettings(props.getCloudSettings());
      }
    };
    refreshSync();
    return props.sync.subscribe(refreshSync);
  }, [props]);

  // Keep floor/view pill synced with keyboard hotkeys and handle Escape cleanly
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent): void => {
      if (ev.code === 'Escape') {
        if (settingsOpen) {
          setSettingsOpen(false);
        } else if (boardroomOpen) {
          setBoardroomOpen(false);
        } else if (selectedEntityId !== null) {
          setDismissedEntityId(selectedEntityId);
        }
      }
    };

    const onKeyUp = (ev: KeyboardEvent): void => {
      if (
        ev.code === 'Digit1' ||
        ev.code === 'Digit2' ||
        ev.code === 'Digit3' ||
        ev.code === 'KeyV'
      ) {
        setActiveFloorState(props.activeFloor());
        if (props.getCameraViewMode) {
          setCameraViewModeState(props.getCameraViewMode());
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [props, settingsOpen, boardroomOpen, selectedEntityId]);

  const handleSelectFloor = useCallback(
    (floor: FloorId) => {
      props.setActiveFloor(floor);
      setActiveFloorState(floor);
      if (props.getCameraViewMode) {
        setCameraViewModeState(props.getCameraViewMode());
      }
    },
    [props],
  );

  const handleSelectViewMode = useCallback(
    (mode: CameraViewMode) => {
      if (!props.setCameraViewMode) return;
      props.setCameraViewMode(mode);
      setCameraViewModeState(mode);
      setActiveFloorState(props.activeFloor());
    },
    [props],
  );

  const handleUpdateCloudSettings = useCallback(
    (patch: Partial<CloudSettings>) => {
      if (!props.updateCloudSettings) return;
      props.updateCloudSettings(patch);
      if (props.getCloudSettings) {
        setCloudSettings(props.getCloudSettings());
      }
      if (patch.theme?.visualTheme && props.setCameraViewMode) {
        const currentView = props.getCameraViewMode ? props.getCameraViewMode() : 'V1';
        if (currentView !== 'V3') {
          const nextMode: CameraViewMode =
            patch.theme.visualTheme === 'HighContrastWarm' ? 'V2' : 'V1';
          props.setCameraViewMode(nextMode);
          setCameraViewModeState(nextMode);
        }
      }
    },
    [props],
  );

  const handleUpdateLocalSettings = useCallback(
    (patch: Partial<LocalDeviceSettings>) => {
      props.updateLocalSettings(patch);
      setLocalSettings(props.getLocalSettings());
    },
    [props],
  );

  const handleTimelineEventClick = useCallback(
    (event: TimelineEvent) => {
      const hudFloor = toHudFloor(event.targetFloorId);
      handleSelectFloor(hudFloor);
      if (event.targetEntityId && props.glideToEntity) {
        props.glideToEntity(event.targetEntityId);
      }
      if (event.severity === 'critical' || event.severity === 'warning') {
        const crises = props.getActiveCrises ? props.getActiveCrises() : [];
        if (crises.length > 0 && event.targetFloorId === 'F2') {
          setBoardroomOpen(true);
        }
      }
    },
    [handleSelectFloor, props],
  );

  const activeCrises = props.getActiveCrises ? props.getActiveCrises() : [];
  const alwaysPairStatusIcons = cloudSettings?.accessibility.alwaysPairStatusIcons ?? true;
  const reducedMotion = cloudSettings?.accessibility.reducedScreenShake ?? false;

  const isWarmTheme =
    cloudSettings?.theme.visualTheme === 'HighContrastWarm' || cameraViewMode === 'V2';
  const colorblindAttr = (cloudSettings?.accessibility.colorblindPreset ?? 'None').toLowerCase();
  const hudClampAttr = localSettings.display.ultrawideHudClamp === 'Clamp16By9' ? '16x9' : 'edge';

  const visibleSelectedEntityId =
    selectedEntityId !== null && selectedEntityId !== dismissedEntityId
      ? selectedEntityId
      : null;

  const showConflictModal = syncState.status === 'CONFLICT_409' && syncState.conflict !== null;

  return (
    <div
      className="fl-hud"
      data-theme={isWarmTheme ? 'warm' : 'sunlit'}
      data-colorblind={colorblindAttr}
      data-reduced-motion={reducedMotion ? 'true' : 'false'}
      data-hud-clamp={hudClampAttr}
    >
      {/* 1:1 Viewport Zero-GC World-Space Badges & Selected Entity Action Card */}
      <WorldSpaceLayer
        snapshot={snapState.snapshot}
        snapVersion={snapState.version}
        selectedEntityId={visibleSelectedEntityId}
        alwaysPairStatusIcons={alwaysPairStatusIcons}
        hudProps={props}
        onDismissSelection={() => setDismissedEntityId(selectedEntityId)}
        onOpenBoardroom={() => setBoardroomOpen(true)}
        onFloorChanged={setActiveFloorState}
      />

      {/* Scaled HUD Chrome Layer */}
      <div className="fl-chrome">
        <TopResourceBar
          snapshot={snapState.snapshot}
          syncStatus={syncState.status}
          authState={syncState.auth}
          activeCrisisCount={activeCrises.length}
          alwaysPairStatusIcons={alwaysPairStatusIcons}
          hudProps={props}
          onOpenBoardroom={() => setBoardroomOpen(true)}
          onOpenSettings={() => setSettingsOpen(true)}
          onFloorChanged={setActiveFloorState}
        />

        <FloorSwitcher
          activeFloor={activeFloor}
          cameraViewMode={cameraViewMode}
          onSelectFloor={handleSelectFloor}
          onSelectViewMode={props.setCameraViewMode ? handleSelectViewMode : undefined}
        />

        <ContextualHintToast
          onboardingMask={snapState.snapshot.onboardingMask}
          onJumpFloor={handleSelectFloor}
          onOpenBoardroom={() => setBoardroomOpen(true)}
          onDismissBit={(bit) => props.dispatch({ type: 'COMPLETE_ONBOARDING_BIT', bit })}
        />

        <HeadlineTicker
          events={snapState.snapshot.recentTimeline}
          onSelectEvent={handleTimelineEventClick}
        />
      </div>

      {/* Modals & Drawers */}
      <BoardroomModal
        isOpen={boardroomOpen}
        activeCrises={activeCrises}
        alwaysPairStatusIcons={alwaysPairStatusIcons}
        hudProps={props}
        onClose={() => setBoardroomOpen(false)}
        onFloorChanged={setActiveFloorState}
      />

      <SettingsDrawer
        isOpen={settingsOpen}
        cloudSettings={cloudSettings}
        localSettings={localSettings}
        onUpdateCloudSettings={props.updateCloudSettings ? handleUpdateCloudSettings : undefined}
        onUpdateLocalSettings={handleUpdateLocalSettings}
        onClose={() => setSettingsOpen(false)}
      />

      {showConflictModal ? (
        <ConflictModal
          conflict={syncState.conflict}
          onResolve={(choice) => props.sync.resolveConflict(choice)}
        />
      ) : null}
    </div>
  );
}
