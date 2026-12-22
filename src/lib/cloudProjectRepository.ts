import {
  CloudAccessError,
  parseStoredBundle,
  type CommitResult,
  type ProjectBundle,
  type RemoteProjectRepository,
} from "@/lib/projectStore";
import type { ClinicProject } from "@/types/budget";

/** One project row as the cloud stores it. `version` is the cloud's own version column. */
export interface CloudProjectRow {
  id: string;
  bundle: unknown;
  version: number;
}

export type CloudCommitReply =
  { status: "success"; version: number } | { status: "stale"; currentVersion: number | null };
export type CloudDeleteReply =
  { status: "deleted" } | { status: "absent" } | { status: "stale"; currentVersion: number | null };

/**
 * The cloud calls the repository needs. Every method rejects when the cloud cannot be reached
 * and rejects with CloudAccessError when the account is not allowed. `commit` and `remove`
 * are single atomic compare-and-swap calls decided by the database.
 */
export interface CloudGateway {
  fetchAll(): Promise<CloudProjectRow[]>;
  fetchOne(projectId: string): Promise<CloudProjectRow | null>;
  commit(projectId: string, bundle: ProjectBundle, baseVersion: number): Promise<CloudCommitReply>;
  remove(projectId: string, baseVersion: number): Promise<CloudDeleteReply>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isProjectUuid = (id: string) => UUID.test(id);

export const ACCESS_LOST_EVENT = "clinic-builder:access-lost";

/**
 * Cloud-backed repository. The in-memory map is only the copy last fetched from the cloud so
 * the screens can read synchronously; it is never a second formal store and never decides a
 * write. Browser storage is not read or written here.
 */
export class CloudProjectRepository implements RemoteProjectRepository {
  readonly remote = true as const;
  private fetched = new Map<string, ProjectBundle>();
  private notices: string[] = [];

  constructor(private readonly gateway: CloudGateway) {}

  private read(row: CloudProjectRow): ProjectBundle | null {
    const bundle = parseStoredBundle(row.bundle);
    if (!bundle || bundle.project.id !== row.id) {
      this.notices.push(`雲端專案「${row.id}」的資料格式無法讀取，已略過（雲端資料未變更）。`);
      return null;
    }
    return { ...bundle, version: row.version };
  }

  private async guarded<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (e) {
      if (e instanceof CloudAccessError && typeof window !== "undefined")
        window.dispatchEvent(new Event(ACCESS_LOST_EVENT));
      throw e;
    }
  }

  async refreshAll(): Promise<void> {
    const rows = await this.guarded(() => this.gateway.fetchAll());
    const next = new Map<string, ProjectBundle>();
    for (const row of rows) {
      const bundle = this.read(row);
      if (bundle) next.set(row.id, bundle);
    }
    this.fetched = next;
  }

  async refreshProject(projectId: string): Promise<void> {
    if (!isProjectUuid(projectId)) {
      this.fetched.delete(projectId);
      return;
    }
    const row = await this.guarded(() => this.gateway.fetchOne(projectId));
    const bundle = row ? this.read(row) : null;
    if (bundle) this.fetched.set(projectId, bundle);
    else this.fetched.delete(projectId);
  }

  async commit(bundle: ProjectBundle, baseVersion: number): Promise<CommitResult> {
    const id = bundle.project.id;
    const reply = await this.guarded(() => this.gateway.commit(id, bundle, baseVersion));
    if (reply.status === "stale")
      return { status: "stale_rejected", currentVersion: reply.currentVersion };
    this.fetched.set(id, { ...bundle, version: reply.version });
    return { status: "success", savedVersion: reply.version };
  }

  async remove(projectId: string, baseVersion: number): Promise<CommitResult> {
    const reply = await this.guarded(() => this.gateway.remove(projectId, baseVersion));
    if (reply.status === "stale")
      return { status: "stale_rejected", currentVersion: reply.currentVersion };
    this.fetched.delete(projectId);
    return { status: "success", savedVersion: 0 };
  }

  /** Forgets the fetched copies (sign-out). Cloud data and browser storage are untouched. */
  clear() {
    this.fetched = new Map();
    this.notices = [];
  }

  listProjects(): ClinicProject[] {
    return [...this.fetched.values()].map((b) => b.project);
  }

  getProject(projectId: string): ProjectBundle | null {
    return this.fetched.get(projectId) ?? null;
  }

  readVersion(
    projectId: string,
  ): { kind: "absent" } | { kind: "ok"; version: number } | { kind: "corrupt" } {
    const b = this.fetched.get(projectId);
    return b ? { kind: "ok", version: b.version ?? 0 } : { kind: "absent" };
  }

  takeRecoveryNotices(): string[] {
    const n = this.notices;
    this.notices = [];
    return n;
  }

  // Unlocked local-storage style writes do not exist in the cloud: every write is commit/remove.
  private unsupported(): never {
    throw new Error("Direct writes are not available on the cloud repository.");
  }
  saveProject(): void {
    this.unsupported();
  }
  writeBundle(): void {
    this.unsupported();
  }
  upsertIndex(): void {
    this.unsupported();
  }
  deleteProject(): void {
    this.unsupported();
  }
  removeFromIndex(): void {
    this.unsupported();
  }
}
