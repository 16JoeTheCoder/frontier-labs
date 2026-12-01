// ============================================================================
// FRONTIER AI LAB 3.0 — BOARDROOM DECISION & ACTIVE CRISIS MODAL
// Shows the 3 plain-English Boardroom calls + active crises with resolution choices.
// ============================================================================

import { GLOSSARY, type AnchoredActionButton, type Command } from '@frontier/protocol';
import type { ActiveCrisisInfo, HudMountProps } from '../shell/types.js';
import {
  BOARDROOM_TABLE_ENTITY_ID,
  CRISIS_CHOICES,
  blurTarget,
  formatFloorShort,
  toHudFloor,
  type MetricStatusTone,
} from './format.js';
import { CloseIcon, StatusGlyph } from './icons.js';

export interface BoardroomModalProps {
  readonly isOpen: boolean;
  readonly activeCrises: readonly ActiveCrisisInfo[];
  readonly alwaysPairStatusIcons: boolean;
  readonly hudProps: HudMountProps;
  readonly onClose: () => void;
  readonly onFloorChanged: (floor: 'b1_vault' | 'floor1_office' | 'floor2_boardroom') => void;
}

interface FallbackBoardAction {
  readonly id: string;
  readonly label: string;
  readonly why: string;
  readonly command: Command;
}

const FALLBACK_BOARD_ACTIONS: readonly FallbackBoardAction[] = [
  {
    id: 'pitch-investors',
    label: GLOSSARY.actions.pitchInvestors.label,
    why: GLOSSARY.actions.pitchInvestors.hoverWhy,
    command: { type: 'BOARDROOM_ACTION', action: 'PITCH_INVESTORS' },
  },
  {
    id: 'ship-release',
    label: GLOSSARY.actions.shipRelease.label,
    why: GLOSSARY.actions.shipRelease.hoverWhy,
    command: { type: 'BOARDROOM_ACTION', action: 'SHIP_RELEASE' },
  },
  {
    id: 'calm-board',
    label: GLOSSARY.actions.calmBoard.label,
    why: GLOSSARY.actions.calmBoard.hoverWhy,
    command: { type: 'BOARDROOM_ACTION', action: 'CALM_BOARD' },
  },
];

function sentimentTone(sentiment: 'positive' | 'neutral' | 'caution' | 'danger'): MetricStatusTone {
  if (sentiment === 'positive') return 'good';
  if (sentiment === 'danger') return 'danger';
  if (sentiment === 'caution') return 'warn';
  return 'neutral';
}

