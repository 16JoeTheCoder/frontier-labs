// ============================================================================
// FRONTIER AI LAB 3.0 — ZERO-GC WORLD-SPACE BADGE POOL & ANCHORED ACTION CARD
// Fixed 8-slot DOM pool + 1 action card wrapper mutated via style.transform
// inside props.subscribeFrame with ZERO per-frame Preact setState/signal writes.
// ============================================================================

import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  BadgeKind,
  type AnchoredActionButton,
  type MetricDelta,
  type SimSnapshot,
} from '@frontier/protocol';
import type { HudMountProps, ProjectedAnchor } from '../shell/types.js';
import {
  BOARDROOM_TABLE_ENTITY_ID,
  MAX_WORLD_BADGE_SLOTS,
  blurTarget,
  formatFloorShort,
  inferBadgeFromSummary,
  mapBadgeKindToChip,
  toHudFloor,
  type MetricStatusTone,
  type WorldBadgeDisplay,
} from './format.js';
import { CloseIcon, StatusGlyph } from './icons.js';

export interface WorldSpaceLayerProps {
  readonly snapshot: Readonly<SimSnapshot>;
  readonly snapVersion: number;
  readonly selectedEntityId: string | null;
  readonly alwaysPairStatusIcons: boolean;
  readonly hudProps: HudMountProps;
  readonly onDismissSelection: () => void;
  readonly onOpenBoardroom: () => void;
  readonly onFloorChanged: (floor: 'b1_vault' | 'floor1_office' | 'floor2_boardroom') => void;
}

const SLOT_INDICES: readonly number[] = [0, 1, 2, 3, 4, 5, 6, 7];

function deltaTone(sentiment: MetricDelta['sentiment']): MetricStatusTone {
  if (sentiment === 'positive') return 'good';
  if (sentiment === 'danger') return 'danger';
  if (sentiment === 'caution') return 'warn';
  return 'neutral';
}

