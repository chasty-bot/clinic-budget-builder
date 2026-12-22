import { useEffect } from "react";
import { createFileRoute, Outlet, redirect, useRouter } from "@tanstack/react-router";
import { ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { AccessContext, useSignOut } from "@/hooks/use-access";
import { activateCloudRepository, forgetAccess, loadAccess } from "@/lib/cloudGateway";
import { ACCESS_LOST_EVENT } from "@/lib/cloudProjectRepository";

/**
 * Everything under this layout needs a signed-in account that the administrator has allowed.
 * This gate only chooses the screen; the database checks the permission on every request.
 */
export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async () => {
    const access = await loadAccess();
    if (!access) throw redirect({ to: "/auth" });
    // The cloud becomes the formal project store before any project screen renders.
    if (access.authorized) activateCloudRepository();
    return { access };
  },
  component: AuthenticatedLayout,
});

function AuthenticatedLayout() {
  const { access } = Route.useRouteContext();
  const router = useRouter();
  const signOut = useSignOut();

  // A request refused by the database (permission revoked meanwhile) re-checks the account.
  useEffect(() => {
    const onLost = () => {
      forgetAccess();
      void router.invalidate();
    };
    window.addEventListener(ACCESS_LOST_EVENT, onLost);
    return () => window.removeEventListener(ACCESS_LOST_EVENT, onLost);
  }, [router]);

  if (!access.authorized)
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-6">
        <Card className="max-w-md space-y-4 p-8 text-center">
          <ShieldAlert className="mx-auto h-10 w-10 text-muted-foreground" />
          <h1 className="text-lg font-semibold">此帳號尚未獲得使用許可</h1>
          <p className="text-sm text-muted-foreground">
            目前登入的帳號是 <span className="break-all font-medium">{access.email}</span>
            。請聯絡管理者將此 email 加入許可名單後，再重新登入。
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            <Button
              variant="outline"
              onClick={() => {
                forgetAccess();
                void router.invalidate();
              }}
            >
              重新檢查
            </Button>
            <Button onClick={() => void signOut()}>登出</Button>
          </div>
        </Card>
      </div>
    );

  return (
    <AccessContext.Provider value={access}>
      <Outlet />
    </AccessContext.Provider>
  );
}
