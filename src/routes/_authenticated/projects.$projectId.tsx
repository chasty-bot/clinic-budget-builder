import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import {
  AlertTriangle,
  ArrowLeft,
  Building2,
  CheckCircle2,
  CircleAlert,
  ClipboardList,
  Cpu,
  LayoutDashboard,
  LineChart,
  Loader2,
  PackageOpen,
  Stethoscope,
  Wallet,
} from "lucide-react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import {
  useProjectWorkspaceState,
  WorkspaceContext,
  type SaveStatus,
} from "@/hooks/use-project-workspace";
import { BasicInfoPanel } from "@/components/workspace/BasicInfoPanel";
import { ExpenseModulePanel } from "@/components/workspace/ExpenseModulePanel";
import { WorkingCapitalPanel } from "@/components/workspace/WorkingCapitalPanel";
import { OperatingPlanPanel } from "@/components/workspace/OperatingPlanPanel";
import { StaffingPlansPanel } from "@/components/workspace/StaffingPlansPanel";
import { OverviewDashboard } from "@/components/workspace/OverviewPlaceholder";
import type { KnownModuleGroup } from "@/types/budget";

export const TABS = [
  { id: "overview", label: "總覽", tag: "1C", icon: LayoutDashboard },
  { id: "basic", label: "基本資料", tag: "M2", icon: ClipboardList },
  { id: "M3_space", label: "場地與裝潢", tag: "M3", icon: Building2 },
  { id: "M4_equipment", label: "醫療設備與家具", tag: "M4", icon: Stethoscope },
  { id: "M5_admin", label: "行政及資訊", tag: "M5", icon: Cpu },
  { id: "M6_pre_opening", label: "初期營運準備", tag: "M6", icon: PackageOpen },
  { id: "working_capital", label: "週轉金與預備金", tag: "M7", icon: Wallet },
  { id: "operating", label: "營運資料", tag: "V1.1", icon: LineChart },
] as const;
type TabId = (typeof TABS)[number]["id"];

