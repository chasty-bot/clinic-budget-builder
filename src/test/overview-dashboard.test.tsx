import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import { render, renderHook, screen, within } from "@testing-library/react";
import { OverviewDashboard } from "@/components/workspace/OverviewPlaceholder";
import { useProjectWorkspaceState, WorkspaceContext } from "@/hooks/use-project-workspace";
import { createProjectBundle, getProjectRepository, type ProjectBundle } from "@/lib/projectStore";
import { SYSTEM_CATEGORIES } from "@/lib/systemCategories";
import type { ContingencyBase, FundingNature } from "@/types/budget";

function seed(opts: { base?: ContingencyBase; funding?: number; empty?: boolean } = {}) {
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
      monthlyWorkingCapital: 1000,
      reserveMonths: 3,
      contingencyType: "percent",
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
  getProjectRepository().saveProject(b);
  return b.project.id;
}

function renderDashboard(projectId: string) {
  const { result } = renderHook(() => useProjectWorkspaceState(projectId));
  const workspace = result.current.workspace!;
  const view = render(
    <WorkspaceContext.Provider value={workspace}>
      <OverviewDashboard />
    </WorkspaceContext.Provider>,
  );
  return { workspace, view };
}

const amountOf = (code: string) =>
  within(screen.getByTestId(`indicator-${code}`)).getByText(/^NT\$/).textContent;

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

  it("OV01. shows A, S, contingency (10% of A), B, C and a funding shortfall", () => {
    const { workspace } = renderDashboard(seed());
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

  it("OV02. contingency on S uses S as base, and funding above C shows a surplus", () => {
    const { workspace } = renderDashboard(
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

  it("OV03. an empty project shows the empty state and only safe zero amounts", () => {
    const { view } = renderDashboard(seed({ empty: true }));
    expect(screen.getByTestId("overview-empty")).toBeInTheDocument();
    expect(screen.getByTestId("chart-empty")).toBeInTheDocument();
    for (const code of ["A", "S", "預備金", "B", "C"]) expect(amountOf(code)).toBe("NT$ 0");
    expect(screen.getByTestId("funding-gap")).toHaveAttribute("data-status", "balanced");
    expect(view.container.textContent).not.toMatch(/NaN|Infinity|undefined|null/);
  });
});
