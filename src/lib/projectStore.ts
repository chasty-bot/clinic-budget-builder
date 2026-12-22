import { normalizeDisabledCategoryIds, remapDisabledCategoryIds } from "@/lib/categoryRules";
import {
  createEmptyOperatingPlan,
  duplicateOperatingPlan,
  normalizeOperatingPlan,
} from "@/lib/operatingPlan";
import { isValidQuantity, isValidUnitPrice } from "@/lib/validation";
import type {
  BudgetItem,
  ClinicProject,
  ClinicSettings,
  ExpenseCategory,
  FundingSource,
  ProjectStatus,
} from "@/types/budget";
import type { OperatingPlan } from "@/types/operatingPlan";

export const SCHEMA_VERSION = 1 as const;
export const KEY_PREFIX = "clinic_builder:v1:";
export const INDEX_KEY = `${KEY_PREFIX}projects_index`;
export const projectKey = (projectId: string) => `${KEY_PREFIX}project:${projectId}`;
const LOCAL_OWNER = "local-user";

export interface ProjectBundle {
  schemaVersion: typeof SCHEMA_VERSION;
  project: ClinicProject;
  settings: ClinicSettings;
  /** Project-owned categories only (isSystem=false). System categories come from SYSTEM_CATEGORIES. */
  customCategories: ExpenseCategory[];
  /**
   * Categories (system or custom) switched off for this project only. Disabled categories stay
   * in the calculation input; bundles stored before this field existed read as [].
   */
  disabledCategoryIds: string[];
  items: BudgetItem[];
  fundingSources: FundingSource[];
  /** Operating plan inputs (V1.1). Bundles stored before V1.1 get a blank plan when read. */
  operatingPlan: OperatingPlan;
  /** Persisted version (optimistic lock). Missing on legacy data = version 0. */
  version?: number;
}

interface ProjectIndex {
  schemaVersion: typeof SCHEMA_VERSION;
  projects: ClinicProject[];
}

export class StorageQuotaError extends Error {
  constructor() {
    super("瀏覽器儲存空間不足，資料未能儲存。請刪除不需要的專案後再試。");
    this.name = "StorageQuotaError";
  }
}

export interface ProjectRepository {
  listProjects(): ClinicProject[];
  getProject(projectId: string): ProjectBundle | null;
  saveProject(bundle: ProjectBundle): void;
  writeBundle(bundle: ProjectBundle): void;
  upsertIndex(bundle: ProjectBundle): void;
  readVersion(
    projectId: string,
  ): { kind: "absent" } | { kind: "ok"; version: number } | { kind: "corrupt" };
  deleteProject(projectId: string): void;
  removeFromIndex(projectId: string): void;
  /** Messages about corrupt data that was backed up and dropped since the last call. */
  takeRecoveryNotices(): string[];
}

/**
 * A repository whose formal data lives in the cloud. Its synchronous reads only return the
 * copy last fetched from the cloud; the cloud database decides every write with an atomic
 * version check, so Web Locks are not involved.
 */
export interface RemoteProjectRepository extends ProjectRepository {
  readonly remote: true;
  /** Fetches every project from the cloud; rejects when the cloud cannot be reached. */
  refreshAll(): Promise<void>;
  /** Fetches one project from the cloud (or learns that it no longer exists). */
  refreshProject(projectId: string): Promise<void>;
  commit(bundle: ProjectBundle, baseVersion: number): Promise<CommitResult>;
  remove(projectId: string, baseVersion: number): Promise<CommitResult>;
}

export function isRemoteRepository(r: ProjectRepository): r is RemoteProjectRepository {
  return (r as Partial<RemoteProjectRepository>).remote === true;
}

/** The signed-in account is not (or no longer) allowed to use the cloud data. */
export class CloudAccessError extends Error {
  constructor() {
    super("此帳號目前沒有使用許可，修改未能儲存到雲端。請聯絡管理者，或重新登入後再試。");
    this.name = "CloudAccessError";
  }
}

export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
  planning: "規劃中",
  in_progress: "進行中",
  completed: "已完成",
  archived: "已封存",
};

