/** AD01–AD13: V1.1 Phase 4C: adopting a staffing plan drives the formal operating results. */
import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { OverviewDashboard } from "@/components/workspace/OverviewPlaceholder";
import { StaffingPlansPanel } from "@/components/workspace/StaffingPlansPanel";
import { calculateOperatingSummary } from "@/engine/operatingCalculator";
import { buildStaffingOperatingPlan } from "@/engine/staffingComparison";
import {
  useProjectWorkspaceState,
  WorkspaceContext,
  type Workspace,
} from "@/hooks/use-project-workspace";
import { resetDraftDbForTests } from "@/lib/projectDraftStore";
import {
  commitProject,
  createProjectBundle,
  duplicateProjectBundle,
  projectKey,
  type ProjectBundle,
} from "@/lib/projectStore";
import type {
  FixedCostItem,
  OperatingPlan,
  StaffingPayMode,
  StaffingPlan,
} from "@/types/operatingPlan";

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const fixed = (): FixedCostItem[] => [
  { id: "fc-rent", name: "租金", monthlyAmount: 80000, notes: null, sortOrder: 0 },
  { id: "fc-pay", name: "人事", monthlyAmount: 300000, notes: null, sortOrder: 1 },
  { id: "fc-util", name: "水電", monthlyAmount: 20000, notes: null, sortOrder: 2 },
];
const operating = (
  staffingPlans: StaffingPlan[],
  over: Partial<OperatingPlan> = {},
  staffingPayMode: StaffingPayMode = "custom_staffing",
): OperatingPlan => ({
  revenue: { baselineVisitCount: 1200, monthlyNhiRevenue: 600000, monthlySelfPayRevenue: 250000 },
  fixedCosts: fixed(),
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
/** Wages 90,000 replacing 人事 300,000: fixed 400,000 → 190,000, balance 360,000 → 570,000. */
const planA = (over: Partial<StaffingPlan> = {}): StaffingPlan => ({
  id: "sp-a",
  name: "方案 A",
  roles: [{ id: "r-1", name: "護理師", headcount: 2, monthlyWagePerPerson: 45000 }],
  replacedFixedCostIds: ["fc-pay"],
  hasReplacementReferenceError: false,
  ...over,
});
/** Wages 150,000 replacing 人事 and 水電: fixed 230,000, balance 530,000. */
const planB = (over: Partial<StaffingPlan> = {}): StaffingPlan =>
  planA({
    id: "sp-b",
    name: "方案 B",
    roles: [{ id: "r-2", name: "櫃檯", headcount: 3, monthlyWagePerPerson: 50000 }],
    replacedFixedCostIds: ["fc-pay", "fc-util"],
    ...over,
  });
const workingCapital = {
  monthlyWorkingCapital: 100000,
  reserveMonths: 3,
  workingCapitalTotal: 300000,
};
const engine = (plan: OperatingPlan) =>
  calculateOperatingSummary({ operatingPlan: plan, workingCapital });

let ws: Workspace | null = null;
/** Test-only race hook: change the latest bundle immediately before an update callback runs. */
let beforeUpdate: ((bundle: ProjectBundle) => ProjectBundle) | null = null;
function Screen({ id }: { id: string }) {
  const { workspace } = useProjectWorkspaceState(id);
  ws = workspace;
  if (!workspace) return null;
  const value =
    workspace && beforeUpdate
      ? {
          ...workspace,
          update: (fn: (bundle: ProjectBundle) => ProjectBundle) =>
            workspace.update((latest) => fn(beforeUpdate!(latest))),
        }
      : workspace;
  return (
    <WorkspaceContext.Provider value={value}>
      <StaffingPlansPanel key={id} />
      <OverviewDashboard />
    </WorkspaceContext.Provider>
  );
}
async function mount(id: string) {
  ws = null;
  const rootRoute = createRootRoute();
  const projectRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/projects/$projectId",
    component: () => <Screen id={id} />,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([projectRoute]),
    history: createMemoryHistory({ initialEntries: [`/projects/${id}`] }),
  });
  await router.load();
  const view = render(<RouterProvider router={router} />);
  await waitFor(() => expect(ws).not.toBeNull());
  return view;
}
async function open(plan: OperatingPlan) {
  const b: ProjectBundle = {
    ...createProjectBundle({ clinicName: "安心診所", specialtyName: "牙科" }),
    operatingPlan: plan,
  };
  b.settings = { ...b.settings, monthlyWorkingCapital: 100000, reserveMonths: 3 };
  await commitProject(b, 0);
  const view = await mount(b.project.id);
  return { id: b.project.id, view };
}
const op = () => ws!.bundle.operatingPlan;
const stored = (id: string) => JSON.parse(localStorage.getItem(projectKey(id))!) as ProjectBundle;
const cards = () => screen.getAllByTestId("staffing-plan");
const adoptionBox = (i: number) => within(cards()[i]!).getByTestId("staffing-adoption");
const adoptionOf = (i: number) => adoptionBox(i).getAttribute("data-adoption");
const adopt = (i: number) =>
  fireEvent.click(within(cards()[i]!).getByRole("button", { name: "採用此方案" }));
