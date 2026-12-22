/**
 * V1.1 staffing plan comparison. Pure functions; nothing here is stored. Each plan gets its own
 * derived operating plan (original fixed costs minus the replaced items, plus one item for the
 * plan's wages) and the existing operating engine does all of the finance. No operating formula
 * is written here, and the original plan, its fixed costs and the staffing plans are never
 * changed.
 */
import { sumDecimals } from "./budgetCalculator";
import {
  calculateOperatingSummary,
  type Computed,
  type OperatingWorkingCapitalInput,
  type UnavailableReason,
} from "./operatingCalculator";
import { STAFFING_ISSUE_LABELS, type StaffingSummary } from "./staffingCalculator";
import type {
  FixedCostItem,
  OperatingPlan,
  StaffingPayMode,
  StaffingPlan,
} from "../types/operatingPlan";

/** Name of the one derived fixed cost item that carries a plan's wages. Fixed and never blank. */
export const STAFFING_WAGE_ITEM_NAME = "方案薪酬";

export const OPERATING_REASON_LABELS: Record<UnavailableReason, string> = {
  revenue_incomplete: "營收資料尚未填寫完整",
  fixed_cost_incomplete: "固定營運成本的名稱或每月金額尚未填寫完整",
  variable_cost_incomplete: "變動成本尚未填寫完整",
  visits_missing: "尚未填寫每月預估看診人次",
  zero_revenue: "每月收入為 0，無法計算",
  variable_cost_rate_too_high: "變動成本不低於收入，無法計算",
  non_positive_contribution: "平均每人次貢獻未大於 0，無法計算",
  result_out_of_range: "結果超出可計算範圍",
};

export interface StaffingComparisonRole {
  roleId: string;
  name: string;
  /** As entered: null = not filled in. */
  headcount: number | null;
}

export type StaffingPlanFinance =
  /** existing_fixed_costs mode: plans only compare staffing, no finance is produced. */
  | { status: "not_applicable" }
  /** No finance number at all, only the reasons. */
  | { status: "unavailable"; reasons: string[] }
  | {
      status: "ok";
      originalFixedCost: number;
      replacedFixedCost: number;
      addedWage: number;
      adjustedFixedCost: number;
      operatingBalance: number;
      /** These two can be unavailable on complete data (e.g. no visits); the reason is kept. */
      breakEvenRevenue: Computed;
      breakEvenVisitCount: Computed;
    };

export interface StaffingPlanComparison {
  planId: string;
  name: string;
  roles: StaffingComparisonRole[];
  roleCount: number;
  /** Sum of the entered headcounts; null when there is no role or any headcount is unusable. */
  totalHeadcount: number | null;
  /** The plan's own wage total, shown even when the plan cannot be used for finance. */
  totalMonthlyWage: number | null;
  hasZeroWageWarning: boolean;
  finance: StaffingPlanFinance;
}

export interface StaffingComparison {
  mode: StaffingPayMode;
  plans: StaffingPlanComparison[];
}

const isHeadcount = (v: number | null): v is number =>
  v !== null && Number.isFinite(v) && Number.isInteger(v) && v >= 0;

/**
 * The operating plan one staffing plan is compared with: a new object with a new fixed cost
 * list. Replaced items are left out whole (never subtracted as amounts, so nothing can go
 * negative); every other item is kept as it is; the wages are one extra item.
 */
export function buildStaffingOperatingPlan(
  operatingPlan: OperatingPlan,
  plan: StaffingPlan,
  totalMonthlyWage: number,
): OperatingPlan {
  const replaced = new Set(plan.replacedFixedCostIds);
  const kept = operatingPlan.fixedCosts.filter((f) => !replaced.has(f.id));
  const wageItem: FixedCostItem = {
    id: `staffing-plan-wage:${plan.id}`,
    name: STAFFING_WAGE_ITEM_NAME,
    monthlyAmount: totalMonthlyWage,
    notes: null,
    sortOrder: kept.length,
  };
  return { ...operatingPlan, fixedCosts: [...kept, wageItem] };
}