/** Migrate the legacy shared contingency value only into the mode that owned it. */
export function normalizeContingencySettings(settings: ClinicSettings): ClinicSettings {
  const legacyValue = settings.contingencyValue ?? null;
  return {
    ...settings,
    contingencyPercentValue:
      settings.contingencyPercentValue === undefined
        ? settings.contingencyType === "percent"
          ? legacyValue
          : null
        : settings.contingencyPercentValue,
    contingencyFixedValue:
      settings.contingencyFixedValue === undefined
        ? settings.contingencyType === "fixed"
          ? legacyValue
          : null
        : settings.contingencyFixedValue,
  };
}

/**
 * Reads a stored bundle (browser storage or the cloud) into the current shape. Returns null
 * when the value is not a bundle of this schema; fields added later are filled in memory.
 */
export function parseStoredBundle(value: unknown): ProjectBundle | null {
  const parsed = value as ProjectBundle | null;
  if (
    !parsed ||
    typeof parsed !== "object" ||
    parsed.schemaVersion !== SCHEMA_VERSION ||
    !parsed.project ||
    !parsed.settings
  )
    return null;
  return {
    ...parsed,
    settings: normalizeContingencySettings(parsed.settings),
    customCategories: Array.isArray(parsed.customCategories) ? parsed.customCategories : [],
    disabledCategoryIds: normalizeDisabledCategoryIds(parsed.disabledCategoryIds),
    items: Array.isArray(parsed.items) ? parsed.items : [],
    fundingSources: Array.isArray(parsed.fundingSources) ? parsed.fundingSources : [],
    operatingPlan: normalizeOperatingPlan(parsed.operatingPlan),
  };
}

function isQuotaError(e: unknown): boolean {
  return (
    e instanceof DOMException &&
    (e.name === "QuotaExceededError" || e.name === "NS_ERROR_DOM_QUOTA_REACHED" || e.code === 22)
  );
}

export class LocalStorageProjectRepository implements ProjectRepository {
  private notices: string[] = [];

  constructor(private readonly storage: Storage) {}

  private write(key: string, value: unknown) {
    try {
      this.storage.setItem(key, JSON.stringify(value));
    } catch (e) {
      if (isQuotaError(e)) throw new StorageQuotaError();
      throw e;
    }
  }

  private backupCorrupt(key: string, raw: string) {
    const backupKey = `${KEY_PREFIX}corrupt_backup:${key.slice(KEY_PREFIX.length)}:${Date.now()}`;
    try {
      this.storage.setItem(backupKey, raw);
    } catch {
      // Backup is best effort; still drop the unreadable value so the app keeps working.
    }
    this.storage.removeItem(key);
    this.notices.push(`偵測到損壞的暫存資料，已備份為「${backupKey}」並略過。`);
  }

