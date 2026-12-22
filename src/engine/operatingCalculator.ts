import { multiplyDecimal, subtractDecimals, sumDecimals } from "./budgetCalculator";
import type { OperatingPlan, VariableCostMode } from "../types/operatingPlan";

/**
 * V1.1 operating finance engine. Pure calculation only: no React, storage, DOM or side effects.
 * A blank (null) or invalid input is never read as 0; anything that depends on it is reported
 * as unavailable with a reason, so no output is ever NaN or Infinity.
 */

export type UnavailableReason =
  | "revenue_incomplete"
  | "fixed_cost_incomplete"
  | "variable_cost_incomplete"
  | "visits_missing"
  | "zero_revenue"
  | "variable_cost_rate_too_high"
  | "non_positive_contribution"
  | "result_out_of_range";

export type Computed =
  { status: "ok"; value: number } | { status: "unavailable"; reason: UnavailableReason };

export type ScenarioKey = "conservative" | "base" | "optimistic";

export const SCENARIO_MULTIPLIERS: Readonly<Record<ScenarioKey, number>> = {
  conservative: 0.8,
  base: 1,
  optimistic: 1.2,
};

export const SCENARIO_NOTE =
  "情境分析依基準收入組成及看診量比例推估，實際收入可能因健保與自費比例變動而有所差異。";
export const BREAK_EVEN_VISITS_NOTE = "損益兩平人次為收入及診療組合維持不變的簡化估算。";
export const RUNWAY_NOTE = "虧損支撐月數為簡化估算，不代表實際現金流或可營運期間。";

export interface OperatingScenarioResult {
  key: ScenarioKey;
  multiplier: number;
  /** Math.round(baseline visits × multiplier). */
  visitCount: Computed;
  nhiRevenue: Computed;
  selfPayRevenue: Computed;
  revenue: Computed;
  fixedCost: Computed;
  /** Rounded scenario visits × average variable cost per visit. */
  variableCost: Computed;
  balance: Computed;
}

export type ConservativeRunway =
  | { status: "ok"; months: number; monthlyLoss: number; workingCapitalTotal: number }
  | { status: "no_loss" }
  | { status: "working_capital_not_set" }
  | { status: "unavailable"; reason: UnavailableReason };

export interface OperatingWorkingCapitalInput {
  /** Raw settings values: null means the user has not filled the field. */
  monthlyWorkingCapital: number | null;
  reserveMonths: number | null;
  /** The budget engine's own workingCapitalTotal; only trusted when both raw fields are filled. */
  workingCapitalTotal: number;
}

export interface OperatingSummaryResult {
  monthlyRevenue: Computed;
  fixedCostStatus: "complete" | "incomplete";
  fixedCostTotal: Computed;
  variableCostMode: VariableCostMode;
  variableCostStatus: "complete" | "incomplete";
  monthlyVariableCost: Computed;
  averageVariableCostPerVisit: Computed;
  /** True only when revenue, fixed costs and the active mode's variable cost are all usable. */
  isCostDataComplete: boolean;
  operatingBalance: Computed;
  operatingMarginPercent: Computed;
  variableCostRatePercent: Computed;
  breakEvenRevenue: Computed;
  averageRevenuePerVisit: Computed;
  contributionPerVisit: Computed;
  breakEvenVisitCount: Computed;
  scenarios: OperatingScenarioResult[];
  conservativeRunway: ConservativeRunway;
}

const MAX_AMOUNT = 1e15;

const ok = (value: number): Computed =>
  Number.isFinite(value) ? { status: "ok", value } : na("result_out_of_range");
const na = (reason: UnavailableReason): Computed => ({ status: "unavailable", reason });

/** Filled, finite, non-negative and inside the budget engine's safe range. Explicit 0 is valid. */
function isAmount(v: number | null | undefined): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 && v < MAX_AMOUNT;
}
const isVisitCount = (v: number | null | undefined): v is number =>
  isAmount(v) && Number.isInteger(v);

