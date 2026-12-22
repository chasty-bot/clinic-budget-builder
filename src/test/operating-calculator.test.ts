import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import {
  calculateOperatingSummary,
  estimateWorkingCapital,
  SCENARIO_MULTIPLIERS,
  type Computed,
  type OperatingSummaryResult,
  type OperatingWorkingCapitalInput,
} from "@/engine/operatingCalculator";
import { createEmptyOperatingPlan } from "@/lib/operatingPlan";
import { createProjectBundle, getProjectRepository } from "@/lib/projectStore";
import { useProjectWorkspaceState } from "@/hooks/use-project-workspace";
import type { OperatingPlan } from "@/types/operatingPlan";

const WC: OperatingWorkingCapitalInput = {
  monthlyWorkingCapital: 100000,
  reserveMonths: 3,
  workingCapitalTotal: 300000,
};

const fixed = (...amounts: (number | null)[]) =>
  amounts.map((monthlyAmount, i) => ({
    id: `f${i}`,
    name: `固定成本 ${i + 1}`,
    monthlyAmount,
    sortOrder: i,
  }));

/** 2,000 visits, revenue 600,000 + 300,000, fixed 600,000, variable 80 per visit. */
function basePlan(patch?: (p: OperatingPlan) => void): OperatingPlan {
  const p = createEmptyOperatingPlan();
  p.revenue = {
    baselineVisitCount: 2000,
    monthlyNhiRevenue: 600000,
    monthlySelfPayRevenue: 300000,
  };
  p.fixedCosts = fixed(300000, 200000, 100000);
  p.variableCosts = {
    variableCostMode: "perVisit",
    monthlyVariableCost: null,
    variableCostPerVisit: 80,
  };
  patch?.(p);
  return p;
}

const calc = (plan: OperatingPlan, workingCapital = WC) =>
  calculateOperatingSummary({ operatingPlan: plan, workingCapital });

const value = (c: Computed): number => {
  if (c.status !== "ok") throw new Error(`unavailable: ${c.reason}`);
  return c.value;
};
const reason = (c: Computed) => (c.status === "unavailable" ? c.reason : "ok");

/** Every number anywhere in a result must be finite. */
function expectAllFinite(result: OperatingSummaryResult) {
  const walk = (v: unknown): void => {
    if (typeof v === "number") expect(Number.isFinite(v)).toBe(true);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (typeof v === "object" && v !== null) Object.values(v).forEach(walk);
  };
  walk(result);
}

describe("operating calculator: revenue and fixed costs", () => {
  it("OC01. NHI 600,000 + self-pay 300,000 = monthly revenue 900,000", () => {
    expect(value(calc(basePlan()).monthlyRevenue)).toBe(900000);
  });

  it("OC02. fixed costs 300,000 + 200,000 + 100,000 = 600,000", () => {
    const r = calc(basePlan());
    expect(r.fixedCostStatus).toBe("complete");
    expect(value(r.fixedCostTotal)).toBe(600000);
  });

  it("OC03. an empty fixed cost list is incomplete and blocks balance and break-even", () => {
    const r = calc(basePlan((p) => (p.fixedCosts = [])));
    expect(r.fixedCostStatus).toBe("incomplete");
    expect(r.isCostDataComplete).toBe(false);
    for (const c of [
      r.fixedCostTotal,
      r.operatingBalance,
      r.breakEvenRevenue,
      r.breakEvenVisitCount,
    ])
      expect(reason(c)).toBe("fixed_cost_incomplete");
    for (const s of r.scenarios) expect(reason(s.balance)).toBe("fixed_cost_incomplete");
    expect(r.conservativeRunway).toEqual({
      status: "unavailable",
      reason: "fixed_cost_incomplete",
    });
  });

  it("OC04. a fixed cost with monthlyAmount=null (or a blank name) is incomplete", () => {
    const r = calc(basePlan((p) => (p.fixedCosts = fixed(300000, null))));
    expect(r.fixedCostStatus).toBe("incomplete");
    expect(reason(r.fixedCostTotal)).toBe("fixed_cost_incomplete");
    expect(reason(r.operatingBalance)).toBe("fixed_cost_incomplete");
    const blank = calc(
      basePlan((p) => (p.fixedCosts = [{ id: "x", name: "  ", monthlyAmount: 1, sortOrder: 0 }])),
    );
    expect(blank.fixedCostStatus).toBe("incomplete");
  });

  it("OC05. an explicit 0 fixed cost counts as filled", () => {
    const r = calc(basePlan((p) => (p.fixedCosts = fixed(0, 500000))));
    expect(r.fixedCostStatus).toBe("complete");
    expect(value(r.fixedCostTotal)).toBe(500000);
    const allZero = calc(basePlan((p) => (p.fixedCosts = fixed(0))));
    expect(value(allZero.fixedCostTotal)).toBe(0);
    expect(value(allZero.breakEvenVisitCount)).toBe(0);
  });
});

