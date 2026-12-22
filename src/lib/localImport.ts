import { isProjectUuid, type CloudProjectRow } from "@/lib/cloudProjectRepository";
import { KEY_PREFIX, parseStoredBundle, SCHEMA_VERSION } from "@/lib/projectStore";

/**
 * One-time import of the projects that only exist in this browser's storage into the cloud.
 * Everything here only READS browser storage: it never writes, removes, repairs or backs up
 * a key, so the local projects stay exactly as they are as a backup.
 */

const PROJECT_PREFIX = `${KEY_PREFIX}project:`;

export interface LocalProjectCandidate {
  storageKey: string;
  /** The id taken from the storage key. */
  id: string;
  clinicName: string | null;
  specialtyName: string | null;
  itemCount: number | null;
  /** Stored version (a legacy bundle without one counts as 0); null when unreadable. */
  version: number | null;
  /** The stored value exactly as parsed; null when it cannot be parsed at all. */
  raw: Record<string, unknown> | null;
  /** Empty when the project can be imported. */
  problems: string[];
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

function inspect(storageKey: string, rawText: string): LocalProjectCandidate {
  const id = storageKey.slice(PROJECT_PREFIX.length);
  const candidate: LocalProjectCandidate = {
    storageKey,
    id,
    clinicName: null,
    specialtyName: null,
    itemCount: null,
    version: null,
    raw: null,
    problems: [],
  };
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    candidate.problems.push("資料格式錯誤，無法讀取");
    return candidate;
  }
  if (!isRecord(parsed)) {
    candidate.problems.push("資料格式錯誤，無法讀取");
    return candidate;
  }
  candidate.raw = parsed;
  const project = isRecord(parsed["project"]) ? parsed["project"] : null;
  if (project) {
    if (typeof project["clinicName"] === "string") candidate.clinicName = project["clinicName"];
    if (typeof project["specialtyName"] === "string")
      candidate.specialtyName = project["specialtyName"];
  }
  if (Array.isArray(parsed["items"])) candidate.itemCount = parsed["items"].length;

  if (parsed["schemaVersion"] !== SCHEMA_VERSION) candidate.problems.push("資料版本不符");
  if (!project) candidate.problems.push("缺少專案基本資料");
  if (!isRecord(parsed["settings"])) candidate.problems.push("缺少專案設定資料");
  if (project && project["id"] !== id) candidate.problems.push("專案編號與儲存位置不一致");
  if (!isProjectUuid(id)) candidate.problems.push("專案編號格式不正確");
  for (const [field, label] of [
    ["items", "預算明細"],
    ["fundingSources", "資金來源"],
    ["customCategories", "自訂分類"],
  ] as const) {
    if (parsed[field] !== undefined && !Array.isArray(parsed[field]))
      candidate.problems.push(`${label}資料不完整`);
  }
  const v = parsed["version"];
  if (v === undefined) candidate.version = 0;
  else if (typeof v === "number" && Number.isInteger(v) && v >= 0) candidate.version = v;
  else candidate.problems.push("版本資訊異常");
  if (candidate.problems.length === 0 && !parseStoredBundle(parsed))
    candidate.problems.push("資料不完整");
  return candidate;
}

/** Read-only scan of this browser's formal local projects. */
export function scanLocalProjects(storage: Storage): LocalProjectCandidate[] {
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key && key.startsWith(PROJECT_PREFIX)) keys.push(key);
  }
  return keys.sort().map((key) => inspect(key, storage.getItem(key) ?? ""));
}

/** Key-order independent JSON text, as the cloud stores objects without key order. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (isRecord(value))
    return `{${Object.keys(value)
      .filter((k) => value[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`)
      .join(",")}}`;
  return JSON.stringify(value ?? null);
}

/** The exact value the cloud should hold for a candidate: the stored bundle plus its version. */
function expectedCloudBundle(c: LocalProjectCandidate): Record<string, unknown> {
  return { ...(c.raw ?? {}), version: c.version ?? 0 };
}

function matchesCloud(c: LocalProjectCandidate, row: CloudProjectRow): boolean {
  return (
    row.id === c.id &&
    row.version === c.version &&
    canonicalJson(row.bundle) === canonicalJson(expectedCloudBundle(c))
  );
}

export interface ImportGateway {
  /** The cloud rows for these ids, exactly as stored. */
  fetchRaw(ids: string[]): Promise<CloudProjectRow[]>;
  /** Inserts only when the id does not exist in the cloud; never overwrites. */
  importOne(
    projectId: string,
    bundle: Record<string, unknown>,
    version: number,
  ): Promise<"imported" | "exists">;
}