/** Rounds to cents with the budget engine's own half-up rule. */
function roundCents(v: number): Computed {
  return Number.isFinite(v) && Math.abs(v) < MAX_AMOUNT
    ? ok(sumDecimals([v]))
    : na("result_out_of_range");
}

/** First unavailable result among the given ones, if any. */
function firstMissing(...parts: Computed[]): Computed | null {
  return parts.find((p) => p.status === "unavailable") ?? null;
}

/** ceil(amount × count / divisor) on integer cents, so a float can never push it one too high. */
function ceilDivide(amount: number, count: number, divisor: number): number {
  const num = BigInt(Math.round(amount * 100)) * BigInt(count);
  const den = BigInt(Math.round(divisor * 100));
  if (den <= 0n) return Number.NaN;
  return Number((num + den - 1n) / den);
}

export function calculateOperatingSummary(params: {
  operatingPlan: OperatingPlan;
  workingCapital: OperatingWorkingCapitalInput;
}): OperatingSummaryResult {
  const { revenue: r, fixedCosts, variableCosts: v } = params.operatingPlan;
  const mode: VariableCostMode = v.variableCostMode === "perVisit" ? "perVisit" : "total";
  const visits = isVisitCount(r.baselineVisitCount) ? r.baselineVisitCount : null;

  // 1. Revenue and fixed costs
  const nhi = isAmount(r.monthlyNhiRevenue) ? r.monthlyNhiRevenue : null;
  const selfPay = isAmount(r.monthlySelfPayRevenue) ? r.monthlySelfPayRevenue : null;
  const monthlyRevenue =
    nhi !== null && selfPay !== null ? ok(sumDecimals([nhi, selfPay])) : na("revenue_incomplete");

  const fixedComplete =
    fixedCosts.length > 0 &&
    fixedCosts.every((f) => f.name.trim() !== "" && isAmount(f.monthlyAmount));
  const fixedCostTotal = fixedComplete
    ? ok(sumDecimals(fixedCosts.map((f) => f.monthlyAmount ?? 0)))
    : na("fixed_cost_incomplete");

  // 2. Variable cost: only the active mode's field counts
  let monthlyVariableCost: Computed;
  let averageVariableCostPerVisit: Computed;
  if (mode === "total") {
    const total = isAmount(v.monthlyVariableCost) ? v.monthlyVariableCost : null;
    monthlyVariableCost = total !== null ? ok(total) : na("variable_cost_incomplete");
    averageVariableCostPerVisit =
      total === null
        ? na("variable_cost_incomplete")
        : visits === null || visits === 0
          ? na("visits_missing")
          : ok(total / visits);
  } else {
    const perVisit = isAmount(v.variableCostPerVisit) ? v.variableCostPerVisit : null;
    averageVariableCostPerVisit = perVisit !== null ? ok(perVisit) : na("variable_cost_incomplete");
    monthlyVariableCost =
      perVisit === null
        ? na("variable_cost_incomplete")
        : visits === null
          ? na("visits_missing")
          : roundCents(multiplyDecimal(visits, perVisit));
  }
  const variableCostStatus = monthlyVariableCost.status === "ok" ? "complete" : "incomplete";

  // 3. Balance and ratios
  const missingBase = firstMissing(monthlyRevenue, fixedCostTotal, monthlyVariableCost);
  const isCostDataComplete = missingBase === null;
  let operatingBalance: Computed = missingBase ?? na("revenue_incomplete");
  let operatingMarginPercent = operatingBalance;
  let variableCostRatePercent: Computed =
    firstMissing(monthlyRevenue, monthlyVariableCost) ?? na("zero_revenue");
  let breakEvenRevenue = operatingBalance;
  if (monthlyRevenue.status === "ok" && monthlyVariableCost.status === "ok") {
    variableCostRatePercent =
      monthlyRevenue.value > 0
        ? ok((monthlyVariableCost.value / monthlyRevenue.value) * 100)
        : na("zero_revenue");
  }
  if (
    monthlyRevenue.status === "ok" &&
    fixedCostTotal.status === "ok" &&
    monthlyVariableCost.status === "ok"
  ) {
    const rev = monthlyRevenue.value;
    const fixed = fixedCostTotal.value;
    const variable = monthlyVariableCost.value;
    const balance = subtractDecimals(subtractDecimals(rev, fixed), variable);
    operatingBalance = ok(balance);
    operatingMarginPercent = rev > 0 ? ok((balance / rev) * 100) : na("zero_revenue");
    // fixed / (1 - variable / rev), written without the intermediate ratio
    breakEvenRevenue =
      rev <= 0
        ? na("zero_revenue")
        : variable >= rev
          ? na("variable_cost_rate_too_high")
          : roundCents((fixed * rev) / subtractDecimals(rev, variable));
  }

  // 4. Break-even visits
  const averageRevenuePerVisit: Computed =
    monthlyRevenue.status !== "ok"
      ? monthlyRevenue
      : visits === null || visits === 0
        ? na("visits_missing")
        : ok(monthlyRevenue.value / visits);
  const missingPerVisit = firstMissing(averageRevenuePerVisit, averageVariableCostPerVisit);
  let contributionPerVisit: Computed = missingPerVisit ?? na("visits_missing");
  if (averageRevenuePerVisit.status === "ok" && averageVariableCostPerVisit.status === "ok")
    contributionPerVisit = ok(averageRevenuePerVisit.value - averageVariableCostPerVisit.value);
  let breakEvenVisitCount: Computed =
    firstMissing(fixedCostTotal, contributionPerVisit) ?? na("visits_missing");
  if (
    fixedCostTotal.status === "ok" &&
    contributionPerVisit.status === "ok" &&
    monthlyRevenue.status === "ok" &&
    monthlyVariableCost.status === "ok" &&
    visits !== null &&
    visits > 0
  ) {
    // contribution × visits = revenue - variable cost at the baseline volume
    const margin = subtractDecimals(monthlyRevenue.value, monthlyVariableCost.value);
    breakEvenVisitCount =
      contributionPerVisit.value <= 0 || margin <= 0
        ? na("non_positive_contribution")
        : ok(ceilDivide(fixedCostTotal.value, visits, margin));
  }

  // 5. Scenarios
  const scenarios = (Object.keys(SCENARIO_MULTIPLIERS) as ScenarioKey[]).map(
    (key): OperatingScenarioResult => {
      const multiplier = SCENARIO_MULTIPLIERS[key];
      const visitCount =
        visits === null
          ? na("visits_missing")
          : ok(Math.round(multiplyDecimal(visits, multiplier)));
      const nhiRevenue =
        nhi !== null ? ok(multiplyDecimal(nhi, multiplier)) : na("revenue_incomplete");
      const selfPayRevenue =
        selfPay !== null ? ok(multiplyDecimal(selfPay, multiplier)) : na("revenue_incomplete");
      const revenue =
        nhiRevenue.status === "ok" && selfPayRevenue.status === "ok"
          ? ok(sumDecimals([nhiRevenue.value, selfPayRevenue.value]))
          : na("revenue_incomplete");
      let variableCost: Computed =
        firstMissing(averageVariableCostPerVisit, visitCount) ?? na("visits_missing");
      if (averageVariableCostPerVisit.status === "ok" && visitCount.status === "ok")
        variableCost = roundCents(visitCount.value * averageVariableCostPerVisit.value);
      let balance: Computed =
        firstMissing(revenue, fixedCostTotal, variableCost) ?? na("revenue_incomplete");
      if (revenue.status === "ok" && fixedCostTotal.status === "ok" && variableCost.status === "ok")
        balance = ok(
          subtractDecimals(
            subtractDecimals(revenue.value, fixedCostTotal.value),
            variableCost.value,
          ),
        );
      return {
        key,
        multiplier,
        visitCount,
        nhiRevenue,
        selfPayRevenue,
        revenue,
        fixedCost: fixedCostTotal,
        variableCost,
        balance,
      };
    },
  );

  // 6. Conservative-scenario loss runway
  const wc = params.workingCapital;
  const conservative = scenarios.find((s) => s.key === "conservative")?.balance;
  let conservativeRunway: ConservativeRunway;
  if (!isAmount(wc.monthlyWorkingCapital) || !isAmount(wc.reserveMonths)) {
    conservativeRunway = { status: "working_capital_not_set" };
  } else if (!conservative || conservative.status !== "ok") {
    conservativeRunway = {
      status: "unavailable",
      reason: conservative?.status === "unavailable" ? conservative.reason : "revenue_incomplete",
    };
  } else if (!isAmount(wc.workingCapitalTotal)) {
    conservativeRunway = { status: "working_capital_not_set" };
  } else if (conservative.value >= 0) {
    conservativeRunway = { status: "no_loss" };
  } else {
    const monthlyLoss = Math.abs(conservative.value);
    const months = roundCents(wc.workingCapitalTotal / monthlyLoss);
    conservativeRunway =
      months.status === "ok"
        ? {
            status: "ok",
            months: months.value,
            monthlyLoss,
            workingCapitalTotal: wc.workingCapitalTotal,
          }
        : { status: "unavailable", reason: "result_out_of_range" };
  }

  return {
    monthlyRevenue,
    fixedCostStatus: fixedComplete ? "complete" : "incomplete",
    fixedCostTotal,
    variableCostMode: mode,
    variableCostStatus,
    monthlyVariableCost,
    averageVariableCostPerVisit,
    isCostDataComplete,
    operatingBalance,
    operatingMarginPercent,
    variableCostRatePercent,
    breakEvenRevenue,
    averageRevenuePerVisit,
    contributionPerVisit,
    breakEvenVisitCount,
    scenarios,
    conservativeRunway,
  };
}

