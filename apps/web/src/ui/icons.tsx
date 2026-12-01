// ============================================================================
// FRONTIER AI LAB 3.0 — CRISP INLINE SVG ICONS (ZERO EXTERNAL ICON PACKS)
// ============================================================================

import type { SyncStatus } from '@frontier/protocol';
import type { MetricStatusTone } from './format.js';

interface IconProps {
  readonly size?: number;
  readonly className?: string;
}

export function SyncStatusIcon({
  status,
  size = 16,
}: {
  readonly status: SyncStatus;
  readonly size?: number;
}) {
  switch (status) {
    case 'SYNCED':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <path
            d="M5.5 14.5h9a3.5 3.5 0 0 0 .4-6.98A4.8 4.8 0 0 0 5.6 6.7a3.2 3.2 0 0 0-.1 7.8Z"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="m7.6 10.6 1.7 1.7 3.3-3.5"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'SYNCING':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          className="fl-spin"
          aria-hidden="true"
        >
          <path
            d="M15.6 10a5.6 5.6 0 1 1-1.6-3.95"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <path
            d="M14.3 3.8v2.7h-2.7"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'DIRTY_LOCAL':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <path
            d="M5.5 14.5h9a3.5 3.5 0 0 0 .4-6.98A4.8 4.8 0 0 0 5.6 6.7a3.2 3.2 0 0 0-.1 7.8Z"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="15" cy="5.2" r="2.6" fill="currentColor" />
        </svg>
      );
    case 'CONFLICT_409':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <path
            d="M10 3.2 17.2 16H2.8L10 3.2Z"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinejoin="round"
          />
          <path d="M10 8v3.6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          <circle cx="10" cy="13.8" r="0.9" fill="currentColor" />
        </svg>
      );
    case 'OFFLINE':
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <path
            d="M5.5 14.5h8.2m1.8-1a3.4 3.4 0 0 0-.6-6.0A4.8 4.8 0 0 0 7.1 5.4"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
          <path d="M3.5 3.5 16.5 16.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
        </svg>
      );
    case 'GUEST_LOCAL':
    default:
      return (
        <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <rect
            x="3.5"
            y="4"
            width="13"
            height="9.5"
            rx="1.8"
            stroke="currentColor"
            strokeWidth="1.6"
          />
          <path d="M7 16.2h6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      );
  }
}

export function StatusGlyph({
  tone,
  size = 11,
}: {
  readonly tone: MetricStatusTone;
  readonly size?: number;
}) {
  if (tone === 'good') {
    return (
      <svg width={size} height={size} viewBox="0 0 12 12" fill="none" aria-hidden="true">
        <path
          d="M2.2 6.3 4.8 8.9 9.8 3.3"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (tone === 'danger') {
    return (
      <svg width={size} height={size} viewBox="0 0 12 12" fill="none" aria-hidden="true">
        <path
          d="M6 1.5 10.8 10H1.2L6 1.5Z"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
        <path d="M6 4.6v2.3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    );
  }
  if (tone === 'warn') {
    return (
      <svg width={size} height={size} viewBox="0 0 12 12" fill="none" aria-hidden="true">
        <circle cx="6" cy="6" r="4.5" stroke="currentColor" strokeWidth="1.5" />
        <path d="M6 3.7v2.7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        <circle cx="6" cy="8.4" r="0.7" fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <circle cx="6" cy="6" r="3" fill="currentColor" opacity="0.65" />
    </svg>
  );
}

export function SettingsIcon({ size = 15, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
      <circle cx="10" cy="10" r="2.7" stroke="currentColor" strokeWidth="1.7" />
      <path
        d="M10 2.8v2m0 10.4v2M4.9 4.9l1.4 1.4m7.4 7.4 1.4 1.4M2.8 10h2m10.4 0h2M4.9 15.1l1.4-1.4m7.4-7.4 1.4-1.4"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function BoardroomIcon({ size = 15, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
      <rect x="3" y="6.2" width="14" height="10" rx="2" stroke="currentColor" strokeWidth="1.6" />
      <path
        d="M7.2 6.2V4.8c0-.8.6-1.4 1.4-1.4h2.8c.8 0 1.4.6 1.4 1.4v1.4"
        stroke="currentColor"
        strokeWidth="1.6"
      />
      <path d="M3 10.5h14" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}

export function CloseIcon({ size = 14, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path
        d="m4 4 8 8m0-8-8 8"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function FloorStackIcon({ size = 14, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path
        d="M8 2.2 14 5.4 8 8.6 2 5.4 8 2.2Z"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
      <path
        d="m2.5 8.6 5.5 2.9 5.5-2.9M2.5 11.4 8 14.3l5.5-2.9"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function SparkHintIcon({ size = 15, className }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
      <path
        d="M10 3.2a4.8 4.8 0 0 0-3 8.5c.6.5 1 1.2 1 2h4c0-.8.4-1.5 1-2a4.8 4.8 0 0 0-3-8.5Z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path d="M8.2 16.4h3.6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}