const cancel = (i: number) =>
  fireEvent.click(within(cards()[i]!).getByRole("button", { name: "取消採用" }));
const setMode = (name: "沿用既有固定成本" | "自行設定薪酬") =>
  fireEvent.click(screen.getByRole("radio", { name }));
const analysis = () => screen.getByTestId("operating-analysis");
const shown = (testId: string) => screen.getByTestId(testId).textContent;
const OPERATING_TEST_IDS = [
  "operating-nhi-revenue",
  "operating-self-pay-revenue",
  "monthly-revenue",
  "monthly-fixed-cost",
  "monthly-variable-cost",
  "operating-balance",
  "operating-margin",
  "break-even-revenue",
  "break-even-visits",
  "baseline-visits",
  "visit-gap",
  "scenario-analysis",
  "scenario-conservative",
  "scenario-base",
  "scenario-optimistic",
  "conservative-runway",
  "monthly-operating",
  "break-even-analysis",
];
/** The whole operating analysis is replaced by the notice: no figure of any kind is left. */
function expectDashboardMasked() {
  expect(analysis()).toHaveAttribute("data-adoption", "error");
  expect(within(analysis()).getByTestId("adoption-error")).toHaveTextContent("採用方案資料不完整");
  expect(
    within(analysis()).getByTestId("adoption-error-reasons").textContent!.length,
  ).toBeGreaterThan(0);
  expect(within(analysis()).getByRole("link", { name: "前往人力方案設定" })).toHaveAttribute(
    "href",
    expect.stringContaining("tab=operating"),
  );
  for (const id of OPERATING_TEST_IDS) expect(screen.queryByTestId(id)).toBeNull();
  expect(analysis().textContent).not.toMatch(/\d|NT\$|人次|%/);
  // The startup budget indicators stay.
  for (const code of ["A", "S", "B", "C"])
    expect(screen.getByTestId(`indicator-${code}`)).toHaveTextContent("NT$");
}

beforeEach(() => {
  cleanup();
  vi.clearAllMocks();
  localStorage.clear();
  resetDraftDbForTests();
  ws = null;
  beforeUpdate = null;
});