export type WorkingCapitalEstimateReason = UnavailableReason | "reserve_months_missing";

export interface WorkingCapitalEstimate {
  monthlyRevenue: Computed;
  /** Fixed costs + the active mode's variable cost, as already computed in the summary. */
  monthlyExpense: Computed;
  /** max(0, monthly expense - monthly revenue). */
  monthlyShortfall: Computed;
  /** The user's own reserve months when filled and valid; never defaulted. */
  reserveMonths: number | null;
  /** Monthly shortfall × reserve months. */
  suggestedTotal:
    | { status: "ok"; value: number }
    | { status: "unavailable"; reason: WorkingCapitalEstimateReason };
}

/**
 * Suggested operating working capital, read from an operating summary that is already computed
 * (so an adopted staffing plan's derived fixed costs are used as they are). A missing input is
 * never 0: whatever depends on it stays unavailable. Suggestion only; it changes no stored value.
 */
export function estimateWorkingCapital(
  operating: Pick<
    OperatingSummaryResult,
    "monthlyRevenue" | "fixedCostTotal" | "monthlyVariableCost"
  >,
  reserveMonths: number | null,
): WorkingCapitalEstimate {
  const { monthlyRevenue, fixedCostTotal, monthlyVariableCost } = operating;
  let monthlyExpense: Computed =
    firstMissing(fixedCostTotal, monthlyVariableCost) ?? na("fixed_cost_incomplete");
  if (fixedCostTotal.status === "ok" && monthlyVariableCost.status === "ok")
    monthlyExpense = ok(sumDecimals([fixedCostTotal.value, monthlyVariableCost.value]));
  let monthlyShortfall: Computed =
    firstMissing(monthlyRevenue, monthlyExpense) ?? na("revenue_incomplete");
  if (monthlyRevenue.status === "ok" && monthlyExpense.status === "ok")
    monthlyShortfall = ok(
      Math.max(0, subtractDecimals(monthlyExpense.value, monthlyRevenue.value)),
    );
  const months = isAmount(reserveMonths) ? reserveMonths : null;
  const suggestedTotal: WorkingCapitalEstimate["suggestedTotal"] =
    monthlyShortfall.status !== "ok"
      ? monthlyShortfall
      : months === null
        ? { status: "unavailable", reason: "reserve_months_missing" }
        : roundCents(multiplyDecimal(monthlyShortfall.value, months));
  return {
    monthlyRevenue,
    monthlyExpense,
    monthlyShortfall,
    reserveMonths: months,
    suggestedTotal,
  };
}
