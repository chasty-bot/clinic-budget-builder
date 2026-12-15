import type { ProjectBundle } from "@/lib/projectStore";

/**
 * IndexedDB local draft layer (not the formal store, not a cloud backup).
 * Each draft carries:
 *  - baseVersion:  the persisted version the edits were based on
 *  - draftVersion: the persisted version this draft would become (baseVersion + 1)
 *  - revision:     monotonic per-write counter; an older revision never overwrites a newer one
 */
export interface ProjectDraft {
  projectId: string;
  baseVersion: number;
  draftVersion: number;
  revision: number;
  syncedToMain: boolean;
  bundle: ProjectBundle;
  savedAt: string;
}

export type DraftWriteResult =
  | { status: "committed"; revision: number }
  | { status: "stale_rejected"; currentRevision: number }
  | { status: "unavailable" };

const DB_NAME = "clinic_builder_drafts";
const STORE = "drafts";

let dbPromise: Promise<IDBDatabase | null> | null = null;

export function resetDraftDbForTests() {
  dbPromise = null;
}

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    let req: IDBOpenDBRequest;
    try {
      if (typeof indexedDB === "undefined") return resolve(null);
      req = indexedDB.open(DB_NAME, 1);
    } catch {
      return resolve(null); // e.g. SecurityError in some private-browsing modes
    }
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE))
        req.result.createObjectStore(STORE, { keyPath: "projectId" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
  return dbPromise;
}

let lastRevision = 0;
/** Monotonic across reloads (time based) and within a tab (counter). */
export function nextRevision(): number {
  lastRevision = Math.max(lastRevision + 1, Date.now());
  return lastRevision;
}

/**
 * Atomic compare-and-put in one readwrite transaction. Settles only in oncomplete / onabort /
 * onerror, exactly once; a stale revision aborts the transaction and reports stale_rejected.
 */
export async function putDraft(draft: ProjectDraft): Promise<DraftWriteResult> {
  const db = await openDb();
  if (!db) return { status: "unavailable" };
  return new Promise<DraftWriteResult>((resolve, reject) => {
    let settled = false;
    const done = (fn: () => void) => {
      if (!settled) {
        settled = true;
        fn();
      }
    };
    let staleRevision: number | null = null;
    let tx: IDBTransaction;
    try {
      tx = db.transaction(STORE, "readwrite");
    } catch (e) {
      return reject(e);
    }
    const store = tx.objectStore(STORE);
    const getReq = store.get(draft.projectId);
    getReq.onsuccess = () => {
      const existing = getReq.result as ProjectDraft | undefined;
      if (existing && existing.revision >= draft.revision) {
        staleRevision = existing.revision;
        tx.abort();
        return;
      }
      store.put(draft);
    };
    tx.oncomplete = () => done(() => resolve({ status: "committed", revision: draft.revision }));
    tx.onabort = () =>
      done(() =>
        staleRevision !== null
          ? resolve({ status: "stale_rejected", currentRevision: staleRevision })
          : reject(tx.error ?? new Error("Draft transaction aborted")),
      );
    tx.onerror = () => done(() => reject(tx.error ?? new Error("Draft transaction failed")));
  });
}

export async function getDraft(projectId: string): Promise<unknown> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).get(projectId);
    let value: unknown = null;
    req.onsuccess = () => {
      value = req.result ?? null;
    };
    tx.oncomplete = () => resolve(value);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

/**
 * Marks a draft synced only when the committed revision is at least the draft's revision,
 * so an older successful save never flags a newer unsynced draft.
 */
export async function markDraftSynced(
  projectId: string,
  committedRevision: number,
  savedVersion: number,
): Promise<boolean> {
  const db = await openDb();
  if (!db) return false;
  return new Promise((resolve, reject) => {
    let changed = false;
    const tx = db.transaction(STORE, "readwrite");
    const store = tx.objectStore(STORE);
    const req = store.get(projectId);
    req.onsuccess = () => {
      const d = req.result as ProjectDraft | undefined;
      if (d && d.revision <= committedRevision) {
        store.put({
          ...d,
          syncedToMain: true,
          draftVersion: savedVersion,
          baseVersion: savedVersion - 1,
        });
        changed = true;
      }
    };
    tx.oncomplete = () => resolve(changed);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export async function deleteDraft(projectId: string): Promise<void> {
  const db = await openDb();
  if (!db) return;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(projectId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export type DraftDecision =
  | { use: "persisted"; reason: "no_draft" | "draft_older" | "same_version" }
  | { use: "draft"; draft: ProjectDraft }
  | { use: "persisted"; reason: "conflict"; isolated: unknown };

function isWellFormed(d: unknown): d is ProjectDraft {
  if (!d || typeof d !== "object") return false;
  const x = d as Partial<ProjectDraft>;
  return (
    typeof x.projectId === "string" &&
    Number.isInteger(x.draftVersion) &&
    Number.isInteger(x.baseVersion) &&
    Number.isInteger(x.revision) &&
    !!x.bundle &&
    typeof x.bundle === "object"
  );
}

/**
 * Version arbitration (syncedToMain is informational only; updatedAt is never used):
 *   draftVersion >  persisted -> draft
 *   draftVersion === persisted -> persisted
 *   draftVersion <  persisted -> persisted
 *   missing / malformed version on either side -> conflict, draft isolated, persisted kept
 */
export function resolveDraft(draft: unknown, persistedVersion: number | null): DraftDecision {
  if (draft === null || draft === undefined) return { use: "persisted", reason: "no_draft" };
  if (!isWellFormed(draft) || persistedVersion === null || !Number.isInteger(persistedVersion)) {
    return { use: "persisted", reason: "conflict", isolated: draft };
  }
  if (draft.draftVersion > persistedVersion) return { use: "draft", draft };
  if (draft.draftVersion === persistedVersion) return { use: "persisted", reason: "same_version" };
  return { use: "persisted", reason: "draft_older" };
}
