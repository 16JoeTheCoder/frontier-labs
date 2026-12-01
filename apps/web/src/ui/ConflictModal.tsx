// ============================================================================
// FRONTIER AI LAB 3.0 — 2-BUTTON 409 CLOUD SAVE CONFLICT MODAL
// Appears automatically when sync status === 'CONFLICT_409' and conflict != null.
// ============================================================================

import { useState } from 'preact/hooks';
import type { ConflictPayload } from '../shell/types.js';
import { blurTarget, formatCash, formatSavedTime } from './format.js';
import { StatusGlyph } from './icons.js';

export interface ConflictModalProps {
  readonly conflict: ConflictPayload | null;
  readonly onResolve: (choice: 'KEEP_LOCAL' | 'LOAD_CLOUD') => Promise<unknown>;
}

export function ConflictModal({ conflict, onResolve }: ConflictModalProps) {
  const [busyChoice, setBusyChoice] = useState<'KEEP_LOCAL' | 'LOAD_CLOUD' | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);

  if (!conflict) {
    return null;
  }

  const handleChoice = async (
    e: { currentTarget: EventTarget | null },
    choice: 'KEEP_LOCAL' | 'LOAD_CLOUD',
  ) => {
    blurTarget(e);
    if (busyChoice !== null) return;
    setBusyChoice(choice);
    setErrorText(null);
    try {
      await onResolve(choice);
    } catch {
      setErrorText('Could not reach cloud save right now. Try again in a moment.');
    } finally {
      setBusyChoice(null);
    }
  };

  return (
    <div
      className="fl-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Choose Which Save to Keep"
    >
      <div className="fl-modal" style={{ width: 'min(36em, 100%)' }}>
        <div className="fl-modal-head">
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45em' }}>
            <span className="fl-tone-danger">
              <StatusGlyph tone="danger" size={16} />
            </span>
            <h2 className="fl-modal-title">Two Saves Found</h2>
          </div>
        </div>

        <p className="fl-preview-why" style={{ marginBottom: '0.75em' }}>
          Your browser save and your cloud save have different progress. Pick which lab you want to
          continue with.
        </p>

        <div className="fl-conflict-grid">
          <div className="fl-conflict-card">
            <div className="fl-action-card-title">This Device</div>
            <div className="fl-conflict-stat">
              <span className="fl-setting-sub">Lab Day</span>
              <strong>Day {conflict.local.simDay}</strong>
            </div>
            <div className="fl-conflict-stat">
              <span className="fl-setting-sub">Cash Left</span>
              <strong>{formatCash(conflict.local.cashLeft)}</strong>
            </div>
            <div className="fl-conflict-stat">
              <span className="fl-setting-sub">Last Saved</span>
              <span>{formatSavedTime(conflict.local.updatedAt)}</span>
            </div>
          </div>

          <div className="fl-conflict-card">
            <div className="fl-action-card-title">Cloud Save</div>
            <div className="fl-conflict-stat">
              <span className="fl-setting-sub">Lab Day</span>
              <strong>Day {conflict.cloud.simDay}</strong>
            </div>
            <div className="fl-conflict-stat">
              <span className="fl-setting-sub">Cash Left</span>
              <strong>{formatCash(conflict.cloud.cashLeft)}</strong>
            </div>
            <div className="fl-conflict-stat">
              <span className="fl-setting-sub">Last Saved</span>
              <span>{formatSavedTime(conflict.cloud.updatedAt)}</span>
            </div>
          </div>
        </div>

        {errorText ? (
          <div className="fl-risk-flag" data-severity="critical" style={{ marginBottom: '0.65em' }}>
            {errorText}
          </div>
        ) : null}

        <div className="fl-conflict-actions">
          <button
            type="button"
            tabIndex={-1}
            disabled={busyChoice !== null}
            className="fl-btn fl-btn-primary"
            onClick={(e) => void handleChoice(e, 'KEEP_LOCAL')}
          >
            {busyChoice === 'KEEP_LOCAL' ? 'Saving...' : 'Keep This Device'}
          </button>
          <button
            type="button"
            tabIndex={-1}
            disabled={busyChoice !== null}
            className="fl-btn"
            onClick={(e) => void handleChoice(e, 'LOAD_CLOUD')}
          >
            {busyChoice === 'LOAD_CLOUD' ? 'Loading...' : 'Load Cloud Save'}
          </button>
        </div>
      </div>
    </div>
  );
}
