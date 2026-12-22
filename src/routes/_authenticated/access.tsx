import { useCallback, useEffect, useState, type FormEvent } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/hooks/use-access";
import { grantAccess, listAccessEntries, revokeAccess, type AccessEntry } from "@/lib/cloudGateway";
import { formatDateTime } from "@/lib/format";

export const Route = createFileRoute("/_authenticated/access")({
  head: () => ({
    meta: [
      { title: "帳號管理｜Clinic Builder" },
      { name: "description", content: "管理可以登入使用 Clinic Builder 的帳號。" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AccessPage,
});

function AccessPage() {
  const access = useAccess();
  const [entries, setEntries] = useState<AccessEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(() => {
    void listAccessEntries().then(
      (list) => {
        setFailed(false);
        setEntries(list);
      },
      () => setFailed(true),
    );
  }, []);
  useEffect(() => {
    if (access?.isAdmin) refresh();
  }, [access?.isAdmin, refresh]);

  if (!access?.isAdmin)
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-6">
        <Card className="max-w-md space-y-3 p-8 text-center">
          <h1 className="text-lg font-semibold">只有管理者可以管理帳號</h1>
          <Button asChild>
            <Link to="/projects" search={{}}>
              返回專案列表
            </Link>
          </Button>
        </Card>
      </div>
    );

  const add = async (e: FormEvent) => {
    e.preventDefault();
    const address = email.trim().toLowerCase();
    if (!address) return;
    setBusy(true);
    try {
      await grantAccess(address);
      setEmail("");
      toast.success(`已許可 ${address}`);
      refresh();
    } catch (err) {
      toast.error(
        err instanceof Error && err.message === "email 格式不正確"
          ? err.message
          : "無法新增，請稍後再試。",
      );
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (target: string) => {
    try {
      const status = await revokeAccess(target);
      if (status === "admin_protected") toast.error("管理者帳號不能被撤銷。");
      else toast.success(`已撤銷 ${target}`);
    } catch {
      toast.error("無法撤銷，請稍後再試。");
    }
    refresh();
  };

  const restore = async (target: string) => {
    try {
      await grantAccess(target);
      toast.success(`已重新許可 ${target}`);
    } catch {
      toast.error("無法重新許可，請稍後再試。");
    }
    refresh();
  };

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
          <h1 className="mt-1 text-lg font-semibold">帳號管理</h1>
        </div>
      </header>
      <main className="mx-auto max-w-3xl space-y-5 px-6 py-6">
        <Card className="space-y-3 p-5">
          <p className="text-sm text-muted-foreground">
            只有列在這裡且為「已許可」的 email
            登入後才能使用。獲准的帳號可以檢視並編輯全部診所專案；撤銷後立即無法再讀取或修改任何資料。對方需自行在登入頁用這個
            email 建立帳號並完成信箱驗證。
          </p>
          <form
            className="flex flex-col gap-3 sm:flex-row sm:items-end"
            onSubmit={(e) => void add(e)}
          >
            <div className="min-w-0 flex-1 space-y-1.5">
              <Label htmlFor="access-email">新增可登入的 email</Label>
              <Input
                id="access-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@example.com"
              />
            </div>
            <Button type="submit" disabled={busy || !email.trim()}>
              新增許可
            </Button>
          </form>
        </Card>

        {failed && (
          <div
            role="alert"
            className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"
          >
            <span className="min-w-0">無法讀取許可名單，請檢查網路後重試。</span>
            <Button size="sm" variant="outline" onClick={refresh}>
              重新讀取
            </Button>
          </div>
        )}

        <Card className="divide-y">
          {(entries ?? []).map((entry) => (
            <div
              key={entry.email}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 p-4"
              data-testid="access-row"
            >
              <div className="min-w-0">
                <p className="truncate font-medium">{entry.email}</p>
                <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  {entry.isAdmin && <Badge variant="secondary">管理者</Badge>}
                  <Badge
                    variant="secondary"
                    className={
                      entry.active ? "bg-success/15 text-success" : "bg-muted text-muted-foreground"
                    }
                  >
                    {entry.active ? "已許可" : "已撤銷"}
                  </Badge>
                  <span>
                    {entry.active || !entry.revokedAt
                      ? `新增於 ${formatDateTime(entry.createdAt)}`
                      : `撤銷於 ${formatDateTime(entry.revokedAt)}`}
                  </span>
                </p>
              </div>
              {entry.isAdmin ? null : entry.active ? (
                <Button
                  size="sm"
                  variant="outline"
                  className="shrink-0 text-destructive"
                  onClick={() => void revoke(entry.email)}
                >
                  撤銷
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  className="shrink-0"
                  onClick={() => void restore(entry.email)}
                >
                  重新許可
                </Button>
              )}
            </div>
          ))}
          {entries !== null && entries.length === 0 && (
            <p className="p-4 text-sm text-muted-foreground">尚無許可名單。</p>
          )}
        </Card>
      </main>
    </div>
  );
}
