import type {
  BudgetItem,
  ClinicProject,
  ClinicSettings,
  ExpenseCategory,
  FundingSource,
  ProjectStatus,
} from "@/types/budget";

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
  items: BudgetItem[];
  fundingSources: FundingSource[];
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
  deleteProject(projectId: string): void;
  /** Messages about corrupt data that was backed up and dropped since the last call. */
  takeRecoveryNotices(): string[];
}

export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
  planning: "規劃中",
  in_progress: "進行中",
  completed: "已完成",
  archived: "已封存",
};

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
        if (parsed && parsed.schemaVersion === SCHEMA_VERSION && Array.isArray(parsed.projects)) return parsed;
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
      const parsed = JSON.parse(raw) as ProjectBundle;
      if (parsed?.schemaVersion !== SCHEMA_VERSION || !parsed.project || !parsed.settings) throw new Error("bad");
      return {
        ...parsed,
        customCategories: Array.isArray(parsed.customCategories) ? parsed.customCategories : [],
        items: Array.isArray(parsed.items) ? parsed.items : [],
        fundingSources: Array.isArray(parsed.fundingSources) ? parsed.fundingSources : [],
      };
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

  saveProject(bundle: ProjectBundle): void {
    this.write(projectKey(bundle.project.id), bundle);
    const index = this.readIndex();
    const others = index.projects.filter((p) => p.id !== bundle.project.id);
    this.write(INDEX_KEY, { schemaVersion: SCHEMA_VERSION, projects: [bundle.project, ...others] });
  }

  deleteProject(projectId: string): void {
    this.storage.removeItem(projectKey(projectId));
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

let repo: ProjectRepository | null = null;
/** Browser-only: call from effects or event handlers. */
export function getProjectRepository(): ProjectRepository {
  if (!repo) repo = new LocalStorageProjectRepository(window.localStorage);
  return repo;
}

export interface NewProjectInput {
  projectName: string;
  clinicName: string;
  specialtyName: string;
  projectCode?: string | null;
  cityDistrict?: string | null;
  consultantName?: string | null;
  notes?: string | null;
}

/** Defaults apply only here, at creation; existing projects keep the user's values. */
export function createProjectBundle(input: NewProjectInput, now = new Date().toISOString()): ProjectBundle {
  const id = crypto.randomUUID();
  return {
    schemaVersion: SCHEMA_VERSION,
    project: {
      id,
      ownerId: LOCAL_OWNER,
      projectCode: input.projectCode ?? null,
      projectName: input.projectName,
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
      contingencyValue: 10,
      contingencyBase: "indicator_a_one_time",
      otherUnclassifiedFunds: null,
      basicNotes: null,
    },
    customCategories: [],
    items: [],
    fundingSources: [],
  };
}

/** Deep copy with fresh UUIDs. System categories are referenced, never copied. */
export function duplicateProjectBundle(src: ProjectBundle, now = new Date().toISOString()): ProjectBundle {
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
    items: src.items.map((it) => ({
      ...it,
      id: crypto.randomUUID(),
      clinicProjectId: id,
      expenseCategoryId: catMap.get(it.expenseCategoryId) ?? it.expenseCategoryId,
    })),
    fundingSources: src.fundingSources.map((f) => ({ ...f, id: crypto.randomUUID(), clinicProjectId: id })),
  };
}

/** Field completeness only (not an amount check): 0-price items count as complete. */
export function isItemFieldComplete(item: BudgetItem, validCategoryIds: ReadonlySet<string>): boolean {
  return (
    item.itemName.trim().length > 0 &&
    validCategoryIds.has(item.expenseCategoryId) &&
    item.unit.trim().length > 0 &&
    typeof item.quantity === "number" &&
    item.quantity > 0 &&
    item.unitPrice !== null
  );
}
