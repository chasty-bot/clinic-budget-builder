import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import {
  CloudProjectRepository,
  type CloudCommitReply,
  type CloudDeleteReply,
  type CloudGateway,
  type CloudProjectRow,
} from "@/lib/cloudProjectRepository";
import type { ImportGateway } from "@/lib/localImport";
import { CloudAccessError, setProjectRepository, type ProjectBundle } from "@/lib/projectStore";

const PAGE = 200;

interface CloudError {
  code?: string;
  message: string;
}

/** Permission errors become CloudAccessError; everything else stays a plain failure. */
function fail(error: CloudError): never {
  if (error.code === "42501" || error.code === "PGRST301" || error.code === "401")
    throw new CloudAccessError();
  throw new Error(error.message || "cloud request failed");
}

/**
 * Rows are filtered by the database's access rules, so an account without permission simply
 * sees nothing. An empty answer is therefore double-checked against the account's permission.
 */
async function assertStillAuthorized() {
  const { data, error } = await supabase.rpc("my_access");
  if (error) fail(error);
  if ((data as { authorized?: unknown } | null)?.authorized !== true) throw new CloudAccessError();
}

async function fetchRows(ids?: string[]): Promise<CloudProjectRow[]> {
  const rows: CloudProjectRow[] = [];
  for (;;) {
    let query = supabase.from("clinic_projects").select("id, bundle, version");
    if (ids) query = query.in("id", ids);
    const { data, error } = await query.order("id").range(rows.length, rows.length + PAGE - 1);
    if (error) fail(error);
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) break;
  }
  return rows;
}

async function fetchAllRows(): Promise<CloudProjectRow[]> {
  const rows = await fetchRows();
  if (rows.length === 0) await assertStillAuthorized();
  return rows;
}

const ID_CHUNK = 50;
async function fetchRowsByIds(ids: string[]): Promise<CloudProjectRow[]> {
  const rows: CloudProjectRow[] = [];
  for (let i = 0; i < ids.length; i += ID_CHUNK)
    rows.push(...(await fetchRows(ids.slice(i, i + ID_CHUNK))));
  if (rows.length === 0) await assertStillAuthorized();
  return rows;
}

export const supabaseGateway: CloudGateway & ImportGateway = {
  fetchAll: fetchAllRows,

  async fetchOne(projectId) {
    const { data, error } = await supabase
      .from("clinic_projects")
      .select("id, bundle, version")
      .eq("id", projectId)
      .maybeSingle();
    if (error) fail(error);
    if (!data) await assertStillAuthorized();
    return data;
  },

  async commit(projectId, bundle: ProjectBundle, baseVersion) {
    const { data, error } = await supabase.rpc("commit_project", {
      p_id: projectId,
      p_bundle: bundle as unknown as Json,
      p_base_version: baseVersion,
    });
    if (error) fail(error);
    const reply = data as { status?: string; version?: number; currentVersion?: number | null };
    if (reply?.status === "success" && typeof reply.version === "number")
      return { status: "success", version: reply.version } satisfies CloudCommitReply;
    if (reply?.status === "stale")
      return { status: "stale", currentVersion: reply.currentVersion ?? null };
    throw new Error("unexpected cloud reply");
  },

  async remove(projectId, baseVersion) {
    const { data, error } = await supabase.rpc("delete_project", {
      p_id: projectId,
      p_base_version: baseVersion,
    });
    if (error) fail(error);
    const reply = data as { status?: string; currentVersion?: number | null };
    if (reply?.status === "deleted" || reply?.status === "absent")
      return { status: reply.status } satisfies CloudDeleteReply;
    if (reply?.status === "stale")
      return { status: "stale", currentVersion: reply.currentVersion ?? null };
    throw new Error("unexpected cloud reply");
  },

  fetchRaw: fetchRowsByIds,

  async importOne(projectId, bundle, version) {
    const { data, error } = await supabase.rpc("import_project", {
      p_id: projectId,
      p_bundle: bundle as Json,
      p_version: version,
    });
    if (error) fail(error);
    const reply = data as { status?: string };
    if (reply?.status === "imported" || reply?.status === "exists") return reply.status;
    throw new Error("unexpected cloud reply");
  },
};

let cloud: CloudProjectRepository | null = null;

/** Makes the cloud the formal project store. Safe to call on every navigation. */
export function activateCloudRepository(): CloudProjectRepository {
  if (!cloud) cloud = new CloudProjectRepository(supabaseGateway);
  setProjectRepository(cloud);
  return cloud;
}

/** Drops the copies fetched for the previous session; the next screen fetches again. */
export function clearCloudCache() {
  cloud?.clear();
}

// ---------- Account permission ----------

export interface AccessState {
  userId: string;
  email: string;
  authorized: boolean;
  isAdmin: boolean;
}

let cached: { at: number; value: AccessState | null } | null = null;
const ACCESS_TTL_MS = 30_000;

export function forgetAccess() {
  cached = null;
}

/**
 * Who is signed in and whether the account may use the app. This only decides which screen is
 * shown; the database checks the permission again on every single request.
 */
export async function loadAccess(): Promise<AccessState | null> {
  if (cached && Date.now() - cached.at < ACCESS_TTL_MS) return cached.value;
  const { data: auth } = await supabase.auth.getUser();
  const user = auth.user;
  if (!user) {
    cached = { at: Date.now(), value: null };
    return null;
  }
  const { data, error } = await supabase.rpc("my_access");
  if (error) throw new Error(error.message);
  const reply = data as { authorized?: unknown; isAdmin?: unknown } | null;
  const value: AccessState = {
    userId: user.id,
    email: user.email ?? "",
    authorized: reply?.authorized === true,
    isAdmin: reply?.isAdmin === true,
  };
  cached = { at: Date.now(), value };
  return value;
}

export interface AccessEntry {
  email: string;
  isAdmin: boolean;
  active: boolean;
  createdAt: string;
  revokedAt: string | null;
}

export async function listAccessEntries(): Promise<AccessEntry[]> {
  const { data, error } = await supabase
    .from("app_access")
    .select("email, is_admin, active, created_at, revoked_at")
    .order("is_admin", { ascending: false })
    .order("email");
  if (error) fail(error);
  return (data ?? []).map((r) => ({
    email: r.email,
    isAdmin: r.is_admin,
    active: r.active,
    createdAt: r.created_at,
    revokedAt: r.revoked_at,
  }));
}

export async function grantAccess(email: string): Promise<void> {
  const { error } = await supabase.rpc("grant_access", { p_email: email });
  if (error) {
    if (error.message.includes("invalid_email")) throw new Error("email 格式不正確");
    fail(error);
  }
}

export async function revokeAccess(
  email: string,
): Promise<"revoked" | "admin_protected" | "absent"> {
  const { data, error } = await supabase.rpc("revoke_access", { p_email: email });
  if (error) fail(error);
  const status = (data as { status?: string } | null)?.status;
  if (status === "revoked" || status === "admin_protected" || status === "absent") return status;
  throw new Error("unexpected cloud reply");
}
