// ============================================================================
// FRONTIER AI LAB 3.0 — THREE-FREE PUBLIC SCENE ENTRYPOINT (apps/web/src/scene/index.ts)
// Exposes createSceneController() matching apps/web/src/shell/types.ts 1:1
// without leaking any Three.js types into shell/ or debug/.
// ============================================================================

import type { ISceneController, SceneControllerOptions } from '../shell/types.js';
import { SceneRoot } from './SceneRoot.js';

export type {
  CameraAudioState,
  CameraViewMode,
  FloorFocusMode,
  InputDeviceMode,
  ISceneController,
  OffscreenEdge,
  PickProbeInfo,
  PickProbeListener,
  ProjectedAnchor,
  SceneControllerFactory,
  SceneControllerOptions,
} from '../shell/types.js';

export { SpatialEmitterRegistry } from './DiegeticAssetBinder.js';

export function createSceneController(options: SceneControllerOptions): ISceneController {
  return new SceneRoot(options);
}
