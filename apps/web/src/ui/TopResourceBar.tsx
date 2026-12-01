// ============================================================================
// FRONTIER AI LAB 3.0 — TOP RESOURCE BAR & HOVER CAUSAL DRIVER TOOLTIPS
// Plain-English metrics only. Every button enforces tabIndex={-1} + blur().
// ============================================================================

import { useState } from 'preact/hooks';
import type { CausalDriver, SimSnapshot, SyncStatus } from '@frontier/protocol';
import type { AuthState, HudMountProps } from '../shell/types.js';
import {
  blurTarget,
  buildTopBarMetrics,
  formatFloorShort,
  toHudFloor,
  type MetricStatusTone,
  type TopBarMetricSpec,
} from './format.js';
import { BoardroomIcon, SettingsIcon, StatusGlyph, SyncStatusIcon } from './icons.js';

export interface TopResourceBarProps {
  readonly snapshot: Readonly<SimSnapshot>;
  readonly syncStatus: SyncStatus;
  readonly authState: AuthState;
  readonly activeCrisisCount: number;
  readonly alwaysPairStatusIcons: boolean;
  readonly hudProps: HudMountProps;
  readonly onOpenBoardroom: () => void;
  readonly onOpenSettings: () => void;
  readonly onFloorChanged: (floor: 'b1_vault' | 'floor1_office' | 'floor2_boardroom') => void;
}

const SPEED_OPTIONS: readonly (0 | 1 | 2 | 4)[] = [0, 1, 2, 4];

const SYNC_TOOLTIPS: Record<SyncStatus, string> = {
  GUEST_LOCAL: 'Saved on this device (Guest)',
  SYNCED: 'Cloud save up to date',
  DIRTY_LOCAL: 'Changes waiting to sync',
  SYNCING: 'Syncing save to cloud...',
  CONFLICT_409: 'Save conflict needs your choice',
  OFFLINE: 'Offline — saving to this device',
};

function sentimentToTone(sentiment: CausalDriver['sentiment']): MetricStatusTone {
  if (sentiment === 'positive') return 'good';
  if (sentiment === 'danger') return 'danger';
  return 'warn';
}

