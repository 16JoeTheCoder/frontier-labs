// ============================================================================
// FRONTIER AI LAB 3.0 — PLAIN-ENGLISH HEADLINE TICKER
// Displays latest SimSnapshot.recentTimeline events, clickable to jump camera.
// ============================================================================

import { useState } from 'preact/hooks';
import type { AlertSeverity, TimelineEvent } from '@frontier/protocol';
import { blurTarget, formatFloorShort, toHudFloor, type MetricStatusTone } from './format.js';
import { StatusGlyph } from './icons.js';

export interface HeadlineTickerProps {
  readonly events: readonly TimelineEvent[];
  readonly onSelectEvent: (event: TimelineEvent) => void;
}

function severityToTone(severity: AlertSeverity): MetricStatusTone {
  if (severity === 'critical') return 'danger';
  if (severity === 'warning' || severity === 'elevated') return 'warn';
  return 'good';
}

export function HeadlineTicker({ events, onSelectEvent }: HeadlineTickerProps) {
  const [expanded, setExpanded] = useState(false);

  if (events.length === 0) {
    return null;
  }

  const latest = events[0];
  if (!latest) {
    return null;
  }

  const tone = severityToTone(latest.severity);

  return (
    <aside className="fl-ticker-wrap" aria-label="Lab Headlines">
      {expanded && events.length > 1 ? (
        <div className="fl-ticker-log" role="list">
          {events.slice(0, 6).map((ev) => {
            const evTone = severityToTone(ev.severity);
            return (
              <button
                key={`${ev.id}-${ev.day}`}
                type="button"
                tabIndex={-1}
                className="fl-ticker-log-item"
                onClick={(e) => {
                  blurTarget(e);
                  onSelectEvent(ev);
                  setExpanded(false);
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45em', minWidth: 0 }}>
                  <span className={`fl-tone-${evTone}`}>
                    <StatusGlyph tone={evTone} size={11} />
                  </span>
                  <span className="fl-ticker-day">Day {ev.day}</span>
                  <span className="fl-ticker-headline">{ev.headline}</span>
                </span>
                <span className="fl-ticker-cause">{formatFloorShort(ev.targetFloorId)}</span>
              </button>
            );
          })}
        </div>
      ) : null}

      <div className="fl-ticker-bar">
        <button
          type="button"
          tabIndex={-1}
          className="fl-ticker-main"
          title={`Jump to ${formatFloorShort(latest.targetFloorId)} (${toHudFloor(latest.targetFloorId)})`}
          onClick={(e) => {
            blurTarget(e);
            onSelectEvent(latest);
          }}
        >
          <span className={`fl-tone-${tone}`}>
            <StatusGlyph tone={tone} size={12} />
          </span>
          <span className="fl-ticker-text">
            <span className="fl-ticker-day">Day {latest.day}</span>
            <span className="fl-ticker-headline">{latest.headline}</span>
            {latest.causeSummary ? (
              <span className="fl-ticker-cause">· {latest.causeSummary}</span>
            ) : null}
          </span>
        </button>

        {events.length > 1 ? (
          <button
            type="button"
            tabIndex={-1}
            className="fl-btn"
            style={{ fontSize: '0.78em', padding: '0.24em 0.55em' }}
            onClick={(e) => {
              blurTarget(e);
              setExpanded((prev) => !prev);
            }}
          >
            {expanded ? 'Hide Log' : `Log (${Math.min(events.length, 6)})`}
          </button>
        ) : null}
      </div>
    </aside>
  );
}
