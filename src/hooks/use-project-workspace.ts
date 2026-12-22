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
import {
  buildStaffingOperatingPlan,
  calculateStaffingComparison,
  type StaffingComparison,
} from "@/engine/staffingComparison";
import { normalizeDisabledCategoryIds } from "@/lib/categoryRules";
import { canonicalJson } from "@/lib/localImport";
import { normalizeOperatingPlan } from "@/lib/operatingPlan";
import { SYSTEM_CATEGORIES } from "@/lib/systemCategories";
import { AUTOSAVE_DELAY_MS, getAutosaveQueue, type ProjectSaveState } from "@/lib/autosave";
import {
  commitErrorMessage,
  commitProject,
  duplicateProjectBundle,
  getProjectRepository,
  isRemoteRepository,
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
import type { OperatingPlan } from "@/types/operatingPlan";

export { AUTOSAVE_DELAY_MS };
export type SaveStatus = "saved" | "saving" | "error" | "conflict";

/**
 * How the stored adoptedStaffingPlanId is being used right now. Derived, never stored.
 * "paused": existing_fixed_costs mode keeps the id without applying it. "error": custom_staffing
 * mode with an id that cannot be applied; the id is kept and no operating number may be shown.
 */
export type StaffingAdoption =
  | { status: "none" }
  | { status: "paused"; planId: string; planName: string | null }
  | { status: "applied"; planId: string; planName: string }
  | { status: "error"; planId: string; planName: string | null; reasons: string[] };

/**
 * Decides whether the adopted staffing plan applies. Only a plan that is the single match for
 * the id, usable, and computable in the comparison is applied; then the operating plan to
 * calculate with is the derived one (in memory only). Nothing here clears, repairs or replaces
 * the adopted id, and an invalid adoption never falls back to another plan.
 */
export function resolveStaffingAdoption(
  operatingPlan: OperatingPlan,
  staffing: StaffingSummary,
  comparison: StaffingComparison,
): { adoption: StaffingAdoption; derivedPlan: OperatingPlan | null } {
  const planId = operatingPlan.adoptedStaffingPlanId;
  if (planId === null) return { adoption: { status: "none" }, derivedPlan: null };
  const matches = operatingPlan.staffingPlans
    .map((plan, index) => ({ plan, index }))
    .filter((m) => m.plan.id === planId);
  const only = matches.length === 1 ? matches[0] : undefined;
  const planName = only ? only.plan.name.trim() || "（未命名方案）" : null;
  if (operatingPlan.staffingPayMode !== "custom_staffing")
    return { adoption: { status: "paused", planId, planName }, derivedPlan: null };

  const error = (reasons: string[]) => ({
    adoption: { status: "error" as const, planId, planName, reasons },
    derivedPlan: null,
  });
  if (matches.length === 0) return error(["找不到採用的方案，方案可能已被移除或資料已損毀"]);
  if (!only) return error(["採用的方案編號對應到多組方案，無法確定套用哪一組"]);
  const result = staffing.plans[only.index];
  const compared = comparison.plans[only.index];
  if (!result || result.planId !== planId || !compared || compared.planId !== planId)
    return error(["方案資料無法對應，請重新整理後再試"]);
  if (compared.finance.status !== "ok") {
    const reasons = compared.finance.status === "unavailable" ? compared.finance.reasons : [];
    return error(reasons.length > 0 ? reasons : ["方案資料不完整"]);
  }
  if (!result.isUsable || only.plan.hasReplacementReferenceError) return error(["方案資料不完整"]);
  if (result.totalMonthlyWage === null) return error(["方案薪酬總額尚無法計算"]);
  return {
    adoption: { status: "applied", planId, planName: planName ?? "" },
    derivedPlan: buildStaffingOperatingPlan(operatingPlan, only.plan, result.totalMonthlyWage),
  };
}

export interface Workspace {
  bundle: ProjectBundle;
  categories: ExpenseCategory[];
  budget: BudgetSummaryResult;
  /** S: pre-opening funding before contingency (B = S + contingency). */
  preOpeningSubtotal: number;
  /**
   * V1.1 operating results (revenue, costs, break-even, scenarios, loss runway). With a validly
   * adopted staffing plan these are the adopted results. While `staffingAdoption.status` is
   * "error" they must not be shown at all: they are not the adopted plan's results.
   */
  operating: OperatingSummaryResult;
  /** Whether the adopted staffing plan is applied, paused or broken, with the reasons. */
  staffingAdoption: StaffingAdoption;
  /** Staffing plan wages, status and replacement checks. Input checks only; no P&L here. */
  staffing: StaffingSummary;
  /** Read-only comparison of the staffing plans; never stored and never replaces `operating`. */
  staffingComparison: StaffingComparison;
  update: (fn: (b: ProjectBundle) => ProjectBundle) => void;
  saveStatus: SaveStatus;
  saveError: string | null;
  retrySave: () => void;
  /** Conflict resolution: fetch first, then discard only the local edits present at its start. */
  reloadLatest: () => Promise<void>;
  /** Conflict resolution: save local edits as a new independent project; resolves to its id. */
  saveAsCopy: () => Promise<string | null>;
}

type LoadState =
  | { kind: "loading" }
  | { kind: "missing" }
  /** The cloud could not be reached, so it is unknown whether the project exists. */
  | { kind: "error" }
  | { kind: "ready"; bundle: ProjectBundle };

/** Bundle content without its version number, for comparing a draft with the saved copy. */
function contentOf(bundle: ProjectBundle): string {
  const { version: _version, ...content } = bundle;
  return canonicalJson(content);
}

/** Fields added after a draft was written are filled in memory; versions are not changed. */
function normalizeDraftBundle(bundle: ProjectBundle): ProjectBundle {
  return {
    ...bundle,
    settings: normalizeContingencySettings(bundle.settings),
    disabledCategoryIds: normalizeDisabledCategoryIds(bundle.disabledCategoryIds),
    operatingPlan: normalizeOperatingPlan(bundle.operatingPlan),
  };
}

export function useProjectWorkspaceState(projectId: string) {
  const queue = getAutosaveQueue();
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [saveState, setSaveState] = useState<ProjectSaveState>(() => queue.getState(projectId));
  const [notices, setNotices] = useState<string[]>([]);
  const current = useRef<ProjectBundle | null>(null);
  const reloadInFlight = useRef<Promise<void> | null>(null);

  useEffect(() => {
    let alive = true;
    // Edits still pending for other projects are saved under their own id first.
    void queue.flush();
    const repo = getProjectRepository();
    const remote = isRemoteRepository(repo);

    const open = () => {
      if (!alive) return;
      const persisted = repo.getProject(projectId);
      const pending = queue.getPending(projectId);
      // Without pending edits the next save is based on the version just read; pending edits
      // keep the base they were made on, so a newer saved version still shows as a conflict.
      if (persisted && (!pending || queue.getBaseVersion(projectId) === undefined))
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
            const isolate = (value: unknown, notice: string) => {
              try {
                localStorage.setItem(
                  `${KEY_PREFIX}draft_conflict_backup:${projectId}:${Date.now()}`,
                  JSON.stringify(value),
                );
              } catch {
                // best effort
              }
              void deleteDraft(projectId).catch(() => {});
              setNotices((n) => [...n, notice]);
            };
            if (decision.use === "draft") {
              const recovered = normalizeDraftBundle(decision.draft.bundle);
              current.current = recovered;
              setState({ kind: "ready", bundle: recovered });
              queue.setBaseVersion(projectId, decision.draft.baseVersion);
              queue.schedule(recovered, decision.draft.revision);
              setNotices((n) => [...n, "已從本機草稿復原尚未儲存的修改。"]);
            } else if (decision.reason === "conflict") {
              isolate(decision.isolated, "本機草稿版本資訊異常，已隔離備份並以正式資料為準。");
            } else if (remote && decision.reason !== "no_draft") {
              // The cloud already holds this version or a newer one, possibly saved from another
              // device. Local edits that never reached the cloud are set aside, never applied.
              const d = draft as { syncedToMain?: unknown; bundle: ProjectBundle };
              if (
                d.syncedToMain !== true &&
                contentOf(normalizeDraftBundle(d.bundle)) !== contentOf(persisted)
              )
                isolate(
                  draft,
                  "此裝置有尚未同步的本機草稿，但雲端已有較新版本。草稿已隔離備份，未覆蓋雲端資料；目前顯示雲端最新版本。",
                );
            }
          })
          .catch(() => {});
      }
    };

    if (remote) {
      // Always read the cloud's latest version first; the copy fetched earlier may be old.
      setState({ kind: "loading" });
      repo.refreshProject(projectId).then(open, () => {
        if (!alive) return;
        // Unsaved edits kept in memory stay editable even while the cloud is unreachable.
        if (queue.getPending(projectId)) open();
        else setState({ kind: "error" });
      });
    } else open();

    const unsub = queue.subscribe(() => {
      if (alive) setSaveState(queue.getState(projectId));
    });
    return () => {
      alive = false;
      unsub();
      current.current = null;
      void queue.flush();
    };
  }, [projectId, queue]);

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

  const reloadLatest = useCallback((): Promise<void> => {
    if (reloadInFlight.current) return reloadInFlight.current;

    const startingBundle = current.current;
    const startingPending = queue.getPending(projectId);
    if (!startingBundle) return Promise.resolve();

    const run = (async () => {
      const repo = getProjectRepository();
      if (!isRemoteRepository(repo)) {
        setNotices((n) => [
          ...n.filter((x) => !x.startsWith("重新載入最新版本")),
          "重新載入最新版本失敗：目前無法讀取雲端資料，您的修改與本機草稿都已保留。請稍後重試。",
        ]);
        return;
      }

      let latest: ProjectBundle | null;
      try {
        // Never treat the previously fetched copy as the result of this reload.
        await repo.refreshProject(projectId);
        latest = repo.getProject(projectId);
        if (!latest || latest.project.id !== projectId)
          throw new Error("Latest project unavailable");
      } catch {
        if (current.current?.project.id === projectId)
          setNotices((n) => [
            ...n.filter((x) => !x.startsWith("重新載入最新版本")),
            "重新載入最新版本失敗：目前無法取得雲端最新資料，您的修改、版本資訊與本機草稿都已保留。請稍後重試。",
          ]);
        return;
      }

      // The project may have changed or this hook may have unmounted while fetching.
      if (current.current?.project.id !== projectId) return;
      // Identity changes on every edit and when a pending save settles. In either case this
      // reload no longer knows which local data the user intended to discard, so keep it all.
      if (current.current !== startingBundle || queue.getPending(projectId) !== startingPending) {
        setNotices((n) => [
          ...n.filter((x) => !x.startsWith("重新載入最新版本")),
          "重新載入最新版本已取消：讀取期間有新的修改或保存狀態變更，為保留您的修改與本機草稿，尚未切換到雲端版本。請再次重新載入。",
        ]);
        return;
      }

      queue.discard(projectId);
      queue.setBaseVersion(projectId, persistedVersionOf(latest));
      current.current = latest;
      setSaveState({ kind: "saved" });
      setState({ kind: "ready", bundle: latest });
      setNotices((n) => n.filter((x) => !x.startsWith("重新載入最新版本")));

      try {
        await deleteDraft(projectId);
      } catch {
        setNotices((n) => [
          ...n.filter((x) => !x.startsWith("重新載入最新版本")),
          "重新載入最新版本已載入雲端資料，但舊本機草稿未能清除；雲端資料不受影響。",
        ]);
        return;
      }

      // An edit can arrive while the draft deletion is in flight. Its own draft write may have
      // lost the race with that deletion, so write the newer pending bundle again if needed.
      const newest = current.current;
      if (newest !== latest && newest?.project.id === projectId && queue.getPending(projectId)) {
        const baseVersion = queue.getBaseVersion(projectId) ?? persistedVersionOf(latest);
        await putDraft({
          projectId,
          baseVersion,
          draftVersion: baseVersion + 1,
          revision: nextRevision(),
          syncedToMain: false,
          bundle: newest,
          savedAt: new Date().toISOString(),
        }).catch(() => {});
        setNotices((n) => [
          ...n.filter((x) => !x.startsWith("重新載入最新版本")),
          "重新載入最新版本期間的新修改已保留，並已繼續保存流程。",
        ]);
      }
    })();

    const tracked = run.finally(() => {
      if (reloadInFlight.current === tracked) reloadInFlight.current = null;
    });
    reloadInFlight.current = tracked;
    return tracked;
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

  // The budget above does not depend on the operating plan, so neither recomputes the other.
  const operatingPlan = bundle?.operatingPlan;
  const monthlyWorkingCapital = settings?.monthlyWorkingCapital;
  const reserveMonths = settings?.reserveMonths;
  const workingCapitalTotal = budget?.workingCapitalTotal;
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

  // Each plan is compared on its own derived fixed costs, always from the original plan.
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

  // The adopted staffing plan, when it applies, swaps in its derived fixed costs for the one
  // formal operating calculation. The derived plan lives only here and is never saved.
  const adoptionState = useMemo(
    () =>
      operatingPlan && staffing && staffingComparison
        ? resolveStaffingAdoption(operatingPlan, staffing, staffingComparison)
        : null,
    [operatingPlan, staffing, staffingComparison],
  );
  const appliedPlan = adoptionState?.derivedPlan ?? operatingPlan;
  const operating = useMemo(
    () =>
      appliedPlan && workingCapitalTotal !== undefined
        ? calculateOperatingSummary({
            operatingPlan: appliedPlan,
            workingCapital: {
              monthlyWorkingCapital: monthlyWorkingCapital ?? null,
              reserveMonths: reserveMonths ?? null,
              workingCapitalTotal,
            },
          })
        : null,
    [appliedPlan, monthlyWorkingCapital, reserveMonths, workingCapitalTotal],
  );

  const saveStatus: SaveStatus = saveState.kind;
  const saveError =
    saveState.kind === "error" || saveState.kind === "conflict" ? saveState.message : null;
  const workspace: Workspace | null =
    bundle && budget && operating && staffing && staffingComparison && adoptionState
      ? {
          bundle,
          categories,
          budget,
          preOpeningSubtotal,
          operating,
          staffingAdoption: adoptionState.adoption,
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
