import { useEffect, useState, type FormEvent } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { forgetAccess } from "@/lib/cloudGateway";

export const Route = createFileRoute("/reset-password")({
  head: () => ({
    meta: [
      { title: "設定新密碼｜Clinic Builder" },
      { name: "description", content: "為 Clinic Builder 帳號設定新密碼。" },
      { property: "og:title", content: "設定新密碼｜Clinic Builder" },
      { property: "og:description", content: "為 Clinic Builder 帳號設定新密碼。" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: ResetPasswordPage,
});

function ResetPasswordPage() {
  const navigate = useNavigate();
  const [ready, setReady] = useState<"checking" | "ok" | "invalid">("checking");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The link from the email carries a recovery token; the form only opens for such a session.
  useEffect(() => {
    let alive = true;
    const fromLink = window.location.hash.includes("type=recovery");
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (alive && session && (event === "PASSWORD_RECOVERY" || fromLink)) setReady("ok");
    });
    void supabase.auth.getSession().then(({ data: s }) => {
      if (!alive) return;
      // getSession resolves after the link's token was processed, so the answer is final.
      setReady((r) => (r === "ok" || (s.session && fromLink) ? "ok" : "invalid"));
    });
    return () => {
      alive = false;
      data.subscription.unsubscribe();
    };
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.length < 8) return setError("密碼至少需要 8 個字元。");
    setBusy(true);
    try {
      const { error: err } = await supabase.auth.updateUser({ password });
      if (err) return setError("無法更新密碼，請使用不易猜到的密碼，或重新申請重設連結。");
      forgetAccess();
      void navigate({ to: "/projects", search: {}, replace: true });
    } catch {
      setError("無法連線，請檢查網路後再試。");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-6">
      <Card className="w-full max-w-sm space-y-5 p-8">
        <h1 className="text-lg font-semibold">設定新密碼</h1>
        {ready === "invalid" ? (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              此連結無效或已過期。請回到登入頁重新申請重設密碼。
            </p>
            <Button asChild className="w-full">
              <Link to="/auth">返回登入</Link>
            </Button>
          </div>
        ) : ready === "checking" ? (
          <p className="text-sm text-muted-foreground">正在確認連結…</p>
        ) : (
          <form className="space-y-4" onSubmit={(e) => void submit(e)} noValidate>
            <div className="space-y-1.5">
              <Label htmlFor="new-password">新密碼</Label>
              <Input
                id="new-password"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            {error && (
              <p className="text-sm text-destructive" role="alert">
                {error}
              </p>
            )}
            <Button type="submit" className="w-full" disabled={busy}>
              {busy ? "處理中…" : "更新密碼"}
            </Button>
          </form>
        )}
      </Card>
    </div>
  );
}