describe("operating calculator: variable cost modes", () => {
  it("OC06. total mode uses monthlyVariableCost only; the stale per-visit 80 is ignored", () => {
    const r = calc(
      basePlan((p) => {
        p.variableCosts = {
          variableCostMode: "total",
          monthlyVariableCost: 100000,
          variableCostPerVisit: 80,
        };
      }),
    );
    expect(value(r.monthlyVariableCost)).toBe(100000);
    expect(value(r.operatingBalance)).toBe(200000);
  });

  it("OC07. perVisit mode uses 2,000 × 80 only; the stale total 100,000 is ignored", () => {
    const r = calc(basePlan((p) => (p.variableCosts.monthlyVariableCost = 100000)));
    expect(value(r.monthlyVariableCost)).toBe(160000);
    expect(value(r.averageVariableCostPerVisit)).toBe(80);
  });

  it("OC08. total mode derives 100,000 / 2,000 visits = 50 per visit", () => {
    const r = calc(
      basePlan((p) => {
        p.variableCosts = {
          variableCostMode: "total",
          monthlyVariableCost: 100000,
          variableCostPerVisit: null,
        };
      }),
    );
    expect(value(r.averageVariableCostPerVisit)).toBe(50);
  });

  it("OC09. baseline visits 0 or null: no per-visit derivation, scenario revenue still projected", () => {
    for (const visits of [0, null]) {
      const r = calc(
        basePlan((p) => {
          p.revenue.baselineVisitCount = visits;
          p.variableCosts = {
            variableCostMode: "total",
            monthlyVariableCost: 100000,
            variableCostPerVisit: 80,
          };
        }),
      );
      expect(reason(r.averageVariableCostPerVisit)).toBe("visits_missing");
      expect(reason(r.averageRevenuePerVisit)).toBe("visits_missing");
      expect(reason(r.breakEvenVisitCount)).toBe("visits_missing");
      // The monthly total itself is still known, so the baseline balance is.
      expect(value(r.operatingBalance)).toBe(200000);
      const conservative = r.scenarios[0]!;
      expect(value(conservative.revenue)).toBe(720000);
      expect(reason(conservative.variableCost)).toBe("visits_missing");
      expect(reason(conservative.balance)).toBe("visits_missing");
      expect(r.conservativeRunway).toEqual({ status: "unavailable", reason: "visits_missing" });
      expectAllFinite(r);
    }
  });

  it("OC10. a blank active-mode value is never read as 0", () => {
    const perVisit = calc(basePlan((p) => (p.variableCosts.variableCostPerVisit = null)));
    expect(perVisit.variableCostStatus).toBe("incomplete");
    expect(reason(perVisit.monthlyVariableCost)).toBe("variable_cost_incomplete");
    expect(reason(perVisit.operatingBalance)).toBe("variable_cost_incomplete");
    expect(reason(perVisit.breakEvenRevenue)).toBe("variable_cost_incomplete");
    const total = calc(
      basePlan((p) => {
        p.variableCosts = {
          variableCostMode: "total",
          monthlyVariableCost: null,
          variableCostPerVisit: 80,
        };
      }),
    );
    expect(reason(total.monthlyVariableCost)).toBe("variable_cost_incomplete");
    expect(reason(total.scenarios[1]!.balance)).toBe("variable_cost_incomplete");
    // perVisit mode with no visit count cannot produce a monthly amount either.
    const noVisits = calc(basePlan((p) => (p.revenue.baselineVisitCount = null)));
    expect(reason(noVisits.monthlyVariableCost)).toBe("visits_missing");
    // An explicit 0 is a real value.
    const zero = calc(basePlan((p) => (p.variableCosts.variableCostPerVisit = 0)));
    expect(value(zero.monthlyVariableCost)).toBe(0);
    expect(value(zero.operatingBalance)).toBe(300000);
  });
});

