// ============================================================================
// FRONTIER AI LAB 3.0 — CLOUD SYNC & AUTH CLIENT
// (apps/web/src/sync/SyncClient.ts)
// Offline-first IndexedDB + debounced Cloudflare D1 optimistic-locked saves.
// Zero Three.js imports; strictly excludes LocalDeviceSettings from cloud payloads.
// ============================================================================

import {
  MAX_SAVE_PAYLOAD_BYTES,
  SAVE_SCHEMA_VERSION,
  type SaveEnvelope,
  type SyncStatus,
} from '@frontier/protocol';
import type { AuthState, ConflictPayload, SyncController } from '../shell/types';
import {
  createIdbSaveStore,
  DEFAULT_IDB_DEBOUNCE_MS,
  DEFAULT_SLOT_ID,
  type IdbSaveStore,
} from './idbStore';

export const DEFAULT_CLOUD_DEBOUNCE_MS = 65_000; // 60,000–90,000 ms target window
const MAX_MIRRORED_HEADLINES = 3;

interface AuthMeResponse {
  authenticated?: boolean;
  user?: {
    id: string;
    email: string | null;
    displayName: string;
  } | null;
  expiresAt?: number;
}

interface ConflictResponseBody {
  error?: string;
  serverSnapshot?: SaveEnvelope | null;
}

export interface SyncClientOptions {
  slotId?: string;
  fetchImpl?: typeof fetch;
  idbStore?: IdbSaveStore;
  debounceMs?: number;
  idbDebounceMs?: number;
  onHydrateEnvelope?: (envelope: SaveEnvelope) => void;
  getLatestEnvelope?: () => SaveEnvelope;
  navigateImpl?: (url: string) => void;
}

function isNavigatorOffline(): boolean {
  try {
    return typeof globalThis.navigator !== 'undefined' && globalThis.navigator.onLine === false;
  } catch {
    return false;
  }
}

function defaultNavigate(url: string): void {
  if (typeof globalThis.window !== 'undefined' && globalThis.window.location) {
    globalThis.window.location.assign(url);
  }
}

/**
 * Strips any extraneous keys so LocalDeviceSettings can NEVER leak into D1 saves,
 * normalizes slotId/rev, and validates the 64 KB MAX_SAVE_PAYLOAD_BYTES ceiling.
 */
function buildBoundedCloudBody(
  envelope: SaveEnvelope,
  slotId: string,
  rev: number,
  updatedAt = envelope.updatedAt,
): string {
  const sanitized: SaveEnvelope = {
    schemaVersion: SAVE_SCHEMA_VERSION,
    slotId,
    rev,
    simSeed: envelope.simSeed,
    simDay: envelope.simDay,
    cashLeft: envelope.cashLeft,
    onboardingMask: envelope.onboardingMask,
    recentHeadlines: Array.isArray(envelope.recentHeadlines)
      ? envelope.recentHeadlines.slice(0, MAX_MIRRORED_HEADLINES)
      : [],
    cloudSettings: envelope.cloudSettings,
    updatedAt,
    state: envelope.state,
  };

  const json = JSON.stringify(sanitized);
  const byteLength = new TextEncoder().encode(json).byteLength;
  if (byteLength > MAX_SAVE_PAYLOAD_BYTES) {
    throw new Error(
      `Save payload (${byteLength} bytes) exceeds MAX_SAVE_PAYLOAD_BYTES (${MAX_SAVE_PAYLOAD_BYTES})`,
    );
  }
  return json;
}

function toConflictSummary(envelope: SaveEnvelope) {
  return {
    rev: envelope.rev,
    simDay: envelope.simDay,
    cashLeft: envelope.cashLeft,
    updatedAt: envelope.updatedAt,
  };
}

function areEnvelopesEquivalent(a: SaveEnvelope, b: SaveEnvelope): boolean {
  if (
    a.simSeed !== b.simSeed ||
    a.simDay !== b.simDay ||
    Math.trunc(a.cashLeft) !== Math.trunc(b.cashLeft) ||
    a.onboardingMask !== b.onboardingMask
  ) {
    return false;
  }
  try {
    return JSON.stringify(a.state) === JSON.stringify(b.state);
  } catch {
    return false;
  }
}

export class SyncClient implements SyncController {
  private readonly slotId: string;
  private readonly fetchImpl: typeof fetch;
  private readonly idbStore: IdbSaveStore;
  private readonly debounceMs: number;
  private readonly onHydrateEnvelope?: (envelope: SaveEnvelope) => void;
  private readonly getLatestEnvelope?: () => SaveEnvelope;
  private readonly navigateImpl: (url: string) => void;