export const Route = createFileRoute("/_authenticated/projects/$projectId")({
  validateSearch: z.object({ tab: z.string().optional().catch(undefined) }),
  head: () => ({
    meta: [
      { title: "預算工作區｜Clinic Builder" },
      { name: "description", content: "編列診所開辦預算：基本資料、各模組費用、週轉金與預備金。" },
      { property: "og:title", content: "預算工作區｜Clinic Builder" },
      {
        property: "og:description",
        content: "編列診所開辦預算：基本資料、各模組費用、週轉金與預備金。",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: WorkspacePage,
});

function SaveIndicator({
  status,
  error,
  onRetry,
}: {
  status: SaveStatus;
  error: string | null;
  onRetry: () => void;
}) {
  if (status === "saving")
    return (
      <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        儲存中…
      </span>
    );
  if (status === "error")
    return (
      <span className="flex items-center gap-2 text-sm text-destructive" role="alert">
        <CircleAlert className="h-4 w-4" />
        儲存失敗
        <span className="hidden text-xs xl:inline">{error}</span>
        <Button size="sm" variant="outline" onClick={onRetry}>
          重試
        </Button>
      </span>
    );
  if (status === "conflict")
    return (
      <span className="flex items-center gap-1.5 text-sm text-destructive" role="status">
        <CircleAlert className="h-4 w-4" />
        版本衝突
      </span>
    );
  return (
    <span className="flex items-center gap-1.5 text-sm text-success">
      <CheckCircle2 className="h-4 w-4" />
      已儲存
    </span>
  );
}

function WorkspacePage() {
  const { projectId } = Route.useParams();
  const { tab: rawTab } = Route.useSearch();
  const tab: TabId = TABS.some((t) => t.id === rawTab) ? (rawTab as TabId) : "basic";
  const { status, workspace, notices } = useProjectWorkspaceState(projectId);
  const navigate = useNavigate();

  if (status === "loading") return <div className="min-h-screen bg-background" />;
  if (status === "error")
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-6">
        <Card className="max-w-md space-y-3 p-8 text-center">
          <h1 className="text-lg font-semibold">無法讀取雲端資料</h1>
          <p className="text-sm text-muted-foreground">
            目前無法連線到雲端，請檢查網路後重試。此專案的雲端資料未受影響。
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            <Button onClick={() => window.location.reload()}>重新載入</Button>
            <Button asChild variant="outline">
              <Link to="/projects" search={{}}>
                返回專案列表
              </Link>
            </Button>
          </div>
        </Card>
      </div>
    );
  if (status === "missing" || !workspace)
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-6">
        <Card className="max-w-md space-y-3 p-8 text-center">
          <h1 className="text-lg font-semibold">找不到此專案</h1>
          <p className="text-sm text-muted-foreground">專案可能已被刪除，或此帳號無法讀取它。</p>
          {notices.map((n) => (
            <p key={n} className="text-xs text-warning">
              {n}
            </p>
          ))}
          <Button asChild>
            <Link to="/projects" search={{}}>
              返回專案列表
            </Link>
          </Button>
        </Card>
      </div>
    );

  const { project } = workspace.bundle;
  const globalIssues = workspace.budget.validationIssues.filter((i) => !i.itemId);

  return (
    <WorkspaceContext.Provider value={workspace}>
      <div className="min-h-screen bg-background lg:pl-60">
        <aside className="fixed inset-y-0 left-0 hidden w-60 flex-col border-r bg-card lg:flex">
          <div className="border-b p-4">
            <Link
              to="/projects"
              search={{}}
              className="flex items-center gap-1 text-xs text-muted-foreground hover:text-primary"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              專案列表
            </Link>
            <p className="mt-2 truncate font-semibold">{project.clinicName}</p>
            <p className="truncate text-xs text-muted-foreground">{project.specialtyName}</p>
          </div>
          <nav className="flex-1 space-y-0.5 p-2" aria-label="預算模組">
            {TABS.map((t) => (
              <Link
                key={t.id}
                to="."
                search={{ tab: t.id }}
                className={cn(
                  "flex items-center gap-2.5 rounded-md px-3 py-2 text-sm transition-colors",
                  tab === t.id
                    ? "bg-primary text-primary-foreground"
                    : "text-foreground hover:bg-accent",
                )}
              >
                <t.icon className="h-4 w-4 shrink-0" />
                <span className="min-w-0 flex-1 truncate">{t.label}</span>
                <span
                  className={cn(
                    "text-[10px] font-medium",
                    tab === t.id ? "opacity-80" : "text-muted-foreground",
                  )}
                >
                  {t.tag}
                </span>
              </Link>
            ))}
          </nav>
        </aside>

        <header className="sticky top-0 z-20 border-b bg-card/95 backdrop-blur">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-6 py-3">
            <div className="min-w-0">
              <Link
                to="/projects"
                search={{}}
                className="flex items-center gap-1 text-xs text-muted-foreground hover:text-primary lg:hidden"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                專案列表
              </Link>
              <h1 className="truncate text-lg font-semibold">
                {TABS.find((t) => t.id === tab)?.label}
                <span className="ml-2 text-sm font-normal text-muted-foreground lg:hidden">
                  {project.clinicName}
                </span>
              </h1>
            </div>
            <SaveIndicator
              status={workspace.saveStatus}
              error={workspace.saveError}
              onRetry={workspace.retrySave}
            />
          </div>
          <nav
            className="flex gap-1 overflow-x-auto px-4 pb-2 lg:hidden"
            aria-label="預算模組（分頁）"
          >
            {TABS.map((t) => (
              <Link
                key={t.id}
                to="."
                search={{ tab: t.id }}
                className={cn(
                  "flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-sm",
                  tab === t.id
                    ? "bg-primary text-primary-foreground"
                    : "bg-secondary text-secondary-foreground",
                )}
              >
                <t.icon className="h-3.5 w-3.5" />
                {t.label}
              </Link>
            ))}
          </nav>
        </header>

        <main className="mx-auto max-w-6xl space-y-4 px-6 py-6">
          {workspace.saveStatus === "error" && workspace.saveError && (
            <div
              className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"
              role="alert"
            >
              <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
              {workspace.saveError}
            </div>
          )}
          {workspace.saveStatus === "conflict" && (
            <div
              className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"
              role="alert"
              data-testid="conflict-banner"
            >
              <p className="flex items-start gap-2">
                <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                資料版本衝突：{workspace.saveError}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={workspace.reloadLatest}>
                  重新載入最新版本
                </Button>
                <Button
                  size="sm"
                  onClick={async () => {
                    const id = await workspace.saveAsCopy();
                    if (id)
                      void navigate({
                        to: "/projects/$projectId",
                        params: { projectId: id },
                        search: {},
                      });
                  }}
                >
                  另存為新複本
                </Button>
              </div>
            </div>
          )}
          {[...notices, ...globalIssues.map((i) => i.message)].map((m, idx) => (
            <div
              key={idx}
              className="flex items-start gap-2 rounded-lg border border-warning/50 bg-warning/10 p-3 text-sm"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
              {m}
            </div>
          ))}
          {tab === "basic" && <BasicInfoPanel />}
          {(tab === "M3_space" ||
            tab === "M4_equipment" ||
            tab === "M5_admin" ||
            tab === "M6_pre_opening") && (
            <ExpenseModulePanel key={tab} moduleGroup={tab as KnownModuleGroup} />
          )}
          {tab === "working_capital" && <WorkingCapitalPanel />}
          {tab === "overview" && <OverviewDashboard />}
          {tab === "operating" && <OperatingPlanPanel key={project.id} />}
          {tab === "operating" && <StaffingPlansPanel key={`staffing-${project.id}`} />}
        </main>
      </div>
    </WorkspaceContext.Provider>
  );
}