describe("operating calculator: balance, ratios and break-even", () => {
  it("OC11. revenue 900,000 − fixed 600,000 − variable 160,000 = balance 140,000", () => {
    const r = calc(basePlan());
    expect(r.isCostDataComplete).toBe(true);
    expect(value(r.operatingBalance)).toBe(140000);
    expect(value(r.operatingMarginPercent)).toBeCloseTo(15.5556, 4);
    expect(value(r.variableCostRatePercent)).toBeCloseTo(17.7778, 4);
  });

  it("OC12. same case: break-even revenue = 600,000 / (1 − 160,000/900,000); visits = 1,622", () => {
    const r = calc(basePlan());
    expect(value(r.breakEvenRevenue)).toBe(729729.73);
    expect(value(r.averageRevenuePerVisit)).toBe(450);
    expect(value(r.contributionPerVisit)).toBe(370);
    expect(value(r.breakEvenVisitCount)).toBe(1622);
    // total mode with the equivalent 160,000 gives the same break-even.
    const total = calc(
      basePlan((p) => {
        p.variableCosts = {
          variableCostMode: "total",
          monthlyVariableCost: 160000,
          variableCostPerVisit: null,
        };
      }),
    );
    expect(value(total.breakEvenRevenue)).toBe(729729.73);
    expect(value(total.breakEvenVisitCount)).toBe(1622);
  });

  it("OC13. break-even visits that divide exactly are not pushed one too high", () => {
    // contribution 450 − 150 = 300; 600,000 / 300 = exactly 2,000
    const r = calc(basePlan((p) => (p.variableCosts.variableCostPerVisit = 150)));
    expect(value(r.breakEvenVisitCount)).toBe(2000);
    expect(value(r.operatingBalance)).toBe(0);
    expect(value(r.breakEvenRevenue)).toBe(900000);
  });

  it("OC14. variable cost rate ≥ 100% or contribution ≤ 0 gives no break-even", () => {
    const equal = calc(basePlan((p) => (p.variableCosts.variableCostPerVisit = 450)));
    expect(value(equal.variableCostRatePercent)).toBe(100);
    expect(value(equal.contributionPerVisit)).toBe(0);
    expect(reason(equal.breakEvenRevenue)).toBe("variable_cost_rate_too_high");
    expect(reason(equal.breakEvenVisitCount)).toBe("non_positive_contribution");
    const above = calc(basePlan((p) => (p.variableCosts.variableCostPerVisit = 500)));
    expect(value(above.contributionPerVisit)).toBe(-50);
    expect(reason(above.breakEvenRevenue)).toBe("variable_cost_rate_too_high");
    expect(reason(above.breakEvenVisitCount)).toBe("non_positive_contribution");
    expect(value(above.operatingBalance)).toBe(-700000);
    expectAllFinite(equal);
    expectAllFinite(above);
  });

  it("OC15. zero revenue: ratios and break-even are unavailable, never NaN or Infinity", () => {
    const r = calc(
      basePlan((p) => {
        p.revenue.monthlyNhiRevenue = 0;
        p.revenue.monthlySelfPayRevenue = 0;
      }),
    );
    expect(value(r.monthlyRevenue)).toBe(0);
    expect(value(r.operatingBalance)).toBe(-760000);
    expect(reason(r.operatingMarginPercent)).toBe("zero_revenue");
    expect(reason(r.variableCostRatePercent)).toBe("zero_revenue");
    expect(reason(r.breakEvenRevenue)).toBe("zero_revenue");
    expect(reason(r.breakEvenVisitCount)).toBe("non_positive_contribution");
    expectAllFinite(r);
  });

  it("OC16. a blank revenue field blocks revenue-based results", () => {
    const r = calc(basePlan((p) => (p.revenue.monthlySelfPayRevenue = null)));
    expect(reason(r.monthlyRevenue)).toBe("revenue_incomplete");
    expect(reason(r.operatingBalance)).toBe("revenue_incomplete");
    expect(value(r.scenarios[0]!.nhiRevenue)).toBe(480000);
    expect(reason(r.scenarios[0]!.revenue)).toBe("revenue_incomplete");
    expect(r.isCostDataComplete).toBe(false);
  });
});

