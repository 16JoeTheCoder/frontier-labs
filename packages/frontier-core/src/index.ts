// ============================================================================
// FRONTIER AI LAB 3.0 — @frontier/core PUBLIC EXPORTS
// ============================================================================

export {
  createPrng,
  nextFloat01,
  nextIntRange,
  nextUint32,
  type PrngState,
} from './prng.js';

export {
  BOARD_ENTITY_ID,
  BOARD_NUMERIC_ID,
  TICKS_PER_DAY,
  UNIT_COSTS,
  createSimBuffers,
  createSimulation,
  dispatchCommand,
  findDesk,
  findRack,
  findStaff,
  getAnchoredActionCard,
  hashSimState,
  publishSnapshot,
  pushAudioCue,
  stepFixed,
  type CoolerUnit,
  type CrisisKind,
  type CrisisSlot,
  type DeskTaskKind,
  type DeskUnit,
  type PowerCellUnit,
  type PreviewCommandFn,
  type RackUnit,
  type SimBuffers,
  type SimSpeed,
  type SimState,
  type StaffUnit,
} from './simulation.js';

export {
  FrontierCoreIntuition,
  getKpiDrivers,
  getRecentTimeline,
  previewCommand,
} from './intuition.js';

export {
  createDefaultCloudSettings,
  deserializeSave,
  migrateSave,
  serializeSave,
  serializeSaveToJson,
  utf8ByteLength,
  type SerializeSaveOptions,
  type SerializedSimState,
  type SerializedTimelineEntry,
} from './persistence.js';