export function BoardroomModal({
  isOpen,
  activeCrises,
  alwaysPairStatusIcons,
  hudProps,
  onClose,
  onFloorChanged,
}: BoardroomModalProps) {
  if (!isOpen) {
    return null;
  }

  const boardCard = hudProps.getActionCard
    ? hudProps.getActionCard(BOARDROOM_TABLE_ENTITY_ID)
    : null;
  const boardButtons: readonly AnchoredActionButton[] = boardCard
    ? boardCard.buttons.slice(0, 3)
    : [];

  return (
    <div
      className="fl-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Boardroom Decisions"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="fl-modal">
        <div className="fl-modal-head">
          <div>
            <h2 className="fl-modal-title">Floor 2 · Boardroom</h2>
            <div className="fl-setting-sub">{GLOSSARY.floors.F2.hoverWhy}</div>
          </div>
          <button
            type="button"
            tabIndex={-1}
            className="fl-btn fl-btn-icon"
            aria-label="Close Boardroom"
            onClick={(e) => {
              blurTarget(e);
              onClose();
            }}
          >
            <CloseIcon size={15} />
          </button>
        </div>

        {activeCrises.length > 0 ? (
          <section aria-label="Active Alerts">
            <h3 className="fl-section-title">Active Alerts ({activeCrises.length})</h3>
            {activeCrises.map((crisis) => (
              <div key={crisis.id} className="fl-crisis-card">
                <div className="fl-action-card-head" style={{ marginBottom: '0.25em' }}>
                  <div>
                    <div
                      className="fl-action-card-title"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35em' }}
                    >
                      <StatusGlyph
                        tone={crisis.severity === 'critical' ? 'danger' : 'warn'}
                        size={13}
                      />
                      <span>{crisis.headline}</span>
                    </div>
                    <div className="fl-action-card-sub">
                      {formatFloorShort(crisis.floorId)} · {crisis.whyItMatters}
                    </div>
                  </div>
                  <button
                    type="button"
                    tabIndex={-1}
                    className="fl-btn"
                    onClick={(e) => {
                      blurTarget(e);
                      const hudFloor = toHudFloor(crisis.floorId);
                      hudProps.setActiveFloor(hudFloor);
                      onFloorChanged(hudFloor);
                      if (crisis.entityId && hudProps.glideToEntity) {
                        hudProps.glideToEntity(crisis.entityId);
                      }
                      onClose();
                    }}
                  >
                    Jump To
                  </button>
                </div>

                <div className="fl-crisis-choices">
                  {CRISIS_CHOICES.map((choice) => (
                    <button
                      key={choice.choiceIndex}
                      type="button"
                      tabIndex={-1}
                      className={`fl-btn ${choice.choiceIndex === 0 ? 'fl-btn-primary' : ''}`}
                      onClick={(e) => {
                        blurTarget(e);
                        hudProps.dispatch({
                          type: 'RESOLVE_CRISIS',
                          crisisId: crisis.id,
                          choiceIndex: choice.choiceIndex,
                        });
                      }}
                    >
                      <span>{choice.label}</span>
                      <span style={{ opacity: 0.8, fontSize: '0.84em' }}>
                        ({choice.effectHint})
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </section>
        ) : null}

        <section aria-label="Boardroom Calls">
          <h3 className="fl-section-title">Boardroom Calls</h3>
          <div className="fl-board-grid">
            {boardButtons.length > 0
              ? boardButtons.map((btn) => {
                  const blocked = !btn.preview.canExecute;
                  return (
                    <div key={btn.id} className="fl-board-card">
                      <div>
                        <div className="fl-action-card-title">{btn.label}</div>
                        <p className="fl-preview-why" style={{ marginTop: '0.32em' }}>
                          {btn.preview.oneLineWhy}
                        </p>
                        <div className="fl-delta-chips">
                          {btn.preview.deltas.slice(0, 3).map((d, idx) => (
                            <span
                              key={`${d.kpi}-${idx}`}
                              className="fl-delta-chip"
                              data-sentiment={d.sentiment}
                            >
                              {alwaysPairStatusIcons ? (
                                <StatusGlyph tone={sentimentTone(d.sentiment)} size={10} />
                              ) : null}
                              <span>
                                {d.label}: {d.formattedDelta}
                              </span>
                            </span>
                          ))}
                        </div>
                        {btn.preview.riskFlags.map((flag) => (
                          <div
                            key={flag.code}
                            className="fl-risk-flag"
                            data-severity={flag.severity}
                          >
                            <StatusGlyph
                              tone={flag.severity === 'critical' ? 'danger' : 'warn'}
                              size={11}
                            />
                            <span>{flag.plainEnglishWarning}</span>
                          </div>
                        ))}
                      </div>

                      <div>
                        {blocked && btn.preview.blockedReason ? (
                          <div
                            className="fl-action-btn-blocked"
                            style={{ marginBottom: '0.35em' }}
                          >
                            {btn.preview.blockedReason}
                          </div>
                        ) : null}
                        <button
                          type="button"
                          tabIndex={-1}
                          disabled={blocked}
                          className="fl-btn fl-btn-primary"
                          style={{ width: '100%' }}
                          onClick={(e) => {
                            blurTarget(e);
                            if (!blocked) {
                              hudProps.dispatch(btn.command);
                            }
                          }}
                        >
                          {btn.label}
                        </button>
                      </div>
                    </div>
                  );
                })
              : FALLBACK_BOARD_ACTIONS.map((item) => (
                  <div key={item.id} className="fl-board-card">
                    <div>
                      <div className="fl-action-card-title">{item.label}</div>
                      <p className="fl-preview-why" style={{ marginTop: '0.32em' }}>
                        {item.why}
                      </p>
                    </div>
                    <button
                      type="button"
                      tabIndex={-1}
                      className="fl-btn fl-btn-primary"
                      style={{ width: '100%' }}
                      onClick={(e) => {
                        blurTarget(e);
                        hudProps.dispatch(item.command);
                      }}
                    >
                      {item.label}
                    </button>
                  </div>
                ))}
          </div>
        </section>
      </div>
    </div>
  );
}