export type ImportPlanStatus =
  /** Valid and not in the cloud yet. */
  | "ready"
  /** The cloud already holds exactly this project, version and content. */
  | "already_imported"
  /** The cloud holds a project with this id but different content or version: never overwritten. */
  | "id_conflict"
  /** Cannot be imported; see problems. */
  | "invalid";

export interface ImportPlanRow {
  candidate: LocalProjectCandidate;
  status: ImportPlanStatus;
}

/** Preview: compares every local project with the cloud without changing anything. */
export async function buildImportPlan(
  candidates: LocalProjectCandidate[],
  gateway: ImportGateway,
): Promise<ImportPlanRow[]> {
  const valid = candidates.filter((c) => c.problems.length === 0);
  const rows = await gateway.fetchRaw(valid.map((c) => c.id));
  const byId = new Map(rows.map((r) => [r.id, r]));
  return candidates.map((candidate) => {
    if (candidate.problems.length > 0) return { candidate, status: "invalid" };
    const row = byId.get(candidate.id);
    if (!row) return { candidate, status: "ready" };
    return { candidate, status: matchesCloud(candidate, row) ? "already_imported" : "id_conflict" };
  });
}

export type ImportOutcome =
  /** Written by this run and read back from the cloud identical. */
  | "imported_verified"
  /** Already in the cloud and read back identical. */
  | "already_verified"
  | "id_conflict"
  | "invalid"
  /** The cloud call failed; nothing was written for this project. Safe to retry. */
  | "failed"
  /** Written, but what the cloud returned does not match the local project. */
  | "verify_mismatch";

export interface ImportResultRow {
  candidate: LocalProjectCandidate;
  outcome: ImportOutcome;
  detail: string | null;
}

export interface ImportReport {
  rows: ImportResultRow[];
  /** True only when every local project was read back from the cloud identical. */
  complete: boolean;
}

/**
 * Imports the projects one by one and then reads everything back. A project is only reported
 * as imported after the cloud returned the same id, version and content. Running it again is
 * safe: projects already in the cloud are compared, never inserted twice and never overwritten.
 */
export async function runImport(
  candidates: LocalProjectCandidate[],
  gateway: ImportGateway,
): Promise<ImportReport> {
  const plan = await buildImportPlan(candidates, gateway);
  const pending = new Map<string, { row: ImportPlanRow; wrote: boolean }>();
  const rows: ImportResultRow[] = [];
  const position = new Map<string, number>();

  for (const row of plan) {
    const { candidate } = row;
    position.set(candidate.storageKey, rows.length);
    if (row.status === "invalid") {
      rows.push({ candidate, outcome: "invalid", detail: candidate.problems.join("、") });
      continue;
    }
    if (row.status === "id_conflict") {
      rows.push({
        candidate,
        outcome: "id_conflict",
        detail: "雲端已有相同編號但內容不同的專案，未覆蓋",
      });
      continue;
    }
    let wrote = false;
    if (row.status === "ready") {
      try {
        // "exists" means another import got there first; the read-back below decides.
        wrote =
          (await gateway.importOne(candidate.id, candidate.raw ?? {}, candidate.version ?? 0)) ===
          "imported";
      } catch (e) {
        rows.push({
          candidate,
          outcome: "failed",
          detail: e instanceof Error ? e.message : "匯入失敗",
        });
        continue;
      }
    }
    pending.set(candidate.id, { row, wrote });
    rows.push({ candidate, outcome: "verify_mismatch", detail: "尚未驗證" });
  }

  let fetched: Map<string, CloudProjectRow> | null = null;
  let verifyError: string | null = null;
  try {
    fetched = new Map((await gateway.fetchRaw([...pending.keys()])).map((r) => [r.id, r]));
  } catch (e) {
    verifyError = e instanceof Error ? e.message : "無法讀回雲端資料";
  }
  for (const { row, wrote } of pending.values()) {
    const index = position.get(row.candidate.storageKey);
    if (index === undefined) continue;
    const cloudRow = fetched?.get(row.candidate.id);
    const ok = !!cloudRow && matchesCloud(row.candidate, cloudRow);
    rows[index] = ok
      ? {
          candidate: row.candidate,
          outcome: wrote ? "imported_verified" : "already_verified",
          detail: null,
        }
      : !wrote && cloudRow
        ? {
            candidate: row.candidate,
            outcome: "id_conflict",
            detail: "雲端已有相同編號但內容不同的專案，未覆蓋",
          }
        : {
            candidate: row.candidate,
            outcome: "verify_mismatch",
            detail: verifyError ?? "雲端讀回的資料與本機不一致",
          };
  }

  const complete =
    rows.length > 0 &&
    rows.every((r) => r.outcome === "imported_verified" || r.outcome === "already_verified");
  return { rows, complete };
}
