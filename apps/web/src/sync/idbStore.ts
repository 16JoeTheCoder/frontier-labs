// ============================================================================
// FRONTIER AI LAB 3.0 — OFFLINE-FIRST INDEXEDDB SAVE STORE
// (apps/web/src/sync/idbStore.ts)
// Zero Three.js / DOM rendering dependencies; graceful fallback in private
// browsing mode and Node test environments.
// ============================================================================

import type { SaveEnvelope } from '@frontier/protocol';

export const IDB_DB_NAME = 'frontier_ai_lab_saves';
export const IDB_DB_VERSION = 1;
export const IDB_SAVES_STORE = 'saves';
export const IDB_META_STORE = 'meta';
export const DEFAULT_SLOT_ID = 'main';
export const DEFAULT_IDB_DEBOUNCE_MS = 6_000; // 5,000–10,000 ms target window

const META_KEY_GUEST_ID = 'guest_id';
const META_KEY_PENDING_CLAIM = 'pending_oauth_claim';
const LS_SAVE_PREFIX = 'frontier_ai_lab_save_';
const LS_META_PREFIX = 'frontier_ai_lab_meta_';

interface MetaRecord {
  readonly key: string;
  readonly value: string | boolean;
}

export interface IdbSaveStoreOptions {
  dbName?: string;
  debounceMs?: number;
}

export interface IdbSaveStore {
  scheduleWrite(envelope: SaveEnvelope): void;
  flushNow(envelope?: SaveEnvelope): Promise<void>;
  loadLatest(slotId?: string): Promise<SaveEnvelope | null>;
  getOrCreateGuestId(): Promise<string>;
  setPendingClaim(flag: boolean): Promise<void>;
  hasPendingClaim(): Promise<boolean>;
  dispose(): void;
}

function getSafeLocalStorage(): Storage | null {
  try {
    if (typeof globalThis.localStorage !== 'undefined') {
      return globalThis.localStorage;
    }
  } catch {
    // Private browsing / restricted storage
  }
  return null;
}

function generateGuestId(): string {
  try {
    if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
      return `guest_${globalThis.crypto.randomUUID()}`;
    }
  } catch {
    // Fallback below
  }
  const rand = Math.random().toString(36).slice(2, 12);
  return `guest_${Date.now().toString(36)}_${rand}`;
}

export class BrowserIdbSaveStore implements IdbSaveStore {
  private readonly dbName: string;
  private readonly debounceMs: number;
  private dbPromise: Promise<IDBDatabase | null> | null = null;
  private openedDb: IDBDatabase | null = null;
  private useFallback = false;
  private disposed = false;

  private pendingEnvelope: SaveEnvelope | null = null;
  private debounceTimer: ReturnType<typeof globalThis.setTimeout> | null = null;

  // In-memory fallback (also used as fast cache when IDB is unavailable)
  private readonly memorySaves = new Map<string, SaveEnvelope>();
  private readonly memoryMeta = new Map<string, string | boolean>();

  constructor(options: IdbSaveStoreOptions = {}) {
    this.dbName = options.dbName ?? IDB_DB_NAME;
    this.debounceMs = options.debounceMs ?? DEFAULT_IDB_DEBOUNCE_MS;
  }

