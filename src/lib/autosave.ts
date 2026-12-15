import {
  commitErrorMessage,
  commitProject,
  getProjectRepository,
  type CommitResult,
  type ProjectBundle,
  type ProjectRepository,
} from "@/lib/projectStore";
import { markDraftSynced } from "@/lib/projectDraftStore";

export type ProjectSaveState =
  | { kind: "saved" }
  | { kind: "saving" }
  | { kind: "conflict"; message: string }
  | { kind: "error"; message: string };

interface PendingEntry {
  bundle: ProjectBundle;
  /** Draft revision of this bundle (0 when no draft layer). */
  revision: number;
}

/**
 * App-wide autosave queue (one per tab). Pending bundles are keyed by project id and survive
 * leaving the workspace, so a failed or conflicting save is never dropped from memory.
 * Every formal write goes through commitProject (Web Lock + baseVersion check).
 */
export class AutosaveQueue {
  private pending = new Map<string, PendingEntry>();
  private base = new Map<string, number>();
  private states = new Map<string, ProjectSaveState>();
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inflight = new Map<string, Promise<void>>();
  private rerun = new Set<string>();
  private unloadInstalled = false;

  constructor(
    private readonly getRepo: () => ProjectRepository,
    private readonly delayMs: number,
  ) {}

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit() {
    for (const fn of [...this.listeners]) fn();
  }

  getState(projectId: string): ProjectSaveState {
    return this.states.get(projectId) ?? { kind: "saved" };
  }

  /** Projects with unsaved data (pending, failed or conflicting). */
  unsavedProjectIds(): string[] {
    return [...this.pending.keys()];
  }

  getPending(projectId: string): ProjectBundle | null {
    return this.pending.get(projectId)?.bundle ?? null;
  }

  /** The persisted version the next commit for this project is based on. */
  setBaseVersion(projectId: string, version: number) {
    this.base.set(projectId, version);
  }

  getBaseVersion(projectId: string): number | undefined {
    return this.base.get(projectId);
  }

  hasPending(projectId?: string) {
    return projectId ? this.pending.has(projectId) : this.pending.size > 0;
  }

  schedule(bundle: ProjectBundle, revision = 0) {
    const id = bundle.project.id;
    this.pending.set(id, { bundle, revision });
    const st = this.states.get(id);
    // A conflict is never auto-retried; the user must reload or save a copy.
    if (st?.kind !== "conflict") this.states.set(id, { kind: "saving" });
    this.installUnloadGuards();
    this.emit();
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), this.delayMs);
  }

  /** Drops unsaved data for a project (after "reload latest" or "save as copy"). */
  discard(projectId: string) {
    this.pending.delete(projectId);
    this.states.delete(projectId);
    this.emit();
  }

  /**
   * Saves every pending bundle once. Per project at most one commit runs at a time: a flush
   * that finds a commit in flight marks the project for one more pass after it settles.
   * Writes start synchronously inside the lock callback.
   */
  flush(opts: { includeConflicts?: boolean } = {}): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const jobs: Promise<void>[] = [];
    for (const [id, entry] of [...this.pending]) {
      if (this.states.get(id)?.kind === "conflict" && !opts.includeConflicts) continue;
      const running = this.inflight.get(id);
      if (running) {
        this.rerun.add(id);
        jobs.push(running);
        continue;
      }
      const job = this.commitOne(id, entry).finally(() => {
        this.inflight.delete(id);
        if (this.rerun.delete(id) && this.pending.has(id)) void this.flush(opts);
      });
      this.inflight.set(id, job);
      jobs.push(job);
    }
    return Promise.all(jobs).then(() => undefined);
  }

  private async commitOne(id: string, entry: PendingEntry) {
    const baseVersion = this.base.get(id) ?? entry.bundle.version ?? 0;
    const r: CommitResult = await commitProject(entry.bundle, baseVersion, this.getRepo());
    if (r.status === "success") {
      this.base.set(id, r.savedVersion);
      // Only drop it if no newer edit replaced it meanwhile; a newer one stays pending on the new base.
      if (this.pending.get(id) === entry) {
        this.pending.delete(id);
        this.states.set(id, { kind: "saved" });
      }
      if (entry.revision > 0)
        void markDraftSynced(id, entry.revision, r.savedVersion).catch(() => {});
    } else if (r.status === "stale_rejected") {
      this.states.set(id, { kind: "conflict", message: commitErrorMessage(r) });
    } else {
      this.states.set(id, { kind: "error", message: commitErrorMessage(r) });
    }
    this.emit();
  }

  /** Registered once per queue: beforeunload only warns; pagehide attempts a flush. */
  private installUnloadGuards() {
    if (this.unloadInstalled || typeof window === "undefined") return;
    this.unloadInstalled = true;
    window.addEventListener("beforeunload", (e) => {
      if (this.pending.size === 0) return;
      e.preventDefault();
      e.returnValue = "";
    });
    window.addEventListener("pagehide", () => void this.flush());
  }
}

export const AUTOSAVE_DELAY_MS = 400;

let queue: AutosaveQueue | null = null;
/** Browser-only singleton shared by the workspace and the project list. */
export function getAutosaveQueue(): AutosaveQueue {
  if (!queue) queue = new AutosaveQueue(getProjectRepository, AUTOSAVE_DELAY_MS);
  return queue;
}