export function calculateStaffingComparison(params: {
  operatingPlan: OperatingPlan;
  workingCapital: OperatingWorkingCapitalInput;
  /** Results of calculateStaffingSummary for this same operating plan. */
  staffing: StaffingSummary;
}): StaffingComparison {
  const { operatingPlan, workingCapital, staffing } = params;
  const mode = operatingPlan.staffingPayMode;
  const custom = mode === "custom_staffing";
  // The original fixed costs must be complete by the engine's own rule before any plan row is
  // derived from them. Only asked for when a plan actually needs it.
  let originalTotal: Computed | null = null;
  const original = (): Computed =>
    (originalTotal ??= calculateOperatingSummary({ operatingPlan, workingCapital }).fixedCostTotal);

  const plans = operatingPlan.staffingPlans.map((plan, index): StaffingPlanComparison => {
    const candidate = staffing.plans[index];
    const result = candidate?.planId === plan.id ? candidate : undefined;
    const roles = plan.roles.map((r) => ({ roleId: r.id, name: r.name, headcount: r.headcount }));
    const headcounts = plan.roles.map((r) => r.headcount);
    const common = {
      planId: plan.id,
      name: plan.name,
      roles,
      roleCount: roles.length,
      totalHeadcount:
        headcounts.length > 0 && headcounts.every(isHeadcount)
          ? sumDecimals(headcounts.filter(isHeadcount))
          : null,
      totalMonthlyWage: custom ? (result?.totalMonthlyWage ?? null) : null,
      hasZeroWageWarning: custom && (result?.hasZeroWageWarning ?? false),
    };
    if (!custom) return { ...common, finance: { status: "not_applicable" } };

    const unavailable = (reasons: string[]): StaffingPlanComparison => ({
      ...common,
      finance: { status: "unavailable", reasons },
    });
    if (!result) return unavailable(["方案資料無法對應，請重新整理後再試"]);
    if (!result.isUsable) {
      const reasons = result.issues.map((i) => `尚未完成：${STAFFING_ISSUE_LABELS[i]}`);
      return unavailable(reasons.length > 0 ? reasons : ["方案資料不完整"]);
    }
    const wage = result.totalMonthlyWage;
    if (wage === null) return unavailable(["方案薪酬總額尚無法計算"]);

    const originalFixed = original();
    if (originalFixed.status !== "ok")
      return unavailable([OPERATING_REASON_LABELS[originalFixed.reason]]);

    const derived = buildStaffingOperatingPlan(operatingPlan, plan, wage);
    const summary = calculateOperatingSummary({ operatingPlan: derived, workingCapital });
    const { fixedCostTotal, operatingBalance } = summary;
    if (fixedCostTotal.status !== "ok" || operatingBalance.status !== "ok") {
      const reasons: string[] = [];
      for (const part of [
        summary.monthlyRevenue,
        fixedCostTotal,
        summary.monthlyVariableCost,
        operatingBalance,
      ]) {
        if (part.status !== "unavailable") continue;
        const label = OPERATING_REASON_LABELS[part.reason];
        if (!reasons.includes(label)) reasons.push(label);
      }
      return unavailable(reasons);
    }
    const replaced = new Set(plan.replacedFixedCostIds);
    return {
      ...common,
      finance: {
        status: "ok",
        originalFixedCost: originalFixed.value,
        replacedFixedCost: sumDecimals(
          operatingPlan.fixedCosts
            .filter((f) => replaced.has(f.id))
            .map((f) => f.monthlyAmount ?? 0),
        ),
        addedWage: wage,
        adjustedFixedCost: fixedCostTotal.value,
        operatingBalance: operatingBalance.value,
        breakEvenRevenue: summary.breakEvenRevenue,
        breakEvenVisitCount: summary.breakEvenVisitCount,
      },
    };
  });
  return { mode, plans };
}