describe("operating calculator: scenarios", () => {
  it("OC17. 80% / 100% / 120% scenarios", () => {
    expect(SCENARIO_MULTIPLIERS).toEqual({ conservative: 0.8, base: 1, optimistic: 1.2 });
    const rows = calc(basePlan()).scenarios.map((s) => [
      s.key,
      value(s.visitCount),
      value(s.revenue),
      value(s.fixedCost),
      value(s.variableCost),
      value(s.balance),
    ]);
    expect(rows).toEqual([
      ["conservative", 1600, 720000, 600000, 128000, -8000],
      ["base", 2000, 900000, 600000, 160000, 140000],
      ["optimistic", 2400, 1080000, 600000, 192000, 288000],
    ]);
  });

  it("OC18. total mode derives the per-visit cost first, then multiplies the scenario visits", () => {
    const r = calc(
      basePlan((p) => {
        p.variableCosts = {
          variableCostMode: "total",
          monthlyVariableCost: 160000,
          variableCostPerVisit: 999,
        };
      }),
    );
    expect(r.scenarios.map((s) => value(s.variableCost))).toEqual([128000, 160000, 192000]);
    expect(r.scenarios.map((s) => value(s.balance))).toEqual([-8000, 140000, 288000]);
  });

  it("OC19. scenario cost uses the rounded visit count; revenue uses the income multiplier", () => {
    // 1,003 × 0.8 = 802.4 → 802 visits; 1,003 × 1.2 = 1,203.6 → 1,204 visits
    const r = calc(
      basePlan((p) => {
        p.revenue = {
          baselineVisitCount: 1003,
          monthlyNhiRevenue: 600000,
          monthlySelfPayRevenue: 300000,
        };
        p.variableCosts.variableCostPerVisit = 100;
      }),
    );
    const [conservative, , optimistic] = r.scenarios;
    expect(value(conservative!.visitCount)).toBe(802);
    expect(value(conservative!.variableCost)).toBe(80200); // not 80,240
    expect(value(conservative!.revenue)).toBe(720000); // not 802 × (900,000 / 1,003)
    expect(value(optimistic!.visitCount)).toBe(1204);
    expect(value(optimistic!.variableCost)).toBe(120400);
    expect(value(optimistic!.revenue)).toBe(1080000);
  });

  it("OC20. amounts keep cent precision without float drift", () => {
    const r = calc(
      basePlan((p) => {
        p.revenue = { baselineVisitCount: 3, monthlyNhiRevenue: 0.1, monthlySelfPayRevenue: 0.2 };
        p.fixedCosts = fixed(0.1, 0.2);
        p.variableCosts = {
          variableCostMode: "total",
          monthlyVariableCost: 100,
          variableCostPerVisit: null,
        };
      }),
    );
    expect(value(r.monthlyRevenue)).toBe(0.3);
    expect(value(r.fixedCostTotal)).toBe(0.3);
    // 100 / 3 per visit × 3 visits is 100 again, not 99.99 or 100.01
    expect(value(r.scenarios[1]!.variableCost)).toBe(100);
    expect(value(r.scenarios[1]!.balance)).toBe(-100);
    expectAllFinite(r);
  });

  it("OC21. NaN, Infinity, negative and non-integer inputs are treated as not filled", () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -1, 1e15]) {
      const revenue = calc(basePlan((p) => (p.revenue.monthlyNhiRevenue = bad)));
      expect(reason(revenue.monthlyRevenue)).toBe("revenue_incomplete");
      const fixedCost = calc(basePlan((p) => (p.fixedCosts = fixed(bad))));
      expect(fixedCost.fixedCostStatus).toBe("incomplete");
      const variable = calc(basePlan((p) => (p.variableCosts.variableCostPerVisit = bad)));
      expect(reason(variable.monthlyVariableCost)).toBe("variable_cost_incomplete");
      const visits = calc(basePlan((p) => (p.revenue.baselineVisitCount = bad)));
      expect(reason(visits.monthlyVariableCost)).toBe("visits_missing");
      for (const r of [revenue, fixedCost, variable, visits]) expectAllFinite(r);
    }
    expect(
      reason(calc(basePlan((p) => (p.revenue.baselineVisitCount = 1.5))).breakEvenVisitCount),
    ).toBe("visits_missing");
    const emptyResult = calc(createEmptyOperatingPlan());
    expect(emptyResult.isCostDataComplete).toBe(false);
    expectAllFinite(emptyResult);
  });
});

