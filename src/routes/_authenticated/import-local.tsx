import { useCallback, useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useAccess } from "@/hooks/use-access";
import { supabaseGateway } from "@/lib/cloudGateway";
import {
  buildImportPlan,
  runImport,
  scanLocalProjects,
  type ImportOutcome,
  type ImportPlanRow,
  type ImportPlanStatus,
  type ImportReport,
} from "@/lib/localImport";

export const Route = createFileRoute("/_authenticated/import-local")({
  head: () => ({
    meta: [
      { title: "匯入本機專案｜Clinic Builder" },
      { name: "description", content: "將此瀏覽器既有的診所專案一次性匯入雲端。" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: ImportLocalPage,
});

const PLAN_LABEL: Record<ImportPlanStatus, string> = {
  ready: "可匯入",
  already_imported: "已在雲端（內容相同）",
  id_conflict: "雲端已有相同編號但內容不同，不會覆蓋",
  invalid: "無法匯入",
};

const OUTCOME_LABEL: Record<ImportOutcome, string> = {
  imported_verified: "已匯入並驗證",
  already_verified: "已在雲端並驗證相同",
  id_conflict: "未匯入：雲端已有不同內容",
  invalid: "未匯入：資料無效",
  failed: "匯入失敗，可重試",
  verify_mismatch: "驗證不一致",
};

const GOOD = "bg-success/15 text-success";
const BAD = "bg-destructive/10 text-destructive";

function ImportLocalPage() {
  const access = useAccess();
  const [plan, setPlan] = useState<ImportPlanRow[] | null>(null);
  const [planFailed, setPlanFailed] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [running, setRunning] = useState(false);
  const [report, setReport] = useState<ImportReport | null>(null);

  // Preview only: reads this browser's projects and compares them with the cloud.
  const preview = useCallback(() => {
    setPlanFailed(false);
    void buildImportPlan(scanLocalProjects(window.localStorage), supabaseGateway).then(
      setPlan,
      () => setPlanFailed(true),
    );
  }, []);
  useEffect(() => {
    if (access?.isAdmin) preview();
  }, [access?.isAdmin, preview]);

  if (!access?.isAdmin)
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-6">
        <Card className="max-w-md space-y-3 p-8 text-center">
          <h1 className="text-lg font-semibold">只有管理者可以匯入本機專案</h1>
          <Button asChild>
            <Link to="/projects" search={{}}>
              返回專案列表
            </Link>
          </Button>
        </Card>
      </div>
    );

  const run = async () => {
    setRunning(true);
    try {
      setReport(await runImport(scanLocalProjects(window.localStorage), supabaseGateway));
    } catch {
      setPlanFailed(true);
    } finally {
      setRunning(false);
      preview();
    }
  };

  const readyCount = plan?.filter((r) => r.status === "ready").length ?? 0;
  const invalidCount = plan?.filter((r) => r.status === "invalid").length ?? 0;
  const conflictCount = plan?.filter((r) => r.status === "id_conflict").length ?? 0;
  const doneCount = plan?.filter((r) => r.status === "already_imported").length ?? 0;

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b bg-card">
        <div className="mx-auto max-w-3xl px-6 py-4">
          <Link
            to="/projects"
            search={{}}
            className="flex items-center gap-1 text-xs text-muted-foreground hover:text-primary"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            專案列表
          </Link>
          <h1 className="mt-1 text-lg font-semibold">匯入本機專案至雲端</h1>
        </div>
      </header>
      <main className="mx-auto max-w-3xl space-y-5 px-6 py-6">
        <Card className="space-y-2 p-5 text-sm text-muted-foreground">
          <p>
            這裡列出「這個瀏覽器」在啟用雲端同步之前建立的專案。匯入會保留每個專案原本的編號、版本與全部內容，不會覆蓋雲端已有的專案。
          </p>
          <p>
            匯入後，此瀏覽器的本機資料不會被刪除或修改，仍保留作為備份。請在原本建立專案的電腦與瀏覽器上執行。
          </p>
        </Card>

        {planFailed && (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"
          >
            <span className="min-w-0">無法連線到雲端，尚未匯入任何資料。請檢查網路後重試。</span>
            <Button size="sm" variant="outline" onClick={preview}>
              重新讀取
            </Button>
          </div>
        )}

        {report && (
          <Card className="space-y-3 p-5" data-testid="import-report">
            <h2 className="font-semibold">{report.complete ? "匯入完成" : "匯入尚未全部完成"}</h2>
            <p className="text-sm text-muted-foreground">
              {report.complete
                ? `已從雲端重新讀取並逐筆比對：${report.rows.length} 個專案的編號、版本與內容都與本機相同。本機資料仍完整保留。`
                : "下列專案中有未匯入或未通過驗證的項目。已成功的不會重複匯入；修正問題後可再次執行。"}
            </p>
            <ul className="divide-y text-sm">
              {report.rows.map((r) => {
                const ok = r.outcome === "imported_verified" || r.outcome === "already_verified";
                return (
                  <li
                    key={r.candidate.storageKey}
                    className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium">
                        {r.candidate.clinicName ?? "（無法讀取名稱）"}
                      </p>
                      {r.detail && <p className="text-xs text-muted-foreground">{r.detail}</p>}
                    </div>
                    <Badge variant="secondary" className={ok ? GOOD : BAD}>
                      {OUTCOME_LABEL[r.outcome]}
                    </Badge>
                  </li>
                );
              })}
            </ul>
          </Card>
        )}

        {plan && (
          <Card className="space-y-3 p-5" data-testid="import-preview">
            <h2 className="font-semibold">此瀏覽器的本機專案：{plan.length} 個</h2>
            {plan.length === 0 ? (
              <p className="text-sm text-muted-foreground">此瀏覽器沒有本機專案，不需要匯入。</p>
            ) : (
              <>
                <p className="text-sm text-muted-foreground">
                  可匯入 {readyCount} 個、已在雲端 {doneCount} 個、編號衝突 {conflictCount}{" "}
                  個、無法匯入 {invalidCount} 個。
                </p>
                <ul className="divide-y text-sm">
                  {plan.map((r) => (
                    <li
                      key={r.candidate.storageKey}
                      className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3 py-2"
                      data-testid="import-row"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium">
                          {r.candidate.clinicName ?? "（無法讀取名稱）"}
                          {r.candidate.specialtyName && (
                            <span className="ml-2 font-normal text-muted-foreground">
                              {r.candidate.specialtyName}
                            </span>
                          )}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">
                          {r.candidate.itemCount !== null && `明細 ${r.candidate.itemCount} 筆・`}
                          {r.candidate.version !== null && `版本 ${r.candidate.version}・`}
                          {r.candidate.id}
                        </p>
                        {r.candidate.problems.length > 0 && (
                          <p className="text-xs text-destructive">
                            {r.candidate.problems.join("、")}
                          </p>
                        )}
                      </div>
                      <Badge
                        variant="secondary"
                        className={
                          r.status === "ready" || r.status === "already_imported" ? GOOD : BAD
                        }
                      >
                        {PLAN_LABEL[r.status]}
                      </Badge>
                    </li>
                  ))}
                </ul>
                <Button disabled={running || readyCount === 0} onClick={() => setConfirming(true)}>
                  {running ? "匯入中…" : `匯入 ${readyCount} 個專案至雲端`}
                </Button>
              </>
            )}
          </Card>
        )}
      </main>

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>確定匯入 {readyCount} 個專案至雲端？</AlertDialogTitle>
            <AlertDialogDescription>
              匯入後，所有獲准的帳號都能在任何裝置檢視並編輯這些專案。雲端已有的專案不會被覆蓋，此瀏覽器的本機資料也不會被刪除或修改。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={() => void run()}>確定匯入</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
