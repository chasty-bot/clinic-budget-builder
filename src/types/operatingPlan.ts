/** V1.1 operating plan data model. Data only: no UI and no calculation live here. */

export type VariableCostMode = "total" | "perVisit";

export interface OperatingRevenue {
  /** Baseline monthly patient visits. */
  baselineVisitCount: number | null;
  monthlyNhiRevenue: number | null;
  monthlySelfPayRevenue: number | null;
}

export interface FixedCostItem {
  /** Stable within its project; regenerated when the project is duplicated. */
  id: string;
  name: string;
  monthlyAmount: number | null;
  notes?: string | null;
  sortOrder: number;
}

export interface OperatingVariableCosts {
  /** "total": monthlyVariableCost applies. "perVisit": variableCostPerVisit applies. */
  variableCostMode: VariableCostMode;
  /** Both values are always kept, so switching mode never loses the other input. */
  monthlyVariableCost: number | null;
  variableCostPerVisit: number | null;
}

export interface StaffingRole {
  /** Stable within its project; regenerated when the project is duplicated. */
  id: string;
  name: string;
  /** null = not filled in yet; 0 = explicitly not hired. Never defaulted to 0. */
  headcount: number | null;
  /** null = not filled in yet; 0 = an explicit zero wage. Never defaulted to 0. */
  monthlyWagePerPerson: number | null;
}

export interface StaffingPlan {
  /** Stable within its project; regenerated when the project is duplicated. */
  id: string;
  name: string;
  roles: StaffingRole[];
  /** Ids of this project's fixedCosts the plan replaces. [] = replaces nothing (valid). */
  replacedFixedCostIds: string[];
  /**
   * A replacement link was lost (dropped while duplicating, or damaged data). Only an explicit
   * user confirmation of the replacement choice clears it; loading and computing never do.
   */
  hasReplacementReferenceError: boolean;
}

export interface OperatingPlan {
  revenue: OperatingRevenue;
  fixedCosts: FixedCostItem[];
  variableCosts: OperatingVariableCosts;
  /** Staffing alternatives (at most MAX_STAFFING_PLANS). Status and totals are never stored. */
  staffingPlans: StaffingPlan[];
  /** The one adopted staffing plan; null = the original operating plan is used. */
  adoptedStaffingPlanId: string | null;
}
