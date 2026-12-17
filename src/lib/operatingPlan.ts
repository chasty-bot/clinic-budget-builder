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
