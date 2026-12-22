/** SC01–SC12: V1.1 staffing plan comparison: derived fixed costs through the existing engine. */
import { describe, expect, it } from "vitest";
import { calculateOperatingSummary } from "@/engine/operatingCalculator";
import { calculateStaffingSummary } from "@/engine/staffingCalculator";
import {
  buildStaffingOperatingPlan,
  calculateStaffingComparison,
  STAFFING_WAGE_ITEM_NAME,
  type StaffingPlanFinance,
} from "@/engine/staffingComparison";
import type {
  FixedCostItem,
  OperatingPlan,
  StaffingPayMode,
  StaffingPlan,
  StaffingRole,
} from "@/types/operatingPlan";

const workingCapital = {
  monthlyWorkingCapital: 100000,
  reserveMonths: 3,
  workingCapitalTotal: 300000,
};
const fixed = (): FixedCostItem[] => [
  { id: "fc-rent", name: "租金", monthlyAmount: 80000, notes: null, sortOrder: 0 },
  { id: "fc-pay", name: "人事", monthlyAmount: 300000, notes: null, sortOrder: 1 },
  { id: "fc-util", name: "水電", monthlyAmount: 20000, notes: null, sortOrder: 2 },
];
const role = (over: Partial<StaffingRole> = {}): StaffingRole => ({
  id: "r-1",
  name: "護理師",
  headcount: 2,
  monthlyWagePerPerson: 45000,
  ...over,
});
const planA = (over: Partial<StaffingPlan> = {}): StaffingPlan => ({
  id: "sp-a",
  name: "方案 A",
  roles: [role()],
  replacedFixedCostIds: ["fc-pay"],
  hasReplacementReferenceError: false,
  ...over,
});
const planB = (over: Partial<StaffingPlan> = {}): StaffingPlan =>
  planA({
    id: "sp-b",
    name: "方案 B",
    roles: [role({ id: "r-2", name: "櫃檯", headcount: 3, monthlyWagePerPerson: 50000 })],
    replacedFixedCostIds: ["fc-pay", "fc-util"],
    ...over,
  });
const planC = (over: Partial<StaffingPlan> = {}): StaffingPlan =>
  planA({
    id: "sp-c",
    name: "方案 C",
    roles: [role({ id: "r-3", name: "院長", headcount: 1, monthlyWagePerPerson: 0 })],
    replacedFixedCostIds: ["fc-rent", "fc-pay", "fc-util"],
    ...over,
  });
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
function deepFreeze<T>(v: T): T {
  if (typeof v === "object" && v !== null) {
    Object.values(v).forEach(deepFreeze);
    Object.freeze(v);
  }
  return v;
}
/** The inputs are frozen, so any attempt to change them throws. */
function compare(plan: OperatingPlan) {
  deepFreeze(plan);
  const staffing = calculateStaffingSummary({
    staffingPlans: plan.staffingPlans,
    fixedCosts: plan.fixedCosts,
    mode: plan.staffingPayMode,
  });
  return calculateStaffingComparison({ operatingPlan: plan, workingCapital, staffing });
}
type Ok = Extract<StaffingPlanFinance, { status: "ok" }>;
const ok = (f: StaffingPlanFinance | undefined): Ok => {
  if (f?.status !== "ok") throw new Error(`expected ok finance, got ${JSON.stringify(f)}`);
  return f;
};
const reasons = (f: StaffingPlanFinance | undefined): string[] => {
  if (f?.status !== "unavailable")
    throw new Error(`expected unavailable, got ${JSON.stringify(f)}`);
  // Nothing but the status and the reasons: no amount can leak out.
  expect(Object.keys(f).sort()).toEqual(["reasons", "status"]);
  return f.reasons;
};

