/** OP01–OP09: V1.1 Phase 1 operating plan data model and persistence. */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { calculateProjectBudget } from "@/engine/budgetCalculator";
import { useProjectWorkspaceState } from "@/hooks/use-project-workspace";
import { createEmptyOperatingPlan } from "@/lib/operatingPlan";
import { deleteDraft, getDraft, putDraft, resetDraftDbForTests } from "@/lib/projectDraftStore";
import {
  commitProject,
  createProjectBundle,
  deleteProjectLocked,
  duplicateProjectBundle,
  getProjectRepository,
  INDEX_KEY,
  LocalStorageProjectRepository,
  projectKey,
  type ProjectBundle,
} from "@/lib/projectStore";
import { SYSTEM_CATEGORIES } from "@/lib/systemCategories";
import type { OperatingPlan } from "@/types/operatingPlan";

const base = { projectName: "P", clinicName: "C", specialtyName: "牙科" };
const repo = () => new LocalStorageProjectRepository(localStorage);
const blank: OperatingPlan = {
  revenue: { baselineVisitCount: null, monthlyNhiRevenue: null, monthlySelfPayRevenue: null },
  fixedCosts: [],
  variableCosts: {
    variableCostMode: "total",
    monthlyVariableCost: null,
    variableCostPerVisit: null,
  },
  staffingPayMode: "existing_fixed_costs",
  staffingPlans: [],
  adoptedStaffingPlanId: null,
};
const filled = (): OperatingPlan => ({
  revenue: { baselineVisitCount: 1200, monthlyNhiRevenue: 600000, monthlySelfPayRevenue: 250000 },
  fixedCosts: [
    { id: "fc-rent", name: "租金", monthlyAmount: 80000, notes: "含管理費", sortOrder: 0 },
    { id: "fc-pay", name: "人事", monthlyAmount: 300000, notes: null, sortOrder: 1 },
  ],
  variableCosts: {
    variableCostMode: "perVisit",
    monthlyVariableCost: 90000,
    variableCostPerVisit: 75,
  },
  staffingPayMode: "existing_fixed_costs",
  staffingPlans: [],
  adoptedStaffingPlanId: null,
});
const stored = (id: string) =>
  JSON.parse(localStorage.getItem(projectKey(id)) ?? "null") as ProjectBundle | null;
const withItem = (b: ProjectBundle): ProjectBundle => {
  const cat = SYSTEM_CATEGORIES.find((c) => c.code === "M3_RENOVATION")!;
  return {
    ...b,
    settings: { ...b.settings, monthlyWorkingCapital: 1000 },
    items: [
      {
        id: "item-1",
        clinicProjectId: b.project.id,
        expenseCategoryId: cat.id,
        moduleGroup: cat.moduleGroup,
        itemName: "裝潢",
        fundingNature: "one_time",
        quoteStatus: "estimated",
        quantity: 2,
        unit: "式",
        unitPrice: 1000,
        sortOrder: 0,
      },
    ],
  };
};
const budgetOf = (b: ProjectBundle) =>
  calculateProjectBudget({
    settings: b.settings,
    categories: [...SYSTEM_CATEGORIES, ...b.customCategories],
    items: b.items,
    fundingSources: b.fundingSources,
  });

beforeEach(() => {
  localStorage.clear();
  resetDraftDbForTests();
});