  private status: SyncStatus = 'GUEST_LOCAL';
  private authState: AuthState = { mode: 'GUEST' };
  private conflict: ConflictPayload | null = null;
  private conflictLocalEnvelope: SaveEnvelope | null = null;
  private conflictCloudEnvelope: SaveEnvelope | null = null;

  private latestEnvelope: SaveEnvelope | null = null;
  private latestRev = 0;
  private hasSyncedRev = false;
  private dirty = false;
  private dirtyVersion = 0;

  private cloudTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
  private disposed = false;

  private readonly subscribers = new Set<() => void>();
  private readonly handleVisibilityChange: () => void;
  private readonly handlePageHide: () => void;

  constructor(options: SyncClientOptions = {}) {
    this.slotId = options.slotId ?? DEFAULT_SLOT_ID;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.idbStore =
      options.idbStore ??
      createIdbSaveStore({
        debounceMs: options.idbDebounceMs ?? DEFAULT_IDB_DEBOUNCE_MS,
      });
    this.debounceMs = options.debounceMs ?? DEFAULT_CLOUD_DEBOUNCE_MS;
    this.onHydrateEnvelope = options.onHydrateEnvelope;
    this.getLatestEnvelope = options.getLatestEnvelope;
    this.navigateImpl = options.navigateImpl ?? defaultNavigate;

    this.handleVisibilityChange = () => {
      if (typeof globalThis.document !== 'undefined' && globalThis.document.visibilityState === 'hidden') {
        this.flushOnUnload();
      }
    };
    this.handlePageHide = () => {
      this.flushOnUnload();
    };

    if (typeof globalThis.document !== 'undefined' && typeof globalThis.document.addEventListener === 'function') {
      globalThis.document.addEventListener('visibilitychange', this.handleVisibilityChange);
    }
    if (typeof globalThis.window !== 'undefined' && typeof globalThis.window.addEventListener === 'function') {
      globalThis.window.addEventListener('pagehide', this.handlePageHide);
    }
  }

  public getStatus(): SyncStatus {
    return this.status;
  }

  public getAuthState(): AuthState {
    return this.authState;
  }

  public getConflict(): ConflictPayload | null {
    return this.conflict;
  }

  public getLatestRev(): number {
    return this.latestRev;
  }

  public subscribe(cb: () => void): () => void {
    this.subscribers.add(cb);
    return () => {
      this.subscribers.delete(cb);
    };
  }

  public async bootstrap(): Promise<SaveEnvelope | null> {
    await this.idbStore.getOrCreateGuestId();
    const localSave = await this.idbStore.loadLatest(this.slotId);
    if (localSave) {
      this.latestEnvelope = localSave;
      this.latestRev = localSave.rev;
    }

    let meRes: Response;
    try {
      meRes = await this.fetchImpl('/api/auth/me', {
        method: 'GET',
        credentials: 'same-origin',
      });
    } catch {
      this.authState = { mode: 'GUEST' };
      this.status = 'OFFLINE';
      this.notify();
      return localSave;
    }

    if (meRes.status === 401 || !meRes.ok) {
      this.authState = { mode: 'GUEST' };
      this.status = isNavigatorOffline() ? 'OFFLINE' : 'GUEST_LOCAL';
      this.notify();
      return localSave;
    }

    let meData: AuthMeResponse;
    try {
      meData = (await meRes.json()) as AuthMeResponse;
    } catch {
      this.authState = { mode: 'GUEST' };
      this.status = 'GUEST_LOCAL';
      this.notify();
      return localSave;
    }

    if (!meData.authenticated || !meData.user) {
      this.authState = { mode: 'GUEST' };
      this.status = isNavigatorOffline() ? 'OFFLINE' : 'GUEST_LOCAL';
      this.notify();
      return localSave;
    }

    this.authState = {
      mode: 'AUTHENTICATED',
      displayName: meData.user.displayName,
      email: meData.user.email ?? undefined,
    };

    const pendingClaim = await this.idbStore.hasPendingClaim();

    if (localSave && (localSave.rev === 0 || pendingClaim)) {
      if (pendingClaim) {
        await this.idbStore.setPendingClaim(false);
      }
      return this.claimGuestSave(localSave);
    }

    if (pendingClaim) {
      await this.idbStore.setPendingClaim(false);
    }

    return this.fetchCloudOnBootstrap(localSave);
  }

