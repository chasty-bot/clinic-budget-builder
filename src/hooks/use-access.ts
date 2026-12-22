import { createContext, useCallback, useContext } from "react";
import type { QueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { getAutosaveQueue } from "@/lib/autosave";
import { clearCloudCache, forgetAccess, type AccessState } from "@/lib/cloudGateway";

/** The signed-in, permitted account. Null outside the signed-in area (and in unit tests). */
export const AccessContext = createContext<AccessState | null>(null);

export function useAccess(): AccessState | null {
  return useContext(AccessContext);
}

/**
 * Signs out without losing edits: pending saves are attempted first, and the sign-out is
 * refused while any project still has unsaved changes.
 */
export function useSignOut() {
  const router = useRouter();
  return useCallback(async () => {
    const queue = getAutosaveQueue();
    try {
      await queue.flush();
    } catch {
      // The pending check below decides.
    }
    if (queue.hasPending()) {
      toast.error("仍有尚未儲存到雲端的修改，請先完成儲存或處理版本衝突後再登出。");
      return;
    }
    const queryClient = (router.options.context as { queryClient?: QueryClient } | undefined)
      ?.queryClient;
    await queryClient?.cancelQueries();
    queryClient?.clear();
    await supabase.auth.signOut();
    forgetAccess();
    clearCloudCache();
    void router.navigate({ to: "/auth", replace: true });
  }, [router]);
}