  public scheduleWrite(envelope: SaveEnvelope): void {
    if (this.disposed) return;
    this.pendingEnvelope = envelope;

    if (this.debounceTimer !== null) {
      globalThis.clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = globalThis.setTimeout(() => {
      this.debounceTimer = null;
      void this.flushNow();
    }, this.debounceMs);
  }

  public async flushNow(envelope?: SaveEnvelope): Promise<void> {
    if (this.debounceTimer !== null) {
      globalThis.clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }

    const target = envelope ?? this.pendingEnvelope;
    this.pendingEnvelope = null;
    if (!target) return;

    const slotId = target.slotId || DEFAULT_SLOT_ID;
    const record: SaveEnvelope = target.slotId === slotId ? target : { ...target, slotId };
    await this.writeSaveRecord(record);
  }

  public async loadLatest(slotId = DEFAULT_SLOT_ID): Promise<SaveEnvelope | null> {
    if (this.pendingEnvelope && (this.pendingEnvelope.slotId || DEFAULT_SLOT_ID) === slotId) {
      return this.pendingEnvelope;
    }

    const db = await this.getDb();
    if (db) {
      try {
        const result = await this.runTransaction<SaveEnvelope | undefined>(
          db,
          IDB_SAVES_STORE,
          'readonly',
          (store) => store.get(slotId),
        );
        if (result) {
          this.memorySaves.set(slotId, result);
          return result;
        }
      } catch {
        this.useFallback = true;
      }
    }

    const memHit = this.memorySaves.get(slotId);
    if (memHit) return memHit;

    const ls = getSafeLocalStorage();
    if (ls) {
      try {
        const raw = ls.getItem(`${LS_SAVE_PREFIX}${slotId}`);
        if (raw) {
          const parsed = JSON.parse(raw) as SaveEnvelope;
          this.memorySaves.set(slotId, parsed);
          return parsed;
        }
      } catch {
        // Ignore corrupted fallback JSON
      }
    }

    return null;
  }

  public async getOrCreateGuestId(): Promise<string> {
    const existing = await this.readMeta(META_KEY_GUEST_ID);
    if (typeof existing === 'string' && existing.length > 0) {
      return existing;
    }
    const created = generateGuestId();
    await this.writeMeta(META_KEY_GUEST_ID, created);
    return created;
  }

  public async setPendingClaim(flag: boolean): Promise<void> {
    this.memoryMeta.set(META_KEY_PENDING_CLAIM, flag);
    const ls = getSafeLocalStorage();
    if (ls) {
      try {
        if (flag) {
          ls.setItem(`${LS_META_PREFIX}${META_KEY_PENDING_CLAIM}`, '1');
        } else {
          ls.removeItem(`${LS_META_PREFIX}${META_KEY_PENDING_CLAIM}`);
        }
      } catch {
        // Ignore storage quota/security errors
      }
    }
    await this.writeMeta(META_KEY_PENDING_CLAIM, flag);
  }

  public async hasPendingClaim(): Promise<boolean> {
    const ls = getSafeLocalStorage();
    if (ls) {
      try {
        const raw = ls.getItem(`${LS_META_PREFIX}${META_KEY_PENDING_CLAIM}`);
        if (raw === '1') return true;
      } catch {
        // Ignore
      }
    }
    const value = await this.readMeta(META_KEY_PENDING_CLAIM);
    return value === true || value === '1';
  }

  public dispose(): void {
    this.disposed = true;
    if (this.debounceTimer !== null) {
      globalThis.clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.pendingEnvelope = null;
    if (this.openedDb) {
      try {
        this.openedDb.close();
      } catch {
        // Ignore close errors
      }
      this.openedDb = null;
    }
    this.dbPromise = null;
  }

  private async getDb(): Promise<IDBDatabase | null> {
    if (this.disposed || this.useFallback) return null;
    if (typeof globalThis.indexedDB === 'undefined' || globalThis.indexedDB === null) {
      this.useFallback = true;
      return null;
    }
    if (this.dbPromise) return this.dbPromise;

    this.dbPromise = new Promise<IDBDatabase | null>((resolve) => {
      try {
        const req = globalThis.indexedDB.open(this.dbName, IDB_DB_VERSION);

        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(IDB_SAVES_STORE)) {
            db.createObjectStore(IDB_SAVES_STORE, { keyPath: 'slotId' });
          }
          if (!db.objectStoreNames.contains(IDB_META_STORE)) {
            db.createObjectStore(IDB_META_STORE, { keyPath: 'key' });
          }
        };

        req.onsuccess = () => {
          const db = req.result;
          if (this.disposed) {
            try {
              db.close();
            } catch {
              // Ignore
            }
            resolve(null);
            return;
          }
          this.openedDb = db;
          resolve(db);
        };

        req.onerror = () => {
          this.useFallback = true;
          resolve(null);
        };

        req.onblocked = () => {
          this.useFallback = true;
          resolve(null);
        };
      } catch {
        // SecurityError / InvalidStateError in private browsing mode
        this.useFallback = true;
        resolve(null);
      }
    });

    return this.dbPromise;
  }

  private runTransaction<T>(
    db: IDBDatabase,
    storeName: string,
    mode: IDBTransactionMode,
    op: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      try {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        const request = op(store);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error('IDB request failed'));
        tx.onabort = () => reject(tx.error ?? new Error('IDB transaction aborted'));
      } catch (err) {
        reject(err);
      }
    });
  }

  private async writeSaveRecord(envelope: SaveEnvelope): Promise<void> {
    const slotId = envelope.slotId || DEFAULT_SLOT_ID;
    this.memorySaves.set(slotId, envelope);

    const db = await this.getDb();
    if (db) {
      try {
        await this.runTransaction(db, IDB_SAVES_STORE, 'readwrite', (store) => store.put(envelope));
        return;
      } catch {
        this.useFallback = true;
      }
    }

    const ls = getSafeLocalStorage();
    if (ls) {
      try {
        ls.setItem(`${LS_SAVE_PREFIX}${slotId}`, JSON.stringify(envelope));
      } catch {
        // Memory fallback already updated
      }
    }
  }

  private async readMeta(key: string): Promise<string | boolean | undefined> {
    const db = await this.getDb();
    if (db) {
      try {
        const record = await this.runTransaction<MetaRecord | undefined>(
          db,
          IDB_META_STORE,
          'readonly',
          (store) => store.get(key),
        );
        if (record !== undefined) {
          this.memoryMeta.set(key, record.value);
          return record.value;
        }
      } catch {
        this.useFallback = true;
      }
    }

    if (this.memoryMeta.has(key)) {
      return this.memoryMeta.get(key);
    }

    const ls = getSafeLocalStorage();
    if (ls) {
      try {
        const raw = ls.getItem(`${LS_META_PREFIX}${key}`);
        if (raw !== null) {
          return raw;
        }
      } catch {
        // Ignore
      }
    }

    return undefined;
  }

  private async writeMeta(key: string, value: string | boolean): Promise<void> {
    this.memoryMeta.set(key, value);

    const db = await this.getDb();
    if (db) {
      try {
        const record: MetaRecord = { key, value };
        await this.runTransaction(db, IDB_META_STORE, 'readwrite', (store) => store.put(record));
        return;
      } catch {
        this.useFallback = true;
      }
    }

    const ls = getSafeLocalStorage();
    if (ls) {
      try {
        ls.setItem(`${LS_META_PREFIX}${key}`, typeof value === 'boolean' ? (value ? '1' : '0') : value);
      } catch {
        // Memory fallback already updated
      }
    }
  }
}

export function createIdbSaveStore(options?: IdbSaveStoreOptions): IdbSaveStore {
  return new BrowserIdbSaveStore(options);
}
