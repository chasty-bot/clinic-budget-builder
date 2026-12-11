import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { calculateProjectBudget } from "@/engine/budgetCalculator";
import { SYSTEM_CATEGORIES } from "@/lib/systemCategories";
import { AutosaveQueue } from "@/lib/autosave";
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
  // Latest bundle of the project currently shown; updates read it instead of doing work in a setState updater.
  const current = useRef<ProjectBundle | null>(null);
  const queueRef = useRef<AutosaveQueue | null>(null);
  if (!queueRef.current) {
    queueRef.current = new AutosaveQueue(getProjectRepository, AUTOSAVE_DELAY_MS, (r) => {
      if (r.ok) {
        setSaveStatus("saved");
        setSaveError(null);
      } else {
        setSaveStatus("error");
        setSaveError(r.error instanceof StorageQuotaError ? r.error.message : "儲存失敗，請稍後重試。");
      }
    });
  }
  const queue = queueRef.current;

  useEffect(() => {
    // Any edits still pending (e.g. from the previous project) are saved under their own id first,
    // so the load below always reads the freshest data. Safe to repeat under StrictMode.
    queue.flush();
    const repo = getProjectRepository();
    const b = repo.getProject(projectId);
    current.current = b;
    setNotices(repo.takeRecoveryNotices());
    setState(b ? { kind: "ready", bundle: b } : { kind: "missing" });
    return () => {
      current.current = null;
      queue.flush();
    };
  }, [projectId, queue]);

  const flush = useCallback(() => queue.flush(), [queue]);

  useEffect(() => {
    // Persist pending edits when the tab closes or reloads inside the debounce window.
    window.addEventListener("pagehide", flush);
    return () => window.removeEventListener("pagehide", flush);
  }, [flush]);

  const update = useCallback(
    (fn: (b: ProjectBundle) => ProjectBundle) => {
      const cur = current.current;
      if (!cur || cur.project.id !== projectId) return;
      const next = fn(cur);
      const stamped = { ...next, project: { ...next.project, updatedAt: new Date().toISOString() } };
      current.current = stamped;
      setState({ kind: "ready", bundle: stamped });
      setSaveStatus("saving");
      queue.schedule(stamped);
    },
    [projectId, queue],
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
