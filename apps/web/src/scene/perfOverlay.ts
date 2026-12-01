// ============================================================================
// FRONTIER AI LAB 3.0 — ?perf=1 LIVE TELEMETRY & CONTEXT-LOSS STRESS OVERLAY
// Tracks draw calls <= 65, tris <= 180k, 1% low FPS >= 55, WEBGL_multi_draw,
// geometry/texture leak delta = 0, and 1-click "Simulate Context Loss" button.
// ============================================================================

import type { QualityTierId } from '@frontier/protocol';

const FPS_WINDOW_SIZE = 120;

export interface PerfOverlaySample {
  dtSec: number;
  drawCalls: number;
  triangles: number;
  programs: number;
  geometries: number;
  textures: number;
  multiDrawSupported: boolean;
  qualityTier: QualityTierId;
  renderScale: number;
  contextLost: boolean;
}

export class PerfOverlay {
  private readonly rootEl: HTMLDivElement;
  private readonly statsEl: HTMLPreElement;
  private readonly lossBtn: HTMLButtonElement;
  private readonly fpsRing = new Float32Array(FPS_WINDOW_SIZE);
  private readonly sortedScratch = new Float32Array(FPS_WINDOW_SIZE);

  private ringHead = 0;
  private ringCount = 0;
  private baselineGeos = -1;
  private baselineTexs = -1;
  private uiAccumSec = 0.25;
  private visible = false;

  constructor(mountParent: HTMLElement, onSimulateContextLoss: () => void) {
    this.rootEl = document.createElement('div');
    this.rootEl.setAttribute('data-frontier-perf', '1');
    this.rootEl.style.cssText = [
      'position:fixed',
      'top:12px',
      'right:12px',
      'z-index:90',
      'padding:10px 12px',
      'border-radius:10px',
      'background:rgba(18,22,30,0.88)',
      'border:1px solid rgba(148,163,184,0.28)',
      'color:#e2e8f0',
      'font:11px/1.45 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace',
      'backdrop-filter:blur(8px)',
      'pointer-events:auto',
      'user-select:none',
      'min-width:228px',
      'box-shadow:0 8px 24px rgba(0,0,0,0.35)',
    ].join(';');

    this.statsEl = document.createElement('pre');
    this.statsEl.style.cssText = 'margin:0 0 8px 0;white-space:pre;font:inherit;';
    this.statsEl.textContent = '3D Perf Probe booting...';

    this.lossBtn = document.createElement('button');
    this.lossBtn.type = 'button';
    this.lossBtn.tabIndex = -1;
    this.lossBtn.textContent = 'Simulate Context Loss';
    this.lossBtn.style.cssText = [
      'width:100%',
      'padding:5px 8px',
      'border-radius:6px',
      'border:1px solid rgba(248,113,113,0.45)',
      'background:rgba(127,29,29,0.55)',
      'color:#fecaca',
      'font:600 11px/1.2 system-ui,-apple-system,sans-serif',
      'cursor:pointer',
    ].join(';');

    const handleBtnClick = (ev: Event): void => {
      ev.preventDefault();
      this.lossBtn.blur();
      onSimulateContextLoss();
    };
    this.lossBtn.addEventListener('click', handleBtnClick);

    this.rootEl.appendChild(this.statsEl);
    this.rootEl.appendChild(this.lossBtn);
    this.rootEl.style.display = 'none';
    mountParent.appendChild(this.rootEl);
  }

  public setVisible(visible: boolean): void {
    this.visible = visible;
    this.rootEl.style.display = visible ? 'block' : 'none';
  }

  public isVisible(): boolean {
    return this.visible;
  }

  public lockMemoryBaseline(geometries: number, textures: number): void {
    this.baselineGeos = geometries;
    this.baselineTexs = textures;
  }

  public update(sample: PerfOverlaySample): void {
    if (!this.visible) return;

    if (sample.dtSec > 0.0005 && sample.dtSec < 0.5) {
      this.fpsRing[this.ringHead] = 1 / sample.dtSec;
      this.ringHead = (this.ringHead + 1) % FPS_WINDOW_SIZE;
      if (this.ringCount < FPS_WINDOW_SIZE) {
        this.ringCount += 1;
      }
    }

    this.uiAccumSec += sample.dtSec;
    if (this.uiAccumSec < 0.2) return;
    this.uiAccumSec = 0;

    if (this.baselineGeos < 0 && !sample.contextLost) {
      this.baselineGeos = sample.geometries;
      this.baselineTexs = sample.textures;
    }

    let avgFps = 60;
    let low1PctFps = 60;
    if (this.ringCount > 0) {
      let sum = 0;
      for (let i = 0; i < this.ringCount; i++) {
        const v = this.fpsRing[i]!;
        sum += v;
        this.sortedScratch[i] = v;
      }
      avgFps = sum / this.ringCount;
      const sub = this.sortedScratch.subarray(0, this.ringCount);
      sub.sort();
      const lowIdx = Math.max(0, Math.floor(this.ringCount * 0.01));
      low1PctFps = sub[lowIdx] ?? avgFps;
    }

    const callCap = sample.qualityTier === 'LOW' ? 65 : 90;
    const triCapK = sample.qualityTier === 'LOW' ? 180 : 260;
    const trisK = (sample.triangles / 1000).toFixed(1);
    const geoDelta = this.baselineGeos >= 0 ? sample.geometries - this.baselineGeos : 0;
    const texDelta = this.baselineTexs >= 0 ? sample.textures - this.baselineTexs : 0;
    const fmtDelta = (n: number): string => (n > 0 ? `+${n}` : `${n}`);

    this.statsEl.textContent =
      `Tier: ${sample.qualityTier} · Scale: ${sample.renderScale.toFixed(2)}x` +
      (sample.contextLost ? ' [LOST]' : '') +
      `\nFPS: ${Math.round(avgFps)} · 1% Low: ${Math.round(low1PctFps)} (>=55)` +
      `\nCalls: ${sample.drawCalls} / ${callCap}` +
      `\nTris: ${trisK}k / ${triCapK}k` +
      `\nShaders: ${sample.programs} · WEBGL_multi_draw: ${sample.multiDrawSupported ? 'ON' : 'FALLBACK'}` +
      `\nLeak Delta Geo/Tex: ${fmtDelta(geoDelta)} / ${fmtDelta(texDelta)}`;
  }

  public dispose(): void {
    this.rootEl.parentElement?.removeChild(this.rootEl);
  }
}
