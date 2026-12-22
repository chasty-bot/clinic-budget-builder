import { useCallback, useEffect, useMemo, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import {
  Archive,
  ArchiveRestore,
  CloudUpload,
  Copy,
  LogOut,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Stethoscope,
  Trash2,
  UserCog,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ProjectFormDialog, type ProjectFormValues } from "@/components/projects/ProjectFormDialog";
import {
  commitErrorMessage,
  commitProject,
  createProjectBundle,
  deleteProjectLocked,
  applyProjectEdit,
  duplicateProjectBundle,
  getProjectRepository,
  isRemoteRepository,
  persistedVersionOf,
  PROJECT_STATUS_LABELS,
  ProjectDuplicationError,
  type CommitResult,
  type NewProjectInput,
  type ProjectBundle,
  type ProjectEditInput,
} from "@/lib/projectStore";
import { getAutosaveQueue } from "@/lib/autosave";
import { useAccess, useSignOut } from "@/hooks/use-access";
import { scanLocalProjects } from "@/lib/localImport";
import { deleteDraft } from "@/lib/projectDraftStore";
import { formatDateTime } from "@/lib/format";
import type { ClinicProject, ProjectStatus } from "@/types/budget";

const searchSchema = z.object({
  q: z.string().optional().catch(undefined),
  status: z.string().optional().catch(undefined),
});

export const Route = createFileRoute("/_authenticated/projects/")({
  validateSearch: searchSchema,
  head: () => ({
    meta: [
      { title: "開辦專案列表｜Clinic Builder" },
      { name: "description", content: "管理診所開辦專案：搜尋、新增、複製、封存與刪除。" },
      { property: "og:title", content: "開辦專案列表｜Clinic Builder" },
      { property: "og:description", content: "管理診所開辦專案：搜尋、新增、複製、封存與刪除。" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ProjectsPage,
});

const STATUS_VARIANT: Record<ProjectStatus, string> = {
  planning: "bg-accent text-accent-foreground",
  in_progress: "bg-primary/10 text-primary",
  completed: "bg-success/15 text-success",
  archived: "bg-muted text-muted-foreground",
};

const opt = (s: string) => (s.trim() ? s.trim() : null);

/** New projects only take clinic name and specialty; projectName defaults to clinicName. */
function toNewInput(v: ProjectFormValues): NewProjectInput {
  return { clinicName: v.clinicName.trim(), specialtyName: v.specialtyName.trim() };
}

/** Editing only carries the fields the form shows; legacy fields are never sent. */
function toEditInput(v: ProjectFormValues): ProjectEditInput {
  return {
    clinicName: v.clinicName.trim(),
    specialtyName: v.specialtyName.trim(),
    status: v.status,
    cityDistrict: opt(v.cityDistrict),
    notes: opt(v.notes),
  };
}

function ProjectsPage() {
  const { q = "", status = "all" } = Route.useSearch();
  const navigate = useNavigate({ from: "/projects/" });
  const [projects, setProjects] = useState<ClinicProject[] | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<ClinicProject | null>(null);
  const [deleting, setDeleting] = useState<ClinicProject | null>(null);

  const [loadFailed, setLoadFailed] = useState(false);
  const access = useAccess();
  const signOut = useSignOut();

  const refresh = useCallback(() => {
    const repo = getProjectRepository();
    const show = () => {
      setLoadFailed(false);
      setProjects(repo.listProjects());
      repo.takeRecoveryNotices().forEach((n) => toast.warning(n));
    };
    if (!isRemoteRepository(repo)) return show();
    // The cloud is the only source of the list; a failed read never falls back to this browser.
    void repo.refreshAll().then(show, () => setLoadFailed(true));
  }, []);
  useEffect(refresh, [refresh]);

  // Projects that only exist in this browser (from before cloud sync). Read-only check; they
  // are never mixed into the list above and never uploaded without the import screen.
  const [localOnly, setLocalOnly] = useState(0);
  useEffect(() => {
    if (!access?.isAdmin || projects === null) return;
    const inCloud = new Set(projects.map((p) => p.id));
    setLocalOnly(scanLocalProjects(window.localStorage).filter((c) => !inCloud.has(c.id)).length);
  }, [access?.isAdmin, projects]);

  // storage events only notify about other tabs' writes; they are not a locking mechanism.
  useEffect(() => {
    const onStorage = () => refresh();
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [refresh]);

  const queue = getAutosaveQueue();
  const [unsaved, setUnsaved] = useState<string[]>([]);
  useEffect(() => {
    const sync = () => setUnsaved(queue.unsavedProjectIds());
    sync();
    return queue.subscribe(sync);
  }, [queue]);

  /** Every formal write from this page goes through the Web Lock + baseVersion check. */
  const report = (r: CommitResult, ok: string | null) => {
    if (r.status === "success") {
      if (ok) toast.success(ok);
    } else toast.error(commitErrorMessage(r));
    refresh();
    return r.status === "success";
  };
  /** The project to change: in the cloud it is read again first, so the change starts fresh. */
  const latest = async (id: string) => {
    const repo = getProjectRepository();
    if (isRemoteRepository(repo)) {
      try {
        await repo.refreshProject(id);
      } catch {
        return null;
      }
    }
    return repo.getProject(id);
  };
  const commitEdit = async (
    id: string,
    change: (b: ProjectBundle) => ProjectBundle,
    ok: string | null,
  ) => {
    const b = await latest(id);
    if (!b) return report({ status: "error", error: new Error("missing") }, null);
    return report(await commitProject(change(b), persistedVersionOf(b)), ok);
  };

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    return (projects ?? [])
      .filter((p) => (status === "all" ? true : p.status === status))
      .filter(
        (p) =>
          !term ||
          [p.clinicName, p.specialtyName, p.projectName, p.projectCode ?? ""].some((s) =>
            s.toLowerCase().includes(term),
          ),
      )
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }, [projects, q, status]);

  const handleSubmit = (v: ProjectFormValues) => {
    if (editing) {
      void commitEdit(
        editing.id,
        (b) => ({ ...b, project: applyProjectEdit(b.project, toEditInput(v)) }),
        "專案資訊已更新",
      );
      setFormOpen(false);
      return;
    }
    const b = createProjectBundle(toNewInput(v));
    void commitProject(b, 0).then((r) => {
      if (report(r, null)) {
        setFormOpen(false);
        void navigate({
          to: "/projects/$projectId",
          params: { projectId: b.project.id },
          search: {},
        });
      }
    });
  };

  const duplicate = (p: ClinicProject) => {
    const repo = getProjectRepository();
    if (!isRemoteRepository(repo)) return duplicateBundle(repo.getProject(p.id));
    void latest(p.id).then((b) => {
      if (b) duplicateBundle(b);
      else toast.error("無法讀取此專案的最新資料，沒有建立複本。請稍後重試。");
    });
  };
  const duplicateBundle = (b: ProjectBundle | null) => {
    if (!b) return;
    // The copy is a new project under its own UUID lock, starting at base version 0.
    // All id mapping and checks finish in memory; a failed copy never reaches commitProject.
    let copy: ProjectBundle;
    try {
      copy = duplicateProjectBundle(b);
    } catch (e) {
      toast.error(
        e instanceof ProjectDuplicationError ? e.message : "複製失敗，沒有建立複本。請稍後重試。",
      );
      return;
    }
    void commitProject({ ...copy, version: 0 }, 0).then((r) => report(r, "已複製專案"));
  };

  const setStatus = (p: ClinicProject, s: ProjectStatus) =>
    void commitEdit(
      p.id,
      (b) => ({ ...b, project: { ...b.project, status: s, updatedAt: new Date().toISOString() } }),
      null,
    );

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b bg-card">
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-6 py-4">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Stethoscope className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Clinic Builder
            </p>
            <h1 className="truncate text-lg font-semibold">診所開辦專案</h1>
          </div>
          <Button
            className="ml-auto"
            onClick={() => {
              setEditing(null);
              setFormOpen(true);
            }}
          >
            <Plus className="mr-1 h-4 w-4" />
            新增專案
          </Button>
          {access && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="icon" aria-label="帳號選單">
                  <UserCog className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <p className="max-w-64 truncate px-2 py-1.5 text-xs text-muted-foreground">
                  {access.email}
                </p>
                <DropdownMenuSeparator />
                {access.isAdmin && (
                  <DropdownMenuItem asChild>
                    <Link to="/access">
                      <Users className="mr-2 h-4 w-4" />
                      帳號管理
                    </Link>
                  </DropdownMenuItem>
                )}
                {access.isAdmin && (
                  <DropdownMenuItem asChild>
                    <Link to="/import-local">
                      <CloudUpload className="mr-2 h-4 w-4" />
                      匯入本機專案
                    </Link>
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onSelect={() => void signOut()}>
                  <LogOut className="mr-2 h-4 w-4" />
                  登出
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-5 px-6 py-6">
        {unsaved.length > 0 && (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"
          >
            <span className="min-w-0">
              有 {unsaved.length} 個專案的修改尚未儲存，請勿關閉或重新整理此頁。
            </span>
            <Button size="sm" variant="outline" onClick={() => void queue.flush().then(refresh)}>
              立即重試儲存
            </Button>
          </div>
        )}
        {access?.isAdmin && localOnly > 0 && (
          <div
            role="status"
            className="flex flex-wrap items-center gap-3 rounded-lg border border-warning/50 bg-warning/10 p-3 text-sm"
          >
            <span className="min-w-0">
              此瀏覽器還有 {localOnly} 個尚未匯入雲端的本機專案，其他裝置目前看不到它們。
            </span>
            <Button size="sm" variant="outline" asChild>
              <Link to="/import-local">檢視並匯入</Link>
            </Button>
          </div>
        )}
        {loadFailed && (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"
          >
            <span className="min-w-0">無法讀取雲端專案，請檢查網路後重試。</span>
            <Button size="sm" variant="outline" onClick={refresh}>
              重新讀取
            </Button>
          </div>
        )}
        <div className="flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              className="bg-card pl-9"
              placeholder="搜尋診所名稱、科別或案號"
              aria-label="搜尋專案"
              value={q}
              onChange={(e) =>
                void navigate({
                  to: ".",
                  search: (prev) => ({ ...prev, q: e.target.value || undefined }),
                  replace: true,
                })
              }
            />
          </div>
          <Select
            value={status}
            onValueChange={(s) =>
              void navigate({
                to: ".",
                search: (prev) => ({ ...prev, status: s === "all" ? undefined : s }),
                replace: true,
              })
            }
          >
            <SelectTrigger className="bg-card sm:w-44" aria-label="狀態篩選">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部狀態</SelectItem>
              {Object.entries(PROJECT_STATUS_LABELS).map(([k, l]) => (
                <SelectItem key={k} value={k}>
                  {l}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {projects === null ? null : filtered.length === 0 ? (
          <Card className="flex flex-col items-center gap-3 p-12 text-center">
            <p className="font-medium">
              {projects.length === 0 ? "尚未建立任何開辦專案" : "沒有符合條件的專案"}
            </p>
            {projects.length === 0 && (
              <Button
                onClick={() => {
                  setEditing(null);
                  setFormOpen(true);
                }}
              >
                <Plus className="mr-1 h-4 w-4" />
                建立第一個專案
              </Button>
            )}
          </Card>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {filtered.map((p) => (
              <Card
                key={p.id}
                className="group flex flex-col gap-3 p-5 transition-shadow hover:shadow-md"
                data-testid="project-card"
              >
                <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
                  <Link
                    to="/projects/$projectId"
                    params={{ projectId: p.id }}
                    search={{}}
                    className="min-w-0"
                  >
                    <h2 className="truncate font-semibold group-hover:text-primary">
                      {p.clinicName}
                    </h2>
                    <p className="truncate text-sm text-muted-foreground">{p.specialtyName}</p>
                    {p.projectName !== p.clinicName && (
                      <p
                        className="truncate text-xs text-muted-foreground"
                        data-testid="legacy-project-name"
                      >
                        {p.projectName}
                      </p>
                    )}
                  </Link>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon" aria-label={`${p.clinicName} 操作`}>
                        <MoreHorizontal className="h-4 w-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        onSelect={() => {
                          setEditing(p);
                          setFormOpen(true);
                        }}
                      >
                        <Pencil className="mr-2 h-4 w-4" />
                        編輯資訊
                      </DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => duplicate(p)}>
                        <Copy className="mr-2 h-4 w-4" />
                        複製專案
                      </DropdownMenuItem>
                      {p.status === "archived" ? (
                        <DropdownMenuItem onSelect={() => setStatus(p, "planning")}>
                          <ArchiveRestore className="mr-2 h-4 w-4" />
                          取消封存
                        </DropdownMenuItem>
                      ) : (
                        <DropdownMenuItem onSelect={() => setStatus(p, "archived")}>
                          <Archive className="mr-2 h-4 w-4" />
                          封存
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        className="text-destructive"
                        onSelect={() => setDeleting(p)}
                      >
                        <Trash2 className="mr-2 h-4 w-4" />
                        永久刪除
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <Badge variant="secondary" className={STATUS_VARIANT[p.status]}>
                    {PROJECT_STATUS_LABELS[p.status]}
                  </Badge>
                  {p.projectCode && (
                    <span className="text-muted-foreground">案號 {p.projectCode}</span>
                  )}
                  {p.cityDistrict && (
                    <span className="text-muted-foreground">{p.cityDistrict}</span>
                  )}
                </div>
                <p className="mt-auto text-xs text-muted-foreground">
                  最後更新 {formatDateTime(p.updatedAt)}
                </p>
              </Card>
            ))}
          </div>
        )}
      </main>

      <ProjectFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        initial={editing}
        onSubmit={handleSubmit}
      />

      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>永久刪除「{deleting?.clinicName}」？</AlertDialogTitle>
            <AlertDialogDescription>
              專案的所有設定、明細與資金來源將永久移除，所有裝置與帳號都無法再讀取，也無法復原。若只是暫不使用，建議改用封存。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => {
                const d = deleting;
                if (d) {
                  queue.discard(d.id);
                  void deleteProjectLocked(d.id).then((r) => {
                    if (report(r, "專案已刪除")) void deleteDraft(d.id).catch(() => {});
                  });
                }
                setDeleting(null);
              }}
            >
              永久刪除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