describe("staffing comparison: derived finance", () => {
  it("SC01 the four fixed cost rows agree, and the results equal the existing engine on the derived plan", () => {
    const plan = operating([planA(), planB()]);
    const { plans } = compare(plan);
    const a = ok(plans[0]?.finance);
    expect(a).toMatchObject({
      originalFixedCost: 400000,
      replacedFixedCost: 300000,
      addedWage: 90000,
      adjustedFixedCost: 190000,
      operatingBalance: 570000,
      breakEvenRevenue: { status: "ok", value: 212500 },
      breakEvenVisitCount: { status: "ok", value: 300 },
    });
    expect(a.originalFixedCost - a.replacedFixedCost + a.addedWage).toBe(a.adjustedFixedCost);
    const b = ok(plans[1]?.finance);
    expect(b).toMatchObject({
      originalFixedCost: 400000,
      replacedFixedCost: 320000,
      addedWage: 150000,
      adjustedFixedCost: 230000,
      operatingBalance: 530000,
    });
    // Same numbers as calling the engine directly: no formula lives in the comparison.
    const direct = calculateOperatingSummary({
      operatingPlan: buildStaffingOperatingPlan(plan, plan.staffingPlans[1]!, 150000),
      workingCapital,
    });
    expect(b.operatingBalance).toBe(
      direct.operatingBalance.status === "ok" ? direct.operatingBalance.value : NaN,
    );
    expect(b.breakEvenRevenue).toEqual(direct.breakEvenRevenue);
    expect(b.breakEvenVisitCount).toEqual(direct.breakEvenVisitCount);
    // Only the confirmed rows exist: no margin, no runway.
    expect(Object.keys(b).sort()).toEqual(
      [
        "addedWage",
        "adjustedFixedCost",
        "breakEvenRevenue",
        "breakEvenVisitCount",
        "operatingBalance",
        "originalFixedCost",
        "replacedFixedCost",
        "status",
      ].sort(),
    );
  });

  it("SC02 replaced items are left out whole; every other item is kept as it is; wages are one named item", () => {
    const plan = deepFreeze(operating([planA()]));
    const derived = buildStaffingOperatingPlan(plan, plan.staffingPlans[0]!, 90000);
    expect(derived).not.toBe(plan);
    expect(derived.fixedCosts).not.toBe(plan.fixedCosts);
    expect(derived.fixedCosts.map((f) => f.id)).toEqual([
      "fc-rent",
      "fc-util",
      "staffing-plan-wage:sp-a",
    ]);
    expect(derived.fixedCosts[0]).toEqual(plan.fixedCosts[0]);
    expect(derived.fixedCosts[1]).toEqual(plan.fixedCosts[2]);
    expect(derived.fixedCosts[2]).toMatchObject({
      name: STAFFING_WAGE_ITEM_NAME,
      monthlyAmount: 90000,
    });
    expect(STAFFING_WAGE_ITEM_NAME.trim()).not.toBe("");
    expect(derived.revenue).toEqual(plan.revenue);
    expect(derived.variableCosts).toEqual(plan.variableCosts);
  });

  it("SC03 plans are independent: changing one plan leaves the other plans' results exactly the same", () => {
    const before = compare(operating([planA(), planB(), planC()]));
    const after = compare(
      operating([
        planA({
          roles: [role({ headcount: 9, monthlyWagePerPerson: 99000 })],
          replacedFixedCostIds: ["fc-rent"],
        }),
        planB(),
        planC(),
      ]),
    );
    expect(after.plans[0]).not.toEqual(before.plans[0]);
    expect(after.plans[1]).toEqual(before.plans[1]);
    expect(after.plans[2]).toEqual(before.plans[2]);
  });

  it("SC04 every fixed cost replaced, with an explicit 0 wage: still computed from the wage item, warning kept", () => {
    const c = compare(operating([planC()])).plans[0]!;
    expect(c.totalMonthlyWage).toBe(0);
    expect(c.hasZeroWageWarning).toBe(true);
    expect(ok(c.finance)).toMatchObject({
      originalFixedCost: 400000,
      replacedFixedCost: 400000,
      addedWage: 0,
      adjustedFixedCost: 0,
      operatingBalance: 760000,
    });
    const paid = compare(
      operating([planC({ roles: [role({ headcount: 2, monthlyWagePerPerson: 60000 })] })]),
    ).plans[0]!;
    expect(ok(paid.finance)).toMatchObject({ adjustedFixedCost: 120000, operatingBalance: 640000 });
  });

  it("SC05 an unusable plan has no finance number, only reasons; a wage total that can be computed is still shown", () => {
    const blankAmount = fixed().map((f) => (f.id === "fc-pay" ? { ...f, monthlyAmount: null } : f));
    const badAmount = fixed().map((f) => (f.id === "fc-pay" ? { ...f, monthlyAmount: -5 } : f));
    const cases: [OperatingPlan, string, number | null][] = [
      [operating([planA({ replacedFixedCostIds: [] })]), "至少一筆替代固定成本", 90000],
      [
        operating([planA({ replacedFixedCostIds: ["gone"] })]),
        "替代固定成本含失效或重複的選取",
        90000,
      ],
      [
        operating([planA({ replacedFixedCostIds: ["fc-pay", "fc-pay"] })]),
        "替代固定成本含失效或重複的選取",
        90000,
      ],
      [
        operating([planA({ hasReplacementReferenceError: true })]),
        "替代項目關聯異常尚未解除",
        90000,
      ],
      [operating([planA()], { fixedCosts: blankAmount }), "替代固定成本金額未填", 90000],
      [operating([planA()], { fixedCosts: badAmount }), "替代固定成本金額無效", 90000],
      [
        operating([planA({ roles: [role({ monthlyWagePerPerson: null })] })]),
        "每人每月預估薪酬",
        null,
      ],
      [operating([planA({ roles: [role({ headcount: null })] })]), "人數", null],
      [operating([planA({ roles: [] })]), "至少一個職務", null],
      [operating([planA({ name: " " })]), "方案名稱", 90000],
    ];
    for (const [plan, reason, wage] of cases) {
      const p = compare(plan).plans[0]!;
      expect(reasons(p.finance).join("／")).toContain(reason);
      expect(p.totalMonthlyWage).toBe(wage);
    }
  });

  it("SC06 a fixed cost that is not replaced but blank or invalid makes the plan unavailable, with the reason", () => {
    for (const patch of [{ monthlyAmount: null }, { monthlyAmount: -1 }, { name: "  " }]) {
      const fixedCosts = fixed().map((f) => (f.id === "fc-rent" ? { ...f, ...patch } : f));
      const p = compare(operating([planA()], { fixedCosts })).plans[0]!;
      expect(reasons(p.finance)).toEqual(["固定營運成本的名稱或每月金額尚未填寫完整"]);
      expect(p.totalMonthlyWage).toBe(90000);
    }
  });

  it("SC07 incomplete revenue or variable cost makes every plan unavailable, with the reason", () => {
    const noRevenue = compare(
      operating([planA(), planB()], {
        revenue: {
          baselineVisitCount: 1200,
          monthlyNhiRevenue: null,
          monthlySelfPayRevenue: 250000,
        },
      }),
    );
    for (const p of noRevenue.plans) expect(reasons(p.finance)).toEqual(["營收資料尚未填寫完整"]);
    const noVariable = compare(
      operating([planA()], {
        variableCosts: {
          variableCostMode: "total",
          monthlyVariableCost: null,
          variableCostPerVisit: 80,
        },
      }),
    );
    expect(reasons(noVariable.plans[0]?.finance)).toEqual(["變動成本尚未填寫完整"]);
  });

  it("SC08 blank visits: the balance is still valid and only break-even visits says why it is unavailable", () => {
    const p = compare(
      operating([planA()], {
        revenue: {
          baselineVisitCount: null,
          monthlyNhiRevenue: 600000,
          monthlySelfPayRevenue: 250000,
        },
      }),
    ).plans[0]!;
    const f = ok(p.finance);
    expect(f.operatingBalance).toBe(570000);
    expect(f.breakEvenVisitCount).toEqual({ status: "unavailable", reason: "visits_missing" });
  });

  it("SC09 existing_fixed_costs: staffing only, no wage total and no finance, whatever the plans hold", () => {
    const { mode, plans } = compare(
      operating([planA(), planB({ replacedFixedCostIds: ["gone"] })], {}, "existing_fixed_costs"),
    );
    expect(mode).toBe("existing_fixed_costs");
    for (const p of plans) {
      expect(p.finance).toEqual({ status: "not_applicable" });
      expect(p.totalMonthlyWage).toBeNull();
      expect(p.hasZeroWageWarning).toBe(false);
    }
    expect(plans[0]).toMatchObject({
      roles: [{ roleId: "r-1", name: "護理師", headcount: 2 }],
      roleCount: 1,
      totalHeadcount: 2,
    });
    expect(plans[1]).toMatchObject({ roleCount: 1, totalHeadcount: 3 });
  });

  it("SC10 staffing rows show each plan's own roles as entered, also for an unusable plan", () => {
    const p = compare(
      operating([
        planA({
          replacedFixedCostIds: [],
          roles: [
            role(),
            role({ id: "r-x", name: "藥師", headcount: 0, monthlyWagePerPerson: null }),
          ],
        }),
        planA({ id: "sp-b", name: "B", roles: [role({ headcount: null })] }),
      ]),
    ).plans;
    expect(p[0]).toMatchObject({ roleCount: 2, totalHeadcount: 2, totalMonthlyWage: 90000 });
    expect(p[0]?.roles.map((r) => [r.name, r.headcount])).toEqual([
      ["護理師", 2],
      ["藥師", 0],
    ]);
    expect(p[1]).toMatchObject({ roleCount: 1, totalHeadcount: null });
    expect(p[1]?.roles[0]?.headcount).toBeNull();
  });

  it("SC11 the original plan, fixed costs and staffing plans are deeply unchanged by the comparison", () => {
    const plan = operating([
      planA(),
      planB(),
      planC(),
      planA({ id: "sp-bad", replacedFixedCostIds: [] }),
    ]);
    const snapshot = structuredClone(plan);
    const originalSummary = calculateOperatingSummary({ operatingPlan: plan, workingCapital });
    const result = compare(plan); // frozen: a write would throw
    expect(plan).toEqual(snapshot);
    expect(calculateOperatingSummary({ operatingPlan: plan, workingCapital })).toEqual(
      originalSummary,
    );
    // The comparison never hands back the original result as a plan's result.
    expect(ok(result.plans[0]?.finance).adjustedFixedCost).not.toBe(
      originalSummary.fixedCostTotal.status === "ok" ? originalSummary.fixedCostTotal.value : NaN,
    );
  });

  it("SC12 only the existing plans appear, in order: none, one or three, never a column for the original plan", () => {
    expect(compare(operating([])).plans).toEqual([]);
    expect(compare(operating([planB()])).plans.map((p) => p.planId)).toEqual(["sp-b"]);
    expect(compare(operating([planA(), planB(), planC()])).plans.map((p) => p.name)).toEqual([
      "方案 A",
      "方案 B",
      "方案 C",
    ]);
  });
});
