import type {
  CloudCommitReply,
  CloudDeleteReply,
  CloudGateway,
  CloudProjectRow,
} from "@/lib/cloudProjectRepository";
import type { ImportGateway } from "@/lib/localImport";
import { CloudAccessError, type ProjectBundle } from "@/lib/projectStore";

/**
 * MOCK. An in-memory stand-in for the cloud database used by unit tests only. It mirrors the
 * rules of the real database functions (insert only when absent, update only when the version
 * matches, never overwrite on import) but proves nothing about the real database or its access
 * rules; those are checked separately against the real cloud.
 */
export class FakeCloud implements CloudGateway, ImportGateway {
  rows = new Map<string, CloudProjectRow>();
  offline = false;
  authorized = true;
  /** Ids whose import call fails once (to simulate a partial failure). */
  failImportOnce = new Set<string>();
  /** When set, read-back returns this instead of what was stored (verification mismatch). */
  corruptOnRead: ((row: CloudProjectRow) => CloudProjectRow) | null = null;
  commits = 0;

  private check() {
    if (this.offline) throw new Error("Failed to fetch");
    if (!this.authorized) throw new CloudAccessError();
  }
  private json<T>(v: T): T {
    return JSON.parse(JSON.stringify(v)) as T;
  }
  private out(row: CloudProjectRow): CloudProjectRow {
    const copy = this.json(row);
    return this.corruptOnRead ? this.corruptOnRead(copy) : copy;
  }

  async fetchAll() {
    this.check();
    return [...this.rows.values()].map((r) => this.out(r));
  }
  async fetchOne(id: string) {
    this.check();
    const row = this.rows.get(id);
    return row ? this.out(row) : null;
  }
  async commit(id: string, bundle: ProjectBundle, baseVersion: number): Promise<CloudCommitReply> {
    this.check();
    this.commits++;
    const cur = this.rows.get(id);
    if (!cur && baseVersion === 0) {
      this.rows.set(id, { id, bundle: this.json({ ...bundle, version: 1 }), version: 1 });
      return { status: "success", version: 1 };
    }
    if (cur && cur.version === baseVersion) {
      const version = baseVersion + 1;
      this.rows.set(id, { id, bundle: this.json({ ...bundle, version }), version });
      return { status: "success", version };
    }
    return { status: "stale", currentVersion: cur?.version ?? null };
  }
  async remove(id: string, baseVersion: number): Promise<CloudDeleteReply> {
    this.check();
    const cur = this.rows.get(id);
    if (!cur) return { status: "absent" };
    if (cur.version !== baseVersion) return { status: "stale", currentVersion: cur.version };
    this.rows.delete(id);
    return { status: "deleted" };
  }
  async fetchRaw(ids: string[]) {
    this.check();
    return ids.flatMap((id) => {
      const row = this.rows.get(id);
      return row ? [this.out(row)] : [];
    });
  }
  async importOne(id: string, bundle: Record<string, unknown>, version: number) {
    this.check();
    if (this.failImportOnce.delete(id)) throw new Error("Failed to fetch");
    if (this.rows.has(id)) return "exists" as const;
    this.rows.set(id, { id, bundle: this.json({ ...bundle, version }), version });
    return "imported" as const;
  }
}
