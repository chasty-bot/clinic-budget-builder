/**
 * V1.1 staffing plans: wages, input status and replacement checks, by the project's pay mode.
 * Pure functions; nothing here is stored, and no operating result (adjusted fixed costs,
 * profit, break-even) is produced in this module.
 */
import { multiplyDecimal, sumDecimals } from "@/engine/budgetCalculator";
import type {
  FixedCostItem,
  StaffingPayMode,
  StaffingPlan,
  StaffingRole,
} from "@/types/operatingPlan";

/** Main status. A plan that is incomplete and also has a zero wage keeps both signals. */
export type StaffingPlanStatus = "valid" | "incomplete" | "zero_wage_warning";

export type StaffingRoleIssue =
  "name_blank" | "headcount_blank" | "headcount_invalid" | "wage_blank" | "wage_invalid";

/** The replacement_* issues only ever appear in custom_staffing mode. */
export type StaffingPlanIssue =
  | "plan_name_blank"
  | "no_roles"
  | StaffingRoleIssue
  | "replacement_missing"
  | "replacement_reference_error"
  | "replacement_invalid"
  | "replacement_amount_blank"
  | "replacement_amount_invalid";

export const STAFFING_ISSUE_LABELS: Record<StaffingPlanIssue, string> = {
  plan_name_blank: "方案名稱",
  no_roles: "至少一個職務",
  name_blank: "職務名稱",
  headcount_blank: "人數",
  headcount_invalid: "人數（須為 0 或正整數）",
  wage_blank: "每人每月預估薪酬",
  wage_invalid: "每人每月預估薪酬（不得小於 0）",
  replacement_missing: "至少一筆替代固定成本",
  replacement_reference_error: "替代項目關聯異常尚未解除",
  replacement_invalid: "替代固定成本含失效或重複的選取",
  replacement_amount_blank: "替代固定成本金額未填",
  replacement_amount_invalid: "替代固定成本金額無效",
};

export interface StaffingRoleResult {
  roleId: string;
  issues: StaffingRoleIssue[];
  /** Hired (headcount > 0) with an explicit wage of 0. */
  hasZeroWage: boolean;
  /** headcount × monthlyWagePerPerson; null whenever the role is not completely filled in. */
  monthlyWage: number | null;
}

export type ReplacementErrorCode =
  "reference_error_unresolved" | "not_found" | "duplicate" | "ambiguous";

export interface ReplacementError {
  code: ReplacementErrorCode;
  /** Absent for reference_error_unresolved, which is about the plan as a whole. */
  fixedCostId?: string;
  message: string;
}

export interface StaffingPlanResult {
  planId: string;
  status: StaffingPlanStatus;
  /** Kept even when the main status is incomplete. */
  hasZeroWageWarning: boolean;
  /** What is still missing, without repeats; empty unless status is incomplete. */
  issues: StaffingPlanIssue[];
  roles: StaffingRoleResult[];
  /**
   * Sum of all role wages; null while role wage data is incomplete (never a partial total) and
   * always null in existing_fixed_costs mode, where plan wages are not used.
   */
  totalMonthlyWage: number | null;
  /** Sum of headcounts; null while the plan is incomplete. */
  totalHeadcount: number | null;
  replacementErrors: ReplacementError[];
  /** Complete for the current pay mode, with clean replacement references where they apply. */
  isUsable: boolean;
}

export interface StaffingSummary {
  plans: StaffingPlanResult[];
}

const isHeadcount = (v: number | null): v is number =>
  v !== null && Number.isFinite(v) && Number.isInteger(v) && v >= 0;
const isWage = (v: number | null): v is number => v !== null && Number.isFinite(v) && v >= 0;
/** Same range the operating engine accepts for a fixed cost amount. Explicit 0 is valid. */
const isFixedAmount = (v: number | null): v is number =>
  v !== null && Number.isFinite(v) && v >= 0 && v < 1e15;

/**
 * A blank value is never read as 0: it makes the role incomplete instead. In
 * existing_fixed_costs mode the wage takes no part at all: no issue, no warning, no amount.
 */
export function calculateStaffingRole(
  role: StaffingRole,
  mode: StaffingPayMode,
): StaffingRoleResult {
  const issues: StaffingRoleIssue[] = [];
  const { headcount, monthlyWagePerPerson: wage } = role;
  if (role.name.trim() === "") issues.push("name_blank");
  if (headcount === null) issues.push("headcount_blank");
  else if (!isHeadcount(headcount)) issues.push("headcount_invalid");
  if (mode === "existing_fixed_costs")
    return { roleId: role.id, issues, hasZeroWage: false, monthlyWage: null };
  if (wage !== null && !isWage(wage)) issues.push("wage_invalid");
  // Not hiring (0 people) needs no wage; hiring anyone does.
  else if (wage === null && headcount !== null && headcount !== 0) issues.push("wage_blank");

  const hired = isHeadcount(headcount) && headcount > 0;
  const hasZeroWage = hired && wage === 0;
  let monthlyWage: number | null = null;
  if (issues.length === 0 && isHeadcount(headcount))
    monthlyWage = headcount === 0 ? 0 : multiplyDecimal(headcount, wage ?? 0);
  return { roleId: role.id, issues, hasZeroWage, monthlyWage };
}