  private readIndex(): ProjectIndex {
    const raw = this.storage.getItem(INDEX_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as ProjectIndex;
        if (parsed && parsed.schemaVersion === SCHEMA_VERSION && Array.isArray(parsed.projects))
          return parsed;
        throw new Error("bad index");
      } catch {
        this.backupCorrupt(INDEX_KEY, raw);
      }
    }
    // Rebuild the index from per-project keys so no project is lost.
    const projects: ClinicProject[] = [];
    for (let i = 0; i < this.storage.length; i++) {
      const key = this.storage.key(i);
      if (!key || !key.startsWith(`${KEY_PREFIX}project:`)) continue;
      const id = key.slice(`${KEY_PREFIX}project:`.length);
      const bundle = this.peek(id);
      if (bundle) projects.push(bundle.project);
    }
    return { schemaVersion: SCHEMA_VERSION, projects };
  }

  private peek(projectId: string): ProjectBundle | null {
    const raw = this.storage.getItem(projectKey(projectId));
    if (!raw) return null;
    try {
      const bundle = parseStoredBundle(JSON.parse(raw));
      if (!bundle) throw new Error("bad");
      return bundle;
    } catch {
      this.backupCorrupt(projectKey(projectId), raw);
      return null;
    }
  }

  listProjects(): ClinicProject[] {
    return this.readIndex().projects;
  }

  getProject(projectId: string): ProjectBundle | null {
    return this.peek(projectId);
  }

  /**
   * Unlocked low-level write (project key + index). App code must use commitProject /
   * deleteProjectLocked instead; this exists for the locked paths and for test seeding.
   */
  saveProject(bundle: ProjectBundle): void {
    this.write(projectKey(bundle.project.id), bundle);
    this.upsertIndex(bundle);
  }

  writeBundle(bundle: ProjectBundle): void {
    this.write(projectKey(bundle.project.id), bundle);
  }

  upsertIndex(bundle: ProjectBundle): void {
    const index = this.readIndex();
    const others = index.projects.filter((p) => p.id !== bundle.project.id);
    this.write(INDEX_KEY, { schemaVersion: SCHEMA_VERSION, projects: [bundle.project, ...others] });
  }

  /** Raw persisted version read straight from storage (fresh read, no cache). */
  readVersion(
    projectId: string,
  ): { kind: "absent" } | { kind: "ok"; version: number } | { kind: "corrupt" } {
    const raw = this.storage.getItem(projectKey(projectId));
    if (raw === null) return { kind: "absent" };
    try {
      const v = (JSON.parse(raw) as { version?: unknown }).version;
      if (v === undefined) return { kind: "ok", version: 0 };
      return typeof v === "number" && Number.isInteger(v) && v >= 0
        ? { kind: "ok", version: v }
        : { kind: "corrupt" };
    } catch {
      return { kind: "corrupt" };
    }
  }

  deleteProject(projectId: string): void {
    this.storage.removeItem(projectKey(projectId));
    this.removeFromIndex(projectId);
  }

  removeFromIndex(projectId: string): void {
    const index = this.readIndex();
    this.write(INDEX_KEY, {
      schemaVersion: SCHEMA_VERSION,
      projects: index.projects.filter((p) => p.id !== projectId),
    });
  }

  takeRecoveryNotices(): string[] {
    const n = this.notices;
    this.notices = [];
    return n;
  }
}

// ---------- Cross-tab locking (Web Locks API) + baseVersion optimistic lock ----------

export type CommitResult =
  | { status: "success"; savedVersion: number }
  | { status: "stale_rejected"; currentVersion: number | null }
  | { status: "locks_unsupported" }
  | { status: "error"; error: unknown };

export class WebLocksUnsupportedError extends Error {
  constructor() {
    super(
      "此瀏覽器不支援跨分頁鎖定（Web Locks API），為避免資料被覆蓋已暫停正式儲存；修改內容仍保留在本機草稿。請改用新版 Chrome、Edge、Firefox 或 Safari。",
    );
    this.name = "WebLocksUnsupportedError";
  }
}

interface LockManagerLike {
  request<T>(name: string, options: { mode: "exclusive" }, cb: () => T | Promise<T>): Promise<T>;
}

function getLockManager(): LockManagerLike | null {
  if (typeof navigator === "undefined") return null;
  const locks = (navigator as Navigator & { locks?: LockManagerLike }).locks;
  return locks && typeof locks.request === "function" ? locks : null;
}

export function webLocksSupported(): boolean {
  return getLockManager() !== null;
}

/** Fail closed: without Web Locks no formal write runs. There is no localStorage lease-lock fallback. */
export function withProjectLock<T>(projectId: string, cb: () => T | Promise<T>): Promise<T> {
  const locks = getLockManager();
  if (!locks) return Promise.reject(new WebLocksUnsupportedError());
  return locks.request(`clinic_builder:lock:${projectId}`, { mode: "exclusive" }, cb);
}

const INDEX_LOCK = "__index__";

/**
 * Every formal write of an existing or new project goes through here. Inside the lock the
 * current version is re-read from storage; the write happens only when baseVersion equals it
 * (a new project uses baseVersion 0 and requires the key to be absent). A larger local version
 * number never overrides a baseVersion mismatch.
 */
