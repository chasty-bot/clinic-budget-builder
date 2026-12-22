import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { calculateProjectBudget, sumDecimals } from "@/engine/budgetCalculator";
import {
  calculateOperatingSummary,
  type OperatingSummaryResult,
} from "@/engine/operatingCalculator";
import { calculateStaffingSummary, type StaffingSummary } from "@/engine/staffingCalculator";
import { calculateStaffingComparison, type StaffingComparison } from "@/engine/staffingComparison";
import { normalizeDisabledCategoryIds } from "@/lib/categoryRules";
import { normalizeOperatingPlan } from "@/lib/operatingPlan";
import { SYSTEM_CATEGORIES } from "@/lib/systemCategories";
import { AUTOSAVE_DELAY_MS, getAutosaveQueue, type ProjectSaveState } from "@/lib/autosave";
import {
  commitErrorMessage,
  commitProject,
  duplicateProjectBundle,
  getProjectRepository,
  KEY_PREFIX,
  normalizeContingencySettings,
  persistedVersionOf,
  ProjectDuplicationError,
  type ProjectBundle,
} from "@/lib/projectStore";
import {
  deleteDraft,
  getDraft,
  nextRevision,
  putDraft,
  resolveDraft,
} from "@/lib/projectDraftStore";
import type { BudgetSummaryResult, ExpenseCategory } from "@/types/budget";

export { AUTOSAVE_DELAY_MS };
export type SaveStatus = "saved" | "saving" | "error" | "conflict";

export interface Workspace {
  bundle: ProjectBundle;
  categories: ExpenseCategory[];
  budget: BudgetSummaryResult;
  /** S: pre-opening funding before contingency (B = S + contingency). */
  preOpeningSubtotal: number;
  /** V1.1 operating results (revenue, costs, break-even, scenarios, loss runway). */
  operating: OperatingSummaryResult;
  /** Staffing plan wages, status and replacement checks. Input checks only; no P&L here. */
  staffing: StaffingSummary;
  /** Read-only comparison of the staffing plans; never stored and never replaces `operating`. */
  staffingComparison: StaffingComparison;
  update: (fn: (b: ProjectBundle) => ProjectBundle) => void;
  saveStatus: SaveStatus;
  saveError: string | null;
  retrySave: () => void;
  /** Conflict resolution: discard local edits and load the latest saved version. */
  reloadLatest: () => void;
  /** Conflict resolution: save local edits as a new independent project; resolves to its id. */
  saveAsCopy: () => Promise<string | null>;
}

type LoadState =
  { kind: "loading" } | { kind: "missing" } | { kind: "ready"; bundle: ProjectBundle };

