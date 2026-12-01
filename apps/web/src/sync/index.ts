// ============================================================================
// FRONTIER AI LAB 3.0 — SYNC MODULE BARREL
// (apps/web/src/sync/index.ts)
// ============================================================================

export {
  BrowserIdbSaveStore,
  createIdbSaveStore,
  DEFAULT_IDB_DEBOUNCE_MS,
  DEFAULT_SLOT_ID,
  IDB_DB_NAME,
  IDB_DB_VERSION,
  IDB_META_STORE,
  IDB_SAVES_STORE,
  type IdbSaveStore,
  type IdbSaveStoreOptions,
} from './idbStore';

export {
  DEFAULT_CLOUD_DEBOUNCE_MS,
  SyncClient,
  type SyncClientOptions,
} from './SyncClient';