export async function commitProject(
  bundle: ProjectBundle,
  baseVersion: number,
  repository: ProjectRepository = getProjectRepository(),
): Promise<CommitResult> {
  const id = bundle.project.id;
  if (isRemoteRepository(repository)) {
    try {
      return await repository.commit(bundle, baseVersion);
    } catch (e) {
      return { status: "error", error: e };
    }
  }
  let result: CommitResult;
  try {
    result = await withProjectLock(id, (): CommitResult => {
      const cur = repository.readVersion(id);
      if (cur.kind === "corrupt") return { status: "stale_rejected", currentVersion: null };
      const currentVersion = cur.kind === "absent" ? 0 : cur.version;
      if (cur.kind === "absent" && baseVersion !== 0)
        return { status: "stale_rejected", currentVersion: null };
      if (baseVersion !== currentVersion) return { status: "stale_rejected", currentVersion };
      const savedVersion = currentVersion + 1;
      repository.writeBundle({ ...bundle, version: savedVersion });
      return { status: "success", savedVersion };
    });
  } catch (e) {
    if (e instanceof WebLocksUnsupportedError) return { status: "locks_unsupported" };
    return { status: "error", error: e };
  }
  if (result.status === "success") {
    try {
      await withProjectLock(INDEX_LOCK, () =>
        repository.upsertIndex({
          ...bundle,
          version: result.status === "success" ? result.savedVersion : 0,
        }),
      );
    } catch {
      // The index is rebuilt from per-project keys if it ever misses an entry.
    }
  }
  return result;
}

/**
 * Locked delete: removes the project key, then the index entry. In the cloud the delete also
 * carries the version last read, and is refused when the project changed since then.
 */
export async function deleteProjectLocked(
  projectId: string,
  repository: ProjectRepository = getProjectRepository(),
): Promise<CommitResult> {
  if (isRemoteRepository(repository)) {
    try {
      const cur = repository.readVersion(projectId);
      if (cur.kind !== "ok") return { status: "stale_rejected", currentVersion: null };
      return await repository.remove(projectId, cur.version);
    } catch (e) {
      return { status: "error", error: e };
    }
  }
  try {
    await withProjectLock(projectId, () => repository.deleteProject(projectId));
    return { status: "success", savedVersion: 0 };
  } catch (e) {
    if (e instanceof WebLocksUnsupportedError) return { status: "locks_unsupported" };
    return { status: "error", error: e };
  }
}

export function persistedVersionOf(bundle: ProjectBundle | null): number {
  return bundle?.version ?? 0;
}

export function commitErrorMessage(r: Exclude<CommitResult, { status: "success" }>): string {
  if (r.status === "stale_rejected")
    return "其他分頁或裝置已儲存較新版本，此次修改未覆蓋正式資料。請重新載入最新版本，或另存為新複本。";
  if (r.status === "locks_unsupported") return new WebLocksUnsupportedError().message;
  if (r.error instanceof CloudAccessError) return r.error.message;
  return r.error instanceof StorageQuotaError ? r.error.message : "儲存失敗，請稍後重試。";
}

let repo: ProjectRepository | null = null;

/** The signed-in app installs the cloud repository here before any project screen renders. */
export function setProjectRepository(next: ProjectRepository | null) {
  repo = next;
}

/**
 * Browser-only: call from effects or event handlers. The app's formal data is the cloud
 * repository installed after sign-in. Browser storage is the formal store only under the
 * test runner; anywhere else a missing cloud repository fails closed instead of silently
 * reading or writing this browser's old local projects.
 */
export function getProjectRepository(): ProjectRepository {
  if (!repo) {
    if (import.meta.env["MODE"] !== "test")
      throw new Error("Cloud project repository is not active: sign-in is required.");
    repo = new LocalStorageProjectRepository(window.localStorage);
  }
  return repo;
}

export interface NewProjectInput {
  /** Legacy internal field; defaults to clinicName when not provided. */
  projectName?: string;
  clinicName: string;
  specialtyName: string;
  projectCode?: string | null;
  cityDistrict?: string | null;
  consultantName?: string | null;
  notes?: string | null;
}

/** The only fields the edit form provides; everything else on the project is left untouched. */
export interface ProjectEditInput {
  clinicName: string;
  specialtyName: string;
  status: ProjectStatus;
  cityDistrict: string | null;
  notes: string | null;
}

/** Legacy projectName, projectCode and consultantName always keep their stored values. */
export function applyProjectEdit(
  project: ClinicProject,
  edit: ProjectEditInput,
  now = new Date().toISOString(),
): ClinicProject {
  return {
    ...project,
    clinicName: edit.clinicName,
    specialtyName: edit.specialtyName,
    status: edit.status,
    cityDistrict: edit.cityDistrict,
    notes: edit.notes,
    updatedAt: now,
  };
}

