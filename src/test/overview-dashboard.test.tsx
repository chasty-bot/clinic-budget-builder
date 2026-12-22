import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import { render, renderHook, screen, within } from "@testing-library/react";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { OverviewDashboard } from "@/components/workspace/OverviewPlaceholder";
import { useProjectWorkspaceState, WorkspaceContext } from "@/hooks/use-project-workspace";
import { createProjectBundle, getProjectRepository, type ProjectBundle } from "@/lib/projectStore";
import { SYSTEM_CATEGORIES } from "@/lib/systemCategories";
import type { ContingencyBase, FundingNature } from "@/types/budget";
import type { OperatingPlan } from "@/types/operatingPlan";

function seed(
  opts: {
    base?: ContingencyBase;
    funding?: number;
    empty?: boolean;
    operatingPlan?: OperatingPlan;
    monthlyWorkingCapital?: number | null;
    reserveMonths?: number | null;
  } = {},
) {
  const cat = SYSTEM_CATEGORIES.find((c) => c.code === "M3_RENOVATION")!;
  const b: ProjectBundle = createProjectBundle({
    projectName: "P",
    clinicName: "C",
    specialtyName: "牙科",
  });
  if (!opts.empty) {
    const natures: Array<[FundingNature, number]> = [
      ["one_time", 2000],
      ["deposit", 500],
      ["prepaid", 300],
      ["initial_inventory", 200],
      ["other_pre_opening", 100],
    ];
    b.items = natures.map(([fundingNature, unitPrice], i) => ({
      id: `item-${i}`,
      clinicProjectId: b.project.id,
      expenseCategoryId: cat.id,
      moduleGroup: cat.moduleGroup,
      itemName: `項目 ${i}`,
      fundingNature,
      quoteStatus: "estimated",
      quantity: 1,
      unit: "式",
      unitPrice,
      sortOrder: i,
    }));
    b.settings = {
      ...b.settings,
      otherUnclassifiedFunds: 50,
      monthlyWorkingCapital:
        opts.monthlyWorkingCapital === undefined ? 1000 : opts.monthlyWorkingCapital,
      reserveMonths: opts.reserveMonths === undefined ? 3 : opts.reserveMonths,
      contingencyType: "percent",
      contingencyPercentValue: 10,
      contingencyFixedValue: null,
      contingencyValue: 10,
      contingencyBase: opts.base ?? "indicator_a_one_time",
    };
    b.fundingSources = [
      {
        id: "f-1",
        clinicProjectId: b.project.id,
        sourceName: "自有",
        fundingType: "equity_owner",
        committedAmount: opts.funding ?? 5000,
      },
    ];
  }
  if (opts.operatingPlan) b.operatingPlan = opts.operatingPlan;
  getProjectRepository().saveProject(b);
  return b.project.id;
}

async function renderDashboard(projectId: string) {
  const { result } = renderHook(() => useProjectWorkspaceState(projectId));
  const workspace = result.current.workspace!;
  const rootRoute = createRootRoute();
  const projectRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/projects/$projectId",
    component: () => (
      <WorkspaceContext.Provider value={workspace}>
        <OverviewDashboard />
      </WorkspaceContext.Provider>
    ),
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([projectRoute]),
    history: createMemoryHistory({
      initialEntries: [`/projects/${projectId}?tab=overview`],
    }),
  });
  await router.load();
  const view = render(<RouterProvider router={router} />);
  return { workspace, view };
}

const amountOf = (code: string) =>
  within(screen.getByTestId(`indicator-${code}`)).getByText(/^NT\$/).textContent;

const completePlan = (): OperatingPlan => ({
  revenue: {
    baselineVisitCount: 2000,
    monthlyNhiRevenue: 600000,
    monthlySelfPayRevenue: 300000,
  },
  fixedCosts: [
    { id: "fixed-1", name: "每月固定成本", monthlyAmount: 600000, notes: null, sortOrder: 0 },
  ],
  variableCosts: {
    variableCostMode: "perVisit",
    monthlyVariableCost: null,
    variableCostPerVisit: 80,
  },
  staffingPayMode: "existing_fixed_costs",
  staffingPlans: [],
  adoptedStaffingPlanId: null,
});