describe("operating calculator: conservative loss runway", () => {
  it("OC22. loss of 8,000 a month with 300,000 working capital lasts 37.5 months", () => {
    expect(calc(basePlan()).conservativeRunway).toEqual({
      status: "ok",
      months: 37.5,
      monthlyLoss: 8000,
      workingCapitalTotal: 300000,
    });
  });

  it("OC23. either raw working capital field blank means 'not set', even with a total of 0", () => {
    for (const wc of [
      { monthlyWorkingCapital: null, reserveMonths: 3, workingCapitalTotal: 0 },
      { monthlyWorkingCapital: 100000, reserveMonths: null, workingCapitalTotal: 0 },
      { monthlyWorkingCapital: null, reserveMonths: null, workingCapitalTotal: 0 },
    ])
      expect(calc(basePlan(), wc).conservativeRunway).toEqual({
        status: "working_capital_not_set",
      });
  });

  it("OC24. both fields explicitly 0 is a real answer: 0 months", () => {
    const r = calc(basePlan(), {
      monthlyWorkingCapital: 0,
      reserveMonths: 0,
      workingCapitalTotal: 0,
    });
    expect(r.conservativeRunway).toMatchObject({ status: "ok", months: 0, monthlyLoss: 8000 });
  });

  it("OC25. a conservative scenario without loss reports 'no_loss'", () => {
    const r = calc(basePlan((p) => (p.variableCosts.variableCostPerVisit = 75)));
    expect(value(r.scenarios[0]!.balance)).toBe(0);
    expect(r.conservativeRunway).toEqual({ status: "no_loss" });
    const profit = calc(basePlan((p) => (p.fixedCosts = fixed(100000))));
    expect(profit.conservativeRunway).toEqual({ status: "no_loss" });
  });

  it("OC26. blank raw working capital wins over incomplete conservative scenario costs", () => {
    const incompletePlan = basePlan((p) => (p.variableCosts.variableCostPerVisit = null));
    for (const wc of [
      { monthlyWorkingCapital: null, reserveMonths: 3, workingCapitalTotal: 0 },
      { monthlyWorkingCapital: 100000, reserveMonths: null, workingCapitalTotal: 0 },
    ]) {
      const r = calc(incompletePlan, wc);
      expect(reason(r.scenarios[0]!.balance)).toBe("variable_cost_incomplete");
      expect(r.conservativeRunway).toEqual({ status: "working_capital_not_set" });
    }
  });
});

describe("operating calculator: workspace integration", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it("OC26. the workspace exposes operating results; editing the plan does not recompute the budget", () => {
    const b = createProjectBundle({ projectName: "P", clinicName: "C", specialtyName: "牙科" });
    b.settings = { ...b.settings, monthlyWorkingCapital: null, reserveMonths: 3 };
    getProjectRepository().saveProject(b);
    const { result } = renderHook(() => useProjectWorkspaceState(b.project.id));
    const ws = () => result.current.workspace!;
    const budget = ws().budget;
    expect(ws().operating.isCostDataComplete).toBe(false);
    expect(reason(ws().operating.monthlyRevenue)).toBe("revenue_incomplete");

    act(() => ws().update((x) => ({ ...x, operatingPlan: basePlan() })));
    expect(ws().budget).toBe(budget);
    expect(value(ws().operating.operatingBalance)).toBe(140000);
    expect(ws().operating.conservativeRunway).toEqual({ status: "working_capital_not_set" });
    const operating = ws().operating;

    // An unrelated edit recomputes neither result.
    act(() => ws().update((x) => ({ ...x, project: { ...x.project, projectName: "Renamed" } })));
    expect(ws().budget).toBe(budget);
    expect(ws().operating).toBe(operating);

    // Filling working capital uses the budget engine's own total: 50,000 × 3 = 150,000.
    act(() =>
      ws().update((x) => ({ ...x, settings: { ...x.settings, monthlyWorkingCapital: 50000 } })),
    );
    expect(ws().budget.workingCapitalTotal).toBe(150000);
    expect(ws().operating.conservativeRunway).toMatchObject({ status: "ok", months: 18.75 });
  });
});

