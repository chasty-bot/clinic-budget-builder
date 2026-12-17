import type { FixedCostItem, OperatingPlan, VariableCostMode } from "@/types/operatingPlan";

export const DEFAULT_VARIABLE_COST_MODE: VariableCostMode = "total";

/** A fresh, independent blank plan on every call. */
export function createEmptyOperatingPlan(): OperatingPlan {
  return {
    revenue: { baselineVisitCount: null, monthlyNhiRevenue: null, monthlySelfPayRevenue: null },
    fixedCosts: [],
    variableCosts: {
      variableCostMode: DEFAULT_VARIABLE_COST_MODE,
      monthlyVariableCost: null,
      variableCostPerVisit: null,
    },
  };
}

type Loose = Record<string, unknown>;
const isObject = (v: unknown): v is Loose => typeof v === "object" && v !== null;
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/**
 * Fills in whatever a stored plan is missing (legacy bundles have none at all) and returns a
 * new object. It never throws and never validates business rules; it only guarantees shape.
 */
export function normalizeOperatingPlan(raw: unknown): OperatingPlan {
  const plan = createEmptyOperatingPlan();
  if (!isObject(raw)) return plan;
  const revenue = raw["revenue"];
  if (isObject(revenue)) {
    plan.revenue = {
      baselineVisitCount: num(revenue["baselineVisitCount"]),
      monthlyNhiRevenue: num(revenue["monthlyNhiRevenue"]),
      monthlySelfPayRevenue: num(revenue["monthlySelfPayRevenue"]),
    };
  }
  const fixedCosts = raw["fixedCosts"];
  if (Array.isArray(fixedCosts)) {
    plan.fixedCosts = fixedCosts.filter(isObject).map((it, index): FixedCostItem => {
      const id = it["id"];
      const name = it["name"];
      const notes = it["notes"];
      return {
        id: typeof id === "string" && id.length > 0 ? id : `fixed-cost-${index}`,
        name: typeof name === "string" ? name : "",
        monthlyAmount: num(it["monthlyAmount"]),
        notes: typeof notes === "string" ? notes : null,
        sortOrder: num(it["sortOrder"]) ?? index,
      };
    });
  }
  const variableCosts = raw["variableCosts"];
  if (isObject(variableCosts)) {
    const mode = variableCosts["variableCostMode"];
    plan.variableCosts = {
      variableCostMode: mode === "total" || mode === "perVisit" ? mode : DEFAULT_VARIABLE_COST_MODE,
      monthlyVariableCost: num(variableCosts["monthlyVariableCost"]),
      variableCostPerVisit: num(variableCosts["variableCostPerVisit"]),
    };
  }
  return plan;
}

/** Deep copy for a duplicated project: same values, fresh fixed-cost ids, no shared objects. */
export function duplicateOperatingPlan(src: unknown): OperatingPlan {
  const plan = normalizeOperatingPlan(src);
  return {
    ...plan,
    fixedCosts: plan.fixedCosts.map((it) => ({ ...it, id: crypto.randomUUID() })),
  };
}

export type OperatingPlanStatus = "empty" | "incomplete" | "complete";

const filledAmount = (v: number | null): v is number => v !== null && Number.isFinite(v) && v >= 0;

/**
 * Field-filled check only (no amounts are computed, nothing is analysed).
 * - empty: no revenue value, no fixed cost item and neither variable cost value is filled.
 * - complete: the three revenue fields are filled, there is at least one fixed cost item and
 *   every item has a name and an amount, and the variable cost of the active mode is filled.
 * - incomplete: anything in between. A blank value is never read as 0.
 */
export function getOperatingPlanCompleteness(plan: OperatingPlan): {
  status: OperatingPlanStatus;
  missing: string[];
} {
  const { revenue: r, fixedCosts, variableCosts: v } = plan;
  const anything =
    r.baselineVisitCount !== null ||
    r.monthlyNhiRevenue !== null ||
    r.monthlySelfPayRevenue !== null ||
    fixedCosts.length > 0 ||
    v.monthlyVariableCost !== null ||
    v.variableCostPerVisit !== null;
  const missing: string[] = [];
  if (!filledAmount(r.baselineVisitCount) || !Number.isInteger(r.baselineVisitCount))
    missing.push("每月預估看診人次");
  if (!filledAmount(r.monthlyNhiRevenue)) missing.push("每月健保收入");
  if (!filledAmount(r.monthlySelfPayRevenue)) missing.push("每月自費收入");
  if (fixedCosts.length === 0) missing.push("固定營運成本項目");
  else if (fixedCosts.some((f) => f.name.trim() === "" || !filledAmount(f.monthlyAmount)))
    missing.push("固定營運成本的名稱或每月金額");
  if (v.variableCostMode === "total") {
    if (!filledAmount(v.monthlyVariableCost)) missing.push("每月變動成本總額");
  } else if (!filledAmount(v.variableCostPerVisit)) missing.push("每人次平均變動成本");
  if (!anything) return { status: "empty", missing };
  return { status: missing.length === 0 ? "complete" : "incomplete", missing };
}
