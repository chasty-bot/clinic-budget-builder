import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { calculateProjectBudget } from "@/engine/budgetCalculator";
import { SYSTEM_CATEGORIES } from "@/lib/systemCategories";
import { getProjectRepository, StorageQuotaError, type ProjectBundle } from "@/lib/projectStore";
import type { BudgetSummaryResult, ExpenseCategory } from "@/types/budget";

export type SaveStatus = "saved" | "saving" | "error";
export const AUTOSAVE_DELAY_MS = 400;

export interface Workspace {
  bundle: ProjectBundle;
  categories: ExpenseCategory[];
  budget: BudgetSummaryResult;
  update: (fn: (b: ProjectBundle) => ProjectBundle) => void;
  saveStatus: SaveStatus;
  saveError: string | null;
  retrySave: () => void;
}

type LoadState = { kind: "loading" } | { kind: "missing" } | { kind: "ready"; bundle: ProjectBundle };

export function useProjectWorkspaceState(projectId: string) {
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [saveStatus, setSaveStatus] = useState<SaveStatus>("saved");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [notices, setNotices] = useState<string[]>([]);
  const pending = useRef<ProjectBundle | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const repo = getProjectRepository();
    const b = repo.getProject(projectId);
    setNotices(repo.takeRecoveryNotices());
    setState(b ? { kind: "ready", bundle: b } : { kind: "missing" });
  }, [projectId]);

  const flush = useCallback(() => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    const b = pending.current;
    if (!b) return;
    try {
      getProjectRepository().saveProject(b);
      pending.current = null;
      setSaveStatus("saved");
      setSaveError(null);
    } catch (e) {
      setSaveStatus("error");
      setSaveError(e instanceof StorageQuotaError ? e.message : "儲存失敗，請稍後重試。");
    }
  }, []);

  useEffect(() => {
    // Persist pending edits when the tab closes or reloads inside the debounce window.
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [flush]);

  const update = useCallback(
    (fn: (b: ProjectBundle) => ProjectBundle) => {
      setState((s) => {
        if (s.kind !== "ready") return s;
        const next = fn(s.bundle);
        const stamped = { ...next, project: { ...next.project, updatedAt: new Date().toISOString() } };
        pending.current = stamped;
        return { kind: "ready", bundle: stamped };
      });
      setSaveStatus("saving");
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(flush, AUTOSAVE_DELAY_MS);
    },
    [flush],
  );

  const bundle = state.kind === "ready" ? state.bundle : null;
  const categories = useMemo(
    () => [...SYSTEM_CATEGORIES, ...(bundle?.customCategories ?? [])],
    [bundle?.customCategories],
  );
  // The single place amounts are computed.
  const budget = useMemo(
    () =>
      bundle
        ? calculateProjectBudget({
            settings: bundle.settings,
            categories,
            items: bundle.items,
            fundingSources: bundle.fundingSources,
          })
        : null,
    [bundle?.settings, bundle?.items, bundle?.fundingSources, categories],
  );

  const workspace: Workspace | null =
    bundle && budget ? { bundle, categories, budget, update, saveStatus, saveError, retrySave: flush } : null;

  return { status: state.kind, workspace, notices };
}

export const WorkspaceContext = createContext<Workspace | null>(null);

export function useWorkspace(): Workspace {
  const ws = useContext(WorkspaceContext);
  if (!ws) throw new Error("useWorkspace must be used inside WorkspaceContext");
  return ws;
}
