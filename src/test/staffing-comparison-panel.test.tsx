/** SCP01–SCP06: V1.1 staffing comparison table on the operating data screen (read-only). */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { StaffingPlansPanel } from "@/components/workspace/StaffingPlansPanel";
import {
  useProjectWorkspaceState,
  WorkspaceContext,
  type Workspace,
} from "@/hooks/use-project-workspace";
import { resetDraftDbForTests } from "@/lib/projectDraftStore";
import { commitProject, createProjectBundle, type ProjectBundle } from "@/lib/projectStore";
import type { OperatingPlan, StaffingPayMode, StaffingPlan } from "@/types/operatingPlan";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const operating = (
  staffingPlans: StaffingPlan[],
  staffingPayMode: StaffingPayMode = "custom_staffing",
  over: Partial<OperatingPlan> = {},
): OperatingPlan => ({
  revenue: { baselineVisitCount: 1200, monthlyNhiRevenue: 600000, monthlySelfPayRevenue: 250000 },
  fixedCosts: [
    { id: "fc-rent", name: "租金", monthlyAmount: 80000, notes: null, sortOrder: 0 },
    { id: "fc-pay", name: "人事", monthlyAmount: 300000, notes: null, sortOrder: 1 },
    { id: "fc-util", name: "水電", monthlyAmount: 20000, notes: null, sortOrder: 2 },
  ],
  variableCosts: {
    variableCostMode: "total",
    monthlyVariableCost: 90000,
    variableCostPerVisit: null,
  },
  staffingPayMode,
  staffingPlans,
  adoptedStaffingPlanId: null,
  ...over,
});
const planA = (over: Partial<StaffingPlan> = {}): StaffingPlan => ({
  id: "sp-a",
  name: "方案 A",
  roles: [{ id: "r-1", name: "護理師", headcount: 2, monthlyWagePerPerson: 45000 }],
  replacedFixedCostIds: ["fc-pay"],
  hasReplacementReferenceError: false,
  ...over,
});
const planB = (over: Partial<StaffingPlan> = {}): StaffingPlan =>
  planA({
    id: "sp-b",
    name: "方案 B",
    roles: [
      { id: "r-2", name: "櫃檯", headcount: 3, monthlyWagePerPerson: 50000 },
      { id: "r-3", name: "藥師", headcount: 0, monthlyWagePerPerson: null },
    ],
    replacedFixedCostIds: ["fc-pay", "fc-util"],
    ...over,
  });
const planC = (over: Partial<StaffingPlan> = {}): StaffingPlan =>
  planA({ id: "sp-c", name: "方案 C", replacedFixedCostIds: [], ...over });

let ws: Workspace | null = null;
function Harness({ id }: { id: string }) {
  const { workspace } = useProjectWorkspaceState(id);
  ws = workspace;
  if (!workspace) return null;
  return (
    <WorkspaceContext.Provider value={workspace}>
      <StaffingPlansPanel key={id} />
    </WorkspaceContext.Provider>
  );
}
async function open(plan: OperatingPlan) {
  const b: ProjectBundle = {
    ...createProjectBundle({ clinicName: "安心診所", specialtyName: "牙科" }),
    operatingPlan: plan,
  };
  await commitProject(b, 0);
  render(<Harness id={b.project.id} />);
  await waitFor(() => expect(ws).not.toBeNull());
}
const table = () => screen.getByTestId("staffing-comparison");
const headers = () => screen.getAllByTestId("comparison-plan").map((h) => h.textContent);
/** Cell texts of one row, one per plan column. */
const row = (testId: string) =>
  within(screen.getByTestId(testId))
    .getAllByRole("cell")
    .map((c) => c.textContent ?? "");
const FINANCE_ROWS = [
  "comparison-original-fixed",
  "comparison-replaced-fixed",
  "comparison-added-wage",
  "comparison-adjusted-fixed",
  "comparison-balance",
  "comparison-break-even-revenue",
  "comparison-break-even-visits",
];

beforeEach(() => {
  cleanup();
  localStorage.clear();
  resetDraftDbForTests();
  ws = null;
});