describe("working capital estimate: monthly shortfall × reserve months", () => {
  const estimate = (plan: OperatingPlan, months: number | null) =>
    estimateWorkingCapital(calc(plan), months);
  /** Revenue 900,000; fixed 1,000,000 + variable 160,000 = expense 1,160,000; shortfall 260,000. */
  const losing = () => basePlan((p) => (p.fixedCosts = fixed(700000, 300000)));

  it("WE01. expense above revenue: the shortfall is the difference and the suggestion follows the months", () => {
    const e = estimate(losing(), 3);
    expect(value(e.monthlyRevenue)).toBe(900000);
    expect(value(e.monthlyExpense)).toBe(1160000);
    expect(value(e.monthlyShortfall)).toBe(260000);
    expect(e.reserveMonths).toBe(3);
    expect(e.suggestedTotal).toEqual({ status: "ok", value: 780000 });
    expect(estimate(losing(), 6).suggestedTotal).toEqual({ status: "ok", value: 1560000 });
    expect(estimate(losing(), 0).suggestedTotal).toEqual({ status: "ok", value: 0 });
  });

  it("WE02. revenue above or equal to expense: the shortfall and the suggestion are 0, never negative", () => {
    const above = estimate(basePlan(), 3); // expense 760,000 < revenue 900,000
    expect(value(above.monthlyExpense)).toBe(760000);
    expect(value(above.monthlyShortfall)).toBe(0);
    expect(above.suggestedTotal).toEqual({ status: "ok", value: 0 });
    const equal = estimate(
      basePlan((p) => (p.fixedCosts = fixed(740000))),
      3,
    );
    expect(value(equal.monthlyExpense)).toBe(900000);
    expect(value(equal.monthlyShortfall)).toBe(0);
    expect(equal.suggestedTotal).toEqual({ status: "ok", value: 0 });
  });

  it("WE03. reserve months not filled: the monthly shortfall still shows but no suggested total", () => {
    const e = estimate(losing(), null);
    expect(value(e.monthlyShortfall)).toBe(260000);
    expect(e.reserveMonths).toBeNull();
    expect(e.suggestedTotal).toEqual({ status: "unavailable", reason: "reserve_months_missing" });
    expect(estimate(losing(), Number.NaN).suggestedTotal.status).toBe("unavailable");
    expect(estimate(losing(), -1).suggestedTotal.status).toBe("unavailable");
  });

  it("WE04. incomplete data is never read as 0: no shortfall and no suggested total", () => {
    const noRevenue = estimate(
      basePlan((p) => (p.revenue.monthlyNhiRevenue = null)),
      3,
    );
    expect(reason(noRevenue.monthlyRevenue)).toBe("revenue_incomplete");
    expect(value(noRevenue.monthlyExpense)).toBe(760000);
    expect(reason(noRevenue.monthlyShortfall)).toBe("revenue_incomplete");
    expect(noRevenue.suggestedTotal).toEqual({
      status: "unavailable",
      reason: "revenue_incomplete",
    });

    const noFixed = estimate(
      basePlan((p) => (p.fixedCosts = fixed(300000, null))),
      3,
    );
    expect(reason(noFixed.monthlyExpense)).toBe("fixed_cost_incomplete");
    expect(reason(noFixed.monthlyShortfall)).toBe("fixed_cost_incomplete");
    expect(noFixed.suggestedTotal.status).toBe("unavailable");

    const noVariable = estimate(
      basePlan((p) => (p.variableCosts.variableCostPerVisit = null)),
      3,
    );
    expect(reason(noVariable.monthlyExpense)).toBe("variable_cost_incomplete");
    expect(noVariable.suggestedTotal.status).toBe("unavailable");
  });

  it("WE05. the estimate reads the given summary and leaves it and the working capital untouched", () => {
    const summary = calc(losing());
    const snapshot = JSON.stringify(summary);
    estimateWorkingCapital(summary, 3);
    expect(JSON.stringify(summary)).toBe(snapshot);
  });
});
