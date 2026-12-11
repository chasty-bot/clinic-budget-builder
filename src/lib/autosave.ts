import type { ProjectBundle, ProjectRepository } from "@/lib/projectStore";

export type AutosaveResult = { ok: true } | { ok: false; error: unknown };

/**
 * Debounced autosave keyed by project id. Each pending bundle is saved under its own
 * project id, so edits from project A can never land in project B, and a failed save
 * stays queued and is retried on the next flush.
 */
export class AutosaveQueue {
  private pending = new Map<string, ProjectBundle>();
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly getRepo: () => ProjectRepository,
    private readonly delayMs: number,
    private readonly onResult: (r: AutosaveResult) => void,
  ) {}

  schedule(bundle: ProjectBundle) {
    this.pending.set(bundle.project.id, bundle);
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), this.delayMs);
  }

  hasPending(projectId?: string) {
    return projectId ? this.pending.has(projectId) : this.pending.size > 0;
  }

  /** Idempotent: saves every pending bundle once; safe to call from pagehide, unmount and project switches. */
  flush() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.pending.size === 0) return;
    let error: unknown = null;
    for (const [id, bundle] of [...this.pending]) {
      try {
        this.getRepo().saveProject(bundle);
        // Only drop it if no newer edit replaced it meanwhile.
        if (this.pending.get(id) === bundle) this.pending.delete(id);
      } catch (e) {
        error = e;
      }
    }
    this.onResult(error === null ? { ok: true } : { ok: false, error });
  }
}