/**
 * Reference checks for a replacement selection against this project's fixed costs. An empty
 * list has no reference problem (whether one is required is the plan's rule, by pay mode).
 * Ids are compared exactly; names are never used.
 */
export function validateReplacedFixedCostIds(
  ids: readonly string[],
  fixedCosts: readonly FixedCostItem[],
): ReplacementError[] {
  const errors: ReplacementError[] = [];
  const seen = new Set<string>();
  const reported = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) {
      if (!reported.has(id)) {
        reported.add(id);
        errors.push({
          code: "duplicate",
          fixedCostId: id,
          message: "同一個固定成本項目被重複選取。",
        });
      }
      continue;
    }
    seen.add(id);
    const matches = fixedCosts.filter((f) => f.id === id);
    const [only] = matches;
    if (!only)
      errors.push({
        code: "not_found",
        fixedCostId: id,
        message: "所選的固定成本項目已不存在於此專案。",
      });
    else if (matches.length > 1)
      errors.push({
        code: "ambiguous",
        fixedCostId: id,
        message: `「${only.name}」對應到多筆固定成本，無法確定取代哪一筆。`,
      });
  }
  return errors;
}

export function calculateStaffingPlan(
  plan: StaffingPlan,
  fixedCosts: readonly FixedCostItem[],
  mode: StaffingPayMode,
): StaffingPlanResult {
  const custom = mode === "custom_staffing";
  const roles = plan.roles.map((r) => calculateStaffingRole(r, mode));
  const issues: StaffingPlanIssue[] = [];
  const add = (i: StaffingPlanIssue) => {
    if (!issues.includes(i)) issues.push(i);
  };
  if (plan.name.trim() === "") add("plan_name_blank");
  if (plan.roles.length === 0) add("no_roles");
  roles.forEach((r) => r.issues.forEach(add));

  // Replacement picks only count in custom_staffing mode; otherwise they are kept and ignored.
  const replacementErrors: ReplacementError[] = [];
  if (custom) {
    // The flag is an error by itself, whatever the list currently holds.
    if (plan.hasReplacementReferenceError) {
      add("replacement_reference_error");
      replacementErrors.push({
        code: "reference_error_unresolved",
        message: "替代項目關聯異常尚未解除。",
      });
    }
    if (plan.replacedFixedCostIds.length === 0) add("replacement_missing");
    const listErrors = validateReplacedFixedCostIds(plan.replacedFixedCostIds, fixedCosts);
    if (listErrors.length > 0) add("replacement_invalid");
    replacementErrors.push(...listErrors);
    for (const id of new Set(plan.replacedFixedCostIds)) {
      const matches = fixedCosts.filter((f) => f.id === id);
      const [only] = matches;
      if (!only || matches.length > 1) continue;
      if (only.monthlyAmount === null) add("replacement_amount_blank");
      else if (!isFixedAmount(only.monthlyAmount)) add("replacement_amount_invalid");
    }
  }

  const hasZeroWageWarning = roles.some((r) => r.hasZeroWage);
  const incomplete = issues.length > 0;
  const status: StaffingPlanStatus = incomplete
    ? "incomplete"
    : hasZeroWageWarning
      ? "zero_wage_warning"
      : "valid";

  return {
    planId: plan.id,
    status,
    hasZeroWageWarning,
    issues,
    roles,
    totalMonthlyWage:
      !custom || roles.length === 0 || roles.some((r) => r.monthlyWage === null)
        ? null
        : sumDecimals(roles.map((r) => r.monthlyWage ?? 0)),
    totalHeadcount: incomplete
      ? null
      : sumDecimals(plan.roles.map((r) => (isHeadcount(r.headcount) ? r.headcount : 0))),
    replacementErrors,
    isUsable: !incomplete && replacementErrors.length === 0,
  };
}

export function calculateStaffingSummary(params: {
  staffingPlans: readonly StaffingPlan[];
  fixedCosts: readonly FixedCostItem[];
  mode: StaffingPayMode;
}): StaffingSummary {
  return {
    plans: params.staffingPlans.map((p) =>
      calculateStaffingPlan(p, params.fixedCosts, params.mode),
    ),
  };
}
