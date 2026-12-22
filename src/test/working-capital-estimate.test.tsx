/** WCE01–WCE08: suggested working capital on the working capital panel. */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { WorkingCapitalPanel } from "@/components/workspace/WorkingCapitalPanel";
import {
  useProjectWorkspaceState,
  WorkspaceContext,
  type Workspace,
} from "@/hooks/use-project-workspace";
import { resetDraftDbForTests } from "@/lib/projectDraftStore";
import {
  commitProject,
  createProjectBundle,
  projectKey,
  type ProjectBundle,
} from "@/lib/projectStore";
import type { OperatingPlan, StaffingPlan } from "@/types/operatingPlan";

/** Wages 900,000 replacing 人事 800,000: fixed 900,000 → 1,000,000. */
const planA: StaffingPlan = {
  id: "sp-a",
  name: "方案 A",
  roles: [{ id: "r-1", name: "護理師", headcount: 2, monthlyWagePerPerson: 450000 }],
  replacedFixedCostIds: ["fc-pay"],
  hasReplacementReferenceError: false,
};
/** Revenue 850,000; fixed 900,000 + variable 90,000 = expense 990,000; shortfall 140,000. */
const operatingPlan = (over: Partial<OperatingPlan> = {}): OperatingPlan => ({
  revenue: { baselineVisitCount: 1200, monthlyNhiRevenue: 600000, monthlySelfPayRevenue: 250000 },
  fixedCosts: [
    { id: "fc-rent", name: "租金", monthlyAmount: 100000, notes: null, sortOrder: 0 },
    { id: "fc-pay", name: "人事", monthlyAmount: 800000, notes: null, sortOrder: 1 },
  ],
  variableCosts: {
    variableCostMode: "total",
    monthlyVariableCost: 90000,
    variableCostPerVisit: null,
  },
  staffingPayMode: "custom_staffing",
  staffingPlans: [planA],
  adoptedStaffingPlanId: null,
  ...over,
});

let ws: Workspace | null = null;
function Harness({ id }: { id: string }) {
  const { workspace } = useProjectWorkspaceState(id);
  ws = workspace;
  if (!workspace) return null;
  return (
    <WorkspaceContext.Provider value={workspace}>
      <WorkingCapitalPanel />
    </WorkspaceContext.Provider>
  );
}
async function open(plan = operatingPlan(), reserveMonths: number | null = 3) {
  const b: ProjectBundle = {
    ...createProjectBundle({ clinicName: "安心診所", specialtyName: "牙科" }),
    operatingPlan: plan,
  };
  b.settings = { ...b.settings, monthlyWorkingCapital: null, reserveMonths };
  await commitProject(b, 0);
  const view = render(<Harness id={b.project.id} />);
  await waitFor(() => expect(ws).not.toBeNull());
  return { b, view };
}
const shown = (id: string) => screen.getByTestId(`wc-estimate-${id}`).textContent;
const applyButton = () => screen.getByRole("button", { name: "帶入建議金額" });
const setPlan = (patch: Partial<OperatingPlan>) =>
  act(() => ws!.update((b) => ({ ...b, operatingPlan: { ...b.operatingPlan, ...patch } })));

beforeEach(() => {
  cleanup();
  localStorage.clear();
  resetDraftDbForTests();
  ws = null;
});

