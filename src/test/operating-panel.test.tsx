/** OU01–OU07: V1.1 Phase 2 operating data input screen. */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { calculateProjectBudget } from "@/engine/budgetCalculator";
import { OperatingPlanPanel } from "@/components/workspace/OperatingPlanPanel";
import {
  useProjectWorkspaceState,
  WorkspaceContext,
  type Workspace,
} from "@/hooks/use-project-workspace";
import { createEmptyOperatingPlan, getOperatingPlanCompleteness } from "@/lib/operatingPlan";
import { resetDraftDbForTests } from "@/lib/projectDraftStore";
import {
  commitProject,
  createProjectBundle,
  projectKey,
  type ProjectBundle,
} from "@/lib/projectStore";
import { SYSTEM_CATEGORIES } from "@/lib/systemCategories";
import type { OperatingPlan } from "@/types/operatingPlan";

const base = { projectName: "P", clinicName: "C", specialtyName: "牙科" };
let ws: Workspace | null = null;
function Harness({ id }: { id: string }) {
  const { workspace } = useProjectWorkspaceState(id);
  ws = workspace;
  if (!workspace) return null;
  return (
    <WorkspaceContext.Provider value={workspace}>
      <OperatingPlanPanel key={id} />
    </WorkspaceContext.Provider>
  );
}
async function open(plan?: OperatingPlan) {
  const b = createProjectBundle(base);
  if (plan) b.operatingPlan = plan;
  await commitProject(b, 0);
  const view = render(<Harness id={b.project.id} />);
  return { id: b.project.id, view };
}
const plan = () => ws!.bundle.operatingPlan;
const type = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const field = (label: string | RegExp) => screen.getByLabelText(label) as HTMLInputElement;
const stored = (id: string) =>
  JSON.parse(localStorage.getItem(projectKey(id)) ?? "null") as ProjectBundle | null;
const status = () => screen.getByTestId("operating-status").getAttribute("data-status");
const addFixed = (name: string, amount: string) => {
  type(field("新增成本名稱"), name);
  type(field("新增每月金額"), amount);
  fireEvent.click(screen.getByRole("button", { name: "新增固定成本" }));
};
const completePlan = (): OperatingPlan => ({
  revenue: { baselineVisitCount: 1200, monthlyNhiRevenue: 600000, monthlySelfPayRevenue: 0 },
  fixedCosts: [{ id: "fc-1", name: "租金", monthlyAmount: 80000, notes: null, sortOrder: 0 }],
  variableCosts: {
    variableCostMode: "total",
    monthlyVariableCost: 90000,
    variableCostPerVisit: null,
  },
  staffingPayMode: "existing_fixed_costs",
  staffingPlans: [],
  adoptedStaffingPlanId: null,
});

beforeEach(() => {
  cleanup();
  localStorage.clear();
  resetDraftDbForTests();
  ws = null;
});