  public markDirty(envelope: SaveEnvelope): void {
    if (this.disposed) return;

    const normalized: SaveEnvelope =
      envelope.slotId === this.slotId ? envelope : { ...envelope, slotId: this.slotId };
    this.latestEnvelope = normalized;
    this.dirty = true;
    this.dirtyVersion += 1;

    this.idbStore.scheduleWrite(normalized);

    if (this.status === 'CONFLICT_409') {
      // Never silently overwrite while a 409 conflict is unresolved.
      this.conflictLocalEnvelope = normalized;
      return;
    }

    if (this.authState.mode === 'AUTHENTICATED') {
      this.status = 'DIRTY_LOCAL';
      this.notify();
      this.scheduleCloudPut();
    } else {
      this.status = isNavigatorOffline() ? 'OFFLINE' : 'GUEST_LOCAL';
      this.notify();
    }
  }

  public async triggerMilestoneSync(envelope: SaveEnvelope): Promise<void> {
    if (this.disposed) return;

    const normalized: SaveEnvelope =
      envelope.slotId === this.slotId ? envelope : { ...envelope, slotId: this.slotId };
    this.latestEnvelope = normalized;
    this.dirty = true;
    this.dirtyVersion += 1;

    this.clearCloudTimer();
    await this.idbStore.flushNow(normalized);

    if (this.status === 'CONFLICT_409') {
      this.conflictLocalEnvelope = normalized;
      return;
    }

    if (this.authState.mode !== 'AUTHENTICATED') {
      this.status = isNavigatorOffline() ? 'OFFLINE' : 'GUEST_LOCAL';
      this.notify();
      return;
    }

    await this.pushToCloud(normalized);
  }

  public signInWithGoogle(): void {
    this.clearCloudTimer();
    const envToFlush = this.latestEnvelope ?? this.getLatestEnvelope?.() ?? undefined;

    void Promise.allSettled([
      this.idbStore.flushNow(envToFlush),
      this.idbStore.setPendingClaim(true),
    ]).finally(() => {
      this.navigateImpl('/api/auth/google/start');
    });
  }

  public async signOut(): Promise<void> {
    this.clearCloudTimer();
    if (this.dirty && this.latestEnvelope) {
      await this.idbStore.flushNow(this.latestEnvelope);
    }

    try {
      await this.fetchImpl('/api/auth/logout', {
        method: 'POST',
        credentials: 'same-origin',
      });
    } catch {
      // Reset local auth state even if network is unreachable
    }

    this.authState = { mode: 'GUEST' };
    this.clearConflictState();
    this.hasSyncedRev = false;
    this.status = isNavigatorOffline() ? 'OFFLINE' : 'GUEST_LOCAL';
    this.notify();
  }

  public async resolveConflict(choice: 'KEEP_LOCAL' | 'LOAD_CLOUD'): Promise<SaveEnvelope> {
    if (!this.conflict || !this.conflictLocalEnvelope || !this.conflictCloudEnvelope) {
      throw new Error('No active sync conflict to resolve');
    }

    const localEnv = this.conflictLocalEnvelope;
    const cloudEnv = this.conflictCloudEnvelope;

    if (choice === 'LOAD_CLOUD') {
      await this.idbStore.flushNow(cloudEnv);
      this.latestEnvelope = cloudEnv;
      this.latestRev = cloudEnv.rev;
      this.hasSyncedRev = true;
      this.dirty = false;
      this.clearConflictState();
      this.status = 'SYNCED';
      this.notify();
      this.onHydrateEnvelope?.(cloudEnv);
      return cloudEnv;
    }

    // KEEP_LOCAL: retry PUT /api/saves/:slotId using server's latest rev
    const retryUpdatedAt = Date.now();
    const body = buildBoundedCloudBody(localEnv, this.slotId, cloudEnv.rev, retryUpdatedAt);

    this.status = 'SYNCING';
    this.notify();

    let res: Response;
    try {
      res = await this.fetchImpl(`/api/saves/${this.slotId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body,
        credentials: 'same-origin',
      });
    } catch (err) {
      this.status = 'OFFLINE';
      this.notify();
      throw err;
    }

    if (res.status === 200) {
      const saved = (await res.json()) as SaveEnvelope;
      await this.idbStore.flushNow(saved);
      this.latestEnvelope = saved;
      this.latestRev = saved.rev;
      this.hasSyncedRev = true;
      this.dirty = false;
      this.clearConflictState();
      this.status = 'SYNCED';
      this.notify();
      this.onHydrateEnvelope?.(saved);
      return saved;
    }

    if (res.status === 409) {
      const data = (await res.json().catch(() => ({}))) as ConflictResponseBody;
      if (data.serverSnapshot) {
        this.enterConflict(localEnv, data.serverSnapshot);
      } else {
        this.status = 'CONFLICT_409';
        this.notify();
      }
      throw new Error('Conflict resolution raced with a newer server save');
    }

    this.status = 'CONFLICT_409';
    this.notify();
    throw new Error(`Failed to resolve conflict (HTTP ${res.status})`);
  }

  public dispose(): void {
    this.disposed = true;
    this.clearCloudTimer();
    this.subscribers.clear();

    if (typeof globalThis.document !== 'undefined' && typeof globalThis.document.removeEventListener === 'function') {
      globalThis.document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    }
    if (typeof globalThis.window !== 'undefined' && typeof globalThis.window.removeEventListener === 'function') {
      globalThis.window.removeEventListener('pagehide', this.handlePageHide);
    }

    this.idbStore.dispose();
  }

  private async claimGuestSave(localSave: SaveEnvelope): Promise<SaveEnvelope | null> {
    let body: string;
    try {
      body = buildBoundedCloudBody(localSave, this.slotId, localSave.rev);
    } catch {
      this.status = 'DIRTY_LOCAL';
      this.notify();
      return localSave;
    }

    let claimRes: Response;
    try {
      claimRes = await this.fetchImpl(`/api/saves/${this.slotId}/claim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        credentials: 'same-origin',
      });
    } catch {
      this.status = 'OFFLINE';
      this.notify();
      return localSave;
    }