export function useProjectWorkspaceState(projectId: string) {
  const queue = getAutosaveQueue();
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [saveState, setSaveState] = useState<ProjectSaveState>(() => queue.getState(projectId));
  const [notices, setNotices] = useState<string[]>([]);
  const [reloadKey, setReloadKey] = useState(0);
  const current = useRef<ProjectBundle | null>(null);

  useEffect(() => {
    let alive = true;
    // Edits still pending for other projects are saved under their own id first.
    void queue.flush();
    const repo = getProjectRepository();
    const persisted = repo.getProject(projectId);
    const pending = queue.getPending(projectId);
    if (persisted && queue.getBaseVersion(projectId) === undefined)
      queue.setBaseVersion(projectId, persistedVersionOf(persisted));
    // Re-entering a project prefers its in-memory pending bundle (failed or conflicting save).
    const b = pending ?? persisted;
    current.current = b;
    setNotices(repo.takeRecoveryNotices());
    setState(b ? { kind: "ready", bundle: b } : { kind: "missing" });
    setSaveState(queue.getState(projectId));

    // Draft recovery (IndexedDB) by version arbitration; never by updatedAt.
    if (persisted && !pending) {
      void getDraft(projectId)
        .then((draft) => {
          if (!alive) return;
          const v = repo.readVersion(projectId);
          const decision = resolveDraft(
            draft,
            v.kind === "ok" ? v.version : v.kind === "absent" ? 0 : null,
          );
          if (decision.use === "draft") {
            // Drafts written before later fields existed are normalized without changing versions.
            const recovered = {
              ...decision.draft.bundle,
              settings: normalizeContingencySettings(decision.draft.bundle.settings),
              disabledCategoryIds: normalizeDisabledCategoryIds(
                decision.draft.bundle.disabledCategoryIds,
              ),
              operatingPlan: normalizeOperatingPlan(decision.draft.bundle.operatingPlan),
            };
            current.current = recovered;
            setState({ kind: "ready", bundle: recovered });
            queue.setBaseVersion(projectId, decision.draft.baseVersion);
            queue.schedule(recovered, decision.draft.revision);
            setNotices((n) => [...n, "已從本機草稿復原尚未儲存的修改。"]);
          } else if (decision.reason === "conflict") {
            try {
              localStorage.setItem(
                `${KEY_PREFIX}draft_conflict_backup:${projectId}:${Date.now()}`,
                JSON.stringify(decision.isolated),
              );
            } catch {
              // best effort
            }
            void deleteDraft(projectId).catch(() => {});
            setNotices((n) => [...n, "本機草稿版本資訊異常，已隔離備份並以正式資料為準。"]);
          }
        })
        .catch(() => {});
    }

    const unsub = queue.subscribe(() => {
      if (alive) setSaveState(queue.getState(projectId));
    });
    return () => {
      alive = false;
      unsub();
      current.current = null;
      void queue.flush();
    };
  }, [projectId, queue, reloadKey]);

  const update = useCallback(
    (fn: (b: ProjectBundle) => ProjectBundle) => {
      const cur = current.current;
      if (!cur || cur.project.id !== projectId) return;
      const next = fn(cur);
      const stamped = {
        ...next,
        project: { ...next.project, updatedAt: new Date().toISOString() },
      };
      current.current = stamped;
      setState({ kind: "ready", bundle: stamped });
      const revision = nextRevision();
      const baseVersion = queue.getBaseVersion(projectId) ?? persistedVersionOf(stamped);
      queue.schedule(stamped, revision);
      void putDraft({
        projectId,
        baseVersion,
        draftVersion: baseVersion + 1,
        revision,
        syncedToMain: false,
        bundle: stamped,
        savedAt: new Date().toISOString(),
      }).catch(() => {});
    },
    [projectId, queue],
  );

  const retrySave = useCallback(() => void queue.flush(), [queue]);

  const reloadLatest = useCallback(() => {
    queue.discard(projectId);
    const latest = getProjectRepository().getProject(projectId);
    queue.setBaseVersion(projectId, persistedVersionOf(latest));
    void deleteDraft(projectId).catch(() => {});
    setReloadKey((k) => k + 1);
  }, [projectId, queue]);

  const saveAsCopy = useCallback(async () => {
    const cur = current.current;
    if (!cur) return null;
    // A copy that cannot be made safely stops here: nothing is committed, and this project's
    // pending edits and draft are left exactly as they are.
    let copy: ProjectBundle;
    try {
      copy = duplicateProjectBundle({ ...cur, version: 0 });
    } catch (e) {
      const message =
        e instanceof ProjectDuplicationError ? e.message : "另存複本失敗，沒有建立複本。";
      setNotices((n) => [...n, message]);
      return null;
    }
    const r = await commitProject({ ...copy, version: 0 }, 0);
    if (r.status !== "success") {
      setNotices((n) => [...n, commitErrorMessage(r)]);
      return null;
    }
    queue.discard(projectId);
    void deleteDraft(projectId).catch(() => {});
    return copy.project.id;
  }, [projectId, queue]);

  const bundle = state.kind === "ready" ? state.bundle : null;
  const categories = useMemo(
    () => [...SYSTEM_CATEGORIES, ...(bundle?.customCategories ?? [])],
    [bundle?.customCategories],
  );
  // The single place amounts are computed. Only the calculation inputs are dependencies, so
  // edits to unrelated fields (name, notes, updatedAt) do not recompute the budget.
  const settings = bundle?.settings;
  const items = bundle?.items;
  const fundingSources = bundle?.fundingSources;
  const budget = useMemo(
    () =>
      settings && items && fundingSources
        ? calculateProjectBudget({ settings, categories, items, fundingSources })
        : null,
    [settings, items, fundingSources, categories],
  );

  // S is not part of the engine result; it is the engine's own sum of the engine's own totals.
  const preOpeningSubtotal = useMemo(
    () =>
      budget
        ? sumDecimals([
            budget.oneTimeStartupCost,
            budget.depositTotal,
            budget.prepaidTotal,
            budget.initialInventoryTotal,
            budget.otherPreOpeningTotal,
            budget.otherUnclassifiedFunds,
          ])
        : 0,
    [budget],
  );

  // Operating results depend only on the operating plan and the working capital inputs, and the
  // budget above does not depend on the operating plan, so neither recomputes the other.
  const operatingPlan = bundle?.operatingPlan;
  const monthlyWorkingCapital = settings?.monthlyWorkingCapital;
  const reserveMonths = settings?.reserveMonths;
  const workingCapitalTotal = budget?.workingCapitalTotal;
  const operating = useMemo(
    () =>
      operatingPlan && workingCapitalTotal !== undefined
        ? calculateOperatingSummary({
            operatingPlan,
            workingCapital: {
              monthlyWorkingCapital: monthlyWorkingCapital ?? null,
              reserveMonths: reserveMonths ?? null,
              workingCapitalTotal,
            },
          })
        : null,
    [operatingPlan, monthlyWorkingCapital, reserveMonths, workingCapitalTotal],
  );

  // Staffing results are derived on their own and never written back into the bundle.
  const staffingPlans = operatingPlan?.staffingPlans;
  const fixedCosts = operatingPlan?.fixedCosts;
  const staffingPayMode = operatingPlan?.staffingPayMode;
  const staffing = useMemo(
    () =>
      staffingPlans && fixedCosts && staffingPayMode
        ? calculateStaffingSummary({ staffingPlans, fixedCosts, mode: staffingPayMode })
        : null,
    [staffingPlans, fixedCosts, staffingPayMode],
  );

  // Each plan is compared on its own derived fixed costs; `operating` above is left as it is.
  const staffingComparison = useMemo(
    () =>
      operatingPlan && staffing && workingCapitalTotal !== undefined
        ? calculateStaffingComparison({
            operatingPlan,
            staffing,
            workingCapital: {
              monthlyWorkingCapital: monthlyWorkingCapital ?? null,
              reserveMonths: reserveMonths ?? null,
              workingCapitalTotal,
            },
          })
        : null,
    [operatingPlan, staffing, monthlyWorkingCapital, reserveMonths, workingCapitalTotal],
  );

  const saveStatus: SaveStatus = saveState.kind;
  const saveError =
    saveState.kind === "error" || saveState.kind === "conflict" ? saveState.message : null;
  const workspace: Workspace | null =
    bundle && budget && operating && staffing && staffingComparison
      ? {
          bundle,
          categories,
          budget,
          preOpeningSubtotal,
          operating,
          staffing,
          staffingComparison,
          update,
          saveStatus,
          saveError,
          retrySave,
          reloadLatest,
          saveAsCopy,
        }
      : null;

  return { status: state.kind, workspace, notices };
}

export const WorkspaceContext = createContext<Workspace | null>(null);

export function useWorkspace(): Workspace {
  const ws = useContext(WorkspaceContext);
  if (!ws) throw new Error("useWorkspace must be used inside WorkspaceContext");
  return ws;
}
