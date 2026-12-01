// ============================================================================
// FRONTIER AI LAB 3.0 — CONTEXTUAL ONBOARDING HINT TOAST
// Displays ONE non-blocking hint at a time from SimSnapshot.onboardingMask.
// ============================================================================

import type { FloorId } from '../shell/types.js';
import { blurTarget, getNextOnboardingHint } from './format.js';
import { SparkHintIcon } from './icons.js';

export interface ContextualHintToastProps {
  readonly onboardingMask: number;
  readonly onJumpFloor: (floor: FloorId) => void;
  readonly onOpenBoardroom: () => void;
  readonly onDismissBit: (bit: number) => void;
}

export function ContextualHintToast({
  onboardingMask,
  onJumpFloor,
  onOpenBoardroom,
  onDismissBit,
}: ContextualHintToastProps) {
  const hint = getNextOnboardingHint(onboardingMask);
  if (!hint) {
    return null;
  }

  return (
    <aside className="fl-hint-toast" aria-label="Lab Tip">
      <div className="fl-hint-head">
        <span className="fl-hint-title">
          <SparkHintIcon size={15} />
          <span>{hint.title}</span>
        </span>
      </div>
      <p className="fl-hint-body">{hint.body}</p>
      <div className="fl-hint-actions">
        <button
          type="button"
          tabIndex={-1}
          className="fl-btn"
          onClick={(e) => {
            blurTarget(e);
            onDismissBit(hint.bit);
          }}
        >
          Dismiss
        </button>
        <button
          type="button"
          tabIndex={-1}
          className="fl-btn fl-btn-primary"
          onClick={(e) => {
            blurTarget(e);
            onJumpFloor(hint.floorTarget);
            if (hint.floorTarget === 'floor2_boardroom') {
              onOpenBoardroom();
            }
          }}
        >
          {hint.actionLabel}
        </button>
      </div>
    </aside>
  );
}