export function WorldSpaceLayer({
  snapshot,
  snapVersion,
  selectedEntityId,
  alwaysPairStatusIcons,
  hudProps,
  onDismissSelection,
  onOpenBoardroom,
  onFloorChanged,
}: WorldSpaceLayerProps) {
  // Pre-allocated DOM refs for the 8 world-space status badge slots + 1 anchored action card
  const badgeElsRef = useRef<(HTMLButtonElement | null)[]>(
    new Array<HTMLButtonElement | null>(MAX_WORLD_BADGE_SLOTS).fill(null),
  );
  const cardWrapperRef = useRef<HTMLDivElement | null>(null);

  // Pre-allocated flat caches for zero-GC hot frame updates
  const slotEntityIdsRef = useRef<string[]>(new Array<string>(MAX_WORLD_BADGE_SLOTS).fill(''));
  const slotFloorsRef = useRef<('B1' | 'F1' | 'F2' | '')[]>(
    new Array<'B1' | 'F1' | 'F2' | ''>(MAX_WORLD_BADGE_SLOTS).fill(''),
  );
  const slotLastXRef = useRef<Float32Array>(new Float32Array(MAX_WORLD_BADGE_SLOTS));
  const slotLastYRef = useRef<Float32Array>(new Float32Array(MAX_WORLD_BADGE_SLOTS));
  const slotLastVisRef = useRef<Uint8Array>(new Uint8Array(MAX_WORLD_BADGE_SLOTS));
  const slotLastTextRef = useRef<string[]>(new Array<string>(MAX_WORLD_BADGE_SLOTS).fill(''));
  const slotLastToneRef = useRef<string[]>(new Array<string>(MAX_WORLD_BADGE_SLOTS).fill(''));

  const cardLastXRef = useRef<number>(-9999);
  const cardLastYRef = useRef<number>(-9999);
  const cardLastVisRef = useRef<boolean>(false);

  // Cold-path lookup maps refreshed only on snapshot updates (never allocated per frame)
  const badgeByNumericIdRef = useRef<Map<number, WorldBadgeDisplay>>(new Map());
  const badgeByEntityIdRef = useRef<Map<string, WorldBadgeDisplay>>(new Map());
  const selectedIdRef = useRef<string | null>(selectedEntityId);
  const hasCardRef = useRef<boolean>(false);
  const onFrameRef = useRef<(() => void) | null>(null);

  const [hoveredBtnId, setHoveredBtnId] = useState<string | null>(null);

  // Query selected entity's AnchoredActionCard ONLY on snapshot/selection change (cold path)
  const actionCard = useMemo(() => {
    if (!selectedEntityId || !hudProps.getActionCard) {
      return null;
    }
    return hudProps.getActionCard(selectedEntityId);
  }, [selectedEntityId, snapVersion, hudProps]);

  const entityInfo = useMemo(() => {
    if (!selectedEntityId || !hudProps.describeEntity) {
      return null;
    }
    return hudProps.describeEntity(selectedEntityId);
  }, [selectedEntityId, snapVersion, hudProps]);

  const cappedButtons: readonly AnchoredActionButton[] = actionCard
    ? actionCard.buttons.slice(0, 4)
    : [];

  selectedIdRef.current = selectedEntityId;
  hasCardRef.current = actionCard !== null;

  useEffect(() => {
    setHoveredBtnId(null);
    onFrameRef.current?.();
  }, [selectedEntityId, actionCard]);

  // Refresh cold-path badge chip lookup maps on snapshot tick
  useEffect(() => {
    const byNum = badgeByNumericIdRef.current;
    byNum.clear();
    const pool = snapshot.badges;
    const count = pool.count;
    for (let i = 0; i < count; i++) {
      const numId = pool.entityIds[i] ?? 0;
      const kind = (pool.kinds[i] ?? 0) as BadgeKind;
      const val = pool.valueInts[i] ?? 0;
      const mapped = mapBadgeKindToChip(kind, val);
      if (numId > 0 && mapped) {
        byNum.set(numId, mapped);
      }
    }

    const byEnt = badgeByEntityIdRef.current;
    byEnt.clear();
    if (hudProps.describeEntity) {
      const anchors = hudProps.getAnchorMap();
      anchors.forEach((anchor) => {
        if (!anchor.entityId) return;
        const desc = hudProps.describeEntity?.(anchor.entityId);
        if (desc) {
          const inferred = inferBadgeFromSummary(desc.summary);
          if (inferred) {
            byEnt.set(anchor.entityId, inferred);
          }
        }
      });
    }
  }, [snapshot, snapVersion, hudProps]);

  // Subscribe to per-frame projection loop — ZERO setState, ZERO signal writes, ZERO heap allocs
  useEffect(() => {
    let slotCursor = 0;
    let selectedFound = false;
    let selectedAnchorX = 0;
    let selectedAnchorY = 0;

    const visitAnchor = (anchor: ProjectedAnchor): void => {
      if (!anchor.visible || !anchor.entityId) {
        return;
      }

      const activeSelected = selectedIdRef.current;
      if (activeSelected !== null && anchor.entityId === activeSelected) {
        selectedFound = true;
        selectedAnchorX = anchor.x;
        selectedAnchorY = anchor.y;
        return;
      }

      if (slotCursor >= MAX_WORLD_BADGE_SLOTS) {
        return;
      }

      let badge: WorldBadgeDisplay | undefined;
      if (anchor.numericId !== undefined && anchor.numericId > 0) {
        badge = badgeByNumericIdRef.current.get(anchor.numericId);
      }
      if (!badge) {
        badge = badgeByEntityIdRef.current.get(anchor.entityId);
      }
      if (!badge) {
        return;
      }

      const idx = slotCursor;
      slotCursor += 1;

      const el = badgeElsRef.current[idx];
      if (!el) return;

      slotEntityIdsRef.current[idx] = anchor.entityId;
      slotFloorsRef.current[idx] = anchor.floorId ?? '';

      const rx = Math.round(anchor.x);
      const ry = Math.round(anchor.y);
      if (
        slotLastVisRef.current[idx] !== 1 ||
        slotLastXRef.current[idx] !== rx ||
        slotLastYRef.current[idx] !== ry
      ) {
        slotLastXRef.current[idx] = rx;
        slotLastYRef.current[idx] = ry;
        slotLastVisRef.current[idx] = 1;
        el.style.visibility = 'visible';
        el.style.transform = `translate3d(${rx}px, ${ry}px, 0) translate(-50%, -100%)`;
      }

      const text = badge.detail.length > 0 ? `${badge.chip} ${badge.detail}` : badge.chip;
      if (slotLastTextRef.current[idx] !== text) {
        slotLastTextRef.current[idx] = text;
        el.textContent = text;
      }
      if (slotLastToneRef.current[idx] !== badge.tone) {
        slotLastToneRef.current[idx] = badge.tone;
        el.setAttribute('data-tone', badge.tone);
      }
    };

    const onFrame = (): void => {
      slotCursor = 0;
      selectedFound = false;

      const anchors = hudProps.getAnchorMap();
      anchors.forEach(visitAnchor);

      // Hide unused pre-allocated badge slots
      for (let i = slotCursor; i < MAX_WORLD_BADGE_SLOTS; i++) {
        if (slotLastVisRef.current[i] !== 0) {
          slotLastVisRef.current[i] = 0;
          slotEntityIdsRef.current[i] = '';
          slotFloorsRef.current[i] = '';
          const el = badgeElsRef.current[i];
          if (el) {
            el.style.visibility = 'hidden';
          }
        }
      }

      // Position selected entity AnchoredActionCard wrapper directly in DOM
      const cardEl = cardWrapperRef.current;
      if (!cardEl) return;

      if (!hasCardRef.current || selectedIdRef.current === null) {
        if (cardLastVisRef.current) {
          cardLastVisRef.current = false;
          cardEl.style.visibility = 'hidden';
        }
        return;
      }

      const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
      const vh = typeof window !== 'undefined' ? window.innerHeight : 720;
      const cardEstW = 330;
      const cardEstH = 270;

      let targetX: number;
      let targetY: number;
      if (selectedFound) {
        const preferRight = selectedAnchorX + 20 + cardEstW <= vw - 14;
        const rawX = preferRight ? selectedAnchorX + 20 : selectedAnchorX - cardEstW - 20;
        const rawY = selectedAnchorY - 48;
        targetX = Math.round(Math.max(14, Math.min(vw - cardEstW - 14, rawX)));
        targetY = Math.round(Math.max(78, Math.min(vh - cardEstH - 64, rawY)));
      } else {
        // Viewport-safe fallback when anchor is temporarily offscreen or lazy-loading
        targetX = Math.round(Math.max(14, vw - cardEstW - 22));
        targetY = 92;
      }

      if (!cardLastVisRef.current || cardLastXRef.current !== targetX || cardLastYRef.current !== targetY) {
        cardLastVisRef.current = true;
        cardLastXRef.current = targetX;
        cardLastYRef.current = targetY;
        cardEl.style.visibility = 'visible';
        cardEl.style.transform = `translate3d(${targetX}px, ${targetY}px, 0)`;
      }
    };

    onFrameRef.current = onFrame;
    const unsubscribe = hudProps.subscribeFrame(onFrame);
    onFrame();
    return () => {
      onFrameRef.current = null;
      unsubscribe();
    };
  }, [hudProps]);

  const handleBadgeClick = (
    e: { currentTarget: EventTarget | null },
    slotIdx: number,
  ) => {
    blurTarget(e);
    const entityId = slotEntityIdsRef.current[slotIdx];
    const floor = slotFloorsRef.current[slotIdx];
    if (!entityId) return;

    if (floor === 'B1' || floor === 'F1' || floor === 'F2') {
      const hudFloor = toHudFloor(floor);
      hudProps.setActiveFloor(hudFloor);
      onFloorChanged(hudFloor);
    }
    if (hudProps.glideToEntity) {
      hudProps.glideToEntity(entityId);
    }
    if (entityId === BOARDROOM_TABLE_ENTITY_ID) {
      onOpenBoardroom();
    }
  };

  const activePreviewButton =
    cappedButtons.find((b) => b.id === hoveredBtnId) ?? cappedButtons[0] ?? null;

  return (
    <div className="fl-world-layer" aria-label="Lab World Overlays">
      {SLOT_INDICES.map((slotIdx) => (
        <button
          key={slotIdx}
          ref={(el) => {
            badgeElsRef.current[slotIdx] = el;
          }}
          type="button"
          tabIndex={-1}
          className="fl-world-badge"
          style={{ visibility: 'hidden', transform: 'translate3d(-9999px, -9999px, 0)' }}
          onClick={(e) => handleBadgeClick(e, slotIdx)}
        />
      ))}

      <div
        ref={cardWrapperRef}
        className="fl-anchor-card-pos"
        style={{ visibility: 'hidden', transform: 'translate3d(-9999px, -9999px, 0)' }}
      >
        {actionCard ? (
          <section className="fl-action-card" aria-label={actionCard.title}>
            <div className="fl-action-card-head">
              <div>
                <div className="fl-action-card-title">{actionCard.title}</div>
                <div className="fl-action-card-sub">
                  {formatFloorShort(actionCard.floorId)}
                  {entityInfo?.summary ? ` · ${entityInfo.summary}` : ''}
                </div>
              </div>
              <button
                type="button"
                tabIndex={-1}
                className="fl-btn fl-btn-icon"
                aria-label="Close action card"
                onClick={(e) => {
                  blurTarget(e);
                  onDismissSelection();
                }}
              >
                <CloseIcon size={13} />
              </button>
            </div>

            <div className="fl-action-grid">
              {cappedButtons.map((btn) => {
                const blocked = !btn.preview.canExecute;
                const isSelected = activePreviewButton?.id === btn.id;
                return (
                  <button
                    key={btn.id}
                    type="button"
                    tabIndex={-1}
                    disabled={blocked}
                    className={`fl-btn fl-action-btn ${isSelected && !blocked ? 'fl-btn-primary' : ''}`}
                    onMouseEnter={() => setHoveredBtnId(btn.id)}
                    onClick={(e) => {
                      blurTarget(e);
                      if (!blocked) {
                        hudProps.dispatch(btn.command);
                      }
                    }}
                    title={blocked ? btn.preview.blockedReason : btn.preview.oneLineWhy}
                  >
                    <span className="fl-action-btn-label">{btn.label}</span>
                    {blocked && btn.preview.blockedReason ? (
                      <span className="fl-action-btn-blocked">{btn.preview.blockedReason}</span>
                    ) : null}
                  </button>
                );
              })}
            </div>

            {activePreviewButton ? (
              <div className="fl-preview-box">
                <p className="fl-preview-why">{activePreviewButton.preview.oneLineWhy}</p>
                {activePreviewButton.preview.deltas.length > 0 ? (
                  <div className="fl-delta-chips">
                    {activePreviewButton.preview.deltas.slice(0, 4).map((delta, i) => (
                      <span
                        key={`${delta.kpi}-${i}`}
                        className="fl-delta-chip"
                        data-sentiment={delta.sentiment}
                      >
                        {alwaysPairStatusIcons ? (
                          <StatusGlyph tone={deltaTone(delta.sentiment)} size={10} />
                        ) : null}
                        <span>
                          {delta.label}: {delta.formattedDelta}
                        </span>
                      </span>
                    ))}
                  </div>
                ) : null}
                {activePreviewButton.preview.riskFlags.map((flag) => (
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
            ) : null}
          </section>
        ) : null}
      </div>
    </div>
  );
}