export function TopResourceBar({
  snapshot,
  syncStatus,
  authState,
  activeCrisisCount,
  alwaysPairStatusIcons,
  hudProps,
  onOpenBoardroom,
  onOpenSettings,
  onFloorChanged,
}: TopResourceBarProps) {
  const [hoveredMetricId, setHoveredMetricId] = useState<string | null>(null);
  const metrics = buildTopBarMetrics(snapshot);

  const handleSpeedClick = (
    e: { currentTarget: EventTarget | null },
    multiplier: 0 | 1 | 2 | 4,
  ) => {
    blurTarget(e);
    hudProps.dispatch({ type: 'SET_SIM_SPEED', multiplier });
  };

  const handleDriverClick = (
    e: { currentTarget: EventTarget | null },
    driver: CausalDriver,
  ) => {
    blurTarget(e);
    const targetHudFloor = toHudFloor(driver.targetFloorId);
    hudProps.setActiveFloor(targetHudFloor);
    onFloorChanged(targetHudFloor);
    if (driver.targetEntityId && hudProps.glideToEntity) {
      hudProps.glideToEntity(driver.targetEntityId);
    }
    setHoveredMetricId(null);
  };

  const renderMetricTooltip = (metric: TopBarMetricSpec) => {
    const drivers = hudProps.getKpiDrivers ? hudProps.getKpiDrivers(metric.kpiId) : [];
    return (
      <div className="fl-driver-tooltip" role="tooltip">
        <div className="fl-driver-head">
          <span className="fl-driver-title">{metric.label}</span>
          <span className={`fl-metric-value fl-tone-${metric.tone}`}>{metric.valueText}</span>
        </div>
        <p className="fl-driver-why">{metric.fallbackWhy}</p>
        {drivers.length > 0 ? (
          <div className="fl-driver-list">
            {drivers.slice(0, 3).map((drv) => (
              <button
                key={drv.id}
                type="button"
                tabIndex={-1}
                className="fl-driver-row"
                onClick={(e) => handleDriverClick(e, drv)}
                title={`Jump to ${formatFloorShort(drv.targetFloorId)}`}
              >
                <span>{drv.label}</span>
                <span className="fl-driver-impact" data-sentiment={drv.sentiment}>
                  {alwaysPairStatusIcons ? (
                    <StatusGlyph tone={sentimentToTone(drv.sentiment)} size={10} />
                  ) : null}
                  <span>{drv.impactText}</span>
                </span>
              </button>
            ))}
          </div>
        ) : null}
      </div>
    );
  };

  const accountLabel =
    authState.mode === 'AUTHENTICATED'
      ? authState.displayName || authState.email || 'Signed In'
      : 'Guest';

  return (
    <header className="fl-topbar" aria-label="Lab Resources and Controls">
      <div className="fl-metrics-row">
        {metrics.map((metric) => {
          const isOpen = hoveredMetricId === metric.id;
          return (
            <div
              key={metric.id}
              className="fl-metric-wrap"
              onMouseEnter={() => setHoveredMetricId(metric.id)}
              onMouseLeave={() =>
                setHoveredMetricId((cur) => (cur === metric.id ? null : cur))
              }
            >
              <button
                type="button"
                tabIndex={-1}
                className="fl-metric-pill"
                data-tone={metric.tone}
                aria-expanded={isOpen}
                onClick={(e) => {
                  blurTarget(e);
                  setHoveredMetricId((cur) => (cur === metric.id ? null : metric.id));
                }}
              >
                <span className="fl-metric-label">
                  {alwaysPairStatusIcons || metric.tone === 'danger' || metric.tone === 'warn' ? (
                    <span className={`fl-tone-${metric.tone}`}>
                      <StatusGlyph tone={metric.tone} size={10} />
                    </span>
                  ) : null}
                  <span>{metric.label}</span>
                </span>
                <span className="fl-metric-val-row">
                  <span className="fl-metric-value">{metric.valueText}</span>
                  {metric.subText ? <span className="fl-metric-sub">{metric.subText}</span> : null}
                </span>
              </button>
              {isOpen ? renderMetricTooltip(metric) : null}
            </div>
          );
        })}
      </div>

      <div className="fl-controls-cluster">
        <span className="fl-day-pill" aria-label={`Day ${snapshot.day}`}>
          Day {snapshot.day}
        </span>

        <div className="fl-speed-group" role="group" aria-label="Game Speed">
          {SPEED_OPTIONS.map((mult) => (
            <button
              key={mult}
              type="button"
              tabIndex={-1}
              className="fl-speed-btn"
              data-active={snapshot.simSpeed === mult ? 'true' : 'false'}
              onClick={(e) => handleSpeedClick(e, mult)}
              title={mult === 0 ? 'Pause game' : `Run at ${mult}x speed`}
            >
              {mult}x
            </button>
          ))}
          {snapshot.simSpeed === 0.25 ? (
            <span className="fl-speed-btn" data-active="true" title="Slow motion active">
              0.25x
            </span>
          ) : null}
        </div>

        <span
          className="fl-sync-badge"
          data-status={syncStatus}
          title={SYNC_TOOLTIPS[syncStatus]}
          aria-label={SYNC_TOOLTIPS[syncStatus]}
        >
          <SyncStatusIcon status={syncStatus} size={16} />
        </span>

        <div className="fl-account-pill">
          <span className="fl-account-name" title={accountLabel}>
            {accountLabel}
          </span>
          {authState.mode === 'GUEST' ? (
            <button
              type="button"
              tabIndex={-1}
              className="fl-btn fl-btn-primary"
              onClick={(e) => {
                blurTarget(e);
                hudProps.sync.signInWithGoogle();
              }}
            >
              Save to Google
            </button>
          ) : (
            <button
              type="button"
              tabIndex={-1}
              className="fl-btn"
              onClick={(e) => {
                blurTarget(e);
                void hudProps.sync.signOut();
              }}
            >
              Sign Out
            </button>
          )}
        </div>

        <button
          type="button"
          tabIndex={-1}
          className={`fl-btn ${activeCrisisCount > 0 ? 'fl-btn-danger' : ''}`}
          onClick={(e) => {
            blurTarget(e);
            onOpenBoardroom();
          }}
          title="Open Boardroom decisions and active alerts"
        >
          <BoardroomIcon size={15} />
          <span>Boardroom</span>
          {activeCrisisCount > 0 ? (
            <span className="fl-crisis-count" aria-label={`${activeCrisisCount} active alerts`}>
              {activeCrisisCount}
            </span>
          ) : null}
        </button>

        <button
          type="button"
          tabIndex={-1}
          className="fl-btn fl-btn-icon"
          onClick={(e) => {
            blurTarget(e);
            onOpenSettings();
          }}
          title="Settings"
          aria-label="Open Settings"
        >
          <SettingsIcon size={15} />
        </button>
      </div>
    </header>
  );
}
