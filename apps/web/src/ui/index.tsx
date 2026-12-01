// ============================================================================
// FRONTIER AI LAB 3.0 — PREACT HUD MOUNT ENTRYPOINT (apps/web/src/ui/index.tsx)
// Exports mountHud(container, props) -> cleanup function.
// ============================================================================

import { render } from 'preact';
import type { HudMountProps } from '../shell/types.js';
import { HudApp } from './HudApp.js';
import './styles.css';

export function mountHud(container: HTMLElement, props: HudMountProps): () => void {
  render(<HudApp props={props} />, container);
  let unmounted = false;
  return () => {
    if (unmounted) return;
    unmounted = true;
    render(null, container);
  };
}