/** Defaults apply only here, at creation; existing projects keep the user's values. */
export function createProjectBundle(
  input: NewProjectInput,
  now = new Date().toISOString(),
): ProjectBundle {
  const id = crypto.randomUUID();
  return {
    schemaVersion: SCHEMA_VERSION,
    project: {
      id,
      ownerId: LOCAL_OWNER,
      projectCode: input.projectCode ?? null,
      projectName: input.projectName ?? input.clinicName,
      clinicName: input.clinicName,
      specialtyName: input.specialtyName,
      cityDistrict: input.cityDistrict ?? null,
      status: "planning",
      consultantName: input.consultantName ?? null,
      notes: input.notes ?? null,
      createdAt: now,
      updatedAt: now,
    },
    settings: {
      id: crypto.randomUUID(),
      clinicProjectId: id,
      spaceAreaPing: null,
      expectedOpeningDate: null,
      examRoomsCount: null,
      staffCount: null,
      clinicScale: null,
      monthlyWorkingCapital: null,
      reserveMonths: 3,
      contingencyType: "percent",
      contingencyPercentValue: 10,
      contingencyFixedValue: null,
      contingencyValue: 10,
      contingencyBase: "indicator_a_one_time",
      otherUnclassifiedFunds: null,
      basicNotes: null,
    },
    customCategories: [],
    disabledCategoryIds: [],
    items: [],
    fundingSources: [],
    operatingPlan: createEmptyOperatingPlan(),
  };
}

/** The copy was abandoned before anything was written; the message is safe to show. */
export class ProjectDuplicationError extends Error {
  constructor(readonly reason: "adopted_plan_missing" | "adopted_plan_ambiguous") {
    super(
      reason === "adopted_plan_ambiguous"
        ? "無法複製專案：目前採用的人力方案對應到多筆方案，無法確定要採用哪一組。請先到「營運資料」修正或取消採用後再複製。原專案未變更，也沒有建立複本。"
        : "無法複製專案：目前採用的人力方案已不存在。請先到「營運資料」修正或取消採用後再複製。原專案未變更，也沒有建立複本。",
    );
    this.name = "ProjectDuplicationError";
  }
}

/**
 * Deep copy with fresh UUIDs. System categories are referenced, never copied. Every id mapping
 * and check runs in memory first: on a broken adopted staffing plan link this throws
 * ProjectDuplicationError and no bundle exists to be written.
 */
export function duplicateProjectBundle(
  src: ProjectBundle,
  now = new Date().toISOString(),
): ProjectBundle {
  const operating = duplicateOperatingPlan(src.operatingPlan);
  if (!operating.ok) throw new ProjectDuplicationError(operating.reason);
  const id = crypto.randomUUID();
  const catMap = new Map<string, string>();
  const customCategories = src.customCategories
    .filter((c) => !c.isSystem)
    .map((c) => {
      const newId = crypto.randomUUID();
      catMap.set(c.id, newId);
      return { ...c, id: newId, clinicProjectId: id };
    });
  return {
    schemaVersion: SCHEMA_VERSION,
    project: {
      ...src.project,
      id,
      projectName: `${src.project.projectName}（複本）`,
      status: "planning",
      createdAt: now,
      updatedAt: now,
    },
    settings: { ...src.settings, id: crypto.randomUUID(), clinicProjectId: id },
    customCategories,
    disabledCategoryIds: remapDisabledCategoryIds(
      normalizeDisabledCategoryIds(src.disabledCategoryIds),
      catMap,
    ),
    items: src.items.map((it) => ({
      ...it,
      id: crypto.randomUUID(),
      clinicProjectId: id,
      expenseCategoryId: catMap.get(it.expenseCategoryId) ?? it.expenseCategoryId,
    })),
    fundingSources: src.fundingSources.map((f) => ({
      ...f,
      id: crypto.randomUUID(),
      clinicProjectId: id,
    })),
    operatingPlan: operating.plan,
  };
}

/** Field completeness only (not an amount check): 0-price items count as complete. */
export function isItemFieldComplete(
  item: BudgetItem,
  validCategoryIds: ReadonlySet<string>,
): boolean {
  return (
    item.itemName.trim().length > 0 &&
    validCategoryIds.has(item.expenseCategoryId) &&
    item.unit.trim().length > 0 &&
    isValidQuantity(item.quantity) &&
    isValidUnitPrice(item.unitPrice)
  );
}