describe("staffing plan adoption", () => {
  it("AD01 a usable plan can be adopted: the formal results are the engine's results on the derived fixed costs, and the original fixed costs stay", async () => {
    await open(operating([planA(), planB()]));
    const before = ws!;
    expect(before.staffingAdoption).toEqual({ status: "none" });
    expect(before.operating).toEqual(engine(operating([planA(), planB()])));
    expect(shown("monthly-fixed-cost")).toBe("NT$ 400,000");
    expect(shown("operating-balance")).toBe("NT$ 360,000");
    const comparisonBefore = screen.getByTestId("staffing-comparison").textContent;

    adopt(0);
    expect(op().adoptedStaffingPlanId).toBe("sp-a");
    expect(ws!.staffingAdoption).toEqual({ status: "applied", planId: "sp-a", planName: "方案 A" });
    expect(adoptionOf(0)).toBe("applied");
    expect(adoptionBox(0)).toHaveTextContent("目前採用");
    expect(adoptionOf(1)).toBe("none");

    // Derived fixed costs: replaced item left out whole, the others kept, wages added.
    const derived = buildStaffingOperatingPlan(op(), planA(), 90000);
    expect(derived.fixedCosts.map((f) => [f.id, f.monthlyAmount])).toEqual([
      ["fc-rent", 80000],
      ["fc-util", 20000],
      ["staffing-plan-wage:sp-a", 90000],
    ]);
    expect(ws!.operating).toEqual(engine(derived));
    expect(ws!.operating.fixedCostTotal).toEqual({ status: "ok", value: 190000 });
    expect(ws!.operating.operatingBalance).toEqual({ status: "ok", value: 570000 });
    expect(ws!.operating.breakEvenRevenue).toEqual({ status: "ok", value: 212500 });
    expect(ws!.operating.breakEvenVisitCount).toEqual({ status: "ok", value: 300 });
    expect(ws!.operating.scenarios.map((s) => s.fixedCost)).toEqual(
      Array(3).fill({ status: "ok", value: 190000 }),
    );
    // The dashboard shows the adopted results.
    expect(shown("monthly-fixed-cost")).toBe("NT$ 190,000");
    expect(shown("operating-balance")).toBe("NT$ 570,000");
    expect(shown("break-even-revenue")).toBe("NT$ 212,500");
    expect(shown("break-even-visits")).toBe("300");
    expect(shown("visit-gap")).toContain("900 人次");
    expect(shown("scenario-base-fixed")).toBe("NT$ 190,000");
    expect(shown("scenario-conservative-fixed")).toBe("NT$ 190,000");
    expect(shown("scenario-optimistic-fixed")).toBe("NT$ 190,000");
    expect(screen.getByTestId("adoption-applied")).toHaveTextContent("方案 A");
    // Nothing but the adopted id changed; the comparison table and the budget are as before.
    expect(op()).toEqual(operating([planA(), planB()], { adoptedStaffingPlanId: "sp-a" }));
    expect(op().fixedCosts).toEqual(fixed());
    expect(screen.getByTestId("staffing-comparison").textContent).toBe(comparisonBefore);
    expect(ws!.budget).toBe(before.budget);
    expect(ws!.preOpeningSubtotal).toBe(before.preOpeningSubtotal);
  });

  it("AD02 adopting another plan replaces the single adopted id", async () => {
    await open(operating([planA(), planB()], { adoptedStaffingPlanId: "sp-a" }));
    expect(adoptionOf(0)).toBe("applied");
    adopt(1);
    expect(op().adoptedStaffingPlanId).toBe("sp-b");
    expect([adoptionOf(0), adoptionOf(1)]).toEqual(["none", "applied"]);
    expect(screen.getAllByRole("button", { name: "取消採用" })).toHaveLength(1);
    expect(ws!.operating.fixedCostTotal).toEqual({ status: "ok", value: 230000 });
    expect(shown("operating-balance")).toBe("NT$ 530,000");
  });

  it("AD03 cancelling restores every original operating result", async () => {
    await open(operating([planA(), planB()], { adoptedStaffingPlanId: "sp-a" }));
    expect(shown("operating-balance")).toBe("NT$ 570,000");
    cancel(0);
    expect(op().adoptedStaffingPlanId).toBeNull();
    expect(ws!.staffingAdoption).toEqual({ status: "none" });
    expect(ws!.operating).toEqual(engine(operating([planA(), planB()])));
    expect(shown("monthly-fixed-cost")).toBe("NT$ 400,000");
    expect(shown("operating-balance")).toBe("NT$ 360,000");
    expect(screen.queryByTestId("adoption-applied")).toBeNull();
    expect(op()).toEqual(operating([planA(), planB()]));
  });

  it("AD04 an incomplete plan cannot be adopted and says why", async () => {
    await open(operating([planA({ replacedFixedCostIds: [] }), planB()]));
    const button = within(cards()[0]!).getByRole("button", { name: "採用此方案" });
    expect(button).toBeDisabled();
    expect(within(cards()[0]!).getByTestId("staffing-adopt-blocked")).toHaveTextContent(
      "至少一筆替代固定成本",
    );
    fireEvent.click(button);
    expect(op().adoptedStaffingPlanId).toBeNull();
    expect(within(cards()[1]!).getByRole("button", { name: "採用此方案" })).toBeEnabled();
  });

  it("AD14 the write guard re-checks finance on the latest bundle and refuses adoption when finance became unavailable", async () => {
    beforeUpdate = (latest) => ({
      ...latest,
      operatingPlan: {
        ...latest.operatingPlan,
        revenue: { ...latest.operatingPlan.revenue, monthlyNhiRevenue: null },
      },
    });
    await open(operating([planA(), planB()]));
    const button = within(cards()[0]!).getByRole("button", { name: "採用此方案" });
    expect(button).toBeEnabled();

    // The button was usable when rendered; revenue becomes incomplete as its update starts.
    fireEvent.click(button);
    expect(op().adoptedStaffingPlanId).toBeNull();
    expect(op().revenue.monthlyNhiRevenue).toBeNull();
    expect(ws!.staffingAdoption).toEqual({ status: "none" });
    expect(adoptionOf(0)).toBe("none");
    expect(adoptionBox(0)).toHaveTextContent("營收資料尚未填寫完整");
  });

  it("AD05 the adoption is saved as the adopted id only and is applied again after a reload", async () => {
    const { id, view } = await open(operating([planA(), planB()]));
    adopt(0);
    await waitFor(() => expect(ws!.saveStatus).toBe("saved"));
    const saved = stored(id).operatingPlan;
    expect(saved).toEqual(operating([planA(), planB()], { adoptedStaffingPlanId: "sp-a" }));
    expect(JSON.stringify(stored(id))).not.toContain("staffing-plan-wage");
    view.unmount();
    await mount(id);
    expect(ws!.staffingAdoption.status).toBe("applied");
    expect(adoptionOf(0)).toBe("applied");
    expect(shown("operating-balance")).toBe("NT$ 570,000");
  });

  it("AD06 switching to existing fixed costs keeps the id but pauses it: original results, no adopt buttons, and the paused id can be cancelled", async () => {
    await open(operating([planA(), planB()], { adoptedStaffingPlanId: "sp-a" }));
    setMode("沿用既有固定成本");
    expect(op()).toEqual(
      operating([planA(), planB()], { adoptedStaffingPlanId: "sp-a" }, "existing_fixed_costs"),
    );
    expect(ws!.staffingAdoption).toEqual({ status: "paused", planId: "sp-a", planName: "方案 A" });
    expect(adoptionOf(0)).toBe("paused");
    expect(adoptionBox(0)).toHaveTextContent("目前採用已暫停");
    expect(screen.queryByRole("button", { name: "採用此方案" })).toBeNull();
    expect(within(cards()[1]!).queryByTestId("staffing-adoption")).toBeNull();
    // The original operating calculation is used and shown.
    expect(ws!.operating).toEqual(engine(op()));
    expect(shown("monthly-fixed-cost")).toBe("NT$ 400,000");
    expect(shown("operating-balance")).toBe("NT$ 360,000");

    cancel(0);
    expect(op().adoptedStaffingPlanId).toBeNull();
    expect(screen.queryByTestId("staffing-adoption")).toBeNull();
    expect(screen.queryByRole("button", { name: "採用此方案" })).toBeNull();
    expect(shown("operating-balance")).toBe("NT$ 360,000");
  });

  it("AD07 switching back to custom wages applies a still valid adopted plan again", async () => {
    await open(
      operating([planA(), planB()], { adoptedStaffingPlanId: "sp-a" }, "existing_fixed_costs"),
    );
    expect(ws!.staffingAdoption.status).toBe("paused");
    expect(shown("operating-balance")).toBe("NT$ 360,000");
    setMode("自行設定薪酬");
    expect(op().adoptedStaffingPlanId).toBe("sp-a");
    expect(ws!.staffingAdoption.status).toBe("applied");
    expect(shown("operating-balance")).toBe("NT$ 570,000");
  });

  it("AD08 switching back with an adopted plan that is no longer valid keeps the id and shows the error", async () => {
    const plans = [planA({ replacedFixedCostIds: [] }), planB()];
    await open(operating(plans, { adoptedStaffingPlanId: "sp-a" }, "existing_fixed_costs"));
    expect(shown("operating-balance")).toBe("NT$ 360,000");
    setMode("自行設定薪酬");
    expect(op()).toEqual(operating(plans, { adoptedStaffingPlanId: "sp-a" }));
    expect(ws!.staffingAdoption.status).toBe("error");
    expect(adoptionOf(0)).toBe("error");
    expectDashboardMasked();
  });

  it.each<[string, OperatingPlan, string]>([
    [
      "the adopted id matches no plan",
      operating([planA(), planB()], { adoptedStaffingPlanId: "sp-gone" }),
      "找不到採用的方案",
    ],
    [
      "the adopted plan is not usable (blank wage)",
      operating(
        [
          planA({
            roles: [{ id: "r-1", name: "護理師", headcount: 2, monthlyWagePerPerson: null }],
          }),
          planB(),
        ],
        { adoptedStaffingPlanId: "sp-a" },
      ),
      "每人每月預估薪酬",
    ],
    [
      "the adopted plan has an unresolved replacement reference error",
      operating([planA({ hasReplacementReferenceError: true }), planB()], {
        adoptedStaffingPlanId: "sp-a",
      }),
      "替代項目關聯異常尚未解除",
    ],
    [
      "the adopted plan replaces a fixed cost that no longer exists",
      operating([planA({ replacedFixedCostIds: ["fc-gone"] }), planB()], {
        adoptedStaffingPlanId: "sp-a",
      }),
      "失效或重複",
    ],
    [
      "the adopted plan is usable but its finance cannot be calculated",
      operating([planA(), planB()], {
        adoptedStaffingPlanId: "sp-a",
        fixedCosts: fixed().map((f) => (f.id === "fc-rent" ? { ...f, monthlyAmount: null } : f)),
      }),
      "固定營運成本",
    ],
  ])(
    "AD09 %s: not applied, id kept, no other plan taken, and the dashboard shows no operating number",
    async (_label, plan, reason) => {
      const { id } = await open(plan);
      const adoption = ws!.staffingAdoption;
      expect(adoption.status).toBe("error");
      expect(adoption.status === "error" && adoption.reasons.join("、")).toContain(reason);
      expect(op()).toEqual(plan);
      expectDashboardMasked();
      expect(screen.getByTestId("adoption-error-reasons")).toHaveTextContent(reason);
      // Loading and showing the error wrote nothing.
      expect(stored(id).operatingPlan).toEqual(plan);
      expect(ws!.saveStatus).toBe("saved");
    },
  );

  it("AD10 a missing adopted plan can only be left by cancelling, which brings the original results back", async () => {
    await open(operating([planA(), planB()], { adoptedStaffingPlanId: "sp-gone" }));
    const orphan = screen.getByTestId("staffing-adoption-orphan");
    expect(orphan).toHaveTextContent("採用方案資料不完整");
    expect([adoptionOf(0), adoptionOf(1)]).toEqual(["none", "none"]);
    fireEvent.click(within(orphan).getByRole("button", { name: "取消採用" }));
    expect(op().adoptedStaffingPlanId).toBeNull();
    expect(screen.queryByTestId("adoption-error")).toBeNull();
    expect(shown("operating-balance")).toBe("NT$ 360,000");
  });

  it("AD11 the loss runway uses the adopted plan's conservative result with the existing working capital, and C is unchanged", async () => {
    const heavy = planA({
      roles: [{ id: "r-1", name: "醫師", headcount: 2, monthlyWagePerPerson: 500000 }],
    });
    await open(operating([heavy, planB()]));
    const budget = ws!.budget;
    expect(ws!.operating.conservativeRunway.status).toBe("no_loss");
    adopt(0);
    const expected = engine(buildStaffingOperatingPlan(op(), heavy, 1000000));
    expect(expected.conservativeRunway.status).toBe("ok");
    expect(ws!.operating.conservativeRunway).toEqual(expected.conservativeRunway);
    expect(ws!.operating.conservativeRunway).toMatchObject({ workingCapitalTotal: 300000 });
    expect(screen.getByTestId("conservative-runway")).toHaveAttribute("data-status", "ok");
    expect(screen.getByTestId("conservative-runway")).toHaveTextContent("NT$ 300,000");
    expect(ws!.budget).toBe(budget);
    expect(ws!.budget.workingCapitalTotal).toBe(300000);
  });

  it("AD12 editing an original fixed cost while a plan is adopted recalculates the adopted result and is saved as entered", async () => {
    const { id } = await open(operating([planA(), planB()], { adoptedStaffingPlanId: "sp-a" }));
    const edit = (amount: number | null) =>
      ws!.update((b) => ({
        ...b,
        operatingPlan: {
          ...b.operatingPlan,
          fixedCosts: b.operatingPlan.fixedCosts.map((f) =>
            f.id === "fc-rent" ? { ...f, monthlyAmount: amount } : f,
          ),
        },
      }));
    edit(100000);
    await waitFor(() => expect(shown("monthly-fixed-cost")).toBe("NT$ 210,000"));
    expect(ws!.staffingAdoption.status).toBe("applied");
    await waitFor(() => expect(ws!.saveStatus).toBe("saved"));
    expect(stored(id).operatingPlan.fixedCosts.map((f) => f.monthlyAmount)).toEqual([
      100000, 300000, 20000,
    ]);
    // Blanking it makes the adoption invalid: masked, never the original numbers.
    edit(null);
    await waitFor(() => expect(ws!.staffingAdoption.status).toBe("error"));
    expect(op().adoptedStaffingPlanId).toBe("sp-a");
    expectDashboardMasked();
  });

  it("AD13 a copy keeps its own remapped adoption, and another project is not affected", async () => {
    const { view } = await open(operating([planA(), planB()], { adoptedStaffingPlanId: "sp-a" }));
    const copy = duplicateProjectBundle({ ...ws!.bundle, version: 0 });
    const other: ProjectBundle = {
      ...createProjectBundle({ clinicName: "另一間診所", specialtyName: "牙科" }),
      operatingPlan: operating([planA(), planB()]),
    };
    await commitProject({ ...copy, version: 0 }, 0);
    await commitProject(other, 0);
    view.unmount();

    const copied = await mount(copy.project.id);
    const adoptedId = op().adoptedStaffingPlanId;
    expect(adoptedId).not.toBe("sp-a");
    expect(adoptedId).toBe(op().staffingPlans[0]!.id);
    expect(ws!.staffingAdoption.status).toBe("applied");
    expect(shown("operating-balance")).toBe("NT$ 570,000");
    copied.unmount();

    await mount(other.project.id);
    expect(ws!.staffingAdoption).toEqual({ status: "none" });
    expect(shown("operating-balance")).toBe("NT$ 360,000");
  });
});