describe("operating plan (V1.1 Phase 1)", () => {
  it("OP01 the blank plan has null inputs, no fixed costs and 'total' mode; each call is independent", () => {
    const a = createEmptyOperatingPlan();
    expect(a).toEqual(blank);
    a.fixedCosts.push({ id: "x", name: "x", monthlyAmount: 1, sortOrder: 0 });
    a.revenue.baselineVisitCount = 5;
    expect(createEmptyOperatingPlan()).toEqual(blank);
  });

  it("OP02 a new project starts with a blank operating plan", () => {
    expect(createProjectBundle(base).operatingPlan).toEqual(blank);
  });

  it("OP03 a legacy bundle without operatingPlan loads with the blank plan, other data and A/B/C unchanged", () => {
    const b = withItem(createProjectBundle(base));
    const { operatingPlan: _dropped, ...legacy } = b;
    localStorage.setItem(projectKey(b.project.id), JSON.stringify({ ...legacy, version: 4 }));
    const loaded = repo().getProject(b.project.id);
    expect(loaded?.operatingPlan).toEqual(blank);
    expect(loaded?.version).toBe(4);
    expect(loaded?.items).toEqual(b.items);
    expect(loaded?.settings).toEqual(b.settings);
    const before = budgetOf(b);
    const after = budgetOf(loaded!);
    expect(after).toEqual(before);
    expect(after.oneTimeStartupCost).toBe(2000);
    // Reading alone does not rewrite the stored project.
    expect(stored(b.project.id)).not.toHaveProperty("operatingPlan");
  });

  it("OP04 a partly filled or damaged plan loads without failing and keeps its valid values", () => {
    const b = createProjectBundle(base);
    localStorage.setItem(
      projectKey(b.project.id),
      JSON.stringify({
        ...b,
        operatingPlan: {
          revenue: { baselineVisitCount: 800, monthlyNhiRevenue: "abc" },
          fixedCosts: [{ id: "fc-1", name: "租金", monthlyAmount: 5000 }, null],
          variableCosts: { variableCostMode: "weird", variableCostPerVisit: 30 },
        },
      }),
    );
    expect(repo().getProject(b.project.id)?.operatingPlan).toEqual({
      revenue: { baselineVisitCount: 800, monthlyNhiRevenue: null, monthlySelfPayRevenue: null },
      fixedCosts: [{ id: "fc-1", name: "租金", monthlyAmount: 5000, notes: null, sortOrder: 0 }],
      variableCosts: {
        variableCostMode: "total",
        monthlyVariableCost: null,
        variableCostPerVisit: 30,
      },
      staffingPayMode: "existing_fixed_costs",
      staffingPlans: [],
      adoptedStaffingPlanId: null,
    });
  });

  it("OP05 a saved operating plan reloads complete", async () => {
    const b = { ...createProjectBundle(base), operatingPlan: filled() };
    expect(await commitProject(b, 0, repo())).toEqual({ status: "success", savedVersion: 1 });
    const reloaded = repo().getProject(b.project.id);
    expect(reloaded?.operatingPlan).toEqual(filled());
    expect(reloaded?.version).toBe(1);
  });

  it("OP06 workspace edits to the operating plan are autosaved through the locked commit, without recomputing the budget", async () => {
    const b = withItem(createProjectBundle(base));
    expect(await commitProject(b, 0)).toEqual({ status: "success", savedVersion: 1 });
    const { result } = renderHook(() => useProjectWorkspaceState(b.project.id));
    const budget = result.current.workspace!.budget;

    act(() => result.current.workspace!.update((x) => ({ ...x, operatingPlan: filled() })));
    expect(result.current.workspace!.bundle.operatingPlan).toEqual(filled());
    expect(result.current.workspace!.budget).toBe(budget);
    expect(result.current.workspace!.saveStatus).toBe("saving");

    await waitFor(() => expect(result.current.workspace!.saveStatus).toBe("saved"));
    expect(stored(b.project.id)?.version).toBe(2);
    expect(stored(b.project.id)?.operatingPlan).toEqual(filled());
    expect(stored(b.project.id)?.items).toEqual(b.items);
    expect(getProjectRepository().getProject(b.project.id)?.operatingPlan).toEqual(filled());
  });

  it("OP07 duplicating copies revenue, fixed costs, the mode and both variable cost values", () => {
    const src = { ...createProjectBundle(base), operatingPlan: filled() };
    const copy = duplicateProjectBundle(src);
    expect(copy.operatingPlan.revenue).toEqual(filled().revenue);
    expect(copy.operatingPlan.variableCosts).toEqual({
      variableCostMode: "perVisit",
      monthlyVariableCost: 90000,
      variableCostPerVisit: 75,
    });
    expect(copy.operatingPlan.fixedCosts.map(({ id: _id, ...rest }) => rest)).toEqual(
      filled().fixedCosts.map(({ id: _id, ...rest }) => rest),
    );
    const ids = copy.operatingPlan.fixedCosts.map((f) => f.id);
    expect(new Set(ids).size).toBe(2);
    expect(ids).not.toContain("fc-rent");
    expect(ids).not.toContain("fc-pay");
    // "total" mode is carried over too.
    src.operatingPlan.variableCosts.variableCostMode = "total";
    expect(duplicateProjectBundle(src).operatingPlan.variableCosts.variableCostMode).toBe("total");
  });

  it("OP08 the copy and the original are deeply independent", () => {
    const src = { ...createProjectBundle(base), operatingPlan: filled() };
    const copy = duplicateProjectBundle(src);
    copy.operatingPlan.revenue.baselineVisitCount = 1;
    copy.operatingPlan.variableCosts.variableCostMode = "total";
    copy.operatingPlan.variableCosts.variableCostPerVisit = 1;
    copy.operatingPlan.fixedCosts[0]!.monthlyAmount = 1;
    copy.operatingPlan.fixedCosts.pop();
    expect(src.operatingPlan).toEqual(filled());

    const copy2 = duplicateProjectBundle(src);
    src.operatingPlan.revenue.monthlyNhiRevenue = 2;
    src.operatingPlan.fixedCosts[1]!.name = "changed";
    src.operatingPlan.fixedCosts.push({ id: "n", name: "n", monthlyAmount: 3, sortOrder: 2 });
    const expected = filled();
    expect(copy2.operatingPlan.revenue).toEqual(expected.revenue);
    expect(copy2.operatingPlan.fixedCosts.map((f) => f.name)).toEqual(["租金", "人事"]);
  });

  it("OP09 deleting a project leaves no operating data behind (storage, index or draft)", async () => {
    const keep = { ...createProjectBundle(base), operatingPlan: filled() };
    const gone = { ...createProjectBundle(base), operatingPlan: filled() };
    await commitProject(keep, 0, repo());
    await commitProject(gone, 0, repo());
    await putDraft({
      projectId: gone.project.id,
      baseVersion: 1,
      draftVersion: 2,
      revision: 1,
      syncedToMain: false,
      bundle: gone,
      savedAt: "",
    });

    // Same steps the project list runs on delete.
    expect((await deleteProjectLocked(gone.project.id, repo())).status).toBe("success");
    await deleteDraft(gone.project.id);

    expect(Object.keys(localStorage).sort()).toEqual(
      [INDEX_KEY, projectKey(keep.project.id)].sort(),
    );
    expect(Object.keys(localStorage).some((k) => k.includes(gone.project.id))).toBe(false);
    expect(localStorage.getItem(INDEX_KEY)).not.toContain(gone.project.id);
    expect(await getDraft(gone.project.id)).toBeNull();
    expect(repo().getProject(keep.project.id)?.operatingPlan).toEqual(filled());
  });
});