describe("operating data input (V1.1 Phase 2)", () => {
  it("OU01 revenue fields accept and edit values; visits must be a non-negative integer, revenue non-negative", async () => {
    await open();
    expect(screen.getByText(/輸入預估實際可收取的健保收入/)).toBeTruthy();

    type(field("每月預估看診人次"), "1200");
    type(field("每月健保收入"), "600000");
    type(field("每月自費收入"), "250000");
    expect(plan().revenue).toEqual({
      baselineVisitCount: 1200,
      monthlyNhiRevenue: 600000,
      monthlySelfPayRevenue: 250000,
    });
    type(field("每月預估看診人次"), "1500");
    expect(plan().revenue.baselineVisitCount).toBe(1500);

    // Invalid values show an error and never reach the saved data.
    type(field("每月預估看診人次"), "-5");
    expect(screen.getByRole("alert").textContent).toContain("不得小於 0");
    type(field("每月預估看診人次"), "12.5");
    expect(screen.getByRole("alert").textContent).toContain("必須為整數");
    expect(plan().revenue.baselineVisitCount).toBe(1500);
    type(field("每月健保收入"), "-1");
    type(field("每月自費收入"), "-1");
    expect(plan().revenue.monthlyNhiRevenue).toBe(600000);
    expect(plan().revenue.monthlySelfPayRevenue).toBe(250000);
    // No discount factor is applied to NHI revenue; 0 is a legal value; clearing gives null.
    type(field("每月自費收入"), "0");
    expect(plan().revenue.monthlySelfPayRevenue).toBe(0);
    type(field("每月自費收入"), "");
    expect(plan().revenue.monthlySelfPayRevenue).toBeNull();
  });

  it("OU02 fixed costs can be added, edited and deleted without touching other items", async () => {
    await open();
    expect(screen.getByText("尚未新增固定成本項目")).toBeTruthy();
    expect(plan().fixedCosts).toEqual([]);

    addFixed("   ", "100");
    expect(screen.getByRole("alert").textContent).toContain("成本名稱為必填");
    addFixed("租金", "-1");
    expect(plan().fixedCosts).toEqual([]);

    addFixed("租金", "80000");
    addFixed("人事", "300000");
    addFixed("水電", "");
    const [rent, pay, power] = plan().fixedCosts;
    expect(plan().fixedCosts.map((f) => [f.name, f.monthlyAmount, f.sortOrder])).toEqual([
      ["租金", 80000, 0],
      ["人事", 300000, 1],
      ["水電", null, 2],
    ]);
    expect(new Set([rent!.id, pay!.id, power!.id]).size).toBe(3);

    const rows = () => screen.getAllByTestId("fixed-cost-row");
    // A blank amount is shown blank, never as 0.
    expect((within(rows()[2]!).getByLabelText("每月金額") as HTMLInputElement).value).toBe("");
    type(within(rows()[1]!).getByLabelText("每月金額"), "320000");
    type(within(rows()[1]!).getByLabelText("成本名稱"), "人事費用");
    type(within(rows()[1]!).getByLabelText("備註"), "含勞健保");
    type(within(rows()[0]!).getByLabelText("成本名稱"), "");
    type(within(rows()[0]!).getByLabelText("每月金額"), "-10");
    expect(plan().fixedCosts).toEqual([
      rent,
      { ...pay!, name: "人事費用", monthlyAmount: 320000, notes: "含勞健保" },
      power,
    ]);

    fireEvent.click(screen.getByRole("button", { name: "刪除 人事費用" }));
    expect(plan().fixedCosts).toEqual([rent, power]);
    expect(rows()).toHaveLength(2);
  });

  it("OU03 switching the variable cost mode keeps the other value, enables only the active one, and blank stays blank", async () => {
    await open();
    expect(plan().variableCosts.variableCostMode).toBe("total");
    expect(field(/^方式 A/).value).toBe("");
    expect(field(/^方式 B/).disabled).toBe(true);
    type(field(/^方式 A/), "90000");

    fireEvent.click(screen.getByRole("radio", { name: "方式 B 每人次" }));
    expect(plan().variableCosts).toEqual({
      variableCostMode: "perVisit",
      monthlyVariableCost: 90000,
      variableCostPerVisit: null,
    });
    expect(screen.getByTestId("variable-active-mode").textContent).toContain("方式 B");
    expect(field(/^方式 A/).disabled).toBe(true);
    expect(field(/^方式 A/).value).toBe("90,000");
    expect(field(/^方式 B/).disabled).toBe(false);
    expect(field(/^方式 B/).value).toBe("");
    expect(screen.getByText(/可暫時留白，之後再補/)).toBeTruthy();

    type(field(/^方式 B/), "-3");
    expect(plan().variableCosts.variableCostPerVisit).toBeNull();
    type(field(/^方式 B/), "75");
    fireEvent.click(screen.getByRole("radio", { name: "方式 A 總額" }));
    expect(plan().variableCosts).toEqual({
      variableCostMode: "total",
      monthlyVariableCost: 90000,
      variableCostPerVisit: 75,
    });
    expect(screen.getByTestId("variable-active-mode").textContent).toContain("方式 A");
  });

  it("OU04 completeness rule: empty, incomplete, complete; a blank active variable cost is never complete", () => {
    const status = (p: OperatingPlan) => getOperatingPlanCompleteness(p).status;
    expect(status(createEmptyOperatingPlan())).toBe("empty");
    expect(status(completePlan())).toBe("complete");

    const onlyVisits = createEmptyOperatingPlan();
    onlyVisits.revenue.baselineVisitCount = 10;
    expect(status(onlyVisits)).toBe("incomplete");

    const noVariable = completePlan();
    noVariable.variableCosts.monthlyVariableCost = null;
    expect(status(noVariable)).toBe("incomplete");
    expect(getOperatingPlanCompleteness(noVariable).missing).toEqual(["每月變動成本總額"]);

    // Only the active mode counts: a value kept in the other mode does not complete the plan.
    const otherMode = completePlan();
    otherMode.variableCosts.variableCostMode = "perVisit";
    expect(status(otherMode)).toBe("incomplete");
    otherMode.variableCosts.variableCostPerVisit = 0;
    expect(status(otherMode)).toBe("complete");

    const noFixed = completePlan();
    noFixed.fixedCosts = [];
    expect(status(noFixed)).toBe("incomplete");
    const blankAmount = completePlan();
    blankAmount.fixedCosts[0]!.monthlyAmount = null;
    expect(status(blankAmount)).toBe("incomplete");
  });

  it("OU05 the status banner follows the data as it is typed", async () => {
    await open();
    expect(status()).toBe("empty");
    expect(screen.getByText(/尚未設定/)).toBeTruthy();
    type(field("每月預估看診人次"), "1200");
    expect(status()).toBe("incomplete");
    type(field("每月健保收入"), "600000");
    type(field("每月自費收入"), "250000");
    addFixed("租金", "80000");
    expect(status()).toBe("incomplete");
    expect(screen.getByText(/待補：每月變動成本總額/)).toBeTruthy();
    type(field(/^方式 A/), "90000");
    expect(status()).toBe("complete");
    expect(screen.getByText(/不代表已完成財務分析/)).toBeTruthy();
  });

  it("OU06 edits are autosaved through the workspace and survive a reload; another project stays blank", async () => {
    const { id, view } = await open();
    type(field("每月預估看診人次"), "1200");
    addFixed("租金", "80000");
    fireEvent.click(screen.getByRole("radio", { name: "方式 B 每人次" }));
    type(field(/^方式 B/), "75");
    await waitFor(() => expect(ws!.saveStatus).toBe("saved"));
    const saved = stored(id)!;
    expect(saved.version).toBeGreaterThan(1);
    expect(saved.operatingPlan.revenue.baselineVisitCount).toBe(1200);
    expect(saved.operatingPlan.variableCosts).toEqual({
      variableCostMode: "perVisit",
      monthlyVariableCost: null,
      variableCostPerVisit: 75,
    });
    const fixedId = saved.operatingPlan.fixedCosts[0]!.id;
    // Only the two regular keys exist: no separate operating-plan storage.
    expect(Object.keys(localStorage).filter((k) => !k.includes(id))).toEqual([
      "clinic_builder:v1:projects_index",
    ]);

    // Switch to another project in the same screen: it is blank.
    const other = createProjectBundle(base);
    await commitProject(other, 0);
    view.rerender(<Harness id={other.project.id} />);
    await waitFor(() => expect(ws!.bundle.project.id).toBe(other.project.id));
    expect(field("每月預估看診人次").value).toBe("");
    expect(screen.getByText("尚未新增固定成本項目")).toBeTruthy();
    expect(status()).toBe("empty");

    // Reload the first project from storage.
    view.unmount();
    render(<Harness id={id} />);
    expect(field("每月預估看診人次").value).toBe("1,200");
    expect((screen.getByLabelText("成本名稱") as HTMLInputElement).value).toBe("租金");
    expect(plan().fixedCosts[0]!.id).toBe(fixedId);
    expect(field(/^方式 B/).value).toBe("75");
    expect(field(/^方式 A/).value).toBe("");
    expect(stored(other.project.id)?.operatingPlan).toEqual(createEmptyOperatingPlan());
  });

  it("OU07 a legacy project without operating data opens blank and keeps its budget", async () => {
    const cat = SYSTEM_CATEGORIES.find((c) => c.code === "M3_RENOVATION")!;
    const b = createProjectBundle(base);
    b.items = [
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
    ];
    await commitProject(b, 0);
    const { operatingPlan: _dropped, ...legacy } = stored(b.project.id)!;
    localStorage.setItem(projectKey(b.project.id), JSON.stringify(legacy));

    render(<Harness id={b.project.id} />);
    expect(status()).toBe("empty");
    expect(field("每月預估看診人次").value).toBe("");
    expect(field(/^方式 A/).value).toBe("");
    expect(ws!.budget.oneTimeStartupCost).toBe(2000);
    const before = ws!.budget;

    type(field("每月健保收入"), "500000");
    expect(ws!.budget).toBe(before);
    await waitFor(() => expect(ws!.saveStatus).toBe("saved"));
    const saved = stored(b.project.id)!;
    expect(saved.items).toEqual(b.items);
    expect(saved.operatingPlan.revenue.monthlyNhiRevenue).toBe(500000);
    expect(
      calculateProjectBudget({
        settings: saved.settings,
        categories: [...SYSTEM_CATEGORIES],
        items: saved.items,
        fundingSources: saved.fundingSources,
      }).oneTimeStartupCost,
    ).toBe(2000);
  });
});
