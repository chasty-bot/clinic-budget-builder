import type {
  FixedCostItem,
  OperatingPlan,
  StaffingPayMode,
  StaffingPlan,
  StaffingRole,
  VariableCostMode,
} from "@/types/operatingPlan";

export const DEFAULT_VARIABLE_COST_MODE: VariableCostMode = "total";
export const MAX_STAFFING_PLANS = 3;
/** New projects, and plans stored before the pay mode existed, keep wages in the fixed costs. */
export const DEFAULT_STAFFING_PAY_MODE: StaffingPayMode = "existing_fixed_costs";
/**
 * Reserved id: stands for a stored adoptedStaffingPlanId that is not a usable string. No
 * staffing plan may ever use it as its id, so it can never match a plan.
 */
export const INVALID_ADOPTED_STAFFING_PLAN_ID = "__invalid_adopted_staffing_plan_id__";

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
    staffingPayMode: DEFAULT_STAFFING_PAY_MODE,
    staffingPlans: [],
    adoptedStaffingPlanId: null,
  };
}

/** A UUID can never equal INVALID_ADOPTED_STAFFING_PLAN_ID, so generated ids are always usable. */
const freshId = (): string => crypto.randomUUID();

/** A new role starts blank: no made-up headcount or wage. */
export function createStaffingRole(): StaffingRole {
  return { id: freshId(), name: "", headcount: null, monthlyWagePerPerson: null };
}

export function createStaffingPlan(name: string): StaffingPlan {
  return {
    id: freshId(),
    name,
    roles: [],
    replacedFixedCostIds: [],
    hasReplacementReferenceError: false,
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
  const payMode = raw["staffingPayMode"];
  plan.staffingPayMode =
    payMode === "existing_fixed_costs" || payMode === "custom_staffing"
      ? payMode
      : DEFAULT_STAFFING_PAY_MODE;
  const staffingPlans = raw["staffingPlans"];
  if (Array.isArray(staffingPlans)) {
    plan.staffingPlans = staffingPlans.filter(isObject).map(normalizeStaffingPlan);
  }
  const adopted = raw["adoptedStaffingPlanId"];
  if (adopted === undefined || adopted === null) plan.adoptedStaffingPlanId = null;
  // A damaged value is neither dropped to null nor pointed at some plan: it stays unmatched.
  else
    plan.adoptedStaffingPlanId =
      typeof adopted === "string" && adopted.length > 0
        ? adopted
        : INVALID_ADOPTED_STAFFING_PLAN_ID;
  return plan;
}

/**
 * Shape only. Blank or unreadable headcount and wage stay null (never 0, never parsed from a
 * string); finite numbers are kept as they are, even when a rule will later reject them.
 */
function normalizeStaffingPlan(p: Loose, planIndex: number): StaffingPlan {
  const id = p["id"];
  const name = p["name"];
  const roles = p["roles"];
  const replaced = p["replacedFixedCostIds"];
  let referenceError = p["hasReplacementReferenceError"] === true;
  let replacedFixedCostIds: string[] = [];
  if (Array.isArray(replaced)) {
    replacedFixedCostIds = replaced.filter(
      (x): x is string => typeof x === "string" && x.length > 0,
    );
    // Something unreadable was dropped: the original link can no longer be trusted.
    if (replacedFixedCostIds.length !== replaced.length) referenceError = true;
  } else if (replaced !== undefined) referenceError = true;
  return {
    id:
      typeof id === "string" && id.length > 0 && id !== INVALID_ADOPTED_STAFFING_PLAN_ID
        ? id
        : `staffing-plan-${planIndex}`,
    name: typeof name === "string" ? name : "",
    roles: Array.isArray(roles)
      ? roles.filter(isObject).map((r, roleIndex): StaffingRole => {
          const roleId = r["id"];
          const roleName = r["name"];
          return {
            id:
              typeof roleId === "string" && roleId.length > 0
                ? roleId
                : `staffing-role-${planIndex}-${roleIndex}`,
            name: typeof roleName === "string" ? roleName : "",
            headcount: num(r["headcount"]),
            monthlyWagePerPerson: num(r["monthlyWagePerPerson"]),
          };
        })
      : [],
    replacedFixedCostIds,
    hasReplacementReferenceError: referenceError,
  };
}

export type DuplicateOperatingPlanResult =
  | { ok: true; plan: OperatingPlan }
  /** The adopted plan id matches no plan, or more than one: the copy must not be made. */
  | { ok: false; reason: "adopted_plan_missing" | "adopted_plan_ambiguous" };

/**
 * Deep copy for a duplicated project, entirely in memory: same values, fresh ids for fixed
 * costs, staffing plans and roles, and every link rewritten to the new ids. A replaced id that
 * cannot be mapped to exactly one fixed cost is left out and the plan is flagged; an adopted id
 * that cannot be mapped to exactly one plan fails the whole copy.
 */
export function duplicateOperatingPlan(src: unknown): DuplicateOperatingPlanResult {
  const plan = normalizeOperatingPlan(src);
  const adopted = plan.adoptedStaffingPlanId;
  if (adopted !== null) {
    const matches = plan.staffingPlans.filter((p) => p.id === adopted).length;
    if (matches === 0) return { ok: false, reason: "adopted_plan_missing" };
    if (matches > 1) return { ok: false, reason: "adopted_plan_ambiguous" };
  }

  const fixedCostIds = new Map<string, string[]>();
  const fixedCosts = plan.fixedCosts.map((it) => {
    const id = crypto.randomUUID();
    fixedCostIds.set(it.id, [...(fixedCostIds.get(it.id) ?? []), id]);
    return { ...it, id };
  });

  let adoptedStaffingPlanId: string | null = null;
  const staffingPlans = plan.staffingPlans.map((p): StaffingPlan => {
    const id = freshId();
    if (p.id === adopted) adoptedStaffingPlanId = id;
    let referenceError = p.hasReplacementReferenceError;
    const replacedFixedCostIds: string[] = [];
    for (const oldId of p.replacedFixedCostIds) {
      const mapped = fixedCostIds.get(oldId);
      const newId = mapped?.length === 1 ? mapped[0] : undefined;
      if (newId === undefined) referenceError = true;
      else replacedFixedCostIds.push(newId);
    }
    return {
      id,
      name: p.name,
      roles: p.roles.map((r) => ({ ...r, id: freshId() })),
      replacedFixedCostIds,
      hasReplacementReferenceError: referenceError,
    };
  });
  if (adopted !== null && adoptedStaffingPlanId === null)
    return { ok: false, reason: "adopted_plan_missing" };

  return {
    ok: true,
    plan: {
      revenue: { ...plan.revenue },
      fixedCosts,
      variableCosts: { ...plan.variableCosts },
      staffingPayMode: plan.staffingPayMode,
      staffingPlans,
      adoptedStaffingPlanId,
    },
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
