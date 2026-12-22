import { useEffect, useState, type FormEvent } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Stethoscope } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { forgetAccess } from "@/lib/cloudGateway";

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { title: "登入｜Clinic Builder" },
      { name: "description", content: "登入 Clinic Builder 以使用診所開辦專案。" },
      { property: "og:title", content: "登入｜Clinic Builder" },
      { property: "og:description", content: "登入 Clinic Builder 以使用診所開辦專案。" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AuthPage,
});

type Mode = "sign_in" | "sign_up" | "forgot";

const TITLES: Record<Mode, string> = {
  sign_in: "登入",
  sign_up: "建立帳號",
  forgot: "重設密碼",
};

function describe(error: { message: string; code?: string | undefined }): string {
  const text = `${error.code ?? ""} ${error.message}`.toLowerCase();
  if (text.includes("invalid login") || text.includes("invalid_credentials"))
    return "email 或密碼不正確。";
  if (text.includes("not confirmed")) return "此 email 尚未完成驗證，請先點選驗證信中的連結。";
  if (text.includes("already registered") || text.includes("user_already_exists"))
    return "此 email 已建立帳號，請直接登入。";
  if (text.includes("weak") || text.includes("password"))
    return "密碼不符合要求，請使用至少 8 個字元且不易猜到的密碼。";
  if (text.includes("rate") || text.includes("too many")) return "嘗試次數過多，請稍後再試。";
  if (text.includes("fetch") || text.includes("network")) return "無法連線，請檢查網路後再試。";
  return "操作失敗，請稍後再試。";
}

function AuthPage() {
  const navigate = useNavigate();
  const [mode, setMode] = useState<Mode>("sign_in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // An account that is already signed in goes straight to the projects.
  useEffect(() => {
    let alive = true;
    void supabase.auth.getSession().then(({ data }) => {
      if (alive && data.session) void navigate({ to: "/projects", search: {}, replace: true });
    });
    return () => {
      alive = false;
    };
  }, [navigate]);

  const switchMode = (next: Mode) => {
    setMode(next);
    setError(null);
    setNotice(null);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const address = email.trim();
    if (!address) return setError("請輸入 email。");
    if (mode !== "forgot" && password.length < 8) return setError("密碼至少需要 8 個字元。");
    setBusy(true);
    try {
      if (mode === "sign_in") {
        const { error: err } = await supabase.auth.signInWithPassword({ email: address, password });
        if (err) return setError(describe(err));
        forgetAccess();
        void navigate({ to: "/projects", search: {}, replace: true });
      } else if (mode === "sign_up") {
        const { data, error: err } = await supabase.auth.signUp({
          email: address,
          password,
          options: { emailRedirectTo: window.location.origin },
        });
        if (err) return setError(describe(err));
        if (data.session) {
          forgetAccess();
          void navigate({ to: "/projects", search: {}, replace: true });
        } else {
          setPassword("");
          setMode("sign_in");
          setNotice("驗證信已寄出。請到信箱點選驗證連結後，再回到這裡登入。");
        }
      } else {
        const { error: err } = await supabase.auth.resetPasswordForEmail(address, {
          redirectTo: `${window.location.origin}/reset-password`,
        });
        if (err) return setError(describe(err));
        setNotice("如果此 email 已建立帳號，重設密碼的信件已寄出，請到信箱查看。");
      }
    } catch {
      setError("無法連線，請檢查網路後再試。");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-6">
      <Card className="w-full max-w-sm space-y-5 p-8">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Stethoscope className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Clinic Builder
            </p>
            <h1 className="text-lg font-semibold">{TITLES[mode]}</h1>
          </div>
        </div>
        <p className="text-sm text-muted-foreground">
          {mode === "sign_up"
            ? "建立帳號後仍需由管理者許可此 email，才能使用專案資料。"
            : mode === "forgot"
              ? "輸入帳號的 email，我們會寄出重設密碼的連結。"
              : "僅限管理者已許可的帳號使用。"}
        </p>
        <form className="space-y-4" onSubmit={(e) => void submit(e)} noValidate>
          <div className="space-y-1.5">
            <Label htmlFor="auth-email">Email</Label>
            <Input
              id="auth-email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          {mode !== "forgot" && (
            <div className="space-y-1.5">
              <Label htmlFor="auth-password">密碼</Label>
              <Input
                id="auth-password"
                type="password"
                autoComplete={mode === "sign_up" ? "new-password" : "current-password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
          )}
          {error && (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          )}
          {notice && (
            <p className="text-sm text-success" role="status">
              {notice}
            </p>
          )}
          <Button type="submit" className="w-full" disabled={busy}>
            {busy
              ? "處理中…"
              : mode === "sign_in"
                ? "登入"
                : mode === "sign_up"
                  ? "建立帳號"
                  : "寄出重設連結"}
          </Button>
        </form>
        <div className="flex flex-wrap justify-between gap-2 text-sm">
          {mode === "sign_in" ? (
            <>
              <button
                type="button"
                className="text-primary hover:underline"
                onClick={() => switchMode("sign_up")}
              >
                第一次使用？建立帳號
              </button>
              <button
                type="button"
                className="text-muted-foreground hover:underline"
                onClick={() => switchMode("forgot")}
              >
                忘記密碼
              </button>
            </>
          ) : (
            <button
              type="button"
              className="text-primary hover:underline"
              onClick={() => switchMode("sign_in")}
            >
              返回登入
            </button>
          )}
        </div>
      </Card>
    </div>
  );
}