describe("overview dashboard", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("OV01. shows A, S, contingency (10% of A), B, C and a funding shortfall", async () => {
    const { workspace } = await renderDashboard(seed());
    expect(workspace.budget.oneTimeStartupCost).toBe(2000);
    expect(workspace.preOpeningSubtotal).toBe(3150);
    expect(workspace.budget.contingencyAmount).toBe(200);
    expect(workspace.budget.preOpeningCapitalRequired).toBe(3350);
    expect(workspace.budget.recommendedTotalFunding).toBe(6350);

    expect(amountOf("A")).toBe("NT$ 2,000");
    expect(amountOf("S")).toBe("NT$ 3,150");
    expect(amountOf("預備金")).toBe("NT$ 200");
    expect(amountOf("B")).toBe("NT$ 3,350");
    expect(amountOf("C")).toBe("NT$ 6,350");

    const gap = screen.getByTestId("funding-gap");
    expect(gap).toHaveAttribute("data-status", "shortfall");
    expect(gap).toHaveTextContent("資金缺口");
    expect(gap).toHaveTextContent("NT$ 1,350");
    expect(screen.queryByTestId("overview-empty")).toBeNull();
    expect(screen.getByTestId("module-chart")).toBeInTheDocument();
  });

  it("OV02. contingency on S uses S as base, and funding above C shows a surplus", async () => {
    const { workspace } = await renderDashboard(
      seed({ base: "indicator_b_pre_opening", funding: 10000 }),
    );
    expect(workspace.preOpeningSubtotal).toBe(3150);
    expect(workspace.budget.contingencyAmount).toBe(315);
    expect(amountOf("B")).toBe("NT$ 3,465");
    expect(amountOf("C")).toBe("NT$ 6,465");

    const gap = screen.getByTestId("funding-gap");
    expect(gap).toHaveAttribute("data-status", "surplus");
    expect(gap).toHaveTextContent("資金超額");
    expect(gap).toHaveTextContent("NT$ 3,535");
  });

  it("OV03. an empty project shows the empty state and only safe zero amounts", async () => {
    const { view } = await renderDashboard(seed({ empty: true }));
    expect(screen.getByTestId("overview-empty")).toBeInTheDocument();
    expect(screen.getByTestId("chart-empty")).toBeInTheDocument();
    for (const code of ["A", "S", "預備金", "B", "C"]) expect(amountOf(code)).toBe("NT$ 0");
    expect(screen.getByTestId("funding-gap")).toHaveAttribute("data-status", "balanced");
    expect(view.container.textContent).not.toMatch(/NaN|Infinity|undefined|null/);
  });

  it("TC01. blank operating data keeps the startup dashboard and never invents zero results", async () => {
    const { view } = await renderDashboard(seed());
    expect(amountOf("C")).toBe("NT$ 6,350");
    expect(screen.getByTestId("funding-gap")).toHaveTextContent("NT$ 1,350");
    expect(screen.getByTestId("operating-empty")).toHaveTextContent("尚未設定營運資料");
    expect(screen.queryByTestId("monthly-operating")).toBeNull();
    expect(view.container.textContent).not.toMatch(/NaN|Infinity|undefined|null/);
  });

  it("TC02. complete operating data shows monthly results, margin, break-even and the visit gap", async () => {
    const { view } = await renderDashboard(seed({ operatingPlan: completePlan() }));
    expect(screen.getByTestId("monthly-revenue")).toHaveTextContent("NT$ 900,000");
    expect(screen.getByTestId("monthly-fixed-cost")).toHaveTextContent("NT$ 600,000");
    expect(screen.getByTestId("monthly-variable-cost")).toHaveTextContent("NT$ 160,000");
    expect(screen.getByTestId("operating-balance")).toHaveTextContent("NT$ 140,000");
    expect(screen.getByTestId("operating-balance")).toHaveAttribute("data-balance", "positive");
    expect(screen.getByTestId("operating-margin")).toHaveTextContent("15.56%");
    expect(screen.getByTestId("break-even-revenue")).toHaveTextContent("NT$ 729,729.73");
    expect(screen.getByTestId("break-even-visits")).toHaveTextContent("1,622");
    expect(screen.getByTestId("baseline-visits")).toHaveTextContent("2,000");
    expect(screen.getByTestId("visit-gap")).toHaveAttribute("data-status", "achieved");
    expect(screen.getByTestId("visit-gap")).toHaveTextContent("378 人次");
    expect(screen.getByTestId("visit-gap")).toHaveTextContent("已達損益兩平人次");
    expect(view.container.textContent).not.toMatch(/NaN|Infinity|undefined|null/);
  });

  it("TC03. conservative, base and optimistic scenarios show every expected cell", async () => {
    await renderDashboard(seed({ operatingPlan: completePlan() }));
    const expected = {
      conservative: ["1,600", "NT$ 720,000", "NT$ 600,000", "NT$ 128,000", "NT$ -8,000"],
      base: ["2,000", "NT$ 900,000", "NT$ 600,000", "NT$ 160,000", "NT$ 140,000"],
      optimistic: ["2,400", "NT$ 1,080,000", "NT$ 600,000", "NT$ 192,000", "NT$ 288,000"],
    } as const;
    for (const [key, values] of Object.entries(expected)) {
      for (const [index, field] of [
        "visits",
        "revenue",
        "fixed",
        "variable",
        "balance",
      ].entries()) {
        expect(screen.getByTestId(`scenario-${key}-${field}`)).toHaveTextContent(values[index]!);
      }
    }
    expect(screen.getByTestId("scenario-conservative-balance")).toHaveAttribute(
      "data-balance",
      "negative",
    );
    expect(screen.getByTestId("scenario-analysis")).toHaveTextContent(
      "情境分析依基準收入組成及看診量比例推估，實際收入可能因健保與自費比例變動而有所差異。",
    );
  });

  it("TC04. incomplete fixed costs suppress balances and name the missing-item count", async () => {
    const plan = completePlan();
    plan.fixedCosts = [
      { ...plan.fixedCosts[0]!, monthlyAmount: 300000 },
      { id: "fixed-2", name: "待補成本", monthlyAmount: null, notes: null, sortOrder: 1 },
    ];
    await renderDashboard(seed({ operatingPlan: plan }));
    expect(screen.getByTestId("fixed-cost-missing")).toHaveTextContent(
      "有 1 筆固定成本尚未填寫金額",
    );
    for (const id of [
      "monthly-fixed-cost",
      "operating-balance",
      "break-even-revenue",
      "break-even-visits",
      "scenario-conservative-balance",
    ]) {
      expect(screen.getByTestId(id)).toHaveAttribute("data-status", "unavailable");
      expect(screen.getByTestId(id)).toHaveTextContent("固定成本資料不完整");
      expect(screen.getByTestId(id)).not.toHaveTextContent("NT$");
    }
  });

  it("TC05. a blank active variable cost is unavailable, never a confirmed zero", async () => {
    const plan = completePlan();
    plan.variableCosts = { ...plan.variableCosts, variableCostPerVisit: null };
    await renderDashboard(seed({ operatingPlan: plan }));
    for (const id of ["monthly-variable-cost", "operating-balance", "scenario-base-balance"]) {
      expect(screen.getByTestId(id)).toHaveAttribute("data-status", "unavailable");
      expect(screen.getByTestId(id)).toHaveTextContent("變動成本尚未估算");
      expect(screen.getByTestId(id)).not.toHaveTextContent("NT$ 0");
    }
  });

  it("TC06. explicit zero revenue and costs render as zero and differ from blank data", async () => {
    const plan = completePlan();
    plan.revenue = { baselineVisitCount: 0, monthlyNhiRevenue: 0, monthlySelfPayRevenue: 0 };
    plan.fixedCosts = [{ ...plan.fixedCosts[0]!, monthlyAmount: 0 }];
    plan.variableCosts = { ...plan.variableCosts, variableCostPerVisit: 0 };
    await renderDashboard(seed({ operatingPlan: plan }));
    expect(screen.queryByTestId("operating-empty")).toBeNull();
    for (const id of [
      "operating-nhi-revenue",
      "operating-self-pay-revenue",
      "monthly-revenue",
      "monthly-fixed-cost",
      "monthly-variable-cost",
      "operating-balance",
    ]) {
      expect(screen.getByTestId(id)).toHaveTextContent("NT$ 0");
      expect(screen.getByTestId(id)).toHaveAttribute("data-status", "ok");
    }
    expect(screen.getByTestId("operating-margin")).toHaveTextContent("每月總營收為 0，無法計算");
    expect(screen.queryByTestId("fixed-cost-empty")).toBeNull();
  });

  it("TC07. runway maps ok, no_loss, working_capital_not_set and unavailable directly", async () => {
    const first = await renderDashboard(seed({ operatingPlan: completePlan() }));
    expect(screen.getByTestId("conservative-runway")).toHaveAttribute("data-status", "ok");
    expect(screen.getByTestId("conservative-runway")).toHaveTextContent("NT$ 3,000");
    expect(screen.getByTestId("conservative-runway")).toHaveTextContent("NT$ 8,000");
    expect(screen.getByTestId("conservative-runway")).toHaveTextContent("0.38 個月");
    first.view.unmount();
    localStorage.clear();

    const noLoss = completePlan();
    noLoss.fixedCosts = [{ ...noLoss.fixedCosts[0]!, monthlyAmount: 500000 }];
    const second = await renderDashboard(seed({ operatingPlan: noLoss }));
    expect(screen.getByTestId("conservative-runway")).toHaveAttribute("data-status", "no_loss");
    expect(screen.getByTestId("conservative-runway")).toHaveTextContent("目前情境未產生虧損");
    second.view.unmount();
    localStorage.clear();

    const third = await renderDashboard(
      seed({ operatingPlan: completePlan(), monthlyWorkingCapital: null }),
    );
    expect(screen.getByTestId("conservative-runway")).toHaveAttribute(
      "data-status",
      "working_capital_not_set",
    );
    expect(screen.getByTestId("conservative-runway")).toHaveTextContent("尚未設定週轉金");
    third.view.unmount();
    localStorage.clear();

    const incomplete = completePlan();
    incomplete.variableCosts = { ...incomplete.variableCosts, variableCostPerVisit: null };
    await renderDashboard(seed({ operatingPlan: incomplete }));
    expect(screen.getByTestId("conservative-runway")).toHaveAttribute("data-status", "unavailable");
    expect(screen.getByTestId("conservative-runway")).toHaveTextContent("變動成本尚未估算");
    expect(screen.getByTestId("conservative-runway")).toHaveTextContent(
      "虧損支撐月數為簡化估算，未納入實際現金流、應收帳款、額外支出及其他資金變動，不代表實際可營運期間。",
    );
  });

  it("TC08. the operating-data action links to the existing operating tab", async () => {
    const projectId = seed({ operatingPlan: completePlan() });
    await renderDashboard(projectId);
    expect(screen.getByRole("link", { name: "前往營運資料" })).toHaveAttribute(
      "href",
      `/projects/${projectId}?tab=operating`,
    );
  });

  it("TC09. operating integration preserves all original startup sections and category details", async () => {
    await renderDashboard(seed({ operatingPlan: completePlan() }));
    expect(amountOf("A")).toBe("NT$ 2,000");
    expect(amountOf("S")).toBe("NT$ 3,150");
    expect(amountOf("預備金")).toBe("NT$ 200");
    expect(amountOf("B")).toBe("NT$ 3,350");
    expect(amountOf("C")).toBe("NT$ 6,350");
    expect(screen.getByText("資金來源比較")).toBeInTheDocument();
    expect(screen.getByTestId("funding-gap")).toHaveTextContent("資金缺口");
    expect(screen.getByTestId("module-chart")).toBeInTheDocument();
    expect(screen.getByText("開辦成本分類")).toBeInTheDocument();
    expect(screen.getByText("分類明細")).toBeInTheDocument();
    expect(screen.getByText("裝潢工程")).toBeInTheDocument();
    expect(screen.getByTestId("monthly-operating")).toBeInTheDocument();
  });
});