describe("staffing comparison table", () => {
  it("SCP01 custom mode: one column per plan, the four fixed cost rows and the confirmed finance rows only", async () => {
    await open(operating([planA(), planB()]));
    expect(headers()).toEqual(["方案 A", "方案 B"]);
    expect(row("comparison-original-fixed")).toEqual(["NT$ 400,000", "NT$ 400,000"]);
    expect(row("comparison-replaced-fixed")).toEqual(["NT$ 300,000", "NT$ 320,000"]);
    expect(row("comparison-added-wage")).toEqual(["NT$ 90,000", "NT$ 150,000"]);
    expect(row("comparison-adjusted-fixed")).toEqual(["NT$ 190,000", "NT$ 230,000"]);
    expect(row("comparison-balance")).toEqual(["NT$ 570,000", "NT$ 530,000"]);
    expect(row("comparison-break-even-revenue")[0]).toBe("NT$ 212,500");
    expect(row("comparison-break-even-visits")[0]).toBe("300 人次");
    expect(row("comparison-wage")).toEqual(["NT$ 90,000", "NT$ 150,000"]);
    const rowLabels = within(table())
      .getAllByRole("rowheader")
      .map((h) => h.textContent);
    expect(rowLabels).toEqual([
      "職務與人數",
      "職務數",
      "合計人數",
      "方案每月薪酬總額",
      "計算狀態",
      "原固定成本",
      "扣除替代固定成本",
      "加入方案薪酬",
      "調整後固定成本",
      "每月營運損益",
      "損益兩平營收",
      "損益兩平看診人次",
    ]);
    const text = table().textContent ?? "";
    for (const banned of ["原始計畫", "利益率", "支撐月數", "採用"])
      expect(text).not.toContain(banned);
    expect(screen.getByTestId("comparison-assumption-note").textContent).toContain(
      "未反映人力變動可能造成的營收變化",
    );
    expect(within(table()).queryAllByRole("button")).toHaveLength(0);
  });

  it("SCP02 each plan lists its own roles and headcounts; role names are never matched across plans", async () => {
    await open(operating([planA(), planB()]));
    expect(row("comparison-roles")).toEqual(["護理師：2 人", "櫃檯：3 人藥師：0 人"]);
    expect(row("comparison-role-count")).toEqual(["1", "2"]);
    expect(row("comparison-headcount")).toEqual(["2 人", "3 人"]);
  });

  it("SCP03 an unusable plan keeps its wage total, shows the reason, and has no finance number", async () => {
    await open(operating([planA(), planC()]));
    expect(row("comparison-wage")).toEqual(["NT$ 90,000", "NT$ 90,000"]);
    const status = row("comparison-finance-status");
    expect(status[0]).toBe("可計算");
    expect(status[1]).toContain("不可計算");
    expect(status[1]).toContain("至少一筆替代固定成本");
    for (const id of FINANCE_ROWS) {
      expect(row(id)[1]).toBe("不可計算");
      expect(row(id)[0]).not.toContain("不可計算");
    }
    expect(row("comparison-headcount")).toEqual(["2 人", "2 人"]);
  });

  it("SCP04 existing fixed costs mode: staffing rows only, no finance row and no amount", async () => {
    await open(operating([planA(), planB()], "existing_fixed_costs"));
    expect(table().getAttribute("data-mode")).toBe("existing_fixed_costs");
    expect(headers()).toEqual(["方案 A", "方案 B"]);
    expect(row("comparison-roles")).toEqual(["護理師：2 人", "櫃檯：3 人藥師：0 人"]);
    expect(row("comparison-headcount")).toEqual(["2 人", "3 人"]);
    for (const id of [...FINANCE_ROWS, "comparison-wage", "comparison-finance-status"])
      expect(screen.queryByTestId(id)).toBeNull();
    expect(table().textContent).not.toContain("NT$");
    // Switching to custom shows the finance rows from the same stored data.
    fireEvent.click(screen.getByRole("radio", { name: "自行設定薪酬" }));
    expect(row("comparison-adjusted-fixed")).toEqual(["NT$ 190,000", "NT$ 230,000"]);
  });

  it("SCP05 only existing plans get a column: none hides the table, one shows one, three show three", async () => {
    await open(operating([]));
    expect(screen.queryByTestId("staffing-comparison")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "新增方案" }));
    expect(headers()).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "新增方案" }));
    fireEvent.click(screen.getByRole("button", { name: "新增方案" }));
    expect(headers()).toEqual(["方案 A", "方案 B", "方案 C"]);
    expect(row("comparison-original-fixed")).toHaveLength(3);
  });

  it("SCP06 the comparison changes nothing: the bundle and the adopted id stay, and the formal result follows the adopted plan", async () => {
    await open(operating([planA(), planB()], "custom_staffing", { adoptedStaffingPlanId: "sp-b" }));
    const w = ws!;
    expect(w.bundle.operatingPlan).toEqual(
      operating([planA(), planB()], "custom_staffing", { adoptedStaffingPlanId: "sp-b" }),
    );
    // Phase 4C: the formal result is the adopted plan B's; the table still compares from the original.
    expect(w.operating.fixedCostTotal).toEqual({ status: "ok", value: 230000 });
    expect(w.operating.operatingBalance).toEqual({ status: "ok", value: 530000 });
    expect(row("comparison-original-fixed")).toEqual(["NT$ 400,000", "NT$ 400,000"]);
    expect(w.staffingComparison.plans.map((p) => p.finance.status)).toEqual(["ok", "ok"]);
    expect(w.bundle.operatingPlan.adoptedStaffingPlanId).toBe("sp-b");
  });
});
