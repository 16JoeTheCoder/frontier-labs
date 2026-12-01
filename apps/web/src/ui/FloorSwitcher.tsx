// ============================================================================
// FRONTIER AI LAB 3.0 — FLOOR SWITCHER PILL (B1 Vault / F1 Office / F2 Boardroom)
// Every button enforces tabIndex={-1} + blur() so Space stays free.
// ============================================================================

import type { CameraViewMode, FloorId } from '../shell/types.js';
import { blurTarget } from './format.js';
import { FloorStackIcon } from './icons.js';

export interface FloorSwitcherProps {
  readonly activeFloor: FloorId;
  readonly cameraViewMode: CameraViewMode | null;
  readonly onSelectFloor: (floor: FloorId) => void;
  readonly onSelectViewMode?: (mode: CameraViewMode) => void;
}

const FLOOR_ITEMS: readonly {
  readonly id: FloorId;
  readonly label: string;
  readonly keyHint: string;
}[] = [
  { id: 'floor2_boardroom', label: 'Floor 2 Boardroom', keyHint: '3' },
  { id: 'floor1_office', label: 'Floor 1 Office', keyHint: '2' },
  { id: 'b1_vault', label: 'B1 Vault', keyHint: '1' },
];

const VIEW_MODES: readonly { readonly id: CameraViewMode; readonly label: string }[] = [
  { id: 'V1', label: 'Sunlit' },
  { id: 'V2', label: 'Warm' },
  { id: 'V3', label: '3-Floor' },
];

export function FloorSwitcher({
  activeFloor,
  cameraViewMode,
  onSelectFloor,
  onSelectViewMode,
}: FloorSwitcherProps) {
  return (
    <nav className="fl-floor-switcher" aria-label="Floor Switcher">
      {FLOOR_ITEMS.map((item) => {
        const isActive = activeFloor === item.id && cameraViewMode !== 'V3';
        return (
          <button
            key={item.id}
            type="button"
            tabIndex={-1}
            className={`fl-btn fl-floor-btn ${isActive ? 'fl-btn-active' : ''}`}
            aria-pressed={isActive}
            onClick={(e) => {
              blurTarget(e);
              onSelectFloor(item.id);
            }}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4em' }}>
              <FloorStackIcon size={13} />
              <span>{item.label}</span>
            </span>
            <span className="fl-floor-key">{item.keyHint}</span>
          </button>
        );
      })}

      {onSelectViewMode && cameraViewMode ? (
        <div className="fl-view-row" role="group" aria-label="Camera View">
          {VIEW_MODES.map((view) => {
            const isSelected = cameraViewMode === view.id;
            return (
              <button
                key={view.id}
                type="button"
                tabIndex={-1}
                className={`fl-btn fl-view-btn ${isSelected ? 'fl-btn-active' : ''}`}
                aria-pressed={isSelected}
                onClick={(e) => {
                  blurTarget(e);
                  onSelectViewMode(view.id);
                }}
              >
                {view.label}
              </button>
            );
          })}
        </div>
      ) : null}
    </nav>
  );
}