describe("working capital estimate panel", () => {
  it("WCE01 expense above revenue: shows revenue, expense, shortfall, months and the suggested amount", async () => {
    await open();
    expect(shown("revenue")).toBe("NT$ 850,000");
    expect(shown("expense")).toBe("NT$ 990,000");
    expect(shown("shortfall")).toBe("NT$ 140,000");
    expect(shown("months")).toBe("3 個月");
    expect(shown("suggested")).toBe("NT$ 420,000");
    expect(screen.queryByTestId("wc-estimate-incomplete")).toBeNull();
    expect(screen.getByTestId("wc-estimate")).toHaveTextContent(
      "未另計健保款入帳時間差及開業初期收入爬坡",
    );
    // the suggestion alone adds nothing to the funding need
    expect(ws!.budget.workingCapitalTotal).toBe(0);
    expect(ws!.budget.recommendedTotalFunding).toBe(ws!.budget.preOpeningCapitalRequired);
  });

  it("WCE02 revenue at or above expense suggests 0, and a different reserve month count rescales the suggestion", async () => {
    await open(operatingPlan(), 6);
    expect(shown("suggested")).toBe("NT$ 840,000");
    setPlan({
      revenue: {
        baselineVisitCount: 1200,
        monthlyNhiRevenue: 740000,
        monthlySelfPayRevenue: 250000,
      },
    });
    expect(shown("shortfall")).toBe("NT$ 0");
    expect(shown("suggested")).toBe("NT$ 0");
    setPlan({
      revenue: {
        baselineVisitCount: 1200,
        monthlyNhiRevenue: 900000,
        monthlySelfPayRevenue: 250000,
      },
    });
    expect(shown("shortfall")).toBe("NT$ 0");
    expect(shown("suggested")).toBe("NT$ 0");
  });

  it("WCE03 without reserve months the shortfall shows but no suggested total, and nothing can be applied", async () => {
    await open(operatingPlan(), null);
    expect(shown("shortfall")).toBe("NT$ 140,000");
    expect(shown("months")).toBe("尚未填寫");
    expect(shown("suggested")).toBe("請先填寫準備月數");
    expect(shown("suggested")).not.toMatch(/\d/);
    expect(screen.getByTestId("wc-estimate-incomplete")).toBeInTheDocument();
    expect(applyButton()).toBeDisabled();
    expect(ws!.bundle.settings.reserveMonths).toBeNull(); // never defaulted
  });

  it("WCE04 incomplete operating data shows a notice instead of 0 and offers nothing to apply", async () => {
    await open(
      operatingPlan({
        revenue: {
          baselineVisitCount: 1200,
          monthlyNhiRevenue: null,
          monthlySelfPayRevenue: 250000,
        },
      }),
    );
    expect(shown("revenue")).toContain("資料未完整");
    expect(shown("expense")).toBe("NT$ 990,000");
    for (const id of ["revenue", "shortfall", "suggested"]) expect(shown(id)).not.toMatch(/\d/);
    expect(screen.getByTestId("wc-estimate-incomplete")).toBeInTheDocument();
    expect(applyButton()).toBeDisabled();
    fireEvent.click(applyButton());
    expect(ws!.bundle.settings.monthlyWorkingCapital).toBeNull();
  });

  it("WCE05 applying the suggestion changes only monthlyWorkingCapital, and C becomes B + the suggested amount", async () => {
    const { b } = await open();
    const before = ws!.bundle;
    const budgetBefore = ws!.budget;
    fireEvent.click(applyButton());

    const after = ws!.bundle;
    expect(after.settings).toEqual({ ...before.settings, monthlyWorkingCapital: 140000 });
    const rest = (x: ProjectBundle) => ({
      ...x,
      settings: null,
      project: { ...x.project, updatedAt: null },
    });
    expect(rest(after)).toEqual(rest(before));
    expect(after.operatingPlan).toBe(before.operatingPlan);
    expect(after.items).toBe(before.items);
    expect((screen.getByLabelText("每月週轉金") as HTMLInputElement).value).toBe("140,000");
    expect((screen.getByLabelText("準備月數") as HTMLInputElement).value).toBe("3");

    // A, S and B are unchanged; C = B + monthly × months, with the shortfall counted once
    expect(ws!.budget.oneTimeStartupCost).toBe(budgetBefore.oneTimeStartupCost);
    expect(ws!.preOpeningSubtotal).toBe(
      budgetBefore.preOpeningCapitalRequired - budgetBefore.contingencyAmount,
    );
    expect(ws!.budget.preOpeningCapitalRequired).toBe(budgetBefore.preOpeningCapitalRequired);
    expect(ws!.budget.workingCapitalTotal).toBe(420000);
    expect(ws!.budget.recommendedTotalFunding).toBe(ws!.budget.preOpeningCapitalRequired + 420000);
    // the estimate itself does not move after applying it
    expect(shown("suggested")).toBe("NT$ 420,000");

    // the user's own figure still wins afterwards and is saved through the normal flow
    fireEvent.change(screen.getByLabelText("每月週轉金"), { target: { value: "200000" } });
    expect(ws!.budget.workingCapitalTotal).toBe(600000);
    expect(shown("suggested")).toBe("NT$ 420,000");
    await waitFor(
      () => {
        const saved = JSON.parse(localStorage.getItem(projectKey(b.project.id))!) as ProjectBundle;
        expect(saved.settings.monthlyWorkingCapital).toBe(200000);
        expect(saved.settings.reserveMonths).toBe(3);
      },
      { timeout: 4000 },
    );
  });

  it("WCE06 a validly adopted staffing plan drives the estimate, and cancelling restores the original", async () => {
    await open();
    setPlan({ adoptedStaffingPlanId: "sp-a" });
    expect(ws!.staffingAdoption.status).toBe("applied");
    expect(shown("expense")).toBe("NT$ 1,090,000"); // 100,000 + wages 900,000 + variable 90,000
    expect(shown("shortfall")).toBe("NT$ 240,000");
    expect(shown("suggested")).toBe("NT$ 720,000");
    expect(screen.getByTestId("wc-estimate")).toHaveTextContent("已套用人力方案「方案 A」");
    expect(ws!.bundle.operatingPlan.fixedCosts.map((f) => f.monthlyAmount)).toEqual([
      100000, 800000,
    ]);

    setPlan({ adoptedStaffingPlanId: null });
    expect(shown("expense")).toBe("NT$ 990,000");
    expect(shown("suggested")).toBe("NT$ 420,000");
    expect(screen.getByTestId("wc-estimate")).not.toHaveTextContent("已套用人力方案");
  });

  it("WCE07 a paused adoption (existing fixed costs mode) uses the original costs", async () => {
    await open(
      operatingPlan({ adoptedStaffingPlanId: "sp-a", staffingPayMode: "existing_fixed_costs" }),
    );
    expect(ws!.staffingAdoption.status).toBe("paused");
    expect(shown("expense")).toBe("NT$ 990,000");
    expect(shown("suggested")).toBe("NT$ 420,000");
  });

  it("WCE08 a broken adoption shows no estimate figure at all and nothing to apply", async () => {
    await open(
      operatingPlan({
        adoptedStaffingPlanId: "sp-a",
        staffingPlans: [{ ...planA, replacedFixedCostIds: [] }],
      }),
    );
    expect(ws!.staffingAdoption.status).toBe("error");
    const box = screen.getByTestId("wc-estimate");
    expect(box).toHaveAttribute("data-estimate", "adoption-error");
    expect(box).toHaveTextContent("採用方案資料不完整");
    expect(box.textContent).not.toMatch(/\d|NT\$/);
    for (const id of ["revenue", "expense", "shortfall", "months", "suggested"])
      expect(screen.queryByTestId(`wc-estimate-${id}`)).toBeNull();
    expect(within(box).queryByRole("button")).toBeNull();
    expect(screen.queryByRole("button", { name: "帶入建議金額" })).toBeNull();
    expect(ws!.bundle.operatingPlan.adoptedStaffingPlanId).toBe("sp-a");
    // the user's own working capital inputs are still there
    expect(screen.getByLabelText("每月週轉金")).toBeInTheDocument();
  });
});