    if (claimRes.status === 201) {
      const claimed = (await claimRes.json()) as SaveEnvelope;
      await this.idbStore.flushNow(claimed);
      this.latestEnvelope = claimed;
      this.latestRev = claimed.rev;
      this.hasSyncedRev = true;
      this.dirty = false;
      this.clearConflictState();
      this.status = 'SYNCED';
      this.notify();
      this.onHydrateEnvelope?.(claimed);
      return claimed;
    }

    if (claimRes.status === 409) {
      const data = (await claimRes.json().catch(() => ({}))) as ConflictResponseBody;
      if (data.serverSnapshot) {
        if (!areEnvelopesEquivalent(localSave, data.serverSnapshot)) {
          this.enterConflict(localSave, data.serverSnapshot);
          return localSave;
        }
        await this.idbStore.flushNow(data.serverSnapshot);
        this.latestEnvelope = data.serverSnapshot;
        this.latestRev = data.serverSnapshot.rev;
        this.hasSyncedRev = true;
        this.dirty = false;
        this.clearConflictState();
        this.status = 'SYNCED';
        this.notify();
        this.onHydrateEnvelope?.(data.serverSnapshot);
        return data.serverSnapshot;
      }
      return this.fetchCloudOnBootstrap(localSave);
    }

    this.status = 'DIRTY_LOCAL';
    this.notify();
    return localSave;
  }

  private async fetchCloudOnBootstrap(localSave: SaveEnvelope | null): Promise<SaveEnvelope | null> {
    let getRes: Response;
    try {
      getRes = await this.fetchImpl(`/api/saves/${this.slotId}`, {
        method: 'GET',
        credentials: 'same-origin',
      });
    } catch {
      this.status = 'OFFLINE';
      this.notify();
      return localSave;
    }

    if (getRes.status === 404) {
      if (localSave) {
        const uploaded = await this.pushToCloud(localSave, 0);
        return uploaded ?? localSave;
      }
      this.latestRev = 0;
      this.hasSyncedRev = true;
      this.status = 'SYNCED';
      this.notify();
      return null;
    }

    if (!getRes.ok) {
      this.status = localSave ? 'DIRTY_LOCAL' : 'OFFLINE';
      this.notify();
      return localSave;
    }

    const cloudSave = (await getRes.json()) as SaveEnvelope;

    if (!localSave) {
      await this.idbStore.flushNow(cloudSave);
      this.latestEnvelope = cloudSave;
      this.latestRev = cloudSave.rev;
      this.hasSyncedRev = true;
      this.dirty = false;
      this.status = 'SYNCED';
      this.notify();
      this.onHydrateEnvelope?.(cloudSave);
      return cloudSave;
    }

    const equivalent = areEnvelopesEquivalent(localSave, cloudSave);
    if (!equivalent) {
      if (localSave.rev < cloudSave.rev && localSave.updatedAt > cloudSave.updatedAt) {
        this.enterConflict(localSave, cloudSave);
        return localSave;
      }
      if (localSave.rev > cloudSave.rev) {
        this.enterConflict(localSave, cloudSave);
        return localSave;
      }
      if (localSave.rev === cloudSave.rev && localSave.updatedAt > cloudSave.updatedAt) {
        this.latestEnvelope = localSave;
        this.latestRev = cloudSave.rev;
        this.hasSyncedRev = true;
        this.dirty = true;
        this.status = 'DIRTY_LOCAL';
        this.notify();
        this.scheduleCloudPut();
        return localSave;
      }
    }

    await this.idbStore.flushNow(cloudSave);
    this.latestEnvelope = cloudSave;
    this.latestRev = cloudSave.rev;
    this.hasSyncedRev = true;
    this.dirty = false;
    this.clearConflictState();
    this.status = 'SYNCED';
    this.notify();
    this.onHydrateEnvelope?.(cloudSave);
    return cloudSave;
  }

  private scheduleCloudPut(): void {
    this.clearCloudTimer();
    this.cloudTimer = globalThis.setTimeout(() => {
      this.cloudTimer = null;
      if (this.disposed || this.status === 'CONFLICT_409' || this.authState.mode !== 'AUTHENTICATED') {
        return;
      }
      const env = this.latestEnvelope ?? this.getLatestEnvelope?.();
      if (env && this.dirty) {
        void this.pushToCloud(env);
      }
    }, this.debounceMs);
  }

  private async pushToCloud(envelope: SaveEnvelope, overrideRev?: number): Promise<SaveEnvelope | null> {
    if (this.disposed) return null;

    const revToSend =
      overrideRev !== undefined ? overrideRev : this.hasSyncedRev ? this.latestRev : envelope.rev;
    const versionAtStart = this.dirtyVersion;

    let body: string;
    try {
      body = buildBoundedCloudBody(envelope, this.slotId, revToSend);
    } catch {
      return null;
    }

    this.status = 'SYNCING';
    this.notify();

    let res: Response;
    try {
      res = await this.fetchImpl(`/api/saves/${this.slotId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body,
        credentials: 'same-origin',
      });
    } catch {
      this.status = 'OFFLINE';
      this.notify();
      return null;
    }

    if (res.status === 200) {
      const saved = (await res.json()) as SaveEnvelope;
      this.latestRev = saved.rev;
      this.hasSyncedRev = true;

      if (this.dirtyVersion === versionAtStart) {
        this.latestEnvelope = saved;
        this.dirty = false;
        this.status = 'SYNCED';
        await this.idbStore.flushNow(saved);
      } else {
        this.status = 'DIRTY_LOCAL';
        this.scheduleCloudPut();
      }

      this.notify();
      return saved;
    }

    if (res.status === 409) {
      const data = (await res.json().catch(() => ({}))) as ConflictResponseBody;
      if (data.serverSnapshot) {
        this.enterConflict(envelope, data.serverSnapshot);
      } else {
        this.clearCloudTimer();
        this.status = 'CONFLICT_409';
        this.notify();
      }
      return null;
    }

    if (res.status === 401) {
      this.clearCloudTimer();
      this.authState = { mode: 'GUEST' };
      this.status = 'GUEST_LOCAL';
      this.notify();
      return null;
    }

    this.status = 'DIRTY_LOCAL';
    this.notify();
    return null;
  }

  private flushOnUnload(): void {
    if (this.disposed) return;

    const env = this.latestEnvelope ?? (this.dirty ? this.getLatestEnvelope?.() : undefined);
    void this.idbStore.flushNow(env ?? undefined);

    if (
      this.authState.mode !== 'AUTHENTICATED' ||
      !this.dirty ||
      this.status === 'CONFLICT_409' ||
      !env
    ) {
      return;
    }

    this.clearCloudTimer();

    const revToSend = this.hasSyncedRev ? this.latestRev : env.rev;
    let body: string;
    try {
      body = buildBoundedCloudBody(env, this.slotId, revToSend);
    } catch {
      return;
    }

    try {
      void this.fetchImpl(`/api/saves/${this.slotId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body,
        keepalive: true,
        credentials: 'same-origin',
      });
    } catch {
      // Unload best-effort; local IDB already flushed
    }
  }

  private enterConflict(localEnv: SaveEnvelope, cloudEnv: SaveEnvelope): void {
    this.clearCloudTimer();
    this.conflictLocalEnvelope = localEnv;
    this.conflictCloudEnvelope = cloudEnv;
    this.conflict = {
      local: toConflictSummary(localEnv),
      cloud: toConflictSummary(cloudEnv),
    };
    this.status = 'CONFLICT_409';
    this.notify();
  }

  private clearConflictState(): void {
    this.conflict = null;
    this.conflictLocalEnvelope = null;
    this.conflictCloudEnvelope = null;
  }

  private clearCloudTimer(): void {
    if (this.cloudTimer !== null) {
      globalThis.clearTimeout(this.cloudTimer);
      this.cloudTimer = null;
    }
  }

  private notify(): void {
    for (const cb of this.subscribers) {
      cb();
    }
  }
}
